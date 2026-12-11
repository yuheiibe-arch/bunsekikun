/**
 * ============================================================================
 * 99_デバッグ_レイアウト確認.gs（ファクトチェック検証ログ機能付き）
 * ============================================================================
 */

function debugPreviewWeeklyLayout() {
  const ss = SpreadsheetApp.openById(getDailySyncConfig_().AGENT_SS_ID);
  const ctx = loadAgentAllContext_(ss);
  const metrics = buildWeeklyReportMetrics_(ctx, new Date());

  // 実行ログに読込済みの過去月リストと4週間の前年比較ファクトチェック数値を出力
  console.log('📊 [読込済みの月次確定シフト一覧]:', (metrics.loadedMonthlyYmList || []).join(', '));
  metrics.weekFulfillment.forEach(w => {
    console.log(`  [${w.label} ${w.startStr}~] 今年: 必要${w.pedReqHours}h / 充足${w.pedRate}% / 未${w.pedGapHours}h / 2診${w.filled2ndHours}h / COO ${w.cooFilledHours}/${w.cooReqHours}h ｜ 前年(${w.lyPeriodShort}): 必要${w.lyPedReqHours}h / 充足${w.lyPedRate}% / 未${w.lyPedGapHours}h / 2診${w.lyFilled2ndHours}h / COO ${w.lyCooFilledHours}/${w.lyCooReqHours}h`);
  });

  const docTitle = `【デバッグ確認】シフト管理レポート：週次${metrics.actStartStr}~${metrics.actEndStr.slice(5)}`;
  const dummyAi = buildDebugDummyCommentary_(metrics, '週次');

  const url = renderIntoIsolatedDebugDoc_(ctx, 'DEBUG_WEEKLY_DOC_ID', docTitle, (doc) => {
    renderStylishWeeklyDoc_(doc, ctx.ss, metrics, dummyAi);
  });

  console.log(`🧪 [週次デバッグ完了（AI消費0・本番影響0）]\n確認URL : ${url}`);
}

function debugPreviewLastMonthlyLayout() {
  const now = new Date();
  const prev = new Date(now.getFullYear(), now.getMonth() - 1, 1);
  const ym = Utilities.formatDate(prev, 'Asia/Tokyo', 'yyyy/MM');
  debugPreviewSpecificMonthlyLayout_(ym);
}

function debugPreviewCurrentMonthlyLayout() {
  const ym = Utilities.formatDate(new Date(), 'Asia/Tokyo', 'yyyy/MM');
  debugPreviewSpecificMonthlyLayout_(ym);
}

function debugPreviewSpecificMonthlyLayout_(targetYm) {
  const ss = SpreadsheetApp.openById(getDailySyncConfig_().AGENT_SS_ID);
  const ctx = loadAgentAllContext_(ss);
  const metrics = buildMonthlyReportMetrics_(ctx, targetYm);

  const docTitle = `【デバッグ確認】シフト管理レポート：月次${targetYm}`;
  const dummyAi = buildDebugDummyCommentary_(metrics, `月次(${targetYm})`);
  const propKey = `DEBUG_MONTHLY_DOC_ID_${targetYm.replace('/', '_')}`;

  const url = renderIntoIsolatedDebugDoc_(ctx, propKey, docTitle, (doc) => {
    renderStylishMonthlyDoc_(doc, ctx.ss, metrics, dummyAi);
  });

  console.log(`🧪 [月次デバッグ完了（AI消費0・本番影響0）]\n確認URL : ${url}`);
}

function renderIntoIsolatedDebugDoc_(ctx, propKey, docTitle, renderFn) {
  const parentId = ctx.settings.get('REPORT_PARENT_FOLDER_ID') || '1Rbi3xXFGQ9MIPSfiJpksFBd1l_1Wb9zN';
  const parentFolder = DriveApp.getFolderById(parentId);
  const it = parentFolder.getFoldersByName('_デバッグ確認用');
  const debugFolder = it.hasNext() ? it.next() : parentFolder.createFolder('_デバッグ確認用');

  const props = PropertiesService.getScriptProperties();
  let docId = props.getProperty(propKey) || '';
  let doc = null;

  if (docId) {
    try {
      doc = DocumentApp.openById(docId);
      DriveApp.getFileById(docId).setName(docTitle);
      resetDocumentBodyClean_(doc.getBody());
    } catch (e) { doc = null; }
  }

  if (!doc) {
    doc = DocumentApp.create(docTitle);
    docId = doc.getId();
    
    DriveApp.getFileById(docId).moveTo(debugFolder);
    props.setProperty(propKey, docId);
  }

  renderFn(doc);
  doc.saveAndClose();
  return doc.getUrl();
}

function buildDebugDummyCommentary_(metrics, label) {
  const netH = +(metrics.appSummary.totalHours - metrics.cancelSummary.totalLostHours).toFixed(1);
  return [
    `■ 平均時給・稼働構成の評価（${label} デバッグプレビュー）`,
    `・※レイアウト確認モードのため **Gemini API は呼び出していません**（本番実行時に実データに基づく分析が入ります）。`,
    `■ 応募・キャンセル・医師動向の特徴`,
    `・抽出データ検証：応募 **${metrics.appSummary.totalCount}件（${metrics.appSummary.totalHours}h）** ／ キャンセル **${metrics.cancelSummary.totalCount}件（-${metrics.cancelSummary.totalLostHours}h）** ／ ネット純増減 **${netH >= 0 ? '+' : ''}${netH}h**`
  ].join('\n');
}
/**
 * 🧹 『月次確定補完アーカイブ』のA列を文字列書式(@)に固定し、重複ブロックを除去して正規化する修復関数
 */
function repairMonthlyArchiveSheetNow() {
  const ss = SpreadsheetApp.openById(getDailySyncConfig_().AGENT_SS_ID);
  const sh = ss.getSheetByName('月次確定補完アーカイブ');
  if (!sh || sh.getLastRow() < 2) {
    console.log('対象データがありません。');
    return;
  }

  const lastRow = sh.getLastRow();
  const lastCol = Math.max(16, sh.getLastColumn());
  const vals = sh.getRange(2, 1, lastRow - 1, lastCol).getDisplayValues();

  // 年月ごとの連続ブロックを検出し、各月の「最後に書き込まれた最新ブロック」のみを残す
  const latestBlockByYm = new Map();
  let curYm = '';
  let curBlock = [];

  vals.forEach(r => {
    const d = normalizeYmdForAgent_(r[1]);
    if (!d || d.length < 10) return;
    const ym = d.slice(0, 7);
    r[0] = ym;
    r[1] = d;

    if (ym !== curYm) {
      if (curYm && curBlock.length > 0) latestBlockByYm.set(curYm, curBlock);
      curYm = ym;
      curBlock = [r];
    } else {
      curBlock.push(r);
    }
  });
  if (curYm && curBlock.length > 0) latestBlockByYm.set(curYm, curBlock);

  const cleanRows = [];
  const summary = [];
  Array.from(latestBlockByYm.keys()).sort().forEach(ym => {
    const rows = latestBlockByYm.get(ym);
    rows.forEach(r => cleanRows.push(r));
    summary.push(`${ym}:${rows.length}件`);
  });

  sh.getRange(2, 1, lastRow - 1, lastCol).clearContent();
  sh.getRange(2, 1, Math.max(cleanRows.length + 5000, lastRow), 2).setNumberFormat('@');

  const CHUNK = 5000;
  for (let i = 0; i < cleanRows.length; i += CHUNK) {
    const part = cleanRows.slice(i, i + CHUNK);
    sh.getRange(2 + i, 1, part.length, lastCol).setValues(part);
  }
  SpreadsheetApp.flush();

  console.log(`✅ アーカイブ修復＆文字列ロック完了！ ${vals.length}行 ➔ ${cleanRows.length}行 (${summary.join(', ')})`);
}