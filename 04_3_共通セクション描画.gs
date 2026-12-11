/**
 * ============================================================================
 * 04_3_共通セクション描画.gs
 * - キャンセル週別集約の週番号を基準開始日（今週月曜 or 月初1日）から算出し、月初に空白週があっても正しい週番号を表示
 * ============================================================================
 */

function shortClinicText_(val) {
  return String(val === null || val === undefined ? '' : val).replace(/千葉ニュータウン中央/g, '千葉NT');
}

function getToneByRate_(rate) {
  if (rate === null || rate === undefined || isNaN(rate)) return 'info';
  if (rate >= 99.95) return 'ok';
  if (rate >= 95.0) return 'warn';
  return 'ng';
}

function fmtSignedNum_(diff, unit) {
  if (diff === null || diff === undefined || isNaN(diff)) return '-';
  const d = +Number(diff).toFixed(1);
  if (d === 0) return `±0${unit}`;
  return `${d > 0 ? '+' : ''}${d}${unit}`;
}

function fmtSignedYenInline_(diffYen) {
  if (diffYen === null || diffYen === undefined || isNaN(diffYen)) return '-';
  const d = Math.round(Number(diffYen));
  if (d === 0) return '±¥0';
  return `${d > 0 ? '+' : '-'}¥${Math.abs(d).toLocaleString()}`;
}

function fmtDiffSimple_(curr, past, unit, isYen) {
  const cVal = Number(curr || 0);
  const pVal = Number(past || 0);
  if (past === null || past === undefined || pVal === 0) return '-';
  const diff = +(cVal - pVal).toFixed(1);
  const pastDisp = isYen ? `¥${Math.round(pVal).toLocaleString()}` : `${pVal}${unit}`;
  if (diff === 0) return `${pastDisp} (±0)`;
  const sign = diff > 0 ? '+' : '-';
  const absVal = Math.abs(diff);
  const diffDisp = isYen ? `¥${Math.round(absVal).toLocaleString()}` : `${absVal}${unit}`;
  return `${pastDisp} (${sign}${diffDisp})`;
}

function fmtWageWithYoY_(currWage, lyWage) {
  const cVal = Math.round(Number(currWage || 0));
  if (!cVal) return '-';
  const base = `¥${cVal.toLocaleString()}`;
  const lVal = Math.round(Number(lyWage || 0));
  if (!lVal) return base;
  const diff = cVal - lVal;
  if (diff === 0) return `${base} (±0)`;
  return `${base} (${diff > 0 ? '+' : '-'}¥${Math.abs(diff).toLocaleString()})`;
}

function fmtHoursAndShare_(hoursVal, pctVal) {
  const h = Math.round(Number(hoursVal || 0) * 10) / 10;
  const p = Number(pctVal || 0).toFixed(1);
  return `${h.toLocaleString()}h (${p}%)`;
}

function createEmptyMacroOpsFallback_() {
  return {
    avgWage: 0, avgWageGross: 0, avgWageFtOnly: 0, avgWagePartOnly: 0, avgWage2nd: 0, wageStdDev: 0,
    baseCount: 0,
    uu: { total: 0, nonReg: 0, fullTime: 0, ftHol: 0, regPart: 0, spot: 0, spotDir: 0, spotAgc: 0, reg: 0, part: 0, dir: 0, agc: 0, hol: 0 },
    enrolled: { reg: 0, part: 0 },
    ratioPct: { reg: 0, part: 0, dir: 0, agc: 0, hol: 0 },
    hours: { total: 0, fixed: 0, recruit: 0, reg: 0, part: 0, dir: 0, agc: 0, hol: 0 },
    twoDocHours: 0, twoDocBaseCount: 0, overtimeHours: 0, hires: { direct: 0, agency: 0 }
  };
}

function getSafeAreaOps_(periodMap, areaKey) {
  return (periodMap && periodMap[areaKey]) ? periodMap[areaKey] : createEmptyMacroOpsFallback_();
}

function buildSideBySideAppRows_(a) {
  const safeA = a || {};
  const totalCnt = Number(safeA.totalCount || 0);
  const fmtShareWithUu = (cnt, uu) => {
    const c = Number(cnt || 0), u = Number(uu || 0);
    const pct = totalCnt > 0 ? Math.round((c / totalCnt) * 100) : 0;
    return `${c}件 / ${u}名 (${pct}%)`;
  };

  const byLt = safeA.byLeadTime || {}, byLtUu = safeA.byLeadTimeUu || {};
  const byAr = safeA.byArea || {}, byArUu = safeA.byAreaUu || {};

  const left = [
    ['直接応募', fmtShareWithUu(safeA.directCount, safeA.directUu)],
    ['紹介会社経由', fmtShareWithUu(safeA.agencyCount, safeA.agencyUu)],
    ...Object.entries(byLt).map(([lt, cnt]) => [`勤務日の${lt}`, fmtShareWithUu(cnt, byLtUu[lt])])
  ];

  const fixedAreas = ['東京', '神奈川', '千葉', '茨城', '埼玉', '関西'];
  const right = fixedAreas.map(ar => [ar, fmtShareWithUu(byAr[ar] || 0, byArUu[ar] || 0)]);
  if (byAr['その他']) right.push(['その他', fmtShareWithUu(byAr['その他'], byArUu['その他'])]);

  const maxLen = Math.max(left.length, right.length);
  const rows = [];
  for (let i = 0; i < maxLen; i++) rows.push([...(left[i] || ['-', '-']), ...(right[i] || ['-', '-'])]);
  return rows;
}

function buildWeeklyGroupedCancelRows_(rawRows, baseStartDateStr) {
  if (!Array.isArray(rawRows) || rawRows.length === 0) return [];

  const getMondayAndSunday = ymdStr => {
    const [y, m, d] = String(ymdStr).split('/').map(Number);
    const dt = new Date(y, m - 1, d);
    const dow = dt.getDay();
    const diffToMon = dow === 0 ? -6 : 1 - dow;
    const mon = new Date(y, m - 1, d + diffToMon);
    const sun = new Date(mon.getFullYear(), mon.getMonth(), mon.getDate() + 6);
    const fmtYmd = x => Utilities.formatDate(x, 'Asia/Tokyo', 'yyyy/MM/dd');
    return { mon, monStr: fmtYmd(mon), sunStr: fmtYmd(sun) };
  };

  const weekMap = new Map();
  rawRows.forEach(r => {
    if (!r || !r.workD) return;
    const cClean = shortClinicText_(r.clinic).trim();
    if (!cClean || /^(欠勤|欠勤枠|有給|有休|休暇|拠点未記載|-)$/.test(cClean)) return;

    const { monStr, sunStr } = getMondayAndSunday(r.workD);
    if (!weekMap.has(monStr)) {
      weekMap.set(monStr, {
        monStr, sunStr,
        count: 0, docSet: new Set(),
        lostHours: 0, urgentCount: 0, urgentHours: 0,
        catCounts: { 'スポット': 0, '定期非常勤': 0, '常勤': 0 },
        items: []
      });
    }
    const g = weekMap.get(monStr);
    const hVal = Math.abs(parseFloat(String(r.lostStr || '0').replace(/[^0-9.]/g, '')) || 0);

    g.count++;
    g.docSet.add(String(r.docName || '').replace(/先生$/, '').trim());
    g.lostHours = +(g.lostHours + hVal).toFixed(1);
    if (r.isUrgent || (r.daysBefore !== undefined && r.daysBefore <= 7)) {
      g.urgentCount++;
      g.urgentHours = +(g.urgentHours + hVal).toFixed(1);
    }

    const cat = r.docCategory || (/常勤/.test(r.detailLabel) ? '常勤' : (/定期/.test(r.detailLabel) ? '定期非常勤' : 'スポット'));
    g.catCounts[cat] = (g.catCounts[cat] || 0) + 1;

    g.items.push({
      workD: r.workD,
      mmdd: r.workD.slice(5),
      clinic: cClean,
      docName: r.docName,
      shortType: /短縮/.test(r.detailLabel) ? '時間短縮' : (/常勤/.test(cat) ? '常勤欠勤' : (/定期/.test(cat) ? '定期欠勤' : '取消')),
      lostH: hVal
    });
  });

  if (weekMap.size === 0) return [];

  const sortedMons = Array.from(weekMap.keys()).sort();
  const anchorStr = baseStartDateStr || sortedMons[0];
  const anchorMon = getMondayAndSunday(anchorStr).mon;

  return sortedMons.map(monKey => {
    const g = weekMap.get(monKey);
    const [my, mm, md] = monKey.split('/').map(Number);
    const curMon = new Date(my, mm - 1, md);
    const weekNum = Math.max(1, Math.round((curMon.getTime() - anchorMon.getTime()) / (7 * 86400000)) + 1);

    const periodLabel = `第${weekNum}週\n${g.monStr.slice(5)}~${g.sunStr.slice(5)}`;
    const countLabel = `${g.count}件 / ${g.docSet.size}名`;
    const lostLabel = g.urgentCount > 0
      ? `-${g.lostHours.toFixed(1)}h\n直前${g.urgentCount}件(-${g.urgentHours}h)`
      : `-${g.lostHours.toFixed(1)}h\n直前7日内なし`;

    const catLines = [];
    if (g.catCounts['スポット'] > 0) catLines.push(`スポット ${g.catCounts['スポット']}件`);
    if (g.catCounts['定期非常勤'] > 0) catLines.push(`定期非常勤 ${g.catCounts['定期非常勤']}件`);
    if (g.catCounts['常勤'] > 0) catLines.push(`常勤 ${g.catCounts['常勤']}件`);
    const catSummary = catLines.join('\n') || '-';

    g.items.sort((a, b) => a.workD.localeCompare(b.workD) || (b.lostH - a.lostH));
    const MAX_SHOW = 3;
    const shown = g.items.slice(0, MAX_SHOW).map(it => `${it.mmdd} 【${it.clinic}】 ${it.docName}（${it.shortType} -${it.lostH}h）`);
    const restCnt = g.items.length - MAX_SHOW;
    if (restCnt > 0) shown.push(`ほか ${restCnt}件`);

    return [periodLabel, countLabel, lostLabel, catSummary, shown.join('\n')];
  });
}

function appendCancelDetailSection_(body, c, sectionTitle, extraSummaryPrefix, flowOpt, baseStartDateStr) {
  const safeC = c || { totalCount: 0, totalLostHours: 0, urgentCount: 0, urgentHours: 0, autoDetectedCount: 0, moveCount: 0, moveHours: 0, byDocCategory: {}, byTiming: {}, rows: [], details: [] };
  const dc = safeC.byDocCategory || {};
  const catParts = ['スポット', '定期非常勤', '常勤'].filter(k => (dc[k] || 0) > 0).map(k => `${k}:${dc[k]}件`).join(' / ');
  const nonZeroTimings = Object.entries(safeC.byTiming || {}).filter(([, v]) => v > 0).map(([k, v]) => `${k}:${v}件`).join('・');

  const prefix = extraSummaryPrefix ? `${extraSummaryPrefix} ｜ ` : '';
  const urgentTag = (safeC.urgentCount || 0) > 0 ? `直前7日以内:${safeC.urgentCount}件(-${safeC.urgentHours || 0}h)` : `時期:${nonZeroTimings || 'なし'}`;
  const moveTag = (safeC.moveCount || 0) > 0 ? ` ｜ 他拠点移動:${safeC.moveCount}枠(${safeC.moveHours}h)` : '';

  const subCaption = safeC.totalCount > 0
    ? `月〜日の週単位で実拠点のみ集約 ｜ ${prefix}${urgentTag} ｜ 内訳：${catParts || '集計済'}${moveTag}`
    : `${prefix}対象期間内のキャンセル・急遽欠勤なし${moveTag}`;

  let sourceRows = Array.isArray(safeC.rows) ? safeC.rows : [];
  if (sourceRows.length === 0 && Array.isArray(safeC.details) && safeC.details.length > 0) {
    sourceRows = safeC.details.map(line => {
      const m = String(line).match(/^(\S+)【([^】]+)】(.+?)\s*\[(.+?)\s*\/\s*(\d+)日前\s*\/\s*(.+?)\]$/);
      if (!m) return null;
      const daysB = Number(m[5] || 99);
      return { workD: m[1], clinic: m[2], docName: m[3], detailLabel: m[4], daysBefore: daysB, isUrgent: daysB <= 7, lostStr: m[6] };
    }).filter(Boolean);
  }

  const weeklyRows = buildWeeklyGroupedCancelRows_(sourceRows, baseStartDateStr);
  const headers = ['対象週 (月〜日)', '件数 / 人数', '減少時間 (直前分)', '医師区分内訳', '主な発生拠点・医師名・減少時間'];
  const tblOpts = { colWidths: [68, 60, 82, 84, 222], aligns: ['L', 'L', 'L', 'L', 'L'], multiLineCols: [3, 4], boldFirstCol: true, fontSize: 8, cellPadV: 2.5 };

  if (flowOpt) flowOpt.prepareSectionWithTable(true, headers, weeklyRows, tblOpts);
  if (sectionTitle) appendSectionHeader_(body, sectionTitle, subCaption, flowOpt);
  appendStyledDataTable_(body, headers, weeklyRows, tblOpts, flowOpt);
}

function buildGroupedNewFaceRows_(newFaces) {
  const nf = newFaces || { newDocs: [], returnDocs: [] };
  const byDate = new Map();
  const weekdays = ['日', '月', '火', '水', '木', '金', '土'];

  const ensureDate = dateStr => {
    if (!byDate.has(dateStr)) byDate.set(dateStr, { date: dateStr, newItems: [], retItems: [] });
    return byDate.get(dateStr);
  };

  (nf.newDocs || []).forEach(d => {
    const routeLabel = d.route === '紹介会社' ? '紹介' : '直接';
    ensureDate(d.date).newItems.push(`${d.name}先生（${shortClinicText_(d.clinic)}・${routeLabel}）`);
  });

  (nf.returnDocs || []).forEach(d => {
    const routeLabel = d.route === '紹介会社' ? '紹介' : '直接';
    const extra = d.note ? `［${d.note}］` : '';
    ensureDate(d.date).retItems.push(`${d.name}先生（${shortClinicText_(d.clinic)}・${routeLabel}）${extra}`);
  });

  return Array.from(byDate.values())
    .sort((a, b) => a.date.localeCompare(b.date))
    .map(g => {
      const dObj = new Date(g.date);
      const dow = !isNaN(dObj.getTime()) ? `(${weekdays[dObj.getDay()]})` : '';
      const nCnt = g.newItems.length, rCnt = g.retItems.length;
      const isMixed = nCnt > 0 && rCnt > 0;

      let catLabel = '-';
      if (isMixed) catLabel = `新規${nCnt}・お久しぶり${rCnt}`;
      else if (nCnt > 0) catLabel = '新規（初勤務）';
      else catLabel = 'お久しぶり';

      const formattedList = isMixed
        ? [...g.newItems.map(x => `【新規】${x}`), ...g.retItems.map(x => `【お久しぶり】${x}`)]
        : [...g.newItems, ...g.retItems];

      return [`${g.date}${dow}`, catLabel, `${nCnt + rCnt}名`, formattedList.join('\n')];
    });
}

function appendNewFaceSectionWithCumulative_(body, newFaces, sectionTitle, emptyLabel, flowOpt) {
  const nf = newFaces || { newDocs: [], returnDocs: [], cumulative: null };
  const cum = nf.cumulative || null;
  const detailRows = buildGroupedNewFaceRows_(nf);
  const rows = detailRows.length > 0 ? [...detailRows] : [[emptyLabel || '該当なし', '-', '0名', '該当期間内の新規初勤務・1年超ぶり復帰医師はいません']];

  if (cum && cum.monthStats && cum.fyStats) {
    const ms = cum.monthStats, fy = cum.fyStats;
    rows.push([
      `当月合計 (${cum.monthYm || '-'})`,
      '新規 / お久しぶり',
      `計 ${ms.allTotal}名`,
      `新規 ${ms.newTotal}名 (直接${ms.newDir}・紹介${ms.newAgc}) ／ お久しぶり ${ms.retTotal}名 (直接${ms.retDir}・紹介${ms.retAgc})`
    ]);
    rows.push([
      '本年度累計',
      cum.fiscalYearLabel || '本年度(4月〜)',
      `計 ${fy.allTotal}名`,
      `新規 ${fy.newTotal}名 (直接${fy.newDir}・紹介${fy.newAgc}) ／ お久しぶり ${fy.retTotal}名 (直接${fy.retDir}・紹介${fy.retAgc})`
    ]);
  }

  const headers = ['対象日 / 集計区分', '内訳区分', '人数', '該当医師一覧 ／ 新規・お久しぶり獲得内訳'];
  const tblOpts = { colWidths: [88, 98, 44, 286], aligns: ['L', 'L', 'L', 'L'], multiLineCols: [3], boldFirstCol: true, fontSize: 8, cellPadV: 2 };

  if (flowOpt) flowOpt.prepareSectionWithTable(true, headers, rows, tblOpts);
  appendSectionHeader_(
    body,
    sectionTitle,
    '同日の新規・お久しぶり医師を集約表示（末尾に当月合計および本年度4月からの累計人数を併記）',
    flowOpt
  );
  appendStyledDataTable_(body, headers, rows, tblOpts, flowOpt);
}

function appendUnifiedAiReviewSection_(body, headerTitle, aiCommentary, flowOpt) {
  const rawText = String(aiCommentary || '').trim() || '■ AIレビュー未生成\n・本番実行時に実データに基づく分析が自動生成されます。';
  const cleanText = shortClinicText_(rawText);
  if (flowOpt) flowOpt.prepareAiSection(cleanText);
  appendSectionHeader_(body, headerTitle, '実績データに基づく構造評価・充足要因・次期推奨アクション', flowOpt);
  appendAiInsightCallout_(body, cleanText, flowOpt);
}