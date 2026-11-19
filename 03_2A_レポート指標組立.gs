/**
 * ============================================================================
 * 03_2A_レポート指標組立.gs
 * - 有給シフトの医師属性プロファイル判定（常勤 vs 定期非常勤を100%正確に分離）
 * - 定期非常勤の有給取得状況における『昨年度（同期間・通期）⇔ 今年度』比較集計を搭載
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

/**
 * 全シフト履歴と常勤マスタを突き合わせ、指定日の有給・欠勤が「常勤」か「定期非常勤」かを厳密判定する関数を生成
 * - 有給行自体は時給0円で記録されるため、実働シフトの履歴（0円常勤実績 vs 有償非常勤実績）と常勤マスタから逆引きする
 */
function buildLeaveDoctorCategoryResolver_(allShifts, ctx, resolveDocKey) {
  const docWorkStats = new Map(); // docKey -> { ftWorkCnt, paidWorkCnt, regPartCnt }

  (allShifts || []).forEach(s => {
    if (s.isYukyu || s.isKekkin) return;
    const dk = resolveDocKey(s);
    if (!docWorkStats.has(dk)) docWorkStats.set(dk, { ftWorkCnt: 0, paidWorkCnt: 0, regPartCnt: 0 });
    const st = docWorkStats.get(dk);
    if (s.docType === '常勤' && s.wageNum === 0) st.ftWorkCnt++;
    else if (s.wageNum > 0) {
      st.paidWorkCnt++;
      if (s.docType === '定期非常勤') st.regPartCnt++;
    }
  });

  const ftMaster = (ctx && ctx.ftWages) ? ctx.ftWages : { byId: new Map(), byName: new Map() };

  return s => {
    const cleanId = normalizeLicenseKeyForMaster_(s.id);
    const recs = (cleanId && ftMaster.byId.get(cleanId)) || (!cleanId && s.normName ? ftMaster.byName.get(s.normName) : null);
    if (recs && recs.length > 0) {
      // 常勤マスタの在籍期間内なら常勤、在籍期間外（入職前・退職後の定期勤務等）なら定期非常勤
      if (recs.some(r => s.d >= r.hireDate && s.d <= r.retireDate)) return 'FT';
      return 'PART_REG';
    }

    const dk = resolveDocKey(s);
    const st = docWorkStats.get(dk);
    if (st) {
      // 有償の非常勤勤務が中心で0円常勤シフトが無い医師の有給は「定期非常勤の有給」と確定
      if (st.paidWorkCnt > 0 && st.ftWorkCnt === 0) return 'PART_REG';
      if (st.ftWorkCnt > st.paidWorkCnt) return 'FT';
    }

    if (s.docType === '定期非常勤' || (ctx && ctx.specialDocs && ((cleanId && ctx.specialDocs.byId.get(cleanId)) || ctx.specialDocs.byName.get(s.normName)))) {
      return 'PART_REG';
    }
    return 'FT';
  };
}

/**
 * 期間内の有給・欠勤を「常勤」と「定期非常勤」に完全分離して集計
 */
function summarizeLeaveInPeriod_(allShifts, startStr, endStr, resolveKey, resolveLeaveCat) {
  let ftYukyuDays = 0, partYukyuDays = 0, kekkinDays = 0;
  let partYukyuMin = 0, ftYukyuMin = 0;
  const allDocSet = new Set(), partYukyuDocSet = new Set(), ftYukyuDocSet = new Set();
  const seenDayDoc = new Set();

  allShifts.forEach(s => {
    if (s.d < startStr || s.d > endStr || (!s.isYukyu && !s.isKekkin)) return;
    const dk = resolveKey(s);
    const dayKey = `${s.d}_${dk}_${s.isKekkin ? 'K' : 'Y'}`;
    if (seenDayDoc.has(dayKey)) return;
    seenDayDoc.add(dayKey);

    allDocSet.add(dk);
    if (s.isKekkin) {
      kekkinDays++;
    } else {
      const cat = resolveLeaveCat ? resolveLeaveCat(s) : (s.docType === '常勤' ? 'FT' : 'PART_REG');
      const estMin = s.workMin > 0 ? s.workMin : 360;
      if (cat === 'PART_REG') {
        partYukyuDays++;
        partYukyuMin += estMin;
        partYukyuDocSet.add(dk);
      } else {
        ftYukyuDays++;
        ftYukyuMin += estMin;
        ftYukyuDocSet.add(dk);
      }
    }
  });

  const yukyuDays = ftYukyuDays + partYukyuDays;
  return {
    totalDays: yukyuDays + kekkinDays,
    yukyuDays,
    ftYukyuDays,
    partYukyuDays,
    kekkinDays,
    uu: allDocSet.size,
    ftYukyuUu: ftYukyuDocSet.size,
    partYukyuUu: partYukyuDocSet.size,
    partYukyuHours: +(partYukyuMin / 60).toFixed(1),
    ftYukyuHours: +(ftYukyuMin / 60).toFixed(1)
  };
}

/**
 * ★定期非常勤の有給取得：昨年度（同期間 ＆ 通期）⇔ 今年度 の比較サマリーを構築
 */
function buildPartTimeYukyuFiscalComparison_(allShifts, cutoffDateStr, resolveKey, resolveLeaveCat) {
  const y = Number(cutoffDateStr.slice(0, 4)), m = Number(cutoffDateStr.slice(5, 7));
  const curFy = m >= 4 ? y : y - 1;
  const prevFy = curFy - 1;

  const curFyStart = `${curFy}/04/01`;
  const prevFyStart = `${prevFy}/04/01`;
  const prevFyFullEnd = `${curFy}/03/31`;
  // 昨年度の同月日時点（例: 今年度が2026/04/01〜2026/11/18なら、昨年度同期は2025/04/01〜2025/11/18）
  const prevSameCutoff = `${y - 1}${cutoffDateStr.slice(4)}`;

  const calcMonths = (st, ed) => Math.max(1, ((new Date(ed).getTime() - new Date(st).getTime()) / (86400000 * 30.4375)));

  const curYtd = summarizeLeaveInPeriod_(allShifts, curFyStart, cutoffDateStr, resolveKey, resolveLeaveCat);
  const prevYtd = summarizeLeaveInPeriod_(allShifts, prevFyStart, prevSameCutoff, resolveKey, resolveLeaveCat);
  const prevFull = summarizeLeaveInPeriod_(allShifts, prevFyStart, prevFyFullEnd, resolveKey, resolveLeaveCat);

  const curMonths = calcMonths(curFyStart, cutoffDateStr);
  return {
    curFyLabel: `${curFy}年度(4/1~${cutoffDateStr.slice(5)})`,
    prevFySameLabel: `${prevFy}年度同期(4/1~${prevSameCutoff.slice(5)})`,
    prevFyFullLabel: `${prevFy}年度通期`,
    curYtd,
    prevYtd,
    prevFull,
    curMonthlyAvgDays: +(curYtd.partYukyuDays / curMonths).toFixed(1),
    prevFullMonthlyAvgDays: +(prevFull.partYukyuDays / 12).toFixed(1),
    diffYtdDays: curYtd.partYukyuDays - prevYtd.partYukyuDays,
    diffYtdUu: curYtd.partYukyuUu - prevYtd.partYukyuUu
  };
}

function convertFyStatsToWeeklyAvg_(fyMacroStats, fyStartStr, fyEndStr) {
  const totalDays = Math.max(7, Math.round((new Date(fyEndStr).getTime() - new Date(fyStartStr).getTime()) / 86400000) + 1);
  const weeksCount = totalDays / 7;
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
        recruit: +(src.hours.recruit / weeksCount).toFixed(1)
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
  const fyStartStr = `${fyYear}/04/01`;
  const prevFyStartStr = `${fyYear - 1}/04/01`; // 昨年度4月からもロードして昨年度⇔今年度の有給比較を可能にする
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
    const curLeave = summarizeLeaveInPeriod_(allShifts, w.start, w.end, resolveDocKey, resolveLeaveCat);
    const lyLeave = summarizeLeaveInPeriod_(allShifts, w.lyStart, w.lyEnd, resolveDocKey, resolveLeaveCat);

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
    curW.ftYukyuDays = curLeave.ftYukyuDays;
    curW.partYukyuDays = curLeave.partYukyuDays;
    curW.kekkinDays = curLeave.kekkinDays;
    curW.leaveUu = curLeave.uu;
    curW.lyLeaveDays = lyLeave.totalDays;
    curW.lyPartYukyuDays = lyLeave.partYukyuDays;
    return curW;
  });

  const totalLeave4w = summarizeLeaveInPeriod_(allShifts, horizonStart, horizonEnd, resolveDocKey, resolveLeaveCat);
  const lyTotalLeave4w = summarizeLeaveInPeriod_(allShifts, lyHorizonStart, lyHorizonEnd, resolveDocKey, resolveLeaveCat);
  const partYukyuFyComp = buildPartTimeYukyuFiscalComparison_(allShifts, horizonEnd, resolveDocKey, resolveLeaveCat);
  const absenceCrossMatrix = buildWeeklyAbsenceCrossMatrix_(weekFulfillment, allShifts, ctx, horizonStart, horizonEnd, 8);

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
  const fyRawOps = buildMacroPeriodStatsFromShifts_(ctx, filterRange(fyStartStr, actEndStr), fyStartStr, actEndStr);
  const fyWeeklyAvgOps = convertFyStatsToWeeklyAvg_(fyRawOps, fyStartStr, actEndStr);
  const lyWeeklyOps = buildMacroPeriodStatsFromShifts_(ctx, filterRange(lyActStartStr, lyActEndStr), lyActStartStr, lyActEndStr);
  const recentFulfillment = summarizeFulfillmentForPeriod_(dailyMap, actStartStr, actEndStr, '直近7日', ctx, allShifts);

  return {
    reportType: '週次報告',
    generatedAt: Utilities.formatDate(new Date(), 'Asia/Tokyo', 'yyyy/MM/dd HH:mm'),
    execDateStr: fmt(baseDate),
    actStartStr, actEndStr,
    horizonStart, horizonEnd,
    horizonShort: `${horizonStart.slice(5)}~${horizonEnd.slice(5)}`,
    fyPeriodLabel: `${fyYear}年度平均(4/1~${actEndStr.slice(5)})`,
    lyPeriodShort: `${lyActStartStr}~${lyActEndStr.slice(5)}`,
    activityPeriod: `${actStartStr} 〜 ${actEndStr}`,
    shortPeriodTitle: `${actStartStr}〜${actEndStr.slice(5)}`,
    loadedMonthlyYmList: ctx._lastLoadedMonthlyYmList || [],
    weekFulfillment,
    totalLeave4w, lyTotalLeave4w, partYukyuFyComp,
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

  const dailyMap = loadDailyFulfillmentMapFromSheet_(ctx.ss);
  enrichDailyFulfillmentWithBqFallback_(dailyMap, allShifts, ctx, mStart, nextMEnd);
  enrichDailyFulfillmentWithBqFallback_(dailyMap, allShifts, ctx, lyStart, lyEnd);

  const currentFulfillment = summarizeFulfillmentForPeriod_(dailyMap, mStart, mEnd, `${targetYm}（当月）`, ctx, allShifts);
  const lyFulfillment = summarizeFulfillmentForPeriod_(dailyMap, lyStart, lyEnd, `${lyYm}（昨年）`, ctx, allShifts);
  currentFulfillment.lyPedReqHours = lyFulfillment.pedReqHours;
  currentFulfillment.lyPedRate = lyFulfillment.pedRate;
  currentFulfillment.lyPedGapHours = lyFulfillment.pedGapHours;
  currentFulfillment.lyFilled2ndHours = lyFulfillment.filled2ndHours;
  currentFulfillment.lyCooRate = lyFulfillment.cooRate;
  currentFulfillment.lyCooReqHours = lyFulfillment.cooReqHours;
  currentFulfillment.lyCooFilledHours = lyFulfillment.cooFilledHours;

  const nextFulfillment = summarizeFulfillmentForPeriod_(dailyMap, nextMStart, nextMEnd, `${nextYm}（翌月見込）`, ctx, allShifts);
  const dowBreakdown = summarizeFulfillmentByDayOfWeek_(dailyMap, mStart, mEnd);
  const topAbsenceCount = Number(ctx.settings.get('RANKING_TOP_ABSENCE_LIMIT') || 8);
  const clinicRanking = buildClinicFulfillmentRanking_(dailyMap, mStart, mEnd, topAbsenceCount, ctx, allShifts);

  const monthShifts = allShifts.filter(s => s.d >= mStart && s.d <= mEnd);
  const monthApps = monthShifts.filter(s => s.isCountedAsApplication);

  const appSummary = summarizeApplications_(monthApps, allShifts);
  const cancelSummary = summarizeCancellationsFromSheet_(ctx.ss, mStart, mEnd, mStart, mEnd, allShifts, ctx);
  const shiftOpsComparison = buildThreePeriodShiftOpsComparison_(
    ctx, allShifts,
    { ym: targetYm, start: mStart, end: mEnd },
    { ym: prevYm, start: prevMStart, end: prevMEnd },
    { ym: lyYm, start: lyStart, end: lyEnd }
  );

  // 月次の有給内訳（当月 / 前月 / 昨年同月）＋ 昨年度⇔今年度の定期非常勤有給比較
  const leaveStats = {
    cur: summarizeLeaveInPeriod_(allShifts, mStart, mEnd, resolveDocKey, resolveLeaveCat),
    prev: summarizeLeaveInPeriod_(allShifts, prevMStart, prevMEnd, resolveDocKey, resolveLeaveCat),
    ly: summarizeLeaveInPeriod_(allShifts, lyStart, lyEnd, resolveDocKey, resolveLeaveCat),
    fyComp: buildPartTimeYukyuFiscalComparison_(allShifts, mEnd, resolveDocKey, resolveLeaveCat)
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
  const churnSigns = detectChurnSignDoctors_(allShifts, mEnd, ctx);
  const freqChanges = detectFrequencyChangeDoctors_(allShifts, mStart, mEnd, prevMStart, prevMEnd, lyStart, lyEnd, ctx);

  return {
    reportType: '月次報告', targetYm, prevYm, lyYm, nextYm, periodStr: `${mStart} 〜 ${mEnd}`,
    generatedAt: Utilities.formatDate(new Date(), 'Asia/Tokyo', 'yyyy/MM/dd HH:mm'),
    currentFulfillment, nextFulfillment, dowBreakdown, clinicRanking,
    shiftOpsComparison, leaveStats, appSummary, cancelSummary,
    specialWage: { count: specialWageShifts.length, hours: specialWageHours },
    allowances, newFaces, churnSigns, freqChanges
  };
}