/**
 * ============================================================================
 * 03_2B_応募_キャンセル_医師動向.gs
 * - キャンセル集計：caps側『シフトキャンセル履歴』をベースとし、同リストに無い
 *   「昨日いたが今日いない＝シフトキャンセル」「勤務➔欠勤＝定期/常勤キャンセル」を『シフト差分記録』から自動補完
 * - 週次はレポート生成当日(execDate)までの直近検知分を含め、緊急キャンセル（残日数が短い順）を優先表示
 * ============================================================================
 */

function canonicalizeDoctorKanjiForMatch_(rawOrNormName) {
  return String(rawOrNormName || '')
    .normalize('NFKC')
    .replace(/[（(【\[].*?[）)】\]]/g, '')
    .replace(/(先生|医師|Dr\.?)/gi, '')
    .replace(/髙/g, '高')
    .replace(/[﨑嵜]/g, '崎')
    .replace(/[齋齊]/g, '斎')
    .replace(/[邊邉]/g, '辺')
    .replace(/[\s ・★☆◎○●]+/g, '')
    .trim();
}

function buildUnifiedDoctorKeyResolver_(shifts) {
  const parent = new Map();
  const find = x => {
    if (!parent.has(x)) parent.set(x, x);
    let root = x;
    while (parent.get(root) !== root) root = parent.get(root);
    let curr = x;
    while (curr !== root) { const nxt = parent.get(curr); parent.set(curr, root); curr = nxt; }
    return root;
  };
  const union = (a, b) => {
    const ra = find(a), rb = find(b);
    if (ra !== rb) {
      if (ra.startsWith('ID:') && !rb.startsWith('ID:')) parent.set(rb, ra);
      else parent.set(ra, rb);
    }
  };

  (shifts || []).forEach(s => {
    const idToken = s.id ? `ID:${s.id}` : '';
    const cName = canonicalizeDoctorKanjiForMatch_(s.n || s.normName);
    const nameToken = cName ? `NAME:${cName}` : '';
    if (idToken && nameToken) union(idToken, nameToken);
    else if (idToken) find(idToken);
    else if (nameToken) find(nameToken);
  });

  return s => {
    const idToken = s.id ? `ID:${s.id}` : '';
    const cName = canonicalizeDoctorKanjiForMatch_(s.n || s.normName);
    const nameToken = cName ? `NAME:${cName}` : '';
    if (idToken && parent.has(idToken)) return find(idToken);
    if (nameToken && parent.has(nameToken)) return find(nameToken);
    return idToken || nameToken || `UNKNOWN_${s.normName}`;
  };
}

function summarizeApplications_(appShifts, allShiftsForKey) {
  const resolveKey = buildUnifiedDoctorKeyResolver_(allShiftsForKey || appShifts);
  const byArea = {}, byAreaUuSet = {};
  const ltKeys = ['0〜3日前', '4〜7日前', '8〜14日前', '15日以上前'];
  const byLeadTime = {}, byLeadTimeUuSet = {};
  ltKeys.forEach(k => { byLeadTime[k] = 0; byLeadTimeUuSet[k] = new Set(); });

  const totalUuSet = new Set(), directUuSet = new Set(), agencyUuSet = new Set();
  let directCount = 0, agencyCount = 0, pedCount = 0, intCount = 0, totalMin = 0;

  appShifts.forEach(s => {
    const docKey = resolveKey(s);
    totalUuSet.add(docKey);
    totalMin += s.workMin;
    if (s.route === '紹介会社') { agencyCount++; agencyUuSet.add(docKey); } else { directCount++; directUuSet.add(docKey); }
    if (s.dp === '内科') intCount++; else pedCount++;

    byArea[s.area] = (byArea[s.area] || 0) + 1;
    if (!byAreaUuSet[s.area]) byAreaUuSet[s.area] = new Set();
    byAreaUuSet[s.area].add(docKey);

    const appD = s.ad || s.cd;
    if (appD && s.d) {
      const diff = Math.max(0, Math.round((new Date(s.d).getTime() - new Date(appD).getTime()) / 86400000));
      const ltK = diff <= 3 ? '0〜3日前' : (diff <= 7 ? '4〜7日前' : (diff <= 14 ? '8〜14日前' : '15日以上前'));
      byLeadTime[ltK]++;
      byLeadTimeUuSet[ltK].add(docKey);
    }
  });

  const byAreaUu = {}, byLeadTimeUu = {};
  Object.keys(byAreaUuSet).forEach(k => { byAreaUu[k] = byAreaUuSet[k].size; });
  ltKeys.forEach(k => { byLeadTimeUu[k] = byLeadTimeUuSet[k].size; });

  return {
    totalCount: appShifts.length, totalUu: totalUuSet.size, totalHours: +(totalMin / 60).toFixed(1),
    directCount, directUu: directUuSet.size, agencyCount, agencyUu: agencyUuSet.size,
    pedCount, intCount, byArea, byAreaUu, byLeadTime, byLeadTimeUu
  };
}

function buildDoctorCancelClassifier_(allShifts, ctx) {
  const resolveKey = buildUnifiedDoctorKeyResolver_(allShifts || []);
  const docProfiles = new Map();

  (allShifts || []).forEach(s => {
    const k = resolveKey(s);
    if (!docProfiles.has(k)) docProfiles.set(k, { isFullTime: false, rules: [], hasRegularHistory: false, kekkinDates: new Set() });
    const p = docProfiles.get(k);
    if (s.isKekkin) { p.kekkinDates.add(s.d); return; }
    if (s.isYukyu) return;
    if (s.docType === '常勤') p.isFullTime = true;
    if (s.docType === '定期非常勤') p.hasRegularHistory = true;
    if (s.rm) {
      const rList = parseRegularContractRules_(s.rm);
      if (rList.length > 0) p.rules.push(...rList);
    }
  });

  return (workD, rawClinic, rawDocName, rawId, diffType, catHint, isAutoDiff) => {
    const normName = normalizeDoctorNameForAgent_(rawDocName);
    const k = resolveKey({ id: rawId, n: rawDocName, normName });
    const prof = docProfiles.get(k);
    const spDoc = ctx && ctx.specialDocs ? ((rawId && ctx.specialDocs.byId.get(rawId)) || ctx.specialDocs.byName.get(normName)) : null;

    // 0. 常勤時給マスタの在籍期間による厳密常勤判定
    const ftMaster = ctx && ctx.ftWages ? ctx.ftWages : null;
    const cleanId = normalizeLicenseKeyForMaster_(rawId);
    const ftRecs = ftMaster ? ((cleanId && ftMaster.byId.get(cleanId)) || ftMaster.byName.get(normName) || []) : [];
    const isActiveFt = ftRecs.some(r => workD >= r.hireDate && workD <= r.retireDate) || Boolean(prof && prof.isFullTime) || /常勤/.test(catHint || '');

    const srcMark = isAutoDiff ? '[変動検知]' : '';

    if (isActiveFt) {
      return { docCategory: '常勤', detailLabel: `常勤 (急遽欠勤)${srcMark}` };
    }

    const hasKekkinShift = /欠勤|定期/.test(diffType || '') || /定期/.test(catHint || '') || Boolean(prof && prof.kekkinDates.has(workD));
    const allRules = [...(prof ? prof.rules : []), ...(spDoc ? spDoc.rules : [])];
    const isRegularDoc = Boolean((prof && prof.hasRegularHistory) || allRules.length > 0 || /定期/.test(catHint || ''));

    if (hasKekkinShift && isRegularDoc) {
      const dow = new Date(workD).getDay();
      const cleanC = cleanClinicRawNameForLookup_(rawClinic);
      const matchesDay = allRules.length === 0 || allRules.some(r => r.dayOfWeek === dow && (!r.workplace || cleanC.includes(r.workplace) || r.workplace.includes(cleanC)));
      if (matchesDay || /欠勤/.test(diffType || '')) {
        return { docCategory: '定期非常勤', detailLabel: `定期非常勤 (契約日欠勤)${srcMark}` };
      }
    }
    if (/欠勤/.test(diffType || '')) {
      return { docCategory: '定期非常勤', detailLabel: `定期非常勤 (欠勤変更)${srcMark}` };
    }

    const shortType = /部分/.test(diffType || '') ? '時間短縮' : '取消';
    return { docCategory: 'スポット', detailLabel: `スポット (${shortType})${srcMark}` };
  };
}

/**
 * ★ハイブリッド集計：
 * 1) ベース＝caps側『シフトキャンセル履歴』(gid:1862797224)
 * 2) 差分補完＝履歴に無い「昨日いたが今日いない／勤務➔欠勤変更／部分短縮」を『シフト差分記録』からマージ
 * 3) あわせて「移動（玉突き）」件数・時間数も集計し、未充足が多い理由を構造可視化
 */
function summarizeCancellationsFromSheet_(ss, detectStartStr, detectEndStr, workStartStr, workEndStr, allShiftsOpt, ctxOpt) {
  const res = {
    totalCount: 0, totalUu: 0, totalLostHours: 0,
    urgentCount: 0, urgentHours: 0, // 7日以内の直前・緊急キャンセル
    autoDetectedCount: 0,           // 履歴シート未登録・差分自動検知件数
    moveCount: 0, moveHours: 0,     // 他拠点移動による玉突き枠
    byType: {},
    byDocCategory: { 'スポット': 0, '定期非常勤': 0, '常勤': 0 },
    byTiming: { '当日〜3日前': 0, '4〜7日前': 0, '8〜14日前': 0, '15日以上前': 0 },
    rows: [], details: []
  };

  const classifyCancelDoc = buildDoctorCancelClassifier_(allShiftsOpt || [], ctxOpt);
  const seenDayDocSet = new Set(); // `${workD}_${docTag}` で公式履歴と自動検知の二重計上を防止
  const docUuSet = new Set();

  // 週次の場合はレポート作成当日(今日)の緊急検知分も取りこぼさないよう上限を今日まで広げる
  const todayStr = Utilities.formatDate(new Date(), 'Asia/Tokyo', 'yyyy/MM/dd');
  const isWeeklyMode = Boolean(workStartStr && workEndStr && detectStartStr !== workStartStr);
  const effDetectEnd = (isWeeklyMode && todayStr > detectEndStr) ? todayStr : detectEndStr;

  const registerCancelEvent = (detectD, workD, rawClinic, rawDept, rawDoc, rawId, diffType, lostMin, catHint, isAutoDiff) => {
    const cLabel = formatAbsenceClinicLabel_(rawClinic, rawDept, ctxOpt);
    const docTag = canonicalizeDoctorKanjiForMatch_(rawDoc) || rawId;
    const matchKey = `${workD}_${docTag}`;
    if (seenDayDocSet.has(matchKey)) return;
    seenDayDocSet.add(matchKey);
    if (docTag) docUuSet.add(docTag);

    const daysBefore = Math.max(0, Math.round((new Date(workD).getTime() - new Date(detectD || workD).getTime()) / 86400000));
    const lostH = +(Math.max(30, lostMin) / 60).toFixed(1);
    const catInfo = classifyCancelDoc(workD, rawClinic, rawDoc, rawId, diffType, catHint, isAutoDiff);

    res.totalCount++;
    res.totalLostHours = +(res.totalLostHours + lostH).toFixed(1);
    if (isAutoDiff) res.autoDetectedCount++;
    if (daysBefore <= 7) {
      res.urgentCount++;
      res.urgentHours = +(res.urgentHours + lostH).toFixed(1);
    }
    res.byType[diffType] = (res.byType[diffType] || 0) + 1;
    res.byDocCategory[catInfo.docCategory] = (res.byDocCategory[catInfo.docCategory] || 0) + 1;

    if (daysBefore <= 3) res.byTiming['当日〜3日前']++;
    else if (daysBefore <= 7) res.byTiming['4〜7日前']++;
    else if (daysBefore <= 14) res.byTiming['8〜14日前']++;
    else res.byTiming['15日以上前']++;

    res.rows.push({
      workD, detectD, daysBefore,
      clinic: cLabel, docName: `${rawDoc}先生`,
      docCategory: catInfo.docCategory, detailLabel: catInfo.detailLabel,
      timing: `${daysBefore}日前`, lostStr: `-${lostH.toFixed(1)}h`,
      isUrgent: daysBefore <= 7
    });
    res.details.push(`${workD}【${cLabel}】${rawDoc}先生 [${catInfo.detailLabel} / ${daysBefore}日前 / -${lostH.toFixed(1)}h]`);
  };

  // Step 1: ベース台帳『シフトキャンセル履歴』（caps側 gid:1862797224）を最優先登録
  const histList = (ctxOpt && Array.isArray(ctxOpt.cancelHistory)) ? ctxOpt.cancelHistory : [];
  histList.forEach(h => {
    if (workStartStr && workEndStr) {
      if (h.workD < workStartStr || h.workD > workEndStr) return;
      if (isWeeklyMode && (h.detectD < detectStartStr || h.detectD > effDetectEnd)) return;
    } else if (h.workD < detectStartStr || h.workD > detectEndStr) {
      return;
    }
    registerCancelEvent(h.detectD, h.workD, h.clinic, h.dept, h.docName, h.id, '履歴申請', h.lostMin, `${h.catHint} ${h.reason}`, false);
  });

  // Step 2: 『シフト差分記録』（前日比で消えた人 ＆ 勤務➔欠勤変更された人）から履歴未登録分を自動補完
  const diffSh = ss.getSheetByName('シフト差分記録');
  if (diffSh && diffSh.getLastRow() >= 2) {
    const rawDiffs = diffSh.getRange(2, 1, diffSh.getLastRow() - 1, 11).getDisplayValues();
    // 欠勤イベントを先に処理できるようソート
    rawDiffs.sort((a, b) => (/欠勤/.test(b[8]) ? 1 : 0) - (/欠勤/.test(a[8]) ? 1 : 0));

    const seenMoveSet = new Set();
    rawDiffs.forEach(r => {
      const detectD = normalizeYmdForAgent_(r[0]), workD = normalizeYmdForAgent_(r[1]);
      const type = String(r[8] || '').trim();
      if (!workD) return;

      if (workStartStr && workEndStr) {
        if (workD < workStartStr || workD > workEndStr) return;
        if (isWeeklyMode && (detectD < detectStartStr || detectD > effDetectEnd)) return;
      } else if (workD < detectStartStr || workD > detectEndStr) {
        return;
      }

      if (type === '移動') {
        const mKey = `${workD}_${r[4]}_${r[6]}`;
        if (!seenMoveSet.has(mKey)) {
          seenMoveSet.add(mKey);
          res.moveCount++;
          res.moveHours = +(res.moveHours + (Number(r[9] || 180) / 60)).toFixed(1);
        }
        return;
      }
      if (!/キャンセル|欠勤/.test(type)) return;
      registerCancelEvent(detectD, workD, r[4], r[5], String(r[6] || '').trim(), String(r[7] || '').trim(), type, Number(r[9] || 180), '', true);
    });
  }

  // Step 3: 当月・向こう4週間の確定シフト上に直接『欠勤』枠があるが、履歴にも差分にも未登録の定期/常勤欠勤も最終捕捉
  if (Array.isArray(allShiftsOpt)) {
    const targetSt = workStartStr || detectStartStr, targetEd = workEndStr || detectEndStr;
    allShiftsOpt.forEach(s => {
      if (!s.isKekkin || s.d < targetSt || s.d > targetEd) return;
      if (isWeeklyMode) {
        // 週次の場合は作成日(cd)が観測窓内、または今週・来週の直近欠勤枠であれば緊急要因として捕捉
        const isRecentCreated = s.cd && s.cd >= detectStartStr && s.cd <= effDetectEnd;
        const daysToWork = Math.round((new Date(s.d).getTime() - new Date(todayStr).getTime()) / 86400000);
        if (!isRecentCreated && (daysToWork < 0 || daysToWork > 7)) return;
      }
      registerCancelEvent(s.cd || todayStr, s.d, '欠勤シフト', s.dp, s.n, s.id, '欠勤', s.workMin || 540, '', true);
    });
  }

  res.totalUu = docUuSet.size;
  // 緊急度順（残日数が少ない順 ➔ 勤務日順）に並べて直近の緊急キャンセルを最上部に表示
  res.rows.sort((a, b) => (a.daysBefore - b.daysBefore) || a.workD.localeCompare(b.workD));
  return res;
}

function detectNewAndReturnDoctors_(allShifts, startStr, endStr, thresholdDays, ledger, ctxOpt) {
  const resolveKey = buildUnifiedDoctorKeyResolver_(allShifts);
  const historyByDoc = new Map(), extraDatesByName = new Map();

  if (ctxOpt && Array.isArray(ctxOpt._allWorkedHistoryTracker)) {
    ctxOpt._allWorkedHistoryTracker.forEach(item => {
      const cn = canonicalizeDoctorKanjiForMatch_(item.rawName);
      if (cn) { if (!extraDatesByName.has(cn)) extraDatesByName.set(cn, []); extraDatesByName.get(cn).push(item.d); }
    });
  }

  allShifts.forEach(s => {
    if (s.isYukyu || s.isKekkin) return;
    const k = resolveKey(s);
    if (!historyByDoc.has(k)) historyByDoc.set(k, []);
    historyByDoc.get(k).push(s);
    const cn = canonicalizeDoctorKanjiForMatch_(s.n || s.normName);
    if (cn) { if (!extraDatesByName.has(cn)) extraDatesByName.set(cn, []); extraDatesByName.get(cn).push(s.d); }
  });

  const refYear = Number(endStr.slice(0, 4)), refMonth = Number(endStr.slice(5, 7));
  const fiscalYear = refMonth >= 4 ? refYear : refYear - 1;
  const fyStartStr = `${fiscalYear}/04/01`, monthStartStr = `${endStr.slice(0, 7)}/01`;
  const monthEndStr = Utilities.formatDate(new Date(refYear, refMonth, 0), 'Asia/Tokyo', 'yyyy/MM/dd');
  const fyCutoffStr = endStr > monthEndStr ? endStr : monthEndStr;

  const allEventsMap = new Map();

  for (const [docKey, list] of historyByDoc.entries()) {
    list.sort((a, b) => a.d.localeCompare(b.d));
    const cName = canonicalizeDoctorKanjiForMatch_(list[0].n || list[0].normName);
    const allDocDates = list.map(s => s.d);
    if (cName && extraDatesByName.has(cName)) extraDatesByName.get(cName).forEach(d => allDocDates.push(d));
    const uniqueSortedDates = Array.from(new Set(allDocDates)).sort();
    const anyId = list.map(x => x.id).find(Boolean) || '';
    const ledgerHits = (anyId && ledger.byId.get(anyId)) || ledger.byName.get(list[0].normName) || [];

    const firstShift = list[0];
    if (uniqueSortedDates[0] >= fyStartStr && firstShift.d === uniqueSortedDates[0] && firstShift.d <= fyCutoffStr) {
      const notesStr = `${firstShift.sc || ''} ${firstShift.rm || ''}`;
      const isReturnInLedger = ledgerHits.some(l => l.cat === '復帰' && Math.abs(new Date(l.firstDate || firstShift.d) - new Date(firstShift.d)) <= 30 * 86400000) || /お久しぶり|久しぶり/.test(notesStr);
      const isNewInLedger = ledgerHits.some(l => l.cat === '新規' && Math.abs(new Date(l.firstDate || firstShift.d) - new Date(firstShift.d)) <= 45 * 86400000) || /初勤務|ナイズ初|初回勤務/.test(notesStr);
      if (isReturnInLedger) allEventsMap.set(`${docKey}_RETURN`, { docKey, cat: 'RETURN', name: firstShift.n, date: firstShift.d, clinic: firstShift.canonicalClinic, route: firstShift.route, note: '1年超ぶり' });
      else if (isNewInLedger) allEventsMap.set(`${docKey}_NEW`, { docKey, cat: 'NEW', name: firstShift.n, date: firstShift.d, clinic: firstShift.canonicalClinic, route: firstShift.route, note: '' });
    }

    for (let i = 1; i < uniqueSortedDates.length; i++) {
      const curD = uniqueSortedDates[i], prevD = uniqueSortedDates[i - 1];
      if (curD < fyStartStr || curD > fyCutoffStr) continue;
      const gapDays = Math.round((new Date(curD).getTime() - new Date(prevD).getTime()) / 86400000);
      if (gapDays >= thresholdDays) {
        const hitShift = list.find(s => s.d === curD) || list[0];
        allEventsMap.set(`${docKey}_RETURN`, { docKey, cat: 'RETURN', name: hitShift.n, date: curD, clinic: hitShift.canonicalClinic, route: hitShift.route, note: `${gapDays}日ぶり` });
      }
    }
  }

  const mergeLedgerMap = mapObj => {
    for (const [, recList] of mapObj.entries()) {
      recList.forEach(rec => {
        if (!rec.firstDate || rec.firstDate < fyStartStr || rec.firstDate > fyCutoffStr) return;
        const docKey = resolveKey({ id: rec.id, n: rec.rawName || rec.normName, normName: rec.normName });
        const catKey = rec.cat === '復帰' ? 'RETURN' : 'NEW';
        if (allEventsMap.has(`${docKey}_${catKey}`)) return;
        const cName = canonicalizeDoctorKanjiForMatch_(rec.rawName || rec.normName);
        if (catKey === 'RETURN' && cName && extraDatesByName.has(cName)) {
          const prevs = extraDatesByName.get(cName).filter(d => d < rec.firstDate).sort();
          if (prevs.length > 0 && Math.round((new Date(rec.firstDate) - new Date(prevs[prevs.length - 1])) / 86400000) < thresholdDays) return;
        }
        const isDirect = String(rec.agency || '').includes('直接') || String(rec.src || '').includes('DS') || !rec.agency;
        allEventsMap.set(`${docKey}_${catKey}`, {
          docKey, cat: catKey, name: rec.rawName || rec.normName, date: rec.firstDate,
          clinic: cleanClinicRawNameForLookup_(rec.clinic || ''), route: isDirect ? '直接応募' : '紹介会社',
          note: catKey === 'RETURN' ? '1年超ぶり' : ''
        });
      });
    }
  };
  mergeLedgerMap(ledger.byId);
  mergeLedgerMap(ledger.byName);

  const allEvents = Array.from(allEventsMap.values());
  const countStats = (pSt, pEd) => {
    const sub = allEvents.filter(e => e.date >= pSt && e.date <= pEd);
    const nw = sub.filter(e => e.cat === 'NEW'), rt = sub.filter(e => e.cat === 'RETURN');
    return {
      newTotal: nw.length, newDir: nw.filter(e => e.route === '直接応募').length, newAgc: nw.filter(e => e.route === '紹介会社').length,
      retTotal: rt.length, retDir: rt.filter(e => e.route === '直接応募').length, retAgc: rt.filter(e => e.route === '紹介会社').length,
      allTotal: nw.length + rt.length,
      allDir: nw.filter(e => e.route === '直接応募').length + rt.filter(e => e.route === '直接応募').length,
      allAgc: nw.filter(e => e.route === '紹介会社').length + rt.filter(e => e.route === '紹介会社').length
    };
  };

  const inTarget = allEvents.filter(e => e.date >= startStr && e.date <= endStr);
  return {
    newDocs: inTarget.filter(e => e.cat === 'NEW'),
    returnDocs: inTarget.filter(e => e.cat === 'RETURN'),
    cumulative: {
      fiscalYearLabel: `${fiscalYear}年度 (4月〜)`, monthYm: endStr.slice(0, 7),
      periodStats: countStats(startStr, endStr), monthStats: countStats(monthStartStr, monthEndStr), fyStats: countStats(fyStartStr, fyCutoffStr)
    }
  };
}

function detectChurnSignDoctors_(allShifts, mEndStr, ctx) {
  const resolveKey = buildUnifiedDoctorKeyResolver_(allShifts);
  const churnMonths = Number(ctx.settings.get('CHURN_SIGN_MONTHS') || 2), minDays = Number(ctx.settings.get('CHURN_MIN_PAST_WORK_DAYS') || 2);
  const endObj = new Date(mEndStr);
  const cutoffStr = Utilities.formatDate(new Date(endObj.getFullYear(), endObj.getMonth() - churnMonths + 1, 0), 'Asia/Tokyo', 'yyyy/MM/dd');
  const lookbackStartStr = Utilities.formatDate(new Date(endObj.getFullYear(), endObj.getMonth() - churnMonths - 5, 1), 'Asia/Tokyo', 'yyyy/MM/dd');

  const byDoc = new Map();
  allShifts.forEach(s => {
    if (s.isYukyu || s.isKekkin || s.docType === '常勤') return;
    const k = resolveKey(s);
    if (!byDoc.has(k)) byDoc.set(k, { name: s.n, dates: new Set(), futureDates: 0, clinics: new Set() });
    const entry = byDoc.get(k);
    if (s.d <= mEndStr) { entry.dates.add(s.d); entry.clinics.add(s.canonicalClinic); } else entry.futureDates++;
  });

  const list = [];
  for (const [, info] of byDoc.entries()) {
    if (info.futureDates > 0) continue;
    const sorted = Array.from(info.dates).sort(), lastDate = sorted[sorted.length - 1];
    if (!lastDate || lastDate > cutoffStr || lastDate < lookbackStartStr) continue;
    const activeCount = sorted.filter(d => d >= lookbackStartStr && d <= cutoffStr).length;
    if (activeCount >= minDays) list.push({ name: info.name, lastDate, activeDays: activeCount, clinics: Array.from(info.clinics).slice(0, 3).join('・') });
  }
  return list.sort((a, b) => b.activeDays - a.activeDays).slice(0, 15);
}

function detectFrequencyChangeDoctors_(allShifts, mStart, mEnd, prevStart, prevEnd, lyStart, lyEnd, ctx) {
  const resolveKey = buildUnifiedDoctorKeyResolver_(allShifts);
  const diffTh = Number(ctx.settings.get('FREQ_DIFF_THRESHOLD_DAYS') || 3), topLimit = Number(ctx.settings.get('FREQ_TOP_LIMIT') || 5);
  const byDoc = new Map();

  allShifts.forEach(s => {
    if (s.isYukyu || s.isKekkin || s.docType === '常勤') return;
    const k = resolveKey(s);
    if (!byDoc.has(k)) byDoc.set(k, { name: s.n, cur: new Set(), prev: new Set(), ly: new Set() });
    const e = byDoc.get(k);
    if (s.d >= mStart && s.d <= mEnd) e.cur.add(s.d);
    else if (s.d >= prevStart && s.d <= prevEnd) e.prev.add(s.d);
    else if (s.d >= lyStart && s.d <= lyEnd) e.ly.add(s.d);
  });

  const inc = [], dec = [];
  for (const [, e] of byDoc.entries()) {
    const c = e.cur.size, p = e.prev.size, l = e.ly.size, diffPrev = c - p;
    if (diffPrev >= diffTh) inc.push({ name: e.name, cur: c, prev: p, ly: l, diff: diffPrev });
    else if (diffPrev <= -diffTh && p > 0) dec.push({ name: e.name, cur: c, prev: p, ly: l, diff: diffPrev });
  }
  inc.sort((a, b) => b.diff - a.diff);
  dec.sort((a, b) => a.diff - b.diff);
  return { increased: inc.slice(0, topLimit), decreased: dec.slice(0, topLimit) };
}