/**
 * ============================================================================
 * 03_2B1_医師動向_リテンション.gs
 * - 新顔医師（新規初勤務・1年超ぶり復帰）の検出および当月・本年度累計の集計
 * - 離脱の兆し・勤務頻度変動（増減Top5）の検出
 *   （※スポット・定期非常勤から常勤・院長へ転換した医師を離脱・減少から100%除外するガード搭載）
 * ============================================================================
 */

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

/**
 * 離脱の兆し医師の検出（スポット・定期非常勤 ➔ 常勤・院長へ転換した医師を完全除外）
 */
function detectChurnSignDoctors_(allShifts, mEndStr, ctx) {
  const resolveKey = buildUnifiedDoctorKeyResolver_(allShifts);
  const churnMonths = Number(ctx.settings.get('CHURN_SIGN_MONTHS') || 2);
  const minDays = Number(ctx.settings.get('CHURN_MIN_PAST_WORK_DAYS') || 2);
  const endObj = new Date(mEndStr);
  const cutoffStr = Utilities.formatDate(new Date(endObj.getFullYear(), endObj.getMonth() - churnMonths + 1, 0), 'Asia/Tokyo', 'yyyy/MM/dd');
  const lookbackStartStr = Utilities.formatDate(new Date(endObj.getFullYear(), endObj.getMonth() - churnMonths - 5, 1), 'Asia/Tokyo', 'yyyy/MM/dd');

  const ftMaster = (ctx && ctx.ftWages) ? ctx.ftWages : { byId: new Map(), byName: new Map() };
  const byDoc = new Map();

  allShifts.forEach(s => {
    if (s.isYukyu || s.isKekkin) return;
    const k = resolveKey(s);
    if (!byDoc.has(k)) {
      byDoc.set(k, {
        name: s.n, normName: s.normName, id: s.id || '',
        partDates: new Set(), futureAnyWorkDates: 0, latestFtDate: '', clinics: new Set()
      });
    }
    const entry = byDoc.get(k);
    if (!entry.id && s.id) entry.id = s.id;

    // 翌月以降に常勤・非常勤問わず1日でもシフトがあれば離脱ではない
    if (s.d > mEndStr) {
      entry.futureAnyWorkDates++;
      return;
    }

    if (s.docType === '常勤') {
      if (s.d > entry.latestFtDate) entry.latestFtDate = s.d;
    } else {
      entry.partDates.add(s.d);
      entry.clinics.add(s.canonicalClinic);
    }
  });

  const list = [];
  for (const [, info] of byDoc.entries()) {
    if (info.futureAnyWorkDates > 0) continue;

    // 1. 『常勤時給』マスタ上で mEndStr 時点に在籍中（常勤・院長転換済）なら除外
    const cleanId = normalizeLicenseKeyForMaster_(info.id);
    const ftRecs = (cleanId && ftMaster.byId.get(cleanId)) || (info.normName ? ftMaster.byName.get(info.normName) : null) || [];
    if (ftRecs.some(r => mEndStr >= r.hireDate && mEndStr <= r.retireDate)) continue;

    const sorted = Array.from(info.partDates).sort();
    const lastPartDate = sorted[sorted.length - 1];
    if (!lastPartDate || lastPartDate > cutoffStr || lastPartDate < lookbackStartStr) continue;

    // 2. 最終の非常勤勤務以降に常勤シフト実績がある場合（スポット➔常勤転換）も除外
    if (info.latestFtDate && info.latestFtDate >= lastPartDate) continue;

    const activeCount = sorted.filter(d => d >= lookbackStartStr && d <= cutoffStr).length;
    if (activeCount >= minDays) {
      list.push({
        name: info.name,
        lastDate: lastPartDate,
        activeDays: activeCount,
        clinics: Array.from(info.clinics).slice(0, 3).join('・')
      });
    }
  }
  return list.sort((a, b) => b.activeDays - a.activeDays).slice(0, 15);
}

/**
 * 勤務頻度変動医師（増加Top / 減少Top）の検出（直近で常勤転換・在籍中の医師を除外）
 */
function detectFrequencyChangeDoctors_(allShifts, mStart, mEnd, prevStart, prevEnd, lyStart, lyEnd, ctx) {
  const resolveKey = buildUnifiedDoctorKeyResolver_(allShifts);
  const diffTh = Number(ctx.settings.get('FREQ_DIFF_THRESHOLD_DAYS') || 3);
  const topLimit = Number(ctx.settings.get('FREQ_TOP_LIMIT') || 5);
  const ftMaster = (ctx && ctx.ftWages) ? ctx.ftWages : { byId: new Map(), byName: new Map() };
  const byDoc = new Map();

  allShifts.forEach(s => {
    if (s.isYukyu || s.isKekkin) return;
    const k = resolveKey(s);
    if (!byDoc.has(k)) {
      byDoc.set(k, {
        name: s.n, normName: s.normName, id: s.id || '',
        cur: new Set(), prev: new Set(), ly: new Set(), hasCurOrPrevFt: false
      });
    }
    const e = byDoc.get(k);
    if (!e.id && s.id) e.id = s.id;

    if (s.docType === '常勤') {
      if (s.d >= prevStart && s.d <= mEnd) e.hasCurOrPrevFt = true;
      return;
    }

    if (s.d >= mStart && s.d <= mEnd) e.cur.add(s.d);
    else if (s.d >= prevStart && s.d <= prevEnd) e.prev.add(s.d);
    else if (s.d >= lyStart && s.d <= lyEnd) e.ly.add(s.d);
  });

  const inc = [], dec = [];
  for (const [, e] of byDoc.entries()) {
    if (e.hasCurOrPrevFt) continue;
    const cleanId = normalizeLicenseKeyForMaster_(e.id);
    const ftRecs = (cleanId && ftMaster.byId.get(cleanId)) || (e.normName ? ftMaster.byName.get(e.normName) : null) || [];
    if (ftRecs.some(r => mEnd >= r.hireDate && mStart <= r.retireDate)) continue;

    const c = e.cur.size, p = e.prev.size, l = e.ly.size, diffPrev = c - p;
    if (diffPrev >= diffTh) inc.push({ name: e.name, cur: c, prev: p, ly: l, diff: diffPrev });
    else if (diffPrev <= -diffTh && p > 0) dec.push({ name: e.name, cur: c, prev: p, ly: l, diff: diffPrev });
  }
  inc.sort((a, b) => b.diff - a.diff);
  dec.sort((a, b) => a.diff - b.diff);
  return { increased: inc.slice(0, topLimit), decreased: dec.slice(0, topLimit) };
}