/**
 * ============================================================================
 * 03_2A1_有給欠勤_曜日喪失分析.gs
 * - 有給集計に「常勤 vs 定期非常勤」および「平日 vs 土日祝」の件数・時間・実人数を完備
 * - 曜日別マトリクス＆要注意日抽出にも常勤/定期非常勤の有給内訳を追加
 * ============================================================================
 */

function buildLeaveDoctorCategoryResolver_(allShifts, ctx, resolveDocKey) {
  const docTimeline = new Map();
  const toMs = ymd => new Date(ymd).getTime();

  (allShifts || []).forEach(s => {
    if (s.isYukyu || s.isKekkin) return;
    const dk = resolveDocKey(s);
    if (!docTimeline.has(dk)) docTimeline.set(dk, []);
    docTimeline.get(dk).push({
      ms: toMs(s.d), d: s.d,
      isZeroFtWork: (s.docType === '常勤' && s.wageNum === 0),
      isPaidWork: (s.wageNum > 0 && !s.isShoteiKyushutsu),
      isRegPart: (s.docType === '定期非常勤' && s.wageNum > 0)
    });
  });

  const ftMaster = (ctx && ctx.ftWages) ? ctx.ftWages : { byId: new Map(), byName: new Map() };

  return s => {
    const cleanId = normalizeLicenseKeyForMaster_(s.id);
    const recs = (cleanId && ftMaster.byId.get(cleanId)) || (!cleanId && s.normName ? ftMaster.byName.get(s.normName) : null);
    if (recs && recs.length > 0) {
      if (recs.some(r => s.d >= r.hireDate && s.d <= r.retireDate)) return 'FT';
    }

    const dk = resolveDocKey(s);
    const list = docTimeline.get(dk) || [];
    const targetMs = toMs(s.d), DAY_MS = 86400000;
    let ftNearCnt = 0, paidBeforeCnt = 0, paidAfterCnt = 0, regPartCnt = 0;

    for (let i = 0; i < list.length; i++) {
      const item = list[i];
      const diffDays = (item.ms - targetMs) / DAY_MS;
      if (item.isZeroFtWork && diffDays >= -120 && diffDays <= 60) ftNearCnt++;
      if (item.isPaidWork) {
        if (diffDays <= 0 && diffDays >= -240) paidBeforeCnt++;
        if (diffDays > 0 && diffDays <= 90) paidAfterCnt++;
      }
      if (item.isRegPart && diffDays >= -240 && diffDays <= 90) regPartCnt++;
    }

    if (ftNearCnt > 0) return 'FT';
    const hasSpRule = Boolean(ctx && ctx.specialDocs && ((cleanId && ctx.specialDocs.byId.get(cleanId)) || ctx.specialDocs.byName.get(s.normName)));
    if (regPartCnt > 0 || paidBeforeCnt >= 2 || (hasSpRule && (paidBeforeCnt + paidAfterCnt) > 0)) return 'PART_REG';
    return 'FT';
  };
}

function summarizeLeaveInPeriod_(allShifts, startStr, endStr, resolveKey, resolveLeaveCat, ctxOpt) {
  let ftYukyuDays = 0, partYukyuDays = 0, kekkinDays = 0;
  let partYukyuMin = 0, ftYukyuMin = 0, kekkinMin = 0;
  let wkYukyuDays = 0, wkYukyuMin = 0, holYukyuDays = 0, holYukyuMin = 0;

  const allDocSet = new Set(), partYukyuDocSet = new Set(), ftYukyuDocSet = new Set(), kekkinDocSet = new Set();
  const wkYukyuDocSet = new Set(), holYukyuDocSet = new Set();
  const seenDayDoc = new Set();
  const holidaySet = (ctxOpt && ctxOpt.holidays) ? ctxOpt.holidays : new Set();

  allShifts.forEach(s => {
    if (s.d < startStr || s.d > endStr || (!s.isYukyu && !s.isKekkin)) return;
    const dk = resolveKey(s);
    const dayKey = `${s.d}_${dk}_${s.isKekkin ? 'K' : 'Y'}`;
    if (seenDayDoc.has(dayKey)) return;
    seenDayDoc.add(dayKey);

    allDocSet.add(dk);
    const estMin = s.workMin > 0 ? s.workMin : 540;
    if (s.isKekkin) {
      kekkinDays++;
      kekkinMin += estMin;
      kekkinDocSet.add(dk);
    } else {
      const cat = resolveLeaveCat ? resolveLeaveCat(s) : (s.docType === '常勤' ? 'FT' : 'PART_REG');
      if (cat === 'PART_REG') {
        partYukyuDays++; partYukyuMin += estMin; partYukyuDocSet.add(dk);
      } else {
        ftYukyuDays++; ftYukyuMin += estMin; ftYukyuDocSet.add(dk);
      }

      const dow = new Date(s.d).getDay();
      const isWeHol = (dow === 0 || dow === 6 || holidaySet.has(s.d));
      if (isWeHol) {
        holYukyuDays++; holYukyuMin += estMin; holYukyuDocSet.add(dk);
      } else {
        wkYukyuDays++; wkYukyuMin += estMin; wkYukyuDocSet.add(dk);
      }
    }
  });

  const yukyuDays = ftYukyuDays + partYukyuDays;
  const yukyuHours = +((ftYukyuMin + partYukyuMin) / 60).toFixed(1);
  const yukyuUu = new Set([...ftYukyuDocSet, ...partYukyuDocSet]).size;

  return {
    totalDays: yukyuDays + kekkinDays,
    yukyuDays, yukyuHours, yukyuUu,
    ftYukyuDays, partYukyuDays,
    wkYukyuDays, wkYukyuHours: +(wkYukyuMin / 60).toFixed(1), wkYukyuUu: wkYukyuDocSet.size,
    holYukyuDays, holYukyuHours: +(holYukyuMin / 60).toFixed(1), holYukyuUu: holYukyuDocSet.size,
    kekkinDays, kekkinHours: +(kekkinMin / 60).toFixed(1), kekkinUu: kekkinDocSet.size,
    uu: allDocSet.size, ftYukyuUu: ftYukyuDocSet.size, partYukyuUu: partYukyuDocSet.size,
    partYukyuHours: +(partYukyuMin / 60).toFixed(1), ftYukyuHours: +(ftYukyuMin / 60).toFixed(1)
  };
}

function buildPartTimeYukyuFiscalComparison_(allShifts, cutoffDateStr, resolveKey, resolveLeaveCat, ctxOpt) {
  const y = Number(cutoffDateStr.slice(0, 4)), m = Number(cutoffDateStr.slice(5, 7));
  const curFy = m >= 4 ? y : y - 1, prevFy = curFy - 1;
  const curFyStart = `${curFy}/04/01`, prevFyStart = `${prevFy}/04/01`, prevFyFullEnd = `${curFy}/03/31`;
  const prevSameCutoff = `${y - 1}${cutoffDateStr.slice(4)}`;
  const calcMonths = (st, ed) => Math.max(1, ((new Date(ed).getTime() - new Date(st).getTime()) / (86400000 * 30.4375)));

  const curYtd = summarizeLeaveInPeriod_(allShifts, curFyStart, cutoffDateStr, resolveKey, resolveLeaveCat, ctxOpt);
  const prevYtd = summarizeLeaveInPeriod_(allShifts, prevFyStart, prevSameCutoff, resolveKey, resolveLeaveCat, ctxOpt);
  const prevFull = summarizeLeaveInPeriod_(allShifts, prevFyStart, prevFyFullEnd, resolveKey, resolveLeaveCat, ctxOpt);

  return {
    curFyLabel: `${curFy}年度(4/1~${cutoffDateStr.slice(5)})`,
    prevFySameLabel: `${prevFy}年度同期(4/1~${prevSameCutoff.slice(5)})`,
    prevFyFullLabel: `${prevFy}年度通期`,
    curYtd, prevYtd, prevFull,
    curMonthlyAvgDays: +(curYtd.partYukyuDays / calcMonths(curFyStart, cutoffDateStr)).toFixed(1),
    prevFullMonthlyAvgDays: +(prevFull.partYukyuDays / 12).toFixed(1),
    diffYtdDays: curYtd.partYukyuDays - prevYtd.partYukyuDays,
    diffYtdHours: +(curYtd.partYukyuHours - prevYtd.partYukyuHours).toFixed(1),
    diffYtdUu: curYtd.partYukyuUu - prevYtd.partYukyuUu
  };
}

function buildHorizonLossAndFulfillmentAnalysis_(dailyMap, allShifts, ctx, startStr, endStr, resolveKey, resolveLeaveCat) {
  const weekdays = ['日', '月', '火', '水', '木', '金', '土'];
  const shiftsByDate = new Map();
  allShifts.forEach(s => {
    if (s.d < startStr || s.d > endStr) return;
    if (!shiftsByDate.has(s.d)) shiftsByDate.set(s.d, []);
    shiftsByDate.get(s.d).push(s);
  });

  const toH = min => +(min / 60).toFixed(1);
  const toPct = (num, den) => den > 0 ? +((num / den) * 100).toFixed(1) : 0;
  const dayRecords = [];

  for (let d = new Date(startStr); d <= new Date(endStr); d.setDate(d.getDate() + 1)) {
    const dStr = Utilities.formatDate(d, 'Asia/Tokyo', 'yyyy/MM/dd');
    const dowIdx = d.getDay();
    const isHol = ctx.holidays.has(dStr);
    const dowLabel = isHol && dowIdx !== 0 ? `${weekdays[dowIdx]}･祝` : weekdays[dowIdx];
    const bucketKey = (dowIdx === 0 || isHol) ? '日・祝' : `${weekdays[dowIdx]}曜`;

    const dm = dailyMap.get(dStr) || { pedReqMin: 0, pedGapMin: 0, filled2ndMin: 0, req2ndMin: 0 };
    const list = shiftsByDate.get(dStr) || [];

    let fixedWorkedMin = 0, spotFilledMin = 0;
    let yukyuMin = 0, ftYukyuMin = 0, partYukyuMin = 0, kekkinMin = 0;
    const yukyuSet = new Set(), ftYukyuSet = new Set(), partYukyuSet = new Set(), kekkinSet = new Set();
    const seenLeaveKey = new Set();

    list.forEach(s => {
      const dk = resolveKey(s);
      if (s.isYukyu || s.isKekkin) {
        const lk = `${dk}_${s.isKekkin ? 'K' : 'Y'}`;
        if (seenLeaveKey.has(lk)) return;
        seenLeaveKey.add(lk);
        const m = s.workMin > 0 ? s.workMin : 540;
        if (s.isKekkin) {
          kekkinMin += m; kekkinSet.add(dk);
        } else {
          yukyuMin += m; yukyuSet.add(dk);
          if (resolveLeaveCat(s) === 'PART_REG') { partYukyuMin += m; partYukyuSet.add(dk); }
          else { ftYukyuMin += m; ftYukyuSet.add(dk); }
        }
        return;
      }
      if (s.dp !== '小児科' || s.workMin <= 0) return;
      const isFixed = (s.docType === '常勤' && !s.isShoteiKyushutsu && s.wageNum === 0) || (s.docType === '定期非常勤' && s.isScheduledRegular);
      if (isFixed) fixedWorkedMin += s.workMin;
      else spotFilledMin += s.workMin;
    });

    const req1stMin = dm.pedReqMin || 0;
    const gap1stMin = dm.pedGapMin || 0;
    const filled1stMin = Math.max(0, req1stMin - gap1stMin);
    const filled2ndMin = dm.filled2ndMin || 0;
    const unfilled2ndMin = Math.max(0, (dm.req2ndMin || 0) > filled2ndMin ? (dm.req2ndMin - filled2ndMin) : 0);
    const totalReqAllMin = req1stMin + filled2ndMin + unfilled2ndMin;
    const totalFilledAllMin = filled1stMin + filled2ndMin;
    const potentialFixedMin = fixedWorkedMin + yukyuMin + kekkinMin;
    const lostTotalMin = yukyuMin + kekkinMin;

    dayRecords.push({
      dStr, dowIdx, isHol, dowLabel, bucketKey,
      req1stMin, gap1stMin, filled1stMin, totalReqAllMin, totalFilledAllMin,
      fixedWorkedMin, spotFilledMin, potentialFixedMin,
      yukyuMin, ftYukyuMin, partYukyuMin, kekkinMin, lostTotalMin,
      yukyuUu: yukyuSet.size, ftYukyuUu: ftYukyuSet.size, partYukyuUu: partYukyuSet.size, kekkinUu: kekkinSet.size
    });
  }

  const bucketOrder = ['月曜', '火曜', '水曜', '木曜', '金曜', '土曜', '日・祝'];
  const dowRows = bucketOrder.map(bKey => {
    const sub = dayRecords.filter(r => r.bucketKey === bKey);
    const sum = k => sub.reduce((a, x) => a + (x[k] || 0), 0);
    const req1 = sum('req1stMin'), allReq = sum('totalReqAllMin'), allFil = sum('totalFilledAllMin');
    const gap1 = sum('gap1stMin'), potFix = sum('potentialFixedMin');
    const yMin = sum('yukyuMin'), kMin = sum('kekkinMin');

    return {
      bucket: bKey,
      days: sub.length,
      req1stH: Math.round(req1 / 60),
      allReqH: Math.round(allReq / 60),
      allFilledH: Math.round(allFil / 60),
      allRate: toPct(allFil, allReq),
      rate1st: toPct(Math.max(0, req1 - gap1), req1),
      gap1stH: toH(gap1),
      yukyuH: toH(yMin),
      yukyuUu: sum('yukyuUu'),
      ftYukyuCnt: sum('ftYukyuUu'),
      partYukyuCnt: sum('partYukyuUu'),
      yukyuRate: toPct(yMin, potFix),
      kekkinH: toH(kMin),
      kekkinUu: sum('kekkinUu'),
      kekkinRate: toPct(kMin, potFix)
    };
  });

  const twoWeeksLimit = dayRecords.length >= 14 ? dayRecords[13].dStr : endStr;
  const scoredDays = dayRecords
    .filter(r => r.req1stMin > 0 && (r.gap1stMin >= 900 || (r.dStr <= twoWeeksLimit && (r.isHol || r.dowIdx === 0 || r.dowIdx === 6) && r.lostTotalMin >= 3600)))
    .map(r => {
      const holBonus = (r.dStr <= twoWeeksLimit && (r.isHol || r.dowIdx === 0)) ? 1800 : 0;
      const score = r.gap1stMin * 2 + r.lostTotalMin * 0.6 + holBonus;
      let causeTag = 'スポット募集枠残';
      if (r.kekkinMin > r.yukyuMin && r.kekkinMin >= 1800) causeTag = '定期欠勤集中';
      else if (r.yukyuMin >= 2400 && r.yukyuMin >= r.gap1stMin) causeTag = '有給集中';
      else if (r.lostTotalMin >= r.gap1stMin && r.lostTotalMin >= 2400) causeTag = '有給+欠勤重複';

      return {
        dStr: r.dStr,
        shortDate: `${r.dStr.slice(5)}(${r.dowLabel})`,
        req1stH: Math.round(r.req1stMin / 60),
        allReqH: toH(r.totalReqAllMin),
        allFilledH: toH(r.totalFilledAllMin),
        allRate: toPct(r.totalFilledAllMin, r.totalReqAllMin),
        rate1st: toPct(r.filled1stMin, r.req1stMin),
        gap1stH: toH(r.gap1stMin),
        potFixedH: toH(r.potentialFixedMin),
        yukyuH: toH(r.yukyuMin),
        yukyuUu: r.yukyuUu,
        ftYukyuUu: r.ftYukyuUu,
        partYukyuUu: r.partYukyuUu,
        yukyuRate: toPct(r.yukyuMin, r.potentialFixedMin),
        kekkinH: toH(r.kekkinMin),
        kekkinUu: r.kekkinUu,
        kekkinRate: toPct(r.kekkinMin, r.potentialFixedMin),
        spotFilledH: toH(r.spotFilledMin),
        causeTag,
        _score: score
      };
    })
    .sort((a, b) => b._score - a._score)
    .slice(0, 6)
    .sort((a, b) => a.dStr.localeCompare(b.dStr));

  return { dowRows, highlightDays: scoredDays };
}