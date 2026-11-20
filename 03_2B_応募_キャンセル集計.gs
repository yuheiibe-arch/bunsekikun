/**
 * ============================================================================
 * 03_2B_応募_キャンセル集計.gs
 * - 医師名寄せキー解決（医籍番号×漢字氏名 Union-Find）
 * - スポット応募集計・キャンセル履歴＋日次シフト変動の統合集計
 * ※新顔医師・リテンション（離脱兆候・頻度変動）は 03_2B1_医師動向_リテンション.gs へ分離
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

    const ftMaster = ctx && ctx.ftWages ? ctx.ftWages : null;
    const cleanId = normalizeLicenseKeyForMaster_(rawId);
    const ftRecs = ftMaster ? ((cleanId && ftMaster.byId.get(cleanId)) || ftMaster.byName.get(normName) || []) : [];
    // 常勤判定も workD 時点の在籍期間を優先し、過去の非常勤キャンセルが常勤化後に常勤扱いされるのを防止
    const isActiveFt = ftRecs.length > 0
      ? ftRecs.some(r => workD >= r.hireDate && workD <= r.retireDate)
      : (Boolean(prof && prof.isFullTime && !prof.hasRegularHistory) || /常勤/.test(catHint || ''));

    const srcMark = isAutoDiff ? ' [変動検知]' : '';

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

function summarizeCancellationsFromSheet_(ss, detectStartStr, detectEndStr, workStartStr, workEndStr, allShiftsOpt, ctxOpt) {
  const res = {
    totalCount: 0, totalUu: 0, totalLostHours: 0,
    urgentCount: 0, urgentHours: 0,
    autoDetectedCount: 0,
    moveCount: 0, moveHours: 0,
    byType: {},
    byDocCategory: { 'スポット': 0, '定期非常勤': 0, '常勤': 0 },
    byTiming: { '当日〜3日前': 0, '4〜7日前': 0, '8〜14日前': 0, '15日以上前': 0 },
    rows: [], details: []
  };

  const classifyCancelDoc = buildDoctorCancelClassifier_(allShiftsOpt || [], ctxOpt);
  const seenDayDocSet = new Set();
  const docUuSet = new Set();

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

  // Step 1: ベース台帳『シフトキャンセル履歴』を最優先採用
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

  // Step 2: 『シフト差分記録』から履歴未登録の前日比キャンセル・欠勤変更を補完（逆比較の異常バッチは自動除外）
  const diffSh = ss.getSheetByName('シフト差分記録');
  if (diffSh && diffSh.getLastRow() >= 2) {
    const rawDiffs = diffSh.getRange(2, 1, diffSh.getLastRow() - 1, 12).getDisplayValues();
    const batchCountByDetect = new Map();
    rawDiffs.forEach(r => {
      const dd = normalizeYmdForAgent_(r[0]);
      if (dd && !String(r[11] || '').startsWith('MIJYUSOKU_') && /キャンセル|欠勤/.test(String(r[8]))) {
        batchCountByDetect.set(dd, (batchCountByDetect.get(dd) || 0) + 1);
      }
    });

    rawDiffs.sort((a, b) => (/欠勤/.test(b[8]) ? 1 : 0) - (/欠勤/.test(a[8]) ? 1 : 0));

    const seenMoveSet = new Set();
    rawDiffs.forEach(r => {
      const detectD = normalizeYmdForAgent_(r[0]), workD = normalizeYmdForAgent_(r[1]);
      const type = String(r[8] || '').trim(), uKey = String(r[11] || '');
      if (!workD) return;
      if (!uKey.startsWith('MIJYUSOKU_') && (batchCountByDetect.get(detectD) || 0) >= 30) return;

      if (workStartStr && workEndStr) {
        if (workD < workStartStr || workD > workEndStr) return;
        if (isWeeklyMode && (detectD < detectStartStr || detectD > effDetectEnd)) return;
      } else if (workD < detectStartStr || workD > detectEndStr) {
        return;
      }

      const rawDoc = String(r[6] || '').trim();
      const cMatch = cleanClinicRawNameForLookup_(r[4]);
      const docMatch = canonicalizeDoctorKanjiForMatch_(rawDoc);
      if (Array.isArray(allShiftsOpt) && !/部分/.test(type)) {
        const stillWorking = allShiftsOpt.some(s =>
          s.d === workD && !s.isYukyu && !s.isKekkin &&
          canonicalizeDoctorKanjiForMatch_(s.n) === docMatch &&
          s.canonicalClinic === cMatch
        );
        if (stillWorking) return;
      }

      if (type === '移動') {
        const mKey = `${workD}_${r[4]}_${rawDoc}`;
        if (!seenMoveSet.has(mKey)) {
          seenMoveSet.add(mKey);
          const mLost = Number(r[9] || 0) > 0 ? Number(r[9]) : 180;
          res.moveCount++;
          res.moveHours = +(res.moveHours + mLost / 60).toFixed(1);
        }
        return;
      }
      if (!/キャンセル|欠勤/.test(type)) return;
      registerCancelEvent(detectD, workD, r[4], r[5], rawDoc, String(r[7] || '').trim(), type, Number(r[9] || 180), '', true);
    });
  }

  res.totalUu = docUuSet.size;
  res.rows.sort((a, b) => (a.daysBefore - b.daysBefore) || a.workD.localeCompare(b.workD));
  return res;
}