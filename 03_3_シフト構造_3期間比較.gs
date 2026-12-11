/**
 * ============================================================================
 * 03_3_シフト構造_3期間比較.gs（高速スイープライン演算 ＆ 排他実人数カウント版）
 * - 稼働医師の実人数を「常勤医師 ＋ 定期非常勤医師 ＋ スポット非常勤医師 ＝ 合計」に100%一致するよう厳密分離
 * - 常勤医師の休日出勤が非常勤人数や非常勤平均単価に混入しないよう分離
 * ============================================================================
 */

function getTargetMacroAreas_() {
  return ['グループ全体', '関東', '関西', '東京', '神奈川', '埼玉', '千葉', '茨城'];
}

function resolveMacroAreasForClinicArea_(areaStr) {
  const res = ['グループ全体'];
  const a = String(areaStr || '').trim();
  if (a === '関西' || a.includes('大阪')) {
    res.push('関西');
  } else {
    res.push('関東');
    if (a.includes('東京')) res.push('東京');
    else if (a.includes('神奈川')) res.push('神奈川');
    else if (a.includes('埼玉')) res.push('埼玉');
    else if (a.includes('千葉')) res.push('千葉');
    else if (a.includes('茨城')) res.push('茨城');
    else res.push('東京');
  }
  return res;
}

function mergeMinuteIntervals_(ivs) {
  if (!ivs || ivs.length <= 1) return ivs ? ivs.map(x => [x[0], x[1]]) : [];
  const sorted = ivs.slice().sort((a, b) => a[0] - b[0]);
  const out = [[sorted[0][0], sorted[0][1]]];
  for (let i = 1; i < sorted.length; i++) {
    const last = out[out.length - 1];
    if (sorted[i][0] <= last[1]) {
      if (sorted[i][1] > last[1]) last[1] = sorted[i][1];
    } else {
      out.push([sorted[i][0], sorted[i][1]]);
    }
  }
  return out;
}

function calcWinsorizedWeightedMean_(samples, sigmaMultiplier) {
  if (!samples || samples.length === 0) return { adjustedMean: 0, rawMean: 0, stdDev: 0 };
  const k = sigmaMultiplier || 1.5;

  let wSum = 0, wxSum = 0;
  for (let i = 0; i < samples.length; i++) {
    const s = samples[i];
    if (s.weight > 0 && s.rate > 0) { wSum += s.weight; wxSum += s.weight * s.rate; }
  }
  if (wSum <= 0) return { adjustedMean: 0, rawMean: 0, stdDev: 0 };

  const mean = wxSum / wSum;
  let varSum = 0;
  for (let i = 0; i < samples.length; i++) {
    const s = samples[i];
    if (s.weight > 0 && s.rate > 0) varSum += s.weight * Math.pow(s.rate - mean, 2);
  }
  const stdDev = Math.sqrt(varSum / wSum);

  if (samples.length < 3 || stdDev <= 0) {
    return { adjustedMean: Math.round(mean), rawMean: Math.round(mean), stdDev: Math.round(stdDev) };
  }

  const lower = Math.max(0, mean - k * stdDev), upper = mean + k * stdDev;
  let adjWxSum = 0;
  for (let i = 0; i < samples.length; i++) {
    const s = samples[i];
    if (s.weight > 0 && s.rate > 0) {
      adjWxSum += s.weight * Math.min(upper, Math.max(lower, s.rate));
    }
  }
  return { adjustedMean: Math.round(adjWxSum / wSum), rawMean: Math.round(mean), stdDev: Math.round(stdDev) };
}

function buildThreePeriodShiftOpsComparison_(ctx, allShifts, curP, prevP, lyP) {
  const filterByP = p => allShifts.filter(s => s.d >= p.start && s.d <= p.end);
  return {
    periods: { current: curP.ym, prev: prevP.ym, lastYear: lyP.ym },
    current: buildMacroPeriodStatsFromShifts_(ctx, filterByP(curP), curP.start, curP.end),
    prev: buildMacroPeriodStatsFromShifts_(ctx, filterByP(prevP), prevP.start, prevP.end),
    lastYear: buildMacroPeriodStatsFromShifts_(ctx, filterByP(lyP), lyP.start, lyP.end)
  };
}

function buildMacroPeriodStatsFromShifts_(ctx, periodShifts, startStr, endStr) {
  const macroAreas = getTargetMacroAreas_();
  const stats = {};
  const resolveDocKey = buildUnifiedDoctorKeyResolver_(periodShifts);

  macroAreas.forEach(a => {
    stats[a] = {
      avgWage: 0, avgWageGross: 0, avgWageFtOnly: 0, avgWagePartOnly: 0, avgWage2nd: 0, wageStdDev: 0, ftFallbackCount: 0,
      _grossPaySum: 0, _grossWorkMin: 0, _ftPaySum: 0, _ftWorkMin: 0, _partPaySum: 0, _partWorkMin: 0,
      baseCount: 0, _openClinicSet: new Set(),
      uu: { total: 0, nonReg: 0, fullTime: 0, ftHol: 0, regPart: 0, spot: 0, spotDir: 0, spotAgc: 0, reg: 0, part: 0, dir: 0, agc: 0, hol: 0 },
      _allDocs: new Set(), _ftDocs: new Set(), _ftHolDocs: new Set(), _regPartDocs: new Set(), _spotDirDocs: new Set(), _spotAgcDocs: new Set(),
      enrolled: { reg: 0, part: 0 },
      hours: { total: 0, fixed: 0, recruit: 0, reg: 0, part: 0, dir: 0, agc: 0, hol: 0 },
      ratioPct: { reg: 0, part: 0, dir: 0, agc: 0, hol: 0 },
      twoDocHours: 0, twoDocBaseCount: 0, overtimeHours: 0,
      hires: { direct: 0, agency: 0 }
    };
  });

  const globalDailyClinics = new Map();
  const seenHireKeys = new Set();
  const scanLedgerList = mapObj => {
    for (const [, recList] of mapObj.entries()) {
      recList.forEach(rec => {
        if (rec.cat !== '新規' || !rec.firstDate || rec.firstDate < startStr || rec.firstDate > endStr) return;
        if (rec.dept && rec.dept.includes('内科')) return;
        const hKey = rec.id || rec.normName;
        if (!hKey || seenHireKeys.has(hKey)) return;
        seenHireKeys.add(hKey);

        const cClean = cleanClinicRawNameForLookup_(rec.clinic || '');
        const cInfo = ctx.clinics.byName.get(cClean);
        const isDirect = String(rec.agency || '').includes('直接') || String(rec.src || '').includes('DS');
        resolveMacroAreasForClinicArea_(cInfo ? cInfo.area : '東京').forEach(ma => {
          if (stats[ma]) { if (isDirect) stats[ma].hires.direct++; else stats[ma].hires.agency++; }
        });
      });
    }
  };
  scanLedgerList(ctx.ledger.byId);
  scanLedgerList(ctx.ledger.byName);

  const activeClinicsInPeriod = new Set();

  for (let idx = 0; idx < periodShifts.length; idx++) {
    const s = periodShifts[idx];
    if (s.isYukyu || s.isKekkin || s.dp !== '小児科' || s.workMin <= 0) continue;
    activeClinicsInPeriod.add(s.canonicalClinic);

    let attr = 'dir';
    if (s.docType === '常勤') attr = s.isShoteiKyushutsu ? 'hol' : 'reg';
    else if (s.docType === '定期非常勤') attr = s.isScheduledRegular ? 'part' : (s.route === '紹介会社' ? 'agc' : 'dir');
    else attr = s.route === '紹介会社' ? 'agc' : 'dir';

    const docKey = resolveDocKey(s);
    const targetMacro = resolveMacroAreasForClinicArea_(s.area);

    let effectivePay = 0;
    if (s.docType === '常勤' && s.wageNum === 0) {
      const ftUnit = s.ftHourlyWage > 0 ? s.ftHourlyWage : 10000;
      effectivePay = Math.round(ftUnit * (s.workMin / 60));
    } else if (s.wageNum > 0) {
      effectivePay = s.wageNum;
    } else {
      effectivePay = Math.round(10000 * (s.workMin / 60));
    }
    const isFallback10k = /10000$/.test(String(s.ftMatchStatus || ''));

    const parsedIntervals = [];
    String(s.iv || s.t || '').split('/').forEach(part => {
      const m = part.trim().match(/^(\d{1,2}):(\d{2})-(\d{1,2}):(\d{2})$/);
      if (m) {
        const st = Number(m[1]) * 60 + Number(m[2]), et = Number(m[3]) * 60 + Number(m[4]);
        if (et > st) parsedIntervals.push([st, et]);
      }
    });

    const dcKey = `${s.d}_${s.canonicalClinic}`;
    if (!globalDailyClinics.has(dcKey)) {
      globalDailyClinics.set(dcKey, { date: s.d, clinic: s.canonicalClinic, area: s.area, byDoc: new Map() });
    }
    const dcEntry = globalDailyClinics.get(dcKey);
    if (!dcEntry.byDoc.has(docKey)) dcEntry.byDoc.set(docKey, { ivs: [], paySum: 0, minSum: 0 });
    const docSlot = dcEntry.byDoc.get(docKey);
    for (let k = 0; k < parsedIntervals.length; k++) docSlot.ivs.push(parsedIntervals[k]);
    docSlot.paySum += effectivePay;
    docSlot.minSum += s.workMin;

    for (let m = 0; m < targetMacro.length; m++) {
      const stObj = stats[targetMacro[m]];
      if (!stObj) continue;
      stObj._openClinicSet.add(s.canonicalClinic);
      if (isFallback10k) stObj.ftFallbackCount++;
      stObj._grossPaySum += effectivePay;
      stObj._grossWorkMin += s.workMin;

      // 常勤単価＝常勤通常勤務、非常勤単価＝純粋な非常勤（定期＋スポット、常勤休出を除く）
      if (s.docType === '常勤' && !s.isShoteiKyushutsu) {
        stObj._ftPaySum += effectivePay;
        stObj._ftWorkMin += s.workMin;
      } else if (s.docType !== '常勤') {
        stObj._partPaySum += effectivePay;
        stObj._partWorkMin += s.workMin;
      }

      stObj.hours.total += s.workMin;
      stObj.hours[attr] += s.workMin;

      stObj._allDocs.add(docKey);
      if (s.docType === '常勤') {
        stObj._ftDocs.add(docKey);
        if (attr === 'hol') stObj._ftHolDocs.add(docKey);
      } else if (attr === 'part' || s.docType === '定期非常勤') {
        stObj._regPartDocs.add(docKey);
      } else if (attr === 'agc') {
        stObj._spotAgcDocs.add(docKey);
      } else {
        stObj._spotDirDocs.add(docKey);
      }
    }
  }

  const areaSamples = {}, areaTwoDocMin = {}, areaTwoDocPay = {}, areaOvertimeMin = {}, areaTwoDocDays = {};
  macroAreas.forEach(ma => {
    areaSamples[ma] = []; areaTwoDocMin[ma] = 0; areaTwoDocPay[ma] = 0; areaOvertimeMin[ma] = 0; areaTwoDocDays[ma] = {};
  });

  for (const [, dc] of globalDailyClinics.entries()) {
    const mmdd = dc.date.slice(5);
    const isSpecial = (mmdd === '12/31' || mmdd === '01/01' || mmdd === '01/02' || mmdd === '01/03');
    const closeMin = dc.clinic.includes('北葛西') ? 1200 : 1260;
    const sessions = isSpecial ? [[600, 780], [900, 1140]] : [[540, 780], [900, closeMin]];

    const docEntries = [];
    let dayOvertimeMin = 0;

    for (const [, docInfo] of dc.byDoc.entries()) {
      const mergedIvs = mergeMinuteIntervals_(docInfo.ivs);
      let maxEndMorning = 0, maxEndNight = 0;
      for (let i = 0; i < mergedIvs.length; i++) {
        const et = mergedIvs[i][1];
        if (et > 780 && et < 900 && et > maxEndMorning) maxEndMorning = et;
        if (et > closeMin && et > maxEndNight) maxEndNight = et;
      }
      if (maxEndMorning > 780) dayOvertimeMin += (maxEndMorning - 780);
      if (maxEndNight > closeMin) dayOvertimeMin += (maxEndNight - closeMin);

      const rate = docInfo.minSum > 0 ? (docInfo.paySum / (docInfo.minSum / 60)) : 10000;
      docEntries.push({ rate, ivs: mergedIvs });
    }
    docEntries.sort((a, b) => a.rate - b.rate);

    let day1stMin = 0, day1stRateMinSum = 0, dayTwoDocMin = 0, dayTwoDocPaySum = 0;

    for (let sIdx = 0; sIdx < sessions.length; sIdx++) {
      const bs = sessions[sIdx][0], be = sessions[sIdx][1];
      const pts = [bs, be];
      for (let i = 0; i < docEntries.length; i++) {
        const ivs = docEntries[i].ivs;
        for (let j = 0; j < ivs.length; j++) {
          const st = Math.max(bs, ivs[j][0]), et = Math.min(be, ivs[j][1]);
          if (et > st) { pts.push(st, et); }
        }
      }
      pts.sort((a, b) => a - b);

      for (let p = 0; p < pts.length - 1; p++) {
        const segSt = pts[p], segEt = pts[p + 1];
        const dur = segEt - segSt;
        if (dur <= 0) continue;

        let activeRank = 0;
        for (let i = 0; i < docEntries.length; i++) {
          const ivs = docEntries[i].ivs;
          let covered = false;
          for (let j = 0; j < ivs.length; j++) {
            if (ivs[j][0] <= segSt && ivs[j][1] >= segEt) { covered = true; break; }
          }
          if (!covered) continue;
          if (activeRank === 0) {
            day1stMin += dur;
            day1stRateMinSum += dur * docEntries[i].rate;
          } else {
            dayTwoDocMin += dur;
            dayTwoDocPaySum += dur * docEntries[i].rate;
          }
          activeRank++;
        }
      }
    }

    const sampleObj = day1stMin > 0 ? { weight: day1stMin, rate: day1stRateMinSum / day1stMin } : null;
    const targetMacros = resolveMacroAreasForClinicArea_(dc.area);
    for (let m = 0; m < targetMacros.length; m++) {
      const ma = targetMacros[m];
      if (!stats[ma]) continue;
      if (sampleObj) areaSamples[ma].push(sampleObj);
      areaTwoDocMin[ma] += dayTwoDocMin;
      areaTwoDocPay[ma] += dayTwoDocPaySum;
      areaOvertimeMin[ma] += dayOvertimeMin;
      if (dayTwoDocMin >= 180) areaTwoDocDays[ma][dc.clinic] = (areaTwoDocDays[ma][dc.clinic] || 0) + 1;
    }
  }

  const todayYmd = Utilities.formatDate(new Date(), 'Asia/Tokyo', 'yyyy/MM/dd');
  for (const [k, info] of ctx.clinics.byName.entries()) {
    if (k === '千葉NT' || (info.dept && info.dept !== '小児科')) continue;
    if (info.openDate && info.openDate <= endStr) {
      resolveMacroAreasForClinicArea_(info.area).forEach(ma => { if (stats[ma]) stats[ma]._openClinicSet.add(info.name); });
    } else if (endStr >= todayYmd && !info.openDate && activeClinicsInPeriod.has(info.name)) {
      resolveMacroAreasForClinicArea_(info.area).forEach(ma => { if (stats[ma]) stats[ma]._openClinicSet.add(info.name); });
    }
  }

  macroAreas.forEach(ma => {
    const d = stats[ma];
    d.baseCount = d._openClinicSet.size;
    d.avgWageGross = d._grossWorkMin > 0 ? Math.round(d._grossPaySum / (d._grossWorkMin / 60)) : 0;
    d.avgWageFtOnly = d._ftWorkMin > 0 ? Math.round(d._ftPaySum / (d._ftWorkMin / 60)) : 0;
    d.avgWagePartOnly = d._partWorkMin > 0 ? Math.round(d._partPaySum / (d._partWorkMin / 60)) : 0;

    // ★排他分類（常勤 ＞ 定期非常勤 ＞ スポット非常勤）：合計が100%一致
    let ftCnt = 0, regPartCnt = 0, spotCnt = 0, spotDirCnt = 0, spotAgcCnt = 0;
    for (const docK of d._allDocs) {
      if (d._ftDocs.has(docK)) {
        ftCnt++;
      } else if (d._regPartDocs.has(docK)) {
        regPartCnt++;
      } else {
        spotCnt++;
        if (d._spotAgcDocs.has(docK)) spotAgcCnt++;
        else spotDirCnt++;
      }
    }
    d.uu.total = d._allDocs.size;
    d.uu.fullTime = ftCnt;
    d.uu.ftHol = d._ftHolDocs.size;
    d.uu.regPart = regPartCnt;
    d.uu.spot = spotCnt;
    d.uu.spotDir = spotDirCnt;
    d.uu.spotAgc = spotAgcCnt;
    d.uu.nonReg = regPartCnt + spotCnt; // 純粋な非常勤医師数（常勤休出を含まない）

    // 互換フィールド維持
    d.uu.reg = ftCnt;
    d.uu.part = regPartCnt;
    d.uu.dir = spotDirCnt;
    d.uu.agc = spotAgcCnt;
    d.uu.hol = d._ftHolDocs.size;
    d.enrolled.reg = ftCnt;
    d.enrolled.part = regPartCnt;

    const totalMin = d.hours.total;
    if (totalMin > 0) {
      ['reg', 'part', 'dir', 'agc', 'hol'].forEach(k => { d.ratioPct[k] = +((d.hours[k] / totalMin) * 100).toFixed(1); });
    }
    d.hours.fixed = +((d.hours.reg + d.hours.part) / 60).toFixed(1);
    d.hours.recruit = +((d.hours.dir + d.hours.agc + d.hours.hol) / 60).toFixed(1);
    ['total', 'reg', 'part', 'dir', 'agc', 'hol'].forEach(k => { d.hours[k] = +(d.hours[k] / 60).toFixed(1); });

    const winStats = calcWinsorizedWeightedMean_(areaSamples[ma], 1.5);
    d.avgWage = winStats.adjustedMean > 0 ? winStats.adjustedMean : d.avgWageGross;
    d.wageStdDev = winStats.stdDev;
    d.avgWage2nd = areaTwoDocMin[ma] > 0 ? Math.round(areaTwoDocPay[ma] / areaTwoDocMin[ma]) : 0;

    d.twoDocHours = +(areaTwoDocMin[ma] / 60).toFixed(1);
    d.twoDocBaseCount = Object.values(areaTwoDocDays[ma]).filter(days => days >= 4).length;
    d.overtimeHours = +(areaOvertimeMin[ma] / 60).toFixed(1);

    delete d._grossPaySum; delete d._grossWorkMin; delete d._ftPaySum; delete d._ftWorkMin;
    delete d._partPaySum; delete d._partWorkMin; delete d._openClinicSet;
    delete d._allDocs; delete d._ftDocs; delete d._ftHolDocs; delete d._regPartDocs;
    delete d._spotDirDocs; delete d._spotAgcDocs;
  });

  return stats;
}