/**
 * ============================================================================
 * 04_1_レポート実行_トリガー.gs
 * - カスタムメニュー・週次/月次レポート実行制御・本番自動実行トリガー登録
 * ============================================================================
 */

const DEFAULT_REPORT_SLACK_CHANNEL_ID = 'C0BTW2070UF';

function onOpen() {
  SpreadsheetApp.getUi()
    .createMenu('📊 シフト管理レポート')
    .addItem('🔄 最新データを今すぐ同期', 'runDailyPackSyncManual')
    .addSeparator()
    .addItem('📝 週次レポートを発行・Slack投稿', 'generateWeeklyReportNow')
    .addItem('📅 当月の月次レポートを発行・Slack投稿', 'generateCurrentMonthlyReportNow')
    .addItem('📆 先月の月次レポートを発行・Slack投稿', 'generatePreviousMonthlyReportNow')
    .addToUi();
}

/**
 * 🚀 週次報告 本番実行（毎週月曜 09:00 トリガー ＆ メニュー共用）
 */
function generateWeeklyReportNow() {
  const ss = SpreadsheetApp.openById(getDailySyncConfig_().AGENT_SS_ID);
  try { runDailyPackSync_(false); } catch (e) {}

  const ctx = loadAgentAllContext_(ss);
  const metrics = buildWeeklyReportMetrics_(ctx, new Date());
  const aiCommentary = generateAiInsightsWithGemini_(ctx, metrics);

  const ymFolderStr = metrics.execDateStr.slice(0, 7).replace('/', '-');
  const docTitle = `シフト管理レポート：週次${metrics.actStartStr}~${metrics.actEndStr.slice(5)}`;
  const dedupScopeKey = '週次報告';

  const saved = upsertDailySingleReportDoc_(ctx, ss, dedupScopeKey, ymFolderStr, docTitle, (doc) => {
    renderStylishWeeklyDoc_(doc, ctx.ss, metrics, aiCommentary);
  });

  const slackOk = notifyReportCompletionToSlack_(ctx, 'WEEKLY', docTitle, metrics.activityPeriod, saved.docUrl, saved.folderUrl, metrics, aiCommentary);
  upsertReportIndexSheetRow_(
    ss, dedupScopeKey, '週次報告', metrics.activityPeriod, docTitle,
    saved.docUrl, ymFolderStr, saved.folderUrl, slackOk ? '送信済' : '未送信', aiCommentary
  );

  console.log(`✅ [${saved.isReused ? '本日の既存ファイルを上書き更新' : '新規作成'}] ${docTitle} (Slack:${slackOk ? '送信成功' : '未送信'})\n👉 ${saved.docUrl}`);
}

/**
 * 🚀 当月の月次報告 本番実行
 */
function generateCurrentMonthlyReportNow() {
  const ym = Utilities.formatDate(new Date(), 'Asia/Tokyo', 'yyyy/MM');
  executeMonthlyReportForYm_(ym);
}

/**
 * 🚀 先月の月次報告 本番実行
 */
function generatePreviousMonthlyReportNow() {
  const now = new Date();
  const prev = new Date(now.getFullYear(), now.getMonth() - 1, 1);
  const ym = Utilities.formatDate(prev, 'Asia/Tokyo', 'yyyy/MM');
  executeMonthlyReportForYm_(ym);
}

/**
 * ⏰ 毎週金曜 09:00台に起動し、「当月の最終金曜日」のときだけ当月の月次報告を実行
 */
function checkAndRunMonthlyReportOnLastFriday() {
  const now = new Date();
  const jstStr = Utilities.formatDate(now, 'Asia/Tokyo', 'yyyy/MM/dd');
  const [y, m, d] = jstStr.split('/').map(Number);
  const todayJst = new Date(y, m - 1, d);
  const nextFriday = new Date(y, m - 1, d + 7);

  if (todayJst.getDay() !== 5 || todayJst.getMonth() === nextFriday.getMonth()) {
    console.log(`ℹ️ 本日(${jstStr})は当月最終金曜日ではないため、月次レポート配信をスキップします。`);
    return;
  }

  const ym = `${y}/${('0' + m).slice(-2)}`;
  console.log(`🎯 本日(${jstStr})は ${ym} の最終金曜日のため、当月月次レポートを発行・Slack配信します。`);
  executeMonthlyReportForYm_(ym);
}

function executeMonthlyReportForYm_(targetYm) {
  const ss = SpreadsheetApp.openById(getDailySyncConfig_().AGENT_SS_ID);
  try { runDailyPackSync_(false); } catch (e) {}
  try { registerExistingMonthlySheets_(ss, getAgentInitConfig_()); } catch (e) {}

  const ctx = loadAgentAllContext_(ss);
  const metrics = buildMonthlyReportMetrics_(ctx, targetYm);
  const aiCommentary = generateAiInsightsWithGemini_(ctx, metrics);

  const ymFolderStr = targetYm.replace('/', '-');
  const docTitle = `シフト管理レポート：月次${targetYm}`;
  const dedupScopeKey = `月次報告_${targetYm}`;

  const saved = upsertDailySingleReportDoc_(ctx, ss, dedupScopeKey, ymFolderStr, docTitle, (doc) => {
    renderStylishMonthlyDoc_(doc, ctx.ss, metrics, aiCommentary);
  });

  const slackOk = notifyReportCompletionToSlack_(ctx, 'MONTHLY', docTitle, metrics.periodStr, saved.docUrl, saved.folderUrl, metrics, aiCommentary);
  upsertReportIndexSheetRow_(
    ss, dedupScopeKey, '月次報告', targetYm, docTitle,
    saved.docUrl, ymFolderStr, saved.folderUrl, slackOk ? '送信済' : '未送信', aiCommentary
  );

  console.log(`✅ [${saved.isReused ? '本日の既存ファイルを上書き更新' : '新規作成'}] ${docTitle} (Slack:${slackOk ? '送信成功' : '未送信'})\n👉 ${saved.docUrl}`);
}

/**
 * ⏰ 本番自動実行トリガーの一括セットアップ（GASエディタからの手動保守用）
 */
function setupAllReportAgentTriggers() {
  ScriptApp.getProjectTriggers().forEach(t => ScriptApp.deleteTrigger(t));

  ScriptApp.newTrigger('runDailyPackSyncScheduled')
    .timeBased()
    .everyHours(1)
    .create();

  ScriptApp.newTrigger('generateWeeklyReportNow')
    .timeBased()
    .onWeekDay(ScriptApp.WeekDay.MONDAY)
    .atHour(9)
    .create();

  ScriptApp.newTrigger('checkAndRunMonthlyReportOnLastFriday')
    .timeBased()
    .onWeekDay(ScriptApp.WeekDay.FRIDAY)
    .atHour(9)
    .create();

  try {
    const ss = SpreadsheetApp.openById(getDailySyncConfig_().AGENT_SS_ID);
    const sh = ss.getSheetByName('設定');
    if (sh && sh.getLastRow() >= 2) {
      const keys = sh.getRange(2, 1, sh.getLastRow() - 1, 1).getDisplayValues();
      const idx = keys.findIndex(r => String(r[0]).trim() === 'SLACK_CHANNEL_ID');
      if (idx !== -1) sh.getRange(idx + 2, 2).setValue(DEFAULT_REPORT_SLACK_CHANNEL_ID);
    }
  } catch (e) {}

  console.log('✅ 本番トリガー設定完了！\n  ① 毎時：runDailyPackSyncScheduled\n  ② 毎週月曜 09:00：generateWeeklyReportNow\n  ③ 当月最終金曜 09:00：checkAndRunMonthlyReportOnLastFriday\n  💬 投稿先Slackチャンネル：' + DEFAULT_REPORT_SLACK_CHANNEL_ID + ' (<!channel>メンション付)');
}