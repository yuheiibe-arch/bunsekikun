/**
 * ============================================================================
 * 04_3_共通セクション描画.gs
 * - 全テーブル左詰め（'L'）統一・折り返し防止フォーマット
 * - 『千葉ニュータウン中央』➔『千葉NT』の共通表示省略ヘルパー搭載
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

/**
 * 5区分構成比を1セル1行（約110pt以内）に確実に収める整数丸め表記
 */
function fmtCompactRatio5_(g) {
  const r = (g && g.ratioPct) ? g.ratioPct : { reg: 0, part: 0, dir: 0, agc: 0, hol: 0 };
  return `常${Math.round(r.reg)}/定${Math.round(r.part)}/直${Math.round(r.dir)}/紹${Math.round(r.agc)}/休${Math.round(r.hol)}%`;
}

function createEmptyMacroOpsFallback_() {
  return {
    avgWage: 0, avgWageGross: 0, avgWageFtOnly: 0, avgWagePartOnly: 0, avgWage2nd: 0, wageStdDev: 0,
    baseCount: 0, uu: { total: 0, nonReg: 0, hol: 0 }, enrolled: { reg: 0, part: 0 },
    ratioPct: { reg: 0, part: 0, dir: 0, agc: 0, hol: 0 },
    hours: { total: 0, fixed: 0, recruit: 0 },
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

function appendCancelDetailSection_(body, c, sectionTitle, extraSummaryPrefix) {
  const safeC = c || { totalCount: 0, totalLostHours: 0, urgentCount: 0, urgentHours: 0, autoDetectedCount: 0, moveCount: 0, moveHours: 0, byDocCategory: {}, byTiming: {}, rows: [], details: [] };
  const dc = safeC.byDocCategory || {};
  const catParts = ['スポット', '定期非常勤', '常勤'].filter(k => (dc[k] || 0) > 0).map(k => `${k}:${dc[k]}件`).join(' / ');
  const nonZeroTimings = Object.entries(safeC.byTiming || {}).filter(([, v]) => v > 0).map(([k, v]) => `${k}:${v}件`).join('・');

  const prefix = extraSummaryPrefix ? `${extraSummaryPrefix} ｜ ` : '';
  const urgentTag = (safeC.urgentCount || 0) > 0 ? `直前7日以内:${safeC.urgentCount}件(-${safeC.urgentHours || 0}h)` : `時期:${nonZeroTimings || 'なし'}`;
  const autoTag = (safeC.autoDetectedCount || 0) > 0 ? ` ｜ 変動検知:${safeC.autoDetectedCount}件` : '';
  const moveTag = (safeC.moveCount || 0) > 0 ? ` ｜ 他拠点移動:${safeC.moveCount}枠(${safeC.moveHours}h)` : '';

  const subCaption = safeC.totalCount > 0
    ? `${prefix}${urgentTag} ｜ 内訳：${catParts || '集計済'}${autoTag}${moveTag}`
    : `${prefix}対象期間内のキャンセル・急遽欠勤なし${moveTag}`;

  if (sectionTitle) appendSectionHeader_(body, sectionTitle, subCaption);

  let tableRows = [];
  if (Array.isArray(safeC.rows) && safeC.rows.length > 0) {
    tableRows = safeC.rows.slice(0, 12).map(r => [
      r.workD, shortClinicText_(r.clinic), r.docName, r.detailLabel, r.timing, r.lostStr
    ]);
  } else if (Array.isArray(safeC.details) && safeC.details.length > 0) {
    tableRows = safeC.details.slice(0, 12).map(line => {
      const m = String(line).match(/^(\S+)【([^】]+)】(.+?)\s*\[(.+?)\s*\/\s*(.+?)\s*\/\s*(.+?)\]$/);
      return m ? [m[1], shortClinicText_(m[2]), m[3], m[4], m[5], m[6]] : ['-', '-', shortClinicText_(line), '-', '-', '-'];
    });
  }

  appendStyledDataTable_(
    body,
    ['対象勤務日', '拠点（診療科）', '医師名', '医師区分・種別 ([変動検知]=履歴外)', '連絡時期', '減少時間'],
    tableRows,
    { colWidths: [66, 98, 90, 150, 56, 56], aligns: ['L', 'L', 'L', 'L', 'L', 'L'], boldFirstCol: false, fontSize: 8, cellPadV: 2.5 }
  );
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
    const shortRoute = d.route === '紹介会社' ? '紹' : '直';
    ensureDate(d.date).newItems.push(`${d.name}先生【${shortClinicText_(d.clinic)}/${shortRoute}】`);
  });

  (nf.returnDocs || []).forEach(d => {
    const shortRoute = d.route === '紹介会社' ? '紹' : '直';
    const extra = d.note ? `(${d.note})` : '';
    ensureDate(d.date).retItems.push(`${d.name}先生【${shortClinicText_(d.clinic)}/${shortRoute}】${extra}`);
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
      else if (nCnt > 0) catLabel = '新規(初勤務)';
      else catLabel = 'お久しぶり';

      const formattedList = isMixed
        ? [...g.newItems.map(x => `[新]${x}`), ...g.retItems.map(x => `[久]${x}`)]
        : [...g.newItems, ...g.retItems];

      return [`${g.date}${dow}`, catLabel, `${nCnt + rCnt}名`, formattedList.join(' ／ ')];
    });
}

function appendNewFaceSectionWithCumulative_(body, newFaces, sectionTitle, emptyLabel) {
  const nf = newFaces || { newDocs: [], returnDocs: [], cumulative: null };
  const cum = nf.cumulative || null;
  appendSectionHeader_(
    body,
    sectionTitle,
    '同日の新規・お久しぶり医師を1行に集約（混在日は [新]=新規初勤務 / [久]=お久しぶり復帰 で表記｜末尾に当月・本年度累計）'
  );

  const detailRows = buildGroupedNewFaceRows_(nf);
  const rows = detailRows.length > 0 ? [...detailRows] : [[emptyLabel || '該当なし', '-', '0名', '該当期間内の新規初勤務・1年超ぶり復帰医師はいません']];

  if (cum && cum.monthStats && cum.fyStats) {
    const ms = cum.monthStats, fy = cum.fyStats;
    rows.push([
      `当月合計 (${cum.monthYm || '-'})`,
      '新規 / お久しぶり',
      `計 ${ms.allTotal}名`,
      `新規(初勤務): ${ms.newTotal}名 (直${ms.newDir}・紹${ms.newAgc}) ／ お久しぶり(1年超): ${ms.retTotal}名 (直${ms.retDir}・紹${ms.retAgc})`
    ]);
    rows.push([
      '本年度累計',
      cum.fiscalYearLabel || '本年度(4月〜)',
      `計 ${fy.allTotal}名`,
      `新規(初勤務): ${fy.newTotal}名 (直${fy.newDir}・紹${fy.newAgc}) ／ お久しぶり(1年超): ${fy.retTotal}名 (直${fy.retDir}・紹${fy.retAgc})`
    ]);
  }

  appendStyledDataTable_(
    body,
    ['対象日 / 集計区分', '内訳区分', '人数', '該当医師一覧 ／ 新規・お久しぶり獲得内訳'],
    rows,
    { colWidths: [88, 96, 44, 288], aligns: ['L', 'L', 'L', 'L'], boldFirstCol: true, fontSize: 8, cellPadV: 2.5 }
  );
}

function appendUnifiedAiReviewSection_(body, headerTitle, aiCommentary) {
  appendSectionHeader_(body, headerTitle, '実績データに基づく構造評価・充足要因・次期推奨アクション');
  const rawText = String(aiCommentary || '').trim() || '・AIレビューが未生成です（本番実行時に自動生成されます）。';
  const cleanText = shortClinicText_(rawText);
  const lines = cleanText.split(/\r?\n/).map(l => l.trim()).filter(Boolean);

  lines.forEach(line => {
    const isSubHead = /^[■◆●▶【]/.test(line);
    const p = body.appendParagraph(line);
    styleParagraphSafe_(p, {
      size: isSubHead ? 8.5 : 8,
      bold: isSubHead,
      color: isSubHead ? '#0F172A' : '#334155',
      spaceBefore: isSubHead ? 4 : 1,
      spaceAfter: 1.5,
      lineSpacing: 1.2
    });
  });
}