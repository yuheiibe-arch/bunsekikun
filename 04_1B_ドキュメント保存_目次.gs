/**
 * ============================================================================
 * 04_1B_ドキュメント保存_目次.gs
 * - 1日1件ストッパー付きGoogleドキュメント保存・Driveフォルダ振分・『成果物目次』更新
 * ============================================================================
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