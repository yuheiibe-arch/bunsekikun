/**
 * ============================================================================
 * 03_2A_レポート指標組立.gs
 * - 月次の重点対策拠点表示件数を「上位8拠点」へ統一
 * - 翌月見込の2診実働時間も当月・昨年と同じ小児科純2診重複時間（スイープライン計算）に統一
 * ============================================================================
 */

function getStandardAreaOrder_() {
  return ['東京', '神奈川', '千葉', '茨城', '埼玉', '関西', '内科', 'その他'];
}

function compareByStandardAreaOrder_(areaA, areaB) {
  const order = getStandardAreaOrder_();
  const idxA = order.indexOf(areaA), idxB = order.indexOf(areaB);
  return (idxA === -1 ? 99 : idxA) - (idxB === -1 ? 99 : idxB);
}

function calcMonthlyScaleByOpenDate_(ctx, startStr, endStr, allShiftsOpt) {
  const seenNames = new Set();
  const pedClinics = [];
  for (const [key, info] of ctx.clinics.byName.entries()) {
    if (key === '千葉NT' || (info.dept && info.dept !== '小児科')) continue;
    if (seenNames.has(info.name)) continue;
    seenNames.add(info.name);
    pedClinics.push(info);
  }

  const everWorkedClinics = new Set();
  (allShiftsOpt || []).forEach(s => {
    if (!s.isYukyu && !s.isKekkin && s.canonicalClinic) everWorkedClinics.add(s.canonicalClinic);
  });

  const byAreaCount = { 'グループ全体': 0, '関東': 0, '関西': 0, '東京': 0, '神奈川': 0, '千葉': 0, '茨城': 0, '埼玉': 0 };
  const openClinics = [];

  pedClinics.forEach(c => {
    const effOpen = c.openDate || (everWorkedClinics.has(c.name) ? '2000/01/01' : '2099/12/31');
    if (effOpen <= endStr) {
      openClinics.push({ name: c.name, area: c.area, openDate: c.openDate || '' });
      resolveMacroAreasForClinicArea_(c.area).forEach(ma => {
        byAreaCount[ma] = (byAreaCount[ma] || 0) + 1;
      });
    }
  });

  let req1stMin = 0;
  for (let d = new Date(startStr); d <= new Date(endStr); d.setDate(d.getDate() + 1)) {
    const dStr = Utilities.formatDate(d, 'Asia/Tokyo', 'yyyy/MM/dd');
    const mmdd = dStr.slice(5);
    const isSpecial = (mmdd === '12/31' || mmdd === '01/01' || mmdd === '01/02' || mmdd === '01/03');
    pedClinics.forEach(c => {
      const effOpen = c.openDate || (everWorkedClinics.has(c.name) ? '2000/01/01' : '2099/12/31');
      if (effOpen > dStr) return;
      req1stMin += isSpecial ? 420 : (c.name.includes('北葛西') ? 540 : 600);
    });
  }

  return {
    clinicCount: openClinics.length,
    req1stHours: Math.round(req1stMin / 60),
    byAreaCount,
    openClinics
  };
}

function convertFyStatsToWeeklyAvg_(fyMacroStats, validDaysCount) {
  const weeksCount = Math.max(1, validDaysCount / 7);
  const out = {};

  Object.keys(fyMacroStats || {}).forEach(area => {
    const src = fyMacroStats[area];
    out[area] = {
      avgWage: src.avgWage, avgWageGross: src.avgWageGross, avgWageFtOnly: src.avgWageFtOnly,
      avgWagePartOnly: src.avgWagePartOnly, avgWage2nd: src.avgWage2nd, wageStdDev: src.wageStdDev,
      baseCount: src.baseCount, ratioPct: { ...src.ratioPct },
      hours: {
        total: +(src.hours.total / weeksCount).toFixed(1),
        fixed: +(src.hours.fixed / weeksCount).toFixed(1),
        recruit: +(src.hours.recruit / weeksCount).toFixed(1),
        reg: +((src.hours.reg || 0) / weeksCount).toFixed(1),
        part: +((src.hours.part || 0) / weeksCount).toFixed(1),
        dir: +((src.hours.dir || 0) / weeksCount).toFixed(1),
        agc: +((src.hours.agc || 0) / weeksCount).toFixed(1),
        hol: +((src.hours.hol || 0) / weeksCount).toFixed(1)
      },
      twoDocHours: +(src.twoDocHours / weeksCount).toFixed(1),
      overtimeHours: +(src.overtimeHours / weeksCount).toFixed(1),
      weeksCount: +weeksCount.toFixed(1)
    };
  });
  return out;
}

function buildWeeklyReportMetrics_(ctx, execDateObj) {
  const baseDate = execDateObj ? new Date(execDateObj) : new Date();
  baseDate.setHours(0, 0, 0, 0);

  const day = baseDate.getDay();
  const diffToMon = day === 0 ? -6 : 1 - day;
  const thisMon = new Date(baseDate);
  thisMon.setDate(baseDate.getDate() + diffToMon);

  const fmt = d => Utilities.formatDate(d, 'Asia/Tokyo', 'yyyy/MM/dd');
  const addDays = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };

  const weeks = [0, 1, 2, 3].map(wIdx => {
    const s = addDays(thisMon, wIdx * 7), e = addDays(s, 6);
    const lyS = addDays(s, -364), lyE = addDays(e, -364);
    return { label: ['今週', '来週', '再来週', '3週間後'][wIdx], start: fmt(s), end: fmt(e), lyStart: fmt(lyS), lyEnd: fmt(lyE) };
  });

  const horizonStart = weeks[0].start, horizonEnd = weeks[3].end;
  const lyHorizonStart = weeks[0].lyStart, lyHorizonEnd = weeks[3].lyEnd;

  const activityEnd = addDays(baseDate, -1), activityStart = addDays(activityEnd, -6);
  const actStartStr = fmt(activityStart), actEndStr = fmt(activityEnd);
  const lyActStartStr = fmt(addDays(activityStart, -364)), lyActEndStr = fmt(addDays(activityEnd, -364));

  const fyYear = (activityEnd.getMonth() + 1) >= 4 ? activityEnd.getFullYear() : activityEnd.getFullYear() - 1;
  const fyStartStr = `${fyYear}/04/01`, prevFyStartStr = `${fyYear - 1}/04/01`;
  const earliestLoadStr = [lyActStartStr, prevFyStartStr, '2025/04/01'].sort()[0];

  const allShifts = loadNormalizedShiftsInRange_(ctx, earliestLoadStr, horizonEnd);
  const resolveDocKey = buildUnifiedDoctorKeyResolver_(allShifts);
  const resolveLeaveCat = buildLeaveDoctorCategoryResolver_(allShifts, ctx, resolveDocKey);

  const dailyMap = loadDailyFulfillmentMapFromSheet_(ctx.ss);
  enrichDailyFulfillmentWithBqFallback_(dailyMap, allShifts, ctx, horizonStart, horizonEnd);
  enrichDailyFulfillmentWithBqFallback_(dailyMap, allShifts, ctx, lyHorizonStart, lyHorizonEnd);

  const weekFulfillment = weeks.map(w => {
    const curW = summarizeFulfillmentForPeriod_(dailyMap, w.start, w.end, w.label, ctx, allShifts);
    const lyW = summarizeFulfillmentForPeriod_(dailyMap, w.lyStart, w.lyEnd, `${w.label}(前年)`, ctx, allShifts);
    const curLeave = summarizeLeaveInPeriod_(allShifts, w.start, w.end, resolveDocKey, resolveLeaveCat, ctx);
    const lyLeave = summarizeLeaveInPeriod_(allShifts, w.lyStart, w.lyEnd, resolveDocKey, resolveLeaveCat, ctx);

    curW.lyPeriodShort = `${w.lyStart.slice(5)}~${w.lyEnd.slice(5)}`;
    curW.lyPedReqHours = lyW.pedReqHours;
    curW.lyPedRate = lyW.pedRate;
    curW.lyPedGapHours = lyW.pedGapHours;
    curW.lyPedAbsClinicCount = lyW.pedAbsClinicCount;
    curW.lyFilled2ndHours = lyW.filled2ndHours;
    curW.lyCooRate = lyW.cooRate;
    curW.lyCooReqHours = lyW.cooReqHours;
    curW.lyCooFilledHours = lyW.cooFilledHours;

    curW.leaveDays = curLeave.totalDays;
    curW.yukyuDays = curLeave.yukyuDays;
    curW.yukyuHours = curLeave.yukyuHours;
    curW.yukyuUu = curLeave.yukyuUu;
    curW.ftYukyuDays = curLeave.ftYukyuDays;
    curW.ftYukyuHours = curLeave.ftYukyuHours;
    curW.ftYukyuUu = curLeave.ftYukyuUu;
    curW.partYukyuDays = curLeave.partYukyuDays;
    curW.partYukyuHours = curLeave.partYukyuHours;
    curW.partYukyuUu = curLeave.partYukyuUu;
    curW.wkYukyuDays = curLeave.wkYukyuDays;
    curW.wkYukyuUu = curLeave.wkYukyuUu;
    curW.holYukyuDays = curLeave.holYukyuDays;
    curW.holYukyuUu = curLeave.holYukyuUu;
    curW.kekkinDays = curLeave.kekkinDays;
    curW.kekkinHours = curLeave.kekkinHours;
    curW.leaveUu = curLeave.yukyuUu;
    curW.lyYukyuDays = lyLeave.yukyuDays;
    curW.lyYukyuHours = lyLeave.yukyuHours;
    curW.lyPartYukyuDays = lyLeave.partYukyuDays;
    return curW;
  });

  const totalLeave4w = summarizeLeaveInPeriod_(allShifts, horizonStart, horizonEnd, resolveDocKey, resolveLeaveCat, ctx);
  const lyTotalLeave4w = summarizeLeaveInPeriod_(allShifts, lyHorizonStart, lyHorizonEnd, resolveDocKey, resolveLeaveCat, ctx);
  const partYukyuFyComp = buildPartTimeYukyuFiscalComparison_(allShifts, horizonEnd, resolveDocKey, resolveLeaveCat, ctx);
  const absenceCrossMatrix = buildWeeklyAbsenceCrossMatrix_(weekFulfillment, allShifts, ctx, horizonStart, horizonEnd, 8);
  const horizonLossAnalysis = buildHorizonLossAndFulfillmentAnalysis_(dailyMap, allShifts, ctx, horizonStart, horizonEnd, resolveDocKey, resolveLeaveCat);

  const isAppliedForNext4Weeks = (s, actSt, actEd, hSt, hEd) => {
    if (!s.isCountedAsApplication || s.d < hSt || s.d > hEd) return false;
    const appDate = s.ad || (s.route === '紹介会社' ? s.cd : '');
    return Boolean(appDate && appDate >= actSt && appDate <= actEd);
  };
  const recentApps = allShifts.filter(s => isAppliedForNext4Weeks(s, actStartStr, actEndStr, horizonStart, horizonEnd));
  const lyRecentApps = allShifts.filter(s => isAppliedForNext4Weeks(s, lyActStartStr, lyActEndStr, lyHorizonStart, lyHorizonEnd));

  const appSummary = summarizeApplications_(recentApps, allShifts);
  const lyAppSummary = summarizeApplications_(lyRecentApps, allShifts);
  const cancelSummary = summarizeCancellationsFromSheet_(ctx.ss, actStartStr, actEndStr, horizonStart, horizonEnd, allShifts, ctx);

  const thresholdDays = Number(ctx.settings.get('RETURN_DOCTOR_THRESHOLD_DAYS') || 365);
  const newFaces = detectNewAndReturnDoctors_(allShifts, horizonStart, weeks[0].end, thresholdDays, ctx.ledger, ctx);

  const filterRange = (st, ed) => allShifts.filter(s => s.d >= st && s.d <= ed);
  const weeklyOps = buildMacroPeriodStatsFromShifts_(ctx, filterRange(actStartStr, actEndStr), actStartStr, actEndStr);

  const fyCandidateShifts = filterRange(fyStartStr, actEndStr);
  const fyDayCounts = new Map();
  fyCandidateShifts.forEach(s => { if (!s.isYukyu && !s.isKekkin && s.dp === '小児科') fyDayCounts.set(s.d, (fyDayCounts.get(s.d) || 0) + 1); });
  const validFyDates = new Set(Array.from(fyDayCounts.entries()).filter(([, cnt]) => cnt >= 25).map(([d]) => d));
  const cleanFyShifts = fyCandidateShifts.filter(s => validFyDates.has(s.d));

  const fyRawOps = buildMacroPeriodStatsFromShifts_(ctx, cleanFyShifts, fyStartStr, actEndStr);
  const fyWeeklyAvgOps = convertFyStatsToWeeklyAvg_(fyRawOps, validFyDates.size || 7);
  const lyWeeklyOps = buildMacroPeriodStatsFromShifts_(ctx, filterRange(lyActStartStr, lyActEndStr), lyActStartStr, lyActEndStr);
  const recentFulfillment = summarizeFulfillmentForPeriod_(dailyMap, actStartStr, actEndStr, '直近7日', ctx, allShifts);

  return {
    reportType: '週次報告',
    generatedAt: Utilities.formatDate(new Date(), 'Asia/Tokyo', 'yyyy/MM/dd HH:mm'),
    execDateStr: fmt(baseDate),
    actStartStr, actEndStr,
    horizonStart, horizonEnd,
    horizonShort: `${horizonStart.slice(5)}~${horizonEnd.slice(5)}`,
    fyPeriodLabel: `${fyYear}年度平均(有効${validFyDates.size}日)`,
    lyPeriodShort: `${lyActStartStr}~${lyActEndStr.slice(5)}`,
    activityPeriod: `${actStartStr} 〜 ${actEndStr}`,
    shortPeriodTitle: `${actStartStr}〜${actEndStr.slice(5)}`,
    loadedMonthlyYmList: ctx._lastLoadedMonthlyYmList || [],
    weekFulfillment,
    totalLeave4w, lyTotalLeave4w, partYukyuFyComp, horizonLossAnalysis,
    absenceCrossMatrix, recentFulfillment,
    weeklyOps, fyWeeklyAvgOps, lyWeeklyOps,
    appSummary, lyAppSummary, cancelSummary, newFaces
  };
}

function buildMonthlyReportMetrics_(ctx, targetYm) {
  const [y, m] = targetYm.split('/').map(Number);
  const fmt = d => Utilities.formatDate(d, 'Asia/Tokyo', 'yyyy/MM/dd');
  const mStart = fmt(new Date(y, m - 1, 1)), mEnd = fmt(new Date(y, m, 0));

  const nextMStartObj = new Date(y, m, 1);
  const nextYm = `${nextMStartObj.getFullYear()}/${('0' + (nextMStartObj.getMonth() + 1)).slice(-2)}`;
  const nextMStart = fmt(nextMStartObj), nextMEnd = fmt(new Date(nextMStartObj.getFullYear(), nextMStartObj.getMonth() + 1, 0));

  const prevMStartObj = new Date(y, m - 2, 1);
  const prevYm = `${prevMStartObj.getFullYear()}/${('0' + (prevMStartObj.getMonth() + 1)).slice(-2)}`;
  const prevMStart = fmt(prevMStartObj), prevMEnd = fmt(new Date(y, m - 1, 0));

  const lyYm = `${y - 1}/${('0' + m).slice(-2)}`;
  const lyStart = fmt(new Date(y - 1, m - 1, 1)), lyEnd = fmt(new Date(y - 1, m, 0));

  const fyYear = m >= 4 ? y : y - 1;
  const earliestLoadDate = [lyStart, `${fyYear - 1}/04/01`, '2025/04/01'].sort()[0];
  const allShifts = loadNormalizedShiftsInRange_(ctx, earliestLoadDate, nextMEnd);
  const resolveDocKey = buildUnifiedDoctorKeyResolver_(allShifts);
  const resolveLeaveCat = buildLeaveDoctorCategoryResolver_(allShifts, ctx, resolveDocKey);

  const scaleCur = calcMonthlyScaleByOpenDate_(ctx, mStart, mEnd, allShifts);
  const scalePrev = calcMonthlyScaleByOpenDate_(ctx, prevMStart, prevMEnd, allShifts);
  const scaleLy = calcMonthlyScaleByOpenDate_(ctx, lyStart, lyEnd, allShifts);
  const scaleNext = calcMonthlyScaleByOpenDate_(ctx, nextMStart, nextMEnd, allShifts);

  const lyNameSet = new Set(scaleLy.openClinics.map(c => c.name));
  const newlyOpenedSinceLy = scaleCur.openClinics
    .filter(c => !lyNameSet.has(c.name))
    .sort((a, b) => (a.openDate || '').localeCompare(b.openDate || ''))
    .map(c => c.openDate ? `${c.name}(${c.openDate.slice(2, 7)})` : c.name);

  const scaleComparison = {
    cur: scaleCur, prev: scalePrev, ly: scaleLy, next: scaleNext,
    diffLyClinics: scaleCur.clinicCount - scaleLy.clinicCount,
    diffLyReqHours: scaleCur.req1stHours - scaleLy.req1stHours,
    diffLyReqPct: scaleLy.req1stHours > 0 ? +(((scaleCur.req1stHours - scaleLy.req1stHours) / scaleLy.req1stHours) * 100).toFixed(1) : 0,
    diffPrevClinics: scaleCur.clinicCount - scalePrev.clinicCount,
    diffPrevReqHours: scaleCur.req1stHours - scalePrev.req1stHours,
    newlyOpenedSinceLy
  };

  const dailyMap = loadDailyFulfillmentMapFromSheet_(ctx.ss);
  enrichDailyFulfillmentWithBqFallback_(dailyMap, allShifts, ctx, mStart, nextMEnd);
  enrichDailyFulfillmentWithBqFallback_(dailyMap, allShifts, ctx, lyStart, lyEnd);

  const currentFulfillment = summarizeFulfillmentForPeriod_(dailyMap, mStart, mEnd, `${targetYm}（本年当月）`, ctx, allShifts);
  const lyFulfillment = summarizeFulfillmentForPeriod_(dailyMap, lyStart, lyEnd, `${lyYm}（昨年同月）`, ctx, allShifts);
  const nextFulfillment = summarizeFulfillmentForPeriod_(dailyMap, nextMStart, nextMEnd, `${nextYm}（翌月見込）`, ctx, allShifts);

  // 翌月見込の2診実働時間も当月・昨年と同じスイープライン純2診重複時間に統一
  const nextMonthShifts = allShifts.filter(s => s.d >= nextMStart && s.d <= nextMEnd);
  const nextOps = buildMacroPeriodStatsFromShifts_(ctx, nextMonthShifts, nextMStart, nextMEnd);
  if (nextOps && nextOps['グループ全体'] && nextOps['グループ全体'].twoDocHours > 0) {
    nextFulfillment.pureTwoDocHours = nextOps['グループ全体'].twoDocHours;
  }

  currentFulfillment.lyPedReqHours = scaleLy.req1stHours || lyFulfillment.pedReqHours;
  currentFulfillment.lyPedRate = lyFulfillment.pedRate;
  currentFulfillment.lyPedGapHours = lyFulfillment.pedGapHours;
  currentFulfillment.lyFilled2ndHours = lyFulfillment.filled2ndHours;
  currentFulfillment.lyCooRate = lyFulfillment.cooRate;
  currentFulfillment.lyCooReqHours = lyFulfillment.cooReqHours;
  currentFulfillment.lyCooFilledHours = lyFulfillment.cooFilledHours;

  const dowBreakdown = summarizeFulfillmentByDayOfWeek_(dailyMap, mStart, mEnd);
  const topAbsenceCount = Math.max(8, Number(ctx.settings.get('RANKING_TOP_ABSENCE_LIMIT') || 8));
  const clinicRanking = buildClinicFulfillmentRanking_(dailyMap, mStart, mEnd, topAbsenceCount, ctx, allShifts);

  const monthShifts = allShifts.filter(s => s.d >= mStart && s.d <= mEnd);
  const prevMonthShifts = allShifts.filter(s => s.d >= prevMStart && s.d <= prevMEnd);
  const lyMonthShifts = allShifts.filter(s => s.d >= lyStart && s.d <= lyEnd);
  const isPrevIncomplete = prevMonthShifts.filter(s => !s.isYukyu && !s.isKekkin).length < 1000;
  const isLyIncomplete = lyMonthShifts.filter(s => !s.isYukyu && !s.isKekkin).length < 1000;

  const monthApps = monthShifts.filter(s => s.isCountedAsApplication);
  const appSummary = summarizeApplications_(monthApps, allShifts);
  const cancelSummary = summarizeCancellationsFromSheet_(ctx.ss, mStart, mEnd, mStart, mEnd, allShifts, ctx);
  const shiftOpsComparison = buildThreePeriodShiftOpsComparison_(
    ctx, allShifts,
    { ym: targetYm, start: mStart, end: mEnd },
    { ym: prevYm, start: prevMStart, end: prevMEnd },
    { ym: lyYm, start: lyStart, end: lyEnd }
  );
  shiftOpsComparison.isPrevIncomplete = isPrevIncomplete;
  shiftOpsComparison.isLyIncomplete = isLyIncomplete;

  const leaveStats = {
    cur: summarizeLeaveInPeriod_(allShifts, mStart, mEnd, resolveDocKey, resolveLeaveCat, ctx),
    prev: summarizeLeaveInPeriod_(allShifts, prevMStart, prevMEnd, resolveDocKey, resolveLeaveCat, ctx),
    ly: summarizeLeaveInPeriod_(allShifts, lyStart, lyEnd, resolveDocKey, resolveLeaveCat, ctx),
    fyComp: buildPartTimeYukyuFiscalComparison_(allShifts, mEnd, resolveDocKey, resolveLeaveCat, ctx)
  };

  const specialWageShifts = monthApps.filter(s => s.isSpecialWage);
  const specialWageHours = +(specialWageShifts.reduce((acc, s) => acc + s.workMin, 0) / 60).toFixed(1);
  const allowances = {
    spotReqCount: monthShifts.filter(s => s.hasSpotRequestAllowance).length,
    moveCount: monthShifts.filter(s => s.hasMoveAllowance).length,
    ftReqCount: monthShifts.filter(s => s.hasFtRequestAllowance).length,
    sbuCount: monthShifts.filter(s => s.hasSbuAllowance).length
  };

  const thresholdDays = Number(ctx.settings.get('RETURN_DOCTOR_THRESHOLD_DAYS') || 365);
  const newFaces = detectNewAndReturnDoctors_(allShifts, mStart, mEnd, thresholdDays, ctx.ledger, ctx);
  const churnSigns = isPrevIncomplete ? [] : detectChurnSignDoctors_(allShifts, mEnd, ctx);
  const freqChanges = isPrevIncomplete
    ? { increased: [], decreased: [], skippedNote: `先月(${prevYm})の確定シフト全件補完後に算出されます` }
    : detectFrequencyChangeDoctors_(allShifts, mStart, mEnd, prevMStart, prevMEnd, lyStart, lyEnd, ctx);

  return {
    reportType: '月次報告', targetYm, prevYm, lyYm, nextYm,
    mStartStr: mStart, mEndStr: mEnd,
    periodStr: `${mStart} 〜 ${mEnd}`,
    generatedAt: Utilities.formatDate(new Date(), 'Asia/Tokyo', 'yyyy/MM/dd HH:mm'),
    scaleComparison, currentFulfillment, lyFulfillment, nextFulfillment, dowBreakdown, clinicRanking,
    shiftOpsComparison, leaveStats, appSummary, cancelSummary,
    specialWage: { count: specialWageShifts.length, hours: specialWageHours },
    allowances, newFaces, churnSigns, freqChanges
  };
}