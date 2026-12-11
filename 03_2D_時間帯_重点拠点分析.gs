/**
 * ============================================================================
 * 03_2D_時間帯_重点拠点分析.gs
 * - 年末年始（12/31〜1/3：10:00-19:00営業）の閉院時刻・営業時間スロットに完全対応
 * - 月次重点対策拠点ランキングを「空き枠時間の大きい順（降順）」に統一
 * ============================================================================
 */

function buildShiftIntervalsIndexForRange_(allShifts, startStr, endStr, ctx) {
  const map = new Map();
  allShifts.forEach(s => {
    if (s.d < startStr || s.d > endStr || s.isYukyu || s.isKekkin || s.dp !== '小児科') return;
    const cLabel = formatAbsenceClinicLabel_(s.canonicalClinic, s.dp, ctx);
    const key = `${s.d}_${cLabel}`;
    if (!map.has(key)) map.set(key, []);
    map.get(key).push(s.iv || s.t || '');
  });
  return map;
}

function calcClinicDaySlotBreakdown_(dStr, cLabel, gapMin, ivList, ctxOpt) {
  if (gapMin <= 0) return { amMin: 0, pmMin: 0, ntMin: 0, isFullDayGap: false };

  let closeMin, sessions;
  if (typeof getClinicRequiredTimeSlotsForDate_ === 'function') {
    const slotCfg = getClinicRequiredTimeSlotsForDate_(dStr, cLabel, ctxOpt);
    closeMin = slotCfg.closeMin;
    sessions = slotCfg.slots;
  } else {
    const mmdd = String(dStr || '').slice(5, 10);
    const isSpecial = (mmdd === '12/31' || mmdd === '01/01' || mmdd === '01/02' || mmdd === '01/03');
    closeMin = isSpecial ? 1140 : (cLabel.includes('北葛西') ? 1200 : 1260);
    sessions = isSpecial ? [[600, 780], [900, 1140]] : [[540, 780], [900, closeMin]];
  }

  const fullDayReqMin = sessions.reduce((s, [a, b]) => s + (b - a), 0);
  const isFullDayGap = Math.abs(gapMin - fullDayReqMin) <= 15;

  const cov = new Array(1440).fill(false);
  (ivList || []).forEach(ivStr => {
    String(ivStr).split('/').forEach(part => {
      const m = part.trim().match(/^(\d{1,2}):(\d{2})-(\d{1,2}):(\d{2})$/);
      if (m) {
        for (let min = Math.max(0, Number(m[1]) * 60 + Number(m[2])); min < Math.min(1440, Number(m[3]) * 60 + Number(m[4])); min++) cov[min] = true;
      }
    });
  });

  let blocks = [];
  sessions.forEach(([sMin, eMin]) => {
    let curStart = null;
    for (let min = sMin; min <= eMin; min++) {
      const isUncov = (min < eMin) && !cov[min];
      if (isUncov && curStart === null) curStart = min;
      else if (!isUncov && curStart !== null) {
        blocks.push({ s: curStart, e: min, dur: min - curStart });
        curStart = null;
      }
    }
  });

  if (blocks.length === 0) return { amMin: 0, pmMin: 0, ntMin: gapMin, isFullDayGap };

  let rawSum = blocks.reduce((acc, b) => acc + b.dur, 0);
  if (rawSum > gapMin && blocks.length >= 2) {
    const exactMatch = blocks.filter(b => Math.abs(b.dur - gapMin) <= 15);
    if (exactMatch.length === 1) { blocks = [exactMatch[0]]; rawSum = blocks[0].dur; }
  }
  const scale = rawSum > 0 ? (gapMin / rawSum) : 1;

  let amMin = 0, pmMin = 0, ntMin = 0;
  blocks.forEach(b => {
    const adjDur = b.dur * scale;
    if (b.e <= 780) { amMin += adjDur; return; }
    if (b.s <= 900 && b.e >= closeMin) {
      const pmSpan = Math.max(0, Math.min(closeMin, 1080) - 900);
      const pmRatio = (closeMin > 900) ? (pmSpan / (closeMin - 900)) : 1;
      pmMin += adjDur * pmRatio;
      ntMin += adjDur * (1 - pmRatio);
      return;
    }
    const wAm = Math.max(0, Math.min(b.e, 780) - Math.max(b.s, 540));
    const wPm = Math.max(0, Math.min(b.e, 1080) - Math.max(b.s, 780));
    const wNt = Math.max(0, Math.min(b.e, 1260) - Math.max(b.s, 1080));
    const wTot = wAm + wPm + wNt;
    if (wTot > 0) {
      amMin += adjDur * (wAm / wTot);
      pmMin += adjDur * (wPm / wTot);
      ntMin += adjDur * (wNt / wTot);
    } else {
      pmMin += adjDur;
    }
  });

  return { amMin: Math.round(amMin), pmMin: Math.round(pmMin), ntMin: Math.round(ntMin), isFullDayGap };
}

function formatExactCellSlotLabel_(amMin, pmMin, ntMin, allFullDayOnly, slotDays) {
  const tot = (Number(amMin) || 0) + (Number(pmMin) || 0) + (Number(ntMin) || 0);
  if (tot <= 0) return '-';
  if (allFullDayOnly && slotDays >= 1) return `終日${slotDays}日`;

  const fmtH = min => String(+(min / 60).toFixed(1));
  const allSlots = [
    { full: '午前', short: '前', min: Number(amMin) || 0 },
    { full: '午後', short: '後', min: Number(pmMin) || 0 },
    { full: '夜間', short: '夜', min: Number(ntMin) || 0 }
  ];

  let items = allSlots.filter(x => x.min >= 15);
  if (items.length === 0) {
    const nonZero = allSlots.filter(x => x.min > 0).sort((a, b) => b.min - a.min);
    return nonZero.length > 0 ? nonZero[0].full : '-';
  }
  if (items.length === 1) return items[0].full;
  if (items.length === 2) return `${items[0].short}${fmtH(items[0].min)}・${items[1].short}${fmtH(items[1].min)}`;
  return `${items[0].short}${fmtH(items[0].min)}/${items[1].short}${fmtH(items[1].min)}/${items[2].short}${fmtH(items[2].min)}`;
}

function formatCompact4wSlotTag_(amH, pmH, ntH) {
  const items = [
    { s: '前', h: +(amH || 0).toFixed(1) },
    { s: '後', h: +(pmH || 0).toFixed(1) },
    { s: '夜', h: +(ntH || 0).toFixed(1) }
  ].filter(x => x.h > 0).sort((a, b) => b.h - a.h);
  return items.length > 0 ? items.map(x => `${x.s}${x.h}`).join('/') : '0';
}

function buildAreaGroupedAbsenceLines_(sortedEntries) {
  if (!sortedEntries || sortedEntries.length === 0) return ['・不在拠点なし（全拠点100%充足）'];
  const areaOrder = getStandardAreaOrder_();
  const byArea = new Map();

  sortedEntries.forEach(([cLabel, v]) => {
    const ar = v.area || 'その他';
    if (!byArea.has(ar)) byArea.set(ar, { totalMin: 0, items: [] });
    byArea.get(ar).totalMin += v.min;
    byArea.get(ar).items.push([ar === '内科' ? cLabel.replace('(内科)', '') : cLabel, v]);
  });

  const formatSameHours = items => {
    const byHour = new Map();
    items.forEach(([name, v]) => {
      const hStr = `${+(v.min / 60).toFixed(1)}h`;
      if (!byHour.has(hStr)) byHour.set(hStr, []);
      byHour.get(hStr).push(name);
    });
    return Array.from(byHour.entries()).map(([hStr, names]) => names.length >= 2 ? `${names.join('・')} 各${hStr}` : `${names[0]} ${hStr}`).join('、 ');
  };

  const lines = [];
  areaOrder.forEach(ar => {
    if (!byArea.has(ar)) return;
    const grp = byArea.get(ar);
    lines.push(`・${ar}（${grp.items.length}拠点 / 計${+(grp.totalMin / 60).toFixed(1)}h）：${formatSameHours(grp.items)}`);
  });
  return lines;
}

function buildWeeklyAbsenceCrossMatrix_(weekFulfillment, allShifts, ctx, wStart, wEnd, topLimit) {
  const totals = new Map();
  weekFulfillment.forEach(w => {
    Object.entries(w.clinicMapObj || {}).forEach(([clinic, obj]) => {
      if (clinic.includes('内科')) return;
      if (!totals.has(clinic)) {
        totals.set(clinic, { hours: 0, slots: 0, weeksActive: 0, amH: 0, pmH: 0, ntH: 0, area: obj.area || '' });
      }
      const t = totals.get(clinic);
      t.hours = +(t.hours + obj.hours).toFixed(1);
      t.slots += obj.slots;
      t.amH = +(t.amH + (obj.amHours || 0)).toFixed(1);
      t.pmH = +(t.pmH + (obj.pmHours || 0)).toFixed(1);
      t.ntH = +(t.ntH + (obj.ntHours || 0)).toFixed(1);
      if (obj.hours > 0) t.weeksActive++;
    });
  });

  const resolveKey = buildUnifiedDoctorKeyResolver_(allShifts);
  const ftHomeCount = new Map();
  allShifts.forEach(s => {
    if (s.docType !== '常勤' || s.isYukyu || s.isKekkin || s.d >= wStart || s.d < '2026/09/01') return;
    const docK = resolveKey(s);
    const cLabel = formatAbsenceClinicLabel_(s.canonicalClinic, s.dp, ctx);
    if (!ftHomeCount.has(docK)) ftHomeCount.set(docK, new Map());
    ftHomeCount.get(docK).set(cLabel, (ftHomeCount.get(docK).get(cLabel) || 0) + 1);
  });
  const docPrimaryClinic = new Map();
  for (const [docK, cMap] of ftHomeCount.entries()) {
    const top = Array.from(cMap.entries()).sort((a, b) => b[1] - a[1])[0];
    if (top) docPrimaryClinic.set(docK, top[0]);
  }

  const yukyuDaysByClinic = new Map();
  allShifts.forEach(s => {
    if (s.d < wStart || s.d > wEnd || (!s.isYukyu && !s.isKekkin)) return;
    const docK = resolveKey(s);
    const home = docPrimaryClinic.get(docK);
    if (home) {
      if (!yukyuDaysByClinic.has(home)) yukyuDaysByClinic.set(home, new Set());
      yukyuDaysByClinic.get(home).add(`${s.d}_${docK}`);
    }
  });

  const cancelDaysByClinic = new Map();
  const diffSh = ctx.ss.getSheetByName('シフト差分記録');
  if (diffSh && diffSh.getLastRow() >= 2) {
    diffSh.getRange(2, 1, diffSh.getLastRow() - 1, 9).getDisplayValues().forEach(r => {
      const workD = normalizeYmdForAgent_(r[1]);
      if (workD < wStart || workD > wEnd || !/キャンセル|欠勤/.test(String(r[8]))) return;
      const cLabel = formatAbsenceClinicLabel_(r[4], r[5], ctx);
      const docTag = canonicalizeDoctorKanjiForMatch_(r[6]) || String(r[7] || '');
      if (!cancelDaysByClinic.has(cLabel)) cancelDaysByClinic.set(cLabel, new Set());
      cancelDaysByClinic.get(cLabel).add(`${workD}_${docTag}`);
    });
  }

  const selectedTop = Array.from(totals.entries()).sort((a, b) => b[1].hours - a[1].hours).slice(0, topLimit);
  selectedTop.sort((a, b) => compareByStandardAreaOrder_(a[1].area, b[1].area) || (b[1].hours - a[1].hours));

  return selectedTop.map(([clinic, tot]) => {
    const pHead = tot.weeksActive >= 3 ? `常在${tot.weeksActive}週` : `特定${tot.weeksActive}週`;
    const slotCompact = formatCompact4wSlotTag_(tot.amH, tot.pmH, tot.ntH);
    const line1 = `${pHead} (${slotCompact}h)`;

    const factors = [];
    const cCnt = cancelDaysByClinic.has(clinic) ? cancelDaysByClinic.get(clinic).size : 0;
    const yCnt = yukyuDaysByClinic.has(clinic) ? yukyuDaysByClinic.get(clinic).size : 0;
    if (cCnt > 0) factors.push(`取消${cCnt}件`);
    if (yCnt > 0) factors.push(`常勤有給${yCnt}件`);
    if (factors.length === 0) factors.push(tot.weeksActive >= 3 ? '固定枠不足・未応募' : '募集枠未充足');

    return {
      clinic, area: tot.area, totalHours: tot.hours, totalSlots: tot.slots,
      reasonSummary: `${line1}\n${factors.join('・')}`,
      weeklyCells: weekFulfillment.map(w => {
        const c = (w.clinicMapObj || {})[clinic];
        return c ? `${c.hours}h\n${c.slotLabel}` : '-';
      })
    };
  });
}

function buildClinicFulfillmentRanking_(dailyMap, startStr, endStr, topLimit, ctx, allShifts) {
  const summary = summarizeFulfillmentForPeriod_(dailyMap, startStr, endStr, '月間', ctx, allShifts || []);
  const entries = Object.entries(summary.clinicMapObj || {}).filter(([k]) => !k.includes('内科'));

  // 空き枠時間の大きい順（降順）のまま上位8拠点を出力
  const topEntries = entries
    .sort((a, b) => (b[1].hours - a[1].hours) || compareByStandardAreaOrder_(a[1].area, b[1].area))
    .slice(0, topLimit)
    .map(([clinic, obj]) => ({
      clinic, area: obj.area, gapHours: obj.hours, slots: obj.slots,
      slotLabel: obj.slotLabel,
      slotDetail: `${formatCompact4wSlotTag_(obj.amHours, obj.pmHours, obj.ntHours)}h`
    }));

  return {
    worstList: topEntries,
    totalAbsenceClinics: entries.length,
    fullFulfilledNote: entries.length === 0 ? '全拠点100%充足' : `不在発生 ${entries.length}拠点以外はすべて100%充足`
  };
}