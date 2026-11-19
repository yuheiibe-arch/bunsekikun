/**
 * ============================================================================
 * 04_1_レポート実行_通知.gs（本番専用）
 * 1. 本番カスタムメニュー・週次/月次レポート実行制御
 * 2. タイトル統一（「シフト管理レポート：週次YYYY/MM/DD~MM/DD」「月次YYYY/MM」）
 * 3. 1日1件ストッパー（同日・同種別のドキュメントがあれば新規作成せず上書き更新）
 * ============================================================================
 */

function onOpen() {
  SpreadsheetApp.getUi()
    .createMenu('📊 報告AIエージェント')
    .addItem('🔄 1. 日次パック受信・差分蓄積を今すぐ実行', 'runDailyPackSyncManual')
    .addSeparator()
    .addItem('📝 2. 週次レポートを作成＆Slack通知', 'generateWeeklyReportNow')
    .addItem('📅 3. 当月の月次レポートを作成＆Slack通知', 'generateCurrentMonthlyReportNow')
    .addItem('📆 4. 先月の月次レポートを作成＆Slack通知', 'generatePreviousMonthlyReportNow')
    .addSeparator()
    .addItem('⏰ 5. 自動実行トリガー（日次・金曜19時・月末14時）を設定', 'setupAllReportAgentTriggers')
    .addToUi();
}

/**
 * 🚀 週次報告 本番実行（毎週金曜 19:00 トリガー ＆ メニュー共用）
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

  const slackOk = notifyReportCompletionToSlack_(ctx, docTitle, metrics.activityPeriod, saved.docUrl, saved.folderUrl, metrics, aiCommentary);
  upsertReportIndexSheetRow_(
    ss, dedupScopeKey, '週次報告', metrics.activityPeriod, docTitle,
    saved.docUrl, ymFolderStr, saved.folderUrl, slackOk ? '送信済' : '未送信', aiCommentary
  );

  console.log(`✅ [${saved.isReused ? '本日の既存ファイルを上書き更新' : '新規作成'}] ${docTitle}\n👉 ${saved.docUrl}`);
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
 * ⏰ 毎日14時台に起動し、月末最終日のときだけ月次報告を実行
 */
function checkAndRunMonthlyReportOnLastDay() {
  const today = new Date();
  const tomorrow = new Date(today.getFullYear(), today.getMonth(), today.getDate() + 1);
  if (tomorrow.getDate() !== 1) return;
  const ym = Utilities.formatDate(today, 'Asia/Tokyo', 'yyyy/MM');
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

  const slackOk = notifyReportCompletionToSlack_(ctx, docTitle, metrics.periodStr, saved.docUrl, saved.folderUrl, metrics, aiCommentary);
  upsertReportIndexSheetRow_(
    ss, dedupScopeKey, '月次報告', targetYm, docTitle,
    saved.docUrl, ymFolderStr, saved.folderUrl, slackOk ? '送信済' : '未送信', aiCommentary
  );

  console.log(`✅ [${saved.isReused ? '本日の既存ファイルを上書き更新' : '新規作成'}] ${docTitle}\n👉 ${saved.docUrl}`);
}

/**
 * 🤖 Gemini API 呼び出し（ドライなプロ目線・季節性前提）
 */
function generateAiInsightsWithGemini_(ctx, metrics) {
  const apiKey = PropertiesService.getScriptProperties().getProperty('GEMINI_API_KEY');
  const model = ctx.settings.get('GEMINI_MODEL_NAME') || 'gemini-2.5-flash';
  if (!apiKey) {
    return '■ AIレビュー未設定\n・スクリプトプロパティに GEMINI_API_KEY を設定してください。';
  }

  const prompt = [
    'あなたは医療法人（小児科・内科クリニック群）のシニア・シフト戦略データアナリストです。以下の集計JSONを分析し、経営陣・DS部門向けの鋭いレビューを生成してください。',
    '',
    '【前提知識（必ず考慮すること）】',
    '・拠点拡大に伴い稼働医師数の総数が増えるのは当然のため、単なる人数増を称賛せず、「構成比（常勤/定非/直応募/紹介/休出）」や「平均時給」「充足効率」の中身の変化を評価すること。',
    '・小児科の繁忙期は10月〜1月。連休が多い月は常勤比率が下がり募集枠が増え、祝日が少ない月は常勤比率が上がる傾向がある。',
    '',
    '【厳守するトーン＆出力形式】',
    '・「依頼手当総額」には一切言及しないこと。',
    '・「市場競争力を維持しつつ」「適正なコスト管理が功を奏し」「非常に安定した運営」などの定型的な企業構文・美辞麗句は一切禁止。事実ベースでドライかつ端的に記述すること。',
    '・見出し記号（#）は使わず、以下の4つの見出し（■から始める）で区切り、各見出しの下に「・」始まりの箇条書き（各1〜2項目、全体で450〜650文字）で出力すること。重要な数値・拠点名は **太字** にすること。',
    '■ 平均時給・稼働構成の評価',
    '■ 充足ギャップ・2診・残業の評価',
    '■ 応募・キャンセル・医師動向の特徴',
    '■ 季節性トレンドと次週/次月の打ち手',
    '',
    JSON.stringify(metrics)
  ].join('\n');

  try {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${apiKey}`;
    const res = UrlFetchApp.fetch(url, {
      method: 'post', contentType: 'application/json', muteHttpExceptions: true,
      payload: JSON.stringify({ contents: [{ parts: [{ text: prompt }] }] })
    });
    const json = JSON.parse(res.getContentText());
    return json.candidates?.[0]?.content?.parts?.[0]?.text?.trim() || '（AI所見の取得に失敗しました）';
  } catch (e) {
    return `■ AI分析エラー\n・API通信エラーが発生しました（${e.message}）。`;
  }
}

/**
 * 🛡️ 1日1件ストッパー付きGoogleドキュメント保存（同日・同種別があれば中身をクリアして上書き再利用）
 */
function upsertDailySingleReportDoc_(ctx, ss, dedupScopeKey, ymFolderStr, docTitle, renderFn) {
  const parentId = ctx.settings.get('REPORT_PARENT_FOLDER_ID') || '1Rbi3xXFGQ9MIPSfiJpksFBd1l_1Wb9zN';
  const rootSubName = ctx.settings.get('REPORT_SUBFOLDER_NAME') || '週次・月次報告書';
  const parentFolder = DriveApp.getFolderById(parentId);

  const getOrCreateSub = (pFolder, name) => {
    const it = pFolder.getFoldersByName(name);
    return it.hasNext() ? it.next() : pFolder.createFolder(name);
  };
  const reportRootFolder = getOrCreateSub(parentFolder, rootSubName);
  const ymFolder = getOrCreateSub(reportRootFolder, ymFolderStr);

  const todayYmd = Utilities.formatDate(new Date(), 'Asia/Tokyo', 'yyyy/MM/dd');
  let targetDocId = findTodayExistingDocId_(ss, dedupScopeKey, todayYmd, ymFolder, docTitle);
  let doc = null;
  let isReused = false;

  if (targetDocId) {
    try {
      doc = DocumentApp.openById(targetDocId);
      DriveApp.getFileById(targetDocId).setName(docTitle);
      resetDocumentBodyClean_(doc.getBody());
      isReused = true;
    } catch (e) {
      doc = null;
    }
  }

  if (!doc) {
    doc = DocumentApp.create(docTitle);
    targetDocId = doc.getId();
    DriveApp.getFileById(targetDocId).moveTo(ymFolder);
  }

  renderFn(doc);
  doc.saveAndClose();

  return { docUrl: doc.getUrl(), folderUrl: ymFolder.getUrl(), isReused };
}

function findTodayExistingDocId_(ss, dedupScopeKey, todayYmd, ymFolder, docTitle) {
  const sh = ss.getSheetByName('成果物目次');
  if (sh && sh.getLastRow() >= 2) {
    const rows = sh.getRange(2, 1, sh.getLastRow() - 1, 5).getDisplayValues();
    for (let i = rows.length - 1; i >= 0; i--) {
      const createdDay = String(rows[i][0] || '').slice(0, 10);
      const rType = String(rows[i][1] || '').trim();
      const rPeriod = String(rows[i][2] || '').trim();
      const scopeMatch = (dedupScopeKey === '週次報告' && rType === '週次報告')
        || (dedupScopeKey === `月次報告_${rPeriod}` && rType === '月次報告');
      if (createdDay === todayYmd && scopeMatch) {
        const m = String(rows[i][4] || '').match(/\/d\/([a-zA-Z0-9_-]+)/);
        if (m) return m[1];
      }
    }
  }
  const files = ymFolder.getFilesByName(docTitle);
  if (files.hasNext()) return files.next().getId();
  return '';
}

function resetDocumentBodyClean_(body) {
  body.appendParagraph('');
  while (body.getNumChildren() > 1) {
    body.removeChild(body.getChild(0));
  }
}

function upsertReportIndexSheetRow_(ss, dedupScopeKey, type, period, title, docUrl, ymStr, folderUrl, slackStatus, aiCommentary) {
  const sh = ss.getSheetByName('成果物目次');
  if (!sh) return;
  const nowStr = Utilities.formatDate(new Date(), 'Asia/Tokyo', 'yyyy/MM/dd HH:mm:ss');
  const todayYmd = nowStr.slice(0, 10);
  const cleanSummary = String(aiCommentary || '').replace(/\*\*/g, '').replace(/\r?\n/g, ' ').slice(0, 200);
  const rowVals = [nowStr, type, period, title, docUrl, ymStr, folderUrl, slackStatus, cleanSummary];

  if (sh.getLastRow() >= 2) {
    const rows = sh.getRange(2, 1, sh.getLastRow() - 1, 3).getDisplayValues();
    for (let i = rows.length - 1; i >= 0; i--) {
      const createdDay = String(rows[i][0] || '').slice(0, 10);
      const scopeMatch = (dedupScopeKey === '週次報告' && rows[i][1] === '週次報告')
        || (dedupScopeKey === `月次報告_${rows[i][2]}` && rows[i][1] === '月次報告');
      if (createdDay === todayYmd && scopeMatch) {
        sh.getRange(i + 2, 1, 1, 9).setValues([rowVals]);
        return;
      }
    }
  }
  sh.appendRow(rowVals);
}

function notifyReportCompletionToSlack_(ctx, docTitle, periodStr, docUrl, folderUrl, metrics, aiCommentary) {
  const token = PropertiesService.getScriptProperties().getProperty('SLACK_BOT_TOKEN');
  const channel = ctx.settings.get('SLACK_CHANNEL_ID') || 'C0AJTMLF0UD';
  if (!token || !channel) return false;

  const netH = +(metrics.appSummary.totalHours - metrics.cancelSummary.totalLostHours).toFixed(1);
  const cleanAi = String(aiCommentary || '').replace(/\*\*/g, '').slice(0, 550);
  const text = [
    `📊 *${docTitle}* を発行しました`,
    `📅 対象：\`${periodStr}\` ｜ 応募獲得：*${metrics.appSummary.totalCount}件 (${metrics.appSummary.totalHours}h)* ｜ キャンセル：*${metrics.cancelSummary.totalCount}件 (-${metrics.cancelSummary.totalLostHours}h)* ｜ 純増減：*${netH >= 0 ? '+' : ''}${netH}h*`,
    `👉 *<${docUrl}|📄 レポートを開く>* ／ <${folderUrl}|📁 年月フォルダ>`,
    '```', cleanAi, '```'
  ].join('\n');

  try {
    const res = UrlFetchApp.fetch('https://slack.com/api/chat.postMessage', {
      method: 'post', contentType: 'application/json',
      headers: { Authorization: 'Bearer ' + token },
      payload: JSON.stringify({ channel, text }), muteHttpExceptions: true
    });
    return JSON.parse(res.getContentText()).ok === true;
  } catch (e) { return false; }
}

function setupAllReportAgentTriggers() {
  ScriptApp.getProjectTriggers().forEach(t => ScriptApp.deleteTrigger(t));
  ScriptApp.newTrigger('runDailyPackSyncScheduled').timeBased().everyHours(1).create();
  ScriptApp.newTrigger('generateWeeklyReportNow').timeBased().onWeekDay(ScriptApp.WeekDay.FRIDAY).atHour(19).create();
  ScriptApp.newTrigger('checkAndRunMonthlyReportOnLastDay').timeBased().everyDays(1).atHour(14).create();
  console.log('✅ 自動実行トリガー（日次・金曜19時・月末14時）を設定しました！');
}