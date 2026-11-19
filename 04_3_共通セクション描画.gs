/**
 * ============================================================================
 * 04_3_共通セクション描画.gs（週次・月次共通フォーマッタ＆共通セクション描画）
 * - スポット応募表、キャンセル・変動検知セクション、新顔累計セクション、AIレビュー枠を一元管理
 * ============================================================================
 */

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

/**
 * キャンセル・欠勤・シフト変動要因セクション（週次・月次共通）
 * - 『シフトキャンセル履歴』ベース ＋ 日次変動検知（消滅キャンセル・欠勤変更・他拠点移動）を統合表示
 */
function appendCancelDetailSection_(body, c, sectionTitle) {
  const safeC = c || { totalCount: 0, totalLostHours: 0, urgentCount: 0, urgentHours: 0, autoDetectedCount: 0, moveCount: 0, moveHours: 0, byDocCategory: {}, byTiming: {}, rows: [], details: [] };
  const dc = safeC.byDocCategory || {};
  const catParts = ['スポット', '定期非常勤', '常勤'].filter(k => (dc[k] || 0) > 0).map(k => `${k}:${dc[k]}件`).join(' / ');
  const nonZeroTimings = Object.entries(safeC.byTiming || {}).filter(([, v]) => v > 0).map(([k, v]) => `${k}:${v}件`).join('・');

  const urgentTag = (safeC.urgentCount || 0) > 0 ? `🚨7日内緊急: ${safeC.urgentCount}件(-${safeC.urgentHours || 0}h)` : `時期: ${nonZeroTimings || 'なし'}`;
  const autoTag = (safeC.autoDetectedCount || 0) > 0 ? ` ｜ 履歴外・変動検知: ${safeC.autoDetectedCount}件` : '';
  const moveTag = (safeC.moveCount || 0) > 0 ? ` ｜ 🔄他拠点移動(玉突き): ${safeC.moveCount}枠(${safeC.moveHours}h)` : '';

  const subCaption = safeC.totalCount > 0
    ? `${urgentTag} ｜ 区分：${catParts || '集計済'}${autoTag}${moveTag}`
    : `対象期間内のキャンセル・欠勤なし${moveTag}（※『シフトキャンセル履歴』＋日次シフト変動を統合監視）`;

  if (sectionTitle) appendSectionHeader_(body, sectionTitle, subCaption);

  let tableRows = [];
  if (Array.isArray(safeC.rows) && safeC.rows.length > 0) {
    tableRows = safeC.rows.slice(0, 12).map(r => [r.workD, r.clinic, r.docName, r.detailLabel, r.timing, r.lostStr]);
  } else if (Array.isArray(safeC.details) && safeC.details.length > 0) {
    tableRows = safeC.details.slice(0, 12).map(line => {
      const m = String(line).match(/^(\S+)【([^】]+)】(.+?)\s*\[(.+?)\s*\/\s*(.+?)\s*\/\s*(.+?)\]$/);
      return m ? [m[1], m[2], m[3], m[4], m[5], m[6]] : ['-', '-', line, '-', '-', '-'];
    });
  }

  appendStyledDataTable_(
    body,
    ['対象勤務日', '拠点（診療科）', '医師名', '医師区分・判定 ([変動検知]=履歴外)', '発生時期', '喪失時間'],
    tableRows,
    { colWidths: [68, 102, 88, 142, 58, 58], aligns: ['C', 'L', 'L', 'C', 'C', 'R'], boldFirstCol: false, fontSize: 8, cellPadV: 3 }
  );
}

function buildGroupedNewFaceRows_(newFaces) {
  const nf = newFaces || { newDocs: [], returnDocs: [] };
  const grouped = new Map();
  const weekdays = ['日', '月', '火', '水', '木', '金', '土'];
  const addItems = (list, catLabel) => {
    (list || []).forEach(d => {
      const key = `${d.date}_${catLabel}`;
      if (!grouped.has(key)) grouped.set(key, { date: d.date, cat: catLabel, items: [] });
      const shortRoute = d.route === '紹介会社' ? '紹' : '直';
      const extra = d.note ? `(${d.note})` : '';
      grouped.get(key).items.push(`${d.name}先生【${d.clinic}/${shortRoute}】${extra}`);
    });
  };
  addItems(nf.newDocs, '新規(初勤務)');
  addItems(nf.returnDocs, 'お久しぶり');

  return Array.from(grouped.values())
    .sort((a, b) => a.date.localeCompare(b.date) || a.cat.localeCompare(b.cat))
    .map(g => {
      const dObj = new Date(g.date);
      const dow = !isNaN(dObj.getTime()) ? `(${weekdays[dObj.getDay()]})` : '';
      return [`${g.date}${dow}`, g.cat, `${g.items.length}名`, g.items.join(' ／ ')];
    });
}

function appendNewFaceSectionWithCumulative_(body, newFaces, sectionTitle, emptyLabel) {
  const nf = newFaces || { newDocs: [], returnDocs: [], cumulative: null };
  const cum = nf.cumulative || null;
  appendSectionHeader_(
    body,
    sectionTitle,
    '初回・久々勤務のフォロー対象医師（表末尾に当月合計・本年度累計の新規／お久しぶり獲得実績を集計）'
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
    ['対象日 / 集計区分', '区分', '人数', '該当医師一覧 ／ 新規・お久しぶり獲得内訳'],
    rows,
    { colWidths: [94, 88, 48, 286], aligns: ['C', 'C', 'C', 'L'], boldFirstCol: true, fontSize: 8, cellPadV: 3 }
  );
}

function appendUnifiedAiReviewSection_(body, headerTitle, aiCommentary) {
  const cleanText = String(aiCommentary || '').trim() || '・AIレビューが未生成です（本番実行時に自動生成されます）。';
  const combinedText = `【${headerTitle}】\n${cleanText}`;
  const spacer = body.appendParagraph('');
  styleParagraphSafe_(spacer, { size: 4, spaceBefore: 4, spaceAfter: 0, lineSpacing: 1.0 });
  appendAiInsightCallout_(body, combinedText);
}