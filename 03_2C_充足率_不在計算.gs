/**
 * ============================================================================
 * 03_2C_充足率_不在計算.gs
 * - 年末年始(12/31〜1/3: 10:00-19:00営業)の必要時間スロット共通化と休館日除外に対応
 * ============================================================================
 */

/**
 * 指定日・拠点の小児科1診必要時間帯スロット（分単位）を返す共通関数
 * - 通常日: 09:00-13:00 (540-780) + 15:00-21:00 (900-1260 ※北葛西のみ20:00=1200)
 * - 年末年始(12/31〜1/3): 10:00-13:00 (600-780) + 15:00-19:00 (900-1140)
 *   ※『設定』シートで NEW_YEAR_NO_LUNCH_BREAK = TRUE の場合は 10:00-19:00 通し(600-1140)
 */
function getClinicRequiredTimeSlotsForDate_(dStr, clinicName, ctxOpt) {
  const mmdd = String(dStr || '').slice(5, 10);
  const isNewYearSpecial = (mmdd === '12/31' || mmdd === '01/01' || mmdd === '01/02' || mmdd === '01/03');
  if (isNewYearSpecial) {
    const noLunchBreak = ctxOpt && ctxOpt.settings && String(ctxOpt.settings.get('NEW_YEAR_NO_LUNCH_BREAK') || '').toUpperCase() === 'TRUE';
    return {
      isSpecial: true,
      closeMin: 1140,
      slots: noLunchBreak ? [[600, 1140]] : [[600, 780], [900, 1140]]
    };
  }
  const closeMin = String(clinicName || '').includes('北葛西') ? 1200 : 1260;
  return {
    isSpecial: false,
    closeMin,
    slots: [[540, 780], [900, closeMin]]
  };
}

function formatAbsenceClinicLabel_(clinicRaw, deptRaw, ctx) {
  const isInt = String(deptRaw || '').includes('内科') || String(clinicRaw || '').includes('内科');
  let base = String(clinicRaw || '')
    .replace(/[（(]\s*(小児科|内科)\s*[）)]/g, '')
    .replace(/(小児科|内科)$/g, '')
    .replace(/^セブンパーク/, '')
    .trim();
  if (base === '千葉NT') base = '千葉ニュータウン中央';

  if (ctx && ctx.clinics) {
    if (ctx.clinics.byName.has(base)) base = ctx.clinics.byName.get(base).name;
    else {
      const normTarget = base.replace(/ヶ/g, 'ケ');
      for (const [k, info] of ctx.clinics.byName.entries()) {
        if (k.replace(/ヶ/g, 'ケ') === normTarget) { base = info.name; break; }
      }
    }
  }
  return isInt ? `${base}(内科)` : base;
}

function resolveAreaForAbsenceLabel_(cLabel, ctx) {
  if (cLabel.includes('内科')) return '内科';
  const base = cLabel.replace(/[（(].*?[）)]/g, '').trim();
  if (ctx && ctx.clinics && ctx.clinics.byName.has(base)) return ctx.clinics.byName.get(base).area || '東京';
  return 'その他';
}

function loadDailyFulfillmentMapFromSheet_(ss) {
  const map = new Map();
  const sh = ss.getSheetByName('日別充足記録');
  if (!sh || sh.getLastRow() < 2) return map;
  sh.getRange(2, 1, sh.getLastRow() - 1, 17).getDisplayValues().forEach(r => {
    const d = normalizeYmdForAgent_(r[0]);
    if (!d) return;
    let absences = [];
    try { absences = JSON.parse(r[15] || '[]'); } catch (e) {}
    map.set(d, {
      date: d, dow: r[1],
      pedReqMin: Number(r[2] || 0), pedGapMin: Number(r[3] || 0),
      intReqMin: Number(r[5] || 0), intGapMin: Number(r[6] || 0),
      filled2ndMin: Number(r[8] || 0), req2ndMin: Number(r[9] || 0),
      cooReqMin: Number(r[11] || 0), cooFilledMin: Number(r[12] || 0), cooFMin: Number(r[13] || 0),
      absences, isBqEstimated: false
    });
  });
  return map;
}

function buildUniqueDoctorMinuteCoverage_(docShiftEntries) {
  const byDoc = new Map();
  (docShiftEntries || []).forEach(e => {
    if (!byDoc.has(e.docKey)) byDoc.set(e.docKey, []);
    byDoc.get(e.docKey).push(e.ivStr);
  });

  const covCount = new Array(1440).fill(0);
  for (const [, ivList] of byDoc.entries()) {
    const docCov = new Array(1440).fill(false);
    ivList.forEach(ivStr => {
      String(ivStr).split('/').forEach(part => {
        const m = part.trim().match(/^(\d{1,2}):(\d{2})-(\d{1,2}):(\d{2})$/);
        if (m) {
          for (let min = Math.max(0, Number(m[1]) * 60 + Number(m[2])); min < Math.min(1440, Number(m[3]) * 60 + Number(m[4])); min++) docCov[min] = true;
        }
      });
    });
    for (let min = 0; min < 1440; min++) { if (docCov[min]) covCount[min]++; }
  }
  return covCount;
}

function calcExactCooMetricsByDateFromList_(ss, allShifts, ctx, startStr, endStr) {
  const res = new Map();
  const sh = ss.getSheetByName('COO2診要望リスト');
  if (!sh || sh.getLastRow() < 2) return res;

  const reqByDateClinic = new Map();
  sh.getRange(2, 1, sh.getLastRow() - 1, 8).getDisplayValues().forEach(r => {
    const d = normalizeYmdForAgent_(r[1]);
    if (!d || d < startStr || d > endStr) return;
    const cLabel = formatAbsenceClinicLabel_(r[2], r[3], ctx);
    const mSt = String(r[4] || '').trim().match(/^(\d{1,2}):(\d{2})$/), mEt = String(r[5] || '').trim().match(/^(\d{1,2}):(\d{2})$/);
    if (!mSt || !mEt) return;
    const sMin = Number(mSt[1]) * 60 + Number(mSt[2]), eMin = Number(mEt[1]) * 60 + Number(mEt[2]);
    const reqMin = Math.round((Number(r[6]) || ((eMin - sMin) / 60)) * 60);
    if (reqMin <= 0 || eMin <= sMin) return;

    const key = `${d}_${cLabel}`;
    if (!reqByDateClinic.has(key)) reqByDateClinic.set(key, []);
    reqByDateClinic.get(key).push({ d, sMin, eMin, reqMin, isF: String(r[7] || '').toLowerCase().includes('f') });
  });
  if (reqByDateClinic.size === 0) return res;

  const resolveKey = buildUnifiedDoctorKeyResolver_(allShifts);
  const shiftsByDateClinic = new Map();
  allShifts.forEach(s => {
    if (s.d < startStr || s.d > endStr || s.isYukyu || s.isKekkin || s.workMin <= 0) return;
    const cLabel = formatAbsenceClinicLabel_(s.canonicalClinic, s.dp, ctx);
    const key = `${s.d}_${cLabel}`;
    if (!reqByDateClinic.has(key)) return;
    if (!shiftsByDateClinic.has(key)) shiftsByDateClinic.set(key, []);
    shiftsByDateClinic.get(key).push({ docKey: resolveKey(s), ivStr: s.iv || s.t || '' });
  });

  for (const [key, reqSlots] of reqByDateClinic.entries()) {
    const covCount = buildUniqueDoctorMinuteCoverage_(shiftsByDateClinic.get(key));
    const extraCap = covCount.map(c => Math.max(0, c - 1));
    const dStr = reqSlots[0].d;
    if (!res.has(dStr)) res.set(dStr, { reqMin: 0, filledMin: 0, fMin: 0 });
    const dayEntry = res.get(dStr);

    reqSlots.sort((a, b) => (b.isF ? 1 : 0) - (a.isF ? 1 : 0));
    reqSlots.forEach(slot => {
      dayEntry.reqMin += slot.reqMin;
      if (slot.isF) {
        dayEntry.fMin += slot.reqMin;
        dayEntry.filledMin += slot.reqMin;
        for (let min = slot.sMin; min < slot.eMin; min++) { if (extraCap[min] > 0) extraCap[min]--; }
      } else {
        let overlap = 0;
        for (let min = slot.sMin; min < slot.eMin; min++) {
          if (extraCap[min] > 0) { extraCap[min]--; overlap++; }
        }
        dayEntry.filledMin += Math.min(slot.reqMin, overlap);
      }
    });
  }
  return res;
}

function enrichDailyFulfillmentWithBqFallback_(dailyMap, allShifts, ctx, startStr, endStr) {
  const exactCooMap = calcExactCooMetricsByDateFromList_(ctx.ss, allShifts, ctx, startStr, endStr);
  for (const [dStr, coo] of exactCooMap.entries()) {
    if (dailyMap.has(dStr)) {
      const ex = dailyMap.get(dStr);
      ex.cooReqMin = coo.reqMin;
      ex.cooFilledMin = coo.filledMin;
      ex.cooFMin = coo.fMin;
    }
  }

  const openPedClinics = [];
  const seenClinicNames = new Set();
  for (const [key, info] of ctx.clinics.byName.entries()) {
    if (key === '千葉NT' || (info.dept && info.dept !== '小児科')) continue;
    if (seenClinicNames.has(info.name)) continue;
    seenClinicNames.add(info.name);
    openPedClinics.push(info);
  }
  if (openPedClinics.length === 0) return;

  const closedSet = ctx._closedClinicDateSet || new Set();
  const resolveKey = buildUnifiedDoctorKeyResolver_(allShifts);
  const shiftsByDateClinic = new Map();
  const shiftCountByDate = new Map();
  const activeClinicsInRange = new Set();
  const todayYmd = Utilities.formatDate(new Date(), 'Asia/Tokyo', 'yyyy/MM/dd');

  allShifts.forEach(s => {
    if (s.d < startStr || s.d > endStr || s.isYukyu || s.isKekkin || s.dp !== '小児科') return;
    shiftCountByDate.set(s.d, (shiftCountByDate.get(s.d) || 0) + 1);
    activeClinicsInRange.add(s.canonicalClinic);
    const k = `${s.d}_${s.canonicalClinic}`;
    if (!shiftsByDateClinic.has(k)) shiftsByDateClinic.set(k, []);
    shiftsByDateClinic.get(k).push({ docKey: resolveKey(s), ivStr: s.iv || s.t || '' });
  });

  const weekdays = ['日', '月', '火', '水', '木', '金', '土'];
  for (let d = new Date(startStr); d <= new Date(endStr); d.setDate(d.getDate() + 1)) {
    const dStr = Utilities.formatDate(d, 'Asia/Tokyo', 'yyyy/MM/dd');
    const existing = dailyMap.get(dStr);
    if (existing && existing.pedReqMin > 0) continue;

    const dayShiftCnt = shiftCountByDate.get(dStr) || 0;
    if (dayShiftCnt === 0 || (dStr < todayYmd && dayShiftCnt < 25)) continue;

    let pedReqMin = 0, pedGapMin = 0, twoDocMin = 0;
    const estAbsences = existing && Array.isArray(existing.absences) ? [...existing.absences] : [];

    openPedClinics.forEach(cInfo => {
      if (cInfo.openDate && cInfo.openDate > dStr) return;
      if (dStr < todayYmd && !activeClinicsInRange.has(cInfo.name)) return;
      // シフト上で休館・休診と明記されている拠点は必要時間・不在時間の両方から除外
      if (closedSet.has(`${dStr}_${cInfo.name}`)) return;

      const slotCfg = getClinicRequiredTimeSlotsForDate_(dStr, cInfo.name, ctx);
      const dayEntries = shiftsByDateClinic.get(`${dStr}_${cInfo.name}`) || [];

      // 年末年始で10:00-19:00通し記載だが13:00-15:00が自動分割されたケース等もスロットに合わせて正確に判定
      const covCount = buildUniqueDoctorMinuteCoverage_(dayEntries);

      let cGap = 0;
      slotCfg.slots.forEach(([sMin, eMin]) => {
        pedReqMin += (eMin - sMin);
        for (let min = sMin; min < eMin; min++) {
          if (covCount[min] === 0) cGap++;
          else if (covCount[min] >= 2) twoDocMin += (covCount[min] - 1);
        }
      });
      if (cGap > 0) {
        pedGapMin += cGap;
        estAbsences.push({ clinic: cInfo.name, dept: '小児科', gapMin: cGap });
      }
    });

    const cHit = exactCooMap.get(dStr);
    dailyMap.set(dStr, {
      date: dStr, dow: weekdays[d.getDay()],
      pedReqMin, pedGapMin,
      intReqMin: existing ? existing.intReqMin : 1140,
      intGapMin: existing ? existing.intGapMin : 0,
      filled2ndMin: existing && existing.filled2ndMin > 0 ? existing.filled2ndMin : twoDocMin,
      req2ndMin: existing ? existing.req2ndMin : 0,
      cooReqMin: cHit ? cHit.reqMin : (existing ? existing.cooReqMin : 0),
      cooFilledMin: cHit ? cHit.filledMin : (existing ? existing.cooFilledMin : 0),
      cooFMin: cHit ? cHit.fMin : (existing ? existing.cooFMin : 0),
      absences: estAbsences,
      isBqEstimated: true
    });
  }
}

function summarizeFulfillmentForPeriod_(dailyMap, startStr, endStr, label, ctx, allShifts) {
  let pedReq = 0, pedGap = 0, intReq = 0, intGap = 0;
  let f2nd = 0, r2nd = 0, cooReq = 0, cooFil = 0, cooF = 0, days = 0, bqEstDays = 0;
  let absSlotCount = 0, pedAbsSlotCount = 0;
  const absByClinic = new Map(), pedClinicSet = new Set();
  const periodSlotMin = { am: 0, pm: 0, nt: 0 };

  const shiftsIdx = buildShiftIntervalsIndexForRange_(allShifts || [], startStr, endStr, ctx);
  const todayYmd = Utilities.formatDate(new Date(), 'Asia/Tokyo', 'yyyy/MM/dd');

  for (const [d, m] of dailyMap.entries()) {
    if (d < startStr || d > endStr) continue;
    days++;
    if (m.isBqEstimated) bqEstDays++;
    pedReq += m.pedReqMin; pedGap += m.pedGapMin;
    intReq += m.intReqMin; intGap += m.intGapMin;
    f2nd += m.filled2ndMin; r2nd += m.req2ndMin;
    cooReq += m.cooReqMin; cooFil += m.cooFilledMin; cooF += m.cooFMin;

    let hasIntInJson = false;
    (m.absences || []).forEach(a => {
      const gMin = Number(a.gapMin) || 0;
      if (gMin <= 0) return;
      const cLabel = formatAbsenceClinicLabel_(a.clinic, a.dept, ctx);
      const isInt = cLabel.includes('内科');
      if (isInt) hasIntInJson = true;
      else { pedAbsSlotCount++; pedClinicSet.add(cLabel); }

      absSlotCount++;
      if (!absByClinic.has(cLabel)) {
        absByClinic.set(cLabel, { min: 0, slots: 0, amMin: 0, pmMin: 0, ntMin: 0, allFullDayOnly: true, area: resolveAreaForAbsenceLabel_(cLabel, ctx) });
      }
      const entry = absByClinic.get(cLabel);
      entry.min += gMin;
      entry.slots++;

      if (!isInt) {
        const sb = calcClinicDaySlotBreakdown_(d, cLabel, gMin, shiftsIdx.get(`${d}_${cLabel}`) || [], ctx);
        entry.amMin += sb.amMin;
        entry.pmMin += sb.pmMin;
        entry.ntMin += sb.ntMin;
        if (!sb.isFullDayGap) entry.allFullDayOnly = false;
        periodSlotMin.am += sb.amMin;
        periodSlotMin.pm += sb.pmMin;
        periodSlotMin.nt += sb.ntMin;
      }
    });

    if (!hasIntInJson && m.intGapMin > 0) {
      absSlotCount++;
      const cLabel = '北葛西・亀有(内科)';
      if (!absByClinic.has(cLabel)) absByClinic.set(cLabel, { min: 0, slots: 0, amMin: 0, pmMin: 0, ntMin: 0, allFullDayOnly: false, area: '内科' });
      absByClinic.get(cLabel).min += m.intGapMin;
      absByClinic.get(cLabel).slots++;
    }
  }

  const pedRate = pedReq > 0 ? +(((pedReq - pedGap) / pedReq) * 100).toFixed(1) : null;
  const intRate = intReq > 0 ? +(((intReq - intGap) / intReq) * 100).toFixed(1) : null;
  const hasReal2ndOpen = (r2nd > 0) || (endStr >= todayYmd && f2nd > 0);
  const rate2nd = hasReal2ndOpen ? Math.round((f2nd / (f2nd + r2nd)) * 100) : null;
  const cooRate = cooReq > 0 ? Math.round((cooFil / cooReq) * 100) : null;

  const clinicMapObj = {};
  const sortedEntries = Array.from(absByClinic.entries()).sort((a, b) => b[1].min - a[1].min);
  sortedEntries.forEach(([k, v]) => {
    clinicMapObj[k] = {
      hours: +(v.min / 60).toFixed(1),
      slots: v.slots,
      area: v.area,
      amHours: +(v.amMin / 60).toFixed(1),
      pmHours: +(v.pmMin / 60).toFixed(1),
      ntHours: +(v.ntMin / 60).toFixed(1),
      slotLabel: formatExactCellSlotLabel_(v.amMin, v.pmMin, v.ntMin, v.allFullDayOnly, v.slots)
    };
  });

  return {
    label, startStr, endStr, days, bqEstDays, hasPedData: pedReq > 0,
    pedRate, pedReqHours: Math.round(pedReq / 60), pedGapHours: +(pedGap / 60).toFixed(1),
    pedAbsSlotCount, pedAbsClinicCount: pedClinicSet.size,
    pedSlotHours: { am: +(periodSlotMin.am / 60).toFixed(1), pm: +(periodSlotMin.pm / 60).toFixed(1), nt: +(periodSlotMin.nt / 60).toFixed(1) },
    intRate, intReqHours: Math.round(intReq / 60), intGapHours: +(intGap / 60).toFixed(1),
    req1stTotalHours: Math.round((pedReq + intReq) / 60),
    totalGapHours: +((pedGap + intGap) / 60).toFixed(1),
    absSlotCount, absClinicCount: absByClinic.size,
    filled2ndHours: +(f2nd / 60).toFixed(1),
    rate2nd, cooRate,
    cooReqHours: +(cooReq / 60).toFixed(1), cooFilledHours: +(cooFil / 60).toFixed(1), cooFHours: +(cooF / 60).toFixed(1),
    clinicMapObj,
    areaAbsenceLines: buildAreaGroupedAbsenceLines_(sortedEntries)
  };
}

function summarizeFulfillmentByDayOfWeek_(dailyMap, startStr, endStr) {
  const todayYmd = Utilities.formatDate(new Date(), 'Asia/Tokyo', 'yyyy/MM/dd');
  let totalR2nd = 0;
  for (const [d, m] of dailyMap.entries()) {
    if (d >= startStr && d <= endStr) totalR2nd += (m.req2ndMin || 0);
  }
  const hasReal2ndOpen = (totalR2nd > 0) || (endStr >= todayYmd);

  return ['月', '火', '水', '木', '金', '土', '日'].map(dow => {
    let pedReq = 0, pedGap = 0, f2nd = 0, r2nd = 0, cooReq = 0, cooFil = 0, slots = 0;
    for (const [d, m] of dailyMap.entries()) {
      if (d >= startStr && d <= endStr && m.dow === dow) {
        pedReq += m.pedReqMin; pedGap += m.pedGapMin;
        f2nd += m.filled2ndMin; r2nd += m.req2ndMin;
        cooReq += (m.cooReqMin || 0); cooFil += (m.cooFilledMin || 0);
        slots += (m.absences || []).filter(a => Number(a.gapMin) > 0 && !String(a.dept).includes('内科')).length;
      }
    }
    return {
      dow,
      pedRate: pedReq > 0 ? +(((pedReq - pedGap) / pedReq) * 100).toFixed(1) : null,
      pedReqHours: Math.round(pedReq / 60),
      pedGapHours: +(pedGap / 60).toFixed(1),
      absSlots: slots,
      filled2ndHours: Math.round(f2nd / 60),
      rate2nd: (hasReal2ndOpen && (f2nd + r2nd) > 0) ? Math.round((f2nd / (f2nd + r2nd)) * 100) : null,
      cooRate: cooReq > 0 ? Math.round((cooFil / cooReq) * 100) : null
    };
  });
}