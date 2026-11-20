/**
 * ============================================================================
 * 02_1_日次受信_台帳充足.gs（大容量アーカイブ 5,000行チャンク書込対応版）
 * - 8ヶ月分（約32,000件）の一括補完パックでもAPI上限エラーにならない分割書込を搭載
 * ============================================================================
 */

function getDailySyncConfig_() {
  return {
    AGENT_SS_ID: '1ZEyI_QeJWK5-cVCiQ1-aoAPMEgTJSxjHglb32jzZh-E',
    AI_MEETING_SS_ID: '1vh9hPfoaAGTZOm-GFtJQoSPgFB3GiABsbJ4ETgMqfbM',

    MAIL_QUERY_PASTED: 'subject:"【AI連携暗号化JSON】医師不在・シフト状況パック"',
    MAIL_QUERY_BQ: 'subject:"【AI連携暗号化JSON】BQシフト状況パック"',
    MAIL_QUERY_ARCHIVE: 'subject:"【AI連携暗号化JSON】月次確定シフト補完パック"',
    MAIL_QUERY_FORM_EVENT: 'subject:"【AI連携暗号化JSON】医師採用・初回・お久しぶり報告パック"',
    MAIL_QUERY_COO_REQ: 'subject:"【AI連携暗号化JSON】COO2診要望リストパック"',

    DEFAULT_PASTED_KEY: 'CAPS_MNYS_AI_AGENT_SECRET_2026_KEY_#9876',
    DEFAULT_BQ_KEY: 'CAPS_AI_BRIDGE_SECRET_2026'
  };
}

function runDailyPackSyncManual() {
  runDailyPackSync_(true);
}

function runDailyPackSyncScheduled() {
  runDailyPackSync_(false);
}

function runDailyPackSync_(isForce) {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(10000)) {
    console.log('別プロセスが実行中のためスキップしました。');
    return;
  }

  try {
    const cfg = getDailySyncConfig_();
    const ss = SpreadsheetApp.openById(cfg.AGENT_SS_ID);
    const props = PropertiesService.getScriptProperties();

    console.log('=== 🔄 日次パック受信・アーカイブ補完・差分蓄積バッチ開始 ===');
    syncNewFormEventsToLedger_(ss, cfg);
    syncCooRequestPackToSheet_(ss, cfg, isForce);
    syncMonthlyArchivePackMail_(ss, cfg, props, isForce);

    if (isForce) {
      cleanupAnomalousDiffRows_(ss, true);
    }

    const latestBqData = syncChronologicalBqPacks_(ss, cfg, props, isForce);

    const pastedMeta = getLatestMailMetaForSync_(cfg.MAIL_QUERY_PASTED);
    const lastPastedId = props.getProperty('AGENT_LAST_PASTED_MSG_ID') || '';
    const hasNewPasted = Boolean(pastedMeta.id && (isForce || pastedMeta.id !== lastPastedId));
    const pastedData = (hasNewPasted && pastedMeta.msg) ? decryptPastedMailMsg_(pastedMeta.msg, cfg) : null;

    if (pastedData && Array.isArray(pastedData.recentShiftDiffs) && pastedData.recentShiftDiffs.length > 0) {
      mergeMijyusokuShiftDiffsToSheet_(ss, pastedData.recentShiftDiffs);
    }

    if (pastedData || latestBqData) {
      updateDailyFulfillmentSheet_(ss, cfg, pastedData, latestBqData);
      if (pastedMeta.id) props.setProperty('AGENT_LAST_PASTED_MSG_ID', pastedMeta.id);
    }

    console.log('=== ✅ 日次パック受信・アーカイブ補完・差分蓄積バッチ完了 ===');
  } catch (e) {
    console.error('❌ 日次バッチエラー: ' + e.message + '\n' + (e.stack || ''));
    logToAuditSheet_('ERROR', 'runDailyPackSync_', e.message);
  } finally {
    lock.releaseLock();
  }
}

/**
 * 過去月の確定シフトを永続シート『月次確定補完アーカイブ』へ5,000行単位で安全にチャンク保存
 */
function upsertMonthlyArchiveRecords_(ss, kakuteiItems, syncLabel) {
  if (!Array.isArray(kakuteiItems) || kakuteiItems.length === 0) return;

  const incomingByYm = new Map();
  kakuteiItems.forEach(s => {
    const d = normalizeYmdForAgent_(s.d);
    if (!d) return;
    const ym = d.slice(0, 7);
    if (!incomingByYm.has(ym)) incomingByYm.set(ym, []);
    incomingByYm.get(ym).push([
      ym, d, s.cNo || '', s.c || '', s.dp || '小児科',
      s.t || '', s.iv || s.t || '', s.n || '', s.id || '', s.w || '0',
      s.uMax || 0, s.tp || '', s.ad || '', s.cd || '', s.rm || '', s.sc || '', syncLabel || ''
    ]);
  });

  const validYms = new Set();
  for (const [ym, rows] of incomingByYm.entries()) {
    if (rows.length >= 1000) validYms.add(ym);
  }
  if (validYms.size === 0) return;

  let sh = ss.getSheetByName('月次確定補完アーカイブ');
  if (!sh) {
    sh = ss.insertSheet('月次確定補完アーカイブ');
    sh.getRange(1, 1, 1, 17).setValues([[
      '対象年月', '勤務日', 'クリニックNo', 'クリニック名', '診療科',
      '勤務時間', '実働区間', '医師名', '医籍番号', '時給合計',
      '最大単価', '区分', '応募日', '作成日', '備考', 'スタッフコメント', '同期元'
    ]]).setFontWeight('bold').setBackground('#1e3a8a').setFontColor('#ffffff');
    sh.setFrozenRows(1);
  }

  const keptRows = [];
  if (sh.getLastRow() >= 2) {
    sh.getRange(2, 1, sh.getLastRow() - 1, 17).getDisplayValues().forEach(r => {
      const ym = String(r[0] || '').trim();
      if (ym && !validYms.has(ym)) keptRows.push(r);
    });
  }

  let finalRows = keptRows;
  for (const ym of Array.from(validYms).sort()) {
    finalRows = finalRows.concat(incomingByYm.get(ym));
  }
  finalRows.sort((a, b) => String(a[1]).localeCompare(String(b[1])));

  if (sh.getLastRow() >= 2) {
    sh.getRange(2, 1, sh.getLastRow() - 1, 17).clearContent();
  }

  if (finalRows.length > 0) {
    const reqMaxRows = finalRows.length + 2;
    if (sh.getMaxRows() < reqMaxRows) {
      sh.insertRowsAfter(sh.getMaxRows(), reqMaxRows - sh.getMaxRows());
    }
    const CHUNK_SIZE = 5000;
    for (let offset = 0; offset < finalRows.length; offset += CHUNK_SIZE) {
      const chunk = finalRows.slice(offset, offset + CHUNK_SIZE);
      sh.getRange(2 + offset, 1, chunk.length, 17).setValues(chunk);
      SpreadsheetApp.flush();
    }
    _SHIFT_LOAD_MEM_CACHE = null;
    console.log(`📚 『月次確定補完アーカイブ』を更新完了（総計 ${finalRows.length}行 ｜ 今回更新: ${Array.from(validYms).map(ym => `${ym}(${incomingByYm.get(ym).length}件)`).join(', ')}）`);
  }
}

function syncMonthlyArchivePackMail_(ss, cfg, props, isForce) {
  const meta = getLatestMailMetaForSync_(cfg.MAIL_QUERY_ARCHIVE);
  if (!meta.id || !meta.msg) return;
  const lastId = props.getProperty('AGENT_LAST_ARCHIVE_PACK_ID') || '';
  if (!isForce && meta.id === lastId) return;

  const pack = decryptBqMailMsg_(meta.msg, cfg);
  if (pack && Array.isArray(pack.kakutei) && pack.kakutei.length > 0) {
    upsertMonthlyArchiveRecords_(ss, pack.kakutei, 'ARCHIVE_61COL');
    props.setProperty('AGENT_LAST_ARCHIVE_PACK_ID', meta.id);
  }
}

function cleanupAnomalousDiffRows_(ss, resetRecentBqDiffs) {
  const diffSheet = ss.getSheetByName('シフト差分記録');
  if (!diffSheet || diffSheet.getLastRow() < 2) return;

  const allRows = diffSheet.getRange(2, 1, diffSheet.getLastRow() - 1, 12).getDisplayValues();
  const cutoff10d = Utilities.formatDate(new Date(Date.now() - 11 * 86400000), 'Asia/Tokyo', 'yyyy/MM/dd');

  const countByDetectDate = new Map();
  allRows.forEach(r => {
    const d = normalizeYmdForAgent_(r[0]);
    if (d && !String(r[11] || '').startsWith('MIJYUSOKU_')) {
      countByDetectDate.set(d, (countByDetectDate.get(d) || 0) + 1);
    }
  });

  const kept = allRows.filter(r => {
    const detectD = normalizeYmdForAgent_(r[0]);
    const uKey = String(r[11] || '');
    if (uKey.startsWith('MIJYUSOKU_')) return true;
    if ((countByDetectDate.get(detectD) || 0) >= 30) return false;
    if (resetRecentBqDiffs && detectD >= cutoff10d) return false;
    return true;
  });

  diffSheet.getRange(2, 1, diffSheet.getLastRow() - 1, 12).clearContent();
  if (kept.length > 0) diffSheet.getRange(2, 1, kept.length, 12).setValues(kept);
}

function syncChronologicalBqPacks_(ss, cfg, props, isForce) {
  const threads = GmailApp.search(`${cfg.MAIL_QUERY_BQ} newer_than:10d`, 0, 15);
  if (!threads || threads.length === 0) return null;

  const msgs = [];
  threads.forEach(th => th.getMessages().forEach(m => msgs.push(m)));
  msgs.sort((a, b) => a.getDate().getTime() - b.getDate().getTime());

  let processedIds = [];
  try { processedIds = JSON.parse(props.getProperty('AGENT_PROCESSED_BQ_IDS_JSON') || '[]'); } catch (e) {}
  const processedSet = new Set(isForce ? [] : processedIds);

  let prevPackData = null;
  let latestBqData = null;
  let newlyProcessedCount = 0;

  for (let i = 0; i < msgs.length; i++) {
    const msg = msgs[i];
    const msgId = String(msg.getId() || '');
    const isLast = (i === msgs.length - 1);
    const nextNeedsPrev = (i + 1 < msgs.length) && !processedSet.has(String(msgs[i + 1].getId() || ''));

    if (processedSet.has(msgId) && !nextNeedsPrev && !isLast) continue;

    const bqData = decryptBqMailMsg_(msg, cfg);
    if (!bqData || !Array.isArray(bqData.kakutei)) continue;

    if (!processedSet.has(msgId)) {
      if (prevPackData) {
        detectAndRecordBqShiftChanges_(ss, bqData, prevPackData);
      } else if (!isForce && msgs.length === 1) {
        detectAndRecordBqShiftChanges_(ss, bqData, null);
      }
      processedSet.add(msgId);
      newlyProcessedCount++;
    }

    prevPackData = bqData;
    if (isLast) latestBqData = bqData;
  }

  if (latestBqData && (newlyProcessedCount > 0 || isForce)) {
    const now = new Date();
    const curMonthStart = Utilities.formatDate(new Date(now.getFullYear(), now.getMonth(), 1), 'Asia/Tokyo', 'yyyy/MM/dd');
    const pastItems = latestBqData.kakutei.filter(s => normalizeYmdForAgent_(s.d) < curMonthStart);
    const currentAndFutureItems = latestBqData.kakutei.filter(s => normalizeYmdForAgent_(s.d) >= curMonthStart);

    // 既にARCHIVE_61COLで61列完全版が入っている月を上書きしないよう、アーカイブ未登録の過去月のみBQから補完
    if (pastItems.length > 0) {
      const archSh = ss.getSheetByName('月次確定補完アーカイブ');
      const existing61ColYms = new Set();
      if (archSh && archSh.getLastRow() >= 2) {
        const metaCols = archSh.getRange(2, 1, archSh.getLastRow() - 1, 17).getDisplayValues();
        metaCols.forEach(r => { if (r[16] === 'ARCHIVE_61COL') existing61ColYms.add(r[0]); });
      }
      const neededPastItems = pastItems.filter(s => !existing61ColYms.has(normalizeYmdForAgent_(s.d).slice(0, 7)));
      if (neededPastItems.length > 0) {
        upsertMonthlyArchiveRecords_(ss, neededPastItems, latestBqData.generatedAt || 'BQ_PACK');
      }
    }

    completeMissingFirstWorkDateInLedger_(ss, latestBqData.kakutei);
    saveBqSnapshotToSheet_(ss, { ...latestBqData, kakutei: currentAndFutureItems });

    props.setProperty('AGENT_LAST_BQ_MSG_ID', String(msgs[msgs.length - 1].getId() || ''));
    props.setProperty('AGENT_PROCESSED_BQ_IDS_JSON', JSON.stringify(Array.from(processedSet).slice(-30)));
  }
  return latestBqData;
}

function mergeMijyusokuShiftDiffsToSheet_(ss, diffs) {
  const diffSheet = ss.getSheetByName('シフト差分記録');
  if (!diffSheet || !Array.isArray(diffs) || diffs.length === 0) return;

  const existingKeys = new Set();
  if (diffSheet.getLastRow() >= 2) {
    diffSheet.getRange(2, 12, diffSheet.getLastRow() - 1, 1).getDisplayValues().forEach(r => { if (r[0]) existingKeys.add(String(r[0]).trim()); });
  }

  const rowsToAdd = [];
  diffs.forEach(d => {
    const uKey = d.uKey || `MIJYUSOKU_${d.detectD}_${d.workD}_${d.id || d.doc}_${d.clinic}_${d.type}`;
    if (existingKeys.has(uKey)) return;
    existingKeys.add(uKey);
    rowsToAdd.push([
      d.detectD || '', d.workD || '', Number(d.daysBefore || 0), '',
      d.clinic || '', d.dept || '小児科', d.doc || '', d.id || '',
      d.type || 'キャンセル', Number(d.lostMin || 0), d.note || '', uKey
    ]);
  });

  if (rowsToAdd.length > 0) {
    diffSheet.getRange(diffSheet.getLastRow() + 1, 1, rowsToAdd.length, 12).setValues(rowsToAdd);
  }
}

function syncCooRequestPackToSheet_(ss, cfg, isForce) {
  const meta = getLatestMailMetaForSync_(cfg.MAIL_QUERY_COO_REQ);
  if (!meta.id || !meta.msg) return;
  const props = PropertiesService.getScriptProperties();
  if (!isForce && meta.id === (props.getProperty('AGENT_LAST_COO_REQ_MSG_ID') || '')) return;

  try {
    const atts = meta.msg.getAttachments();
    if (!atts || atts.length === 0) return;
    const pkg = JSON.parse(String(atts[0].getDataAsString('UTF-8') || '').trim());
    const secretKey = props.getProperty('AI_BRIDGE_SECRET_KEY') || cfg.DEFAULT_PASTED_KEY;
    const data = decryptStreamPackage_(pkg, secretKey);
    if (!data || !Array.isArray(data.records)) return;

    let sh = ss.getSheetByName('COO2診要望リスト');
    if (!sh) {
      sh = ss.insertSheet('COO2診要望リスト');
      sh.getRange(1, 1, 1, 9).setValues([['対象年月', '日付', '拠点名', '診療科', '開始時間', '終了時間', '依頼時間(h)', 'fフラグ', '同期日時']]).setFontWeight('bold').setBackground('#0d9488').setFontColor('#ffffff');
      sh.setFrozenRows(1);
    }
    const syncedMonths = new Set(data.months || []);
    const keptRows = [];
    if (sh.getLastRow() >= 2) {
      sh.getRange(2, 1, sh.getLastRow() - 1, 9).getDisplayValues().forEach(r => { if (r[0] && !syncedMonths.has(String(r[0]).trim())) keptRows.push(r); });
    }
    const syncAt = data.generatedAt || Utilities.formatDate(new Date(), 'Asia/Tokyo', 'yyyy/MM/dd HH:mm:ss');
    const incomingRows = data.records.map(rec => [rec.ym || String(rec.d || '').slice(0, 7), normalizeYmdForAgent_(rec.d), rec.c || '', rec.dp || '小児科', rec.st || '', rec.et || '', Number(rec.h || 0), rec.f ? 'f' : '', syncAt]);
    const finalRows = keptRows.concat(incomingRows).sort((a, b) => String(a[1]).localeCompare(String(b[1])) || String(a[4]).localeCompare(String(b[4])));
    if (sh.getLastRow() >= 2) sh.getRange(2, 1, sh.getLastRow() - 1, 9).clearContent();
    if (finalRows.length > 0) {
      sh.getRange(2, 1, finalRows.length, 2).setNumberFormat('@');
      sh.getRange(2, 5, finalRows.length, 2).setNumberFormat('@');
      sh.getRange(2, 1, finalRows.length, 9).setValues(finalRows);
    }
    props.setProperty('AGENT_LAST_COO_REQ_MSG_ID', meta.id);
  } catch (e) {}
}

function syncNewFormEventsToLedger_(ss, cfg) {
  const sheet = ss.getSheetByName('医師台帳_フォーム履歴');
  if (!sheet) return;
  const threads = GmailApp.search(`${cfg.MAIL_QUERY_FORM_EVENT} newer_than:7d`, 0, 20);
  if (!threads || threads.length === 0) return;

  const existingKeys = new Set();
  if (sheet.getLastRow() >= 2) sheet.getRange(2, 11, sheet.getLastRow() - 1, 1).getDisplayValues().forEach(r => { if (r[0]) existingKeys.add(String(r[0]).trim()); });
  const secretKey = PropertiesService.getScriptProperties().getProperty('AI_BRIDGE_SECRET_KEY') || cfg.DEFAULT_PASTED_KEY;
  const newRows = [];

  threads.forEach(th => {
    th.getMessages().forEach(msg => {
      try {
        const body = String(msg.getPlainBody() || '');
        const bIdx = body.indexOf('---BEGIN_ENCRYPTED_AI_PAYLOAD---'), eIdx = body.indexOf('---END_ENCRYPTED_AI_PAYLOAD---');
        if (bIdx === -1 || eIdx <= bIdx) return;
        const ev = decryptStreamPackage_(JSON.parse(body.slice(bIdx + 32, eIdx).trim()), secretKey);
        if (!ev || ev.type !== 'DOCTOR_FORM_EVENT') return;
        const rawName = String(ev.doctorName || '').trim(), normName = normalizeDoctorNameForAgent_(rawName);
        const lic = String(ev.licenseNo || '').trim(), workDate = normalizeYmdForAgent_(ev.workDate);
        const cat = String(ev.category || '新規').trim(), src = String(ev.formSheetName || 'FORM').trim();
        const uKey = `${src}_${lic || normName}_${workDate}_${cat}`;
        if (existingKeys.has(uKey)) return;
        existingKeys.add(uKey);
        newRows.push([src, normName, rawName, lic, cat, workDate, String(ev.agency || ''), String(ev.dept || ''), String(ev.clinic || ''), String(ev.generatedAt || ''), uKey]);
      } catch (e) {}
    });
  });

  if (newRows.length > 0) {
    const startRow = sheet.getLastRow() + 1;
    sheet.getRange(startRow, 4, newRows.length, 1).setNumberFormat('@');
    sheet.getRange(startRow, 6, newRows.length, 1).setNumberFormat('@');
    sheet.getRange(startRow, 1, newRows.length, 11).setValues(newRows);
    if (typeof sortDoctorLedgerSheetByWorkDate_ === 'function') sortDoctorLedgerSheetByWorkDate_(sheet, getAgentInitConfig_().SORT_DOCTOR_LEDGER_ASCENDING);
  }
}

function completeMissingFirstWorkDateInLedger_(ss, kakuteiList) {
  const sheet = ss.getSheetByName('医師台帳_フォーム履歴');
  if (!sheet || sheet.getLastRow() < 2) return;
  const earliestShiftByDoc = new Map();
  kakuteiList.forEach(s => {
    if (!s.d || s.tp === '有給' || s.tp === '欠勤' || /有給|欠勤|バックアップ|院外|ワクチン/.test(s.c)) return;
    const normName = normalizeDoctorNameForAgent_(s.n), lic = String(s.id || '').trim();
    [lic ? `ID:${lic}` : '', normName ? `NAME:${normName}` : ''].filter(Boolean).forEach(key => {
      const cur = earliestShiftByDoc.get(key);
      if (!cur || s.d < cur.date) earliestShiftByDoc.set(key, { date: s.d, clinic: s.c, dept: s.dp, lic });
    });
  });

  const range = sheet.getRange(2, 1, sheet.getLastRow() - 1, 11);
  const rows = range.getDisplayValues();
  let updatedCount = 0;
  rows.forEach(r => {
    if (String(r[5] || '').trim()) return;
    const hit = (r[3] && earliestShiftByDoc.get(`ID:${r[3].trim()}`)) || (r[1] && earliestShiftByDoc.get(`NAME:${r[1].trim()}`));
    if (hit) { r[5] = hit.date; if (!r[3] && hit.lic) r[3] = hit.lic; if (!r[7] && hit.dept) r[7] = hit.dept; if (!r[8] && hit.clinic) r[8] = hit.clinic; updatedCount++; }
  });
  if (updatedCount > 0) {
    range.setValues(rows);
    if (typeof sortDoctorLedgerSheetByWorkDate_ === 'function') sortDoctorLedgerSheetByWorkDate_(sheet, getAgentInitConfig_().SORT_DOCTOR_LEDGER_ASCENDING);
  }
}

function updateDailyFulfillmentSheet_(ss, cfg, pastedData, bqData) {
  const sheet = ss.getSheetByName('日別充足記録');
  if (!sheet) return;
  const existingMap = new Map();
  if (sheet.getLastRow() >= 2) {
    sheet.getRange(2, 1, sheet.getLastRow() - 1, 18).getDisplayValues().forEach(r => { const d = normalizeYmdForAgent_(r[0]); if (d) existingMap.set(d, r); });
  }
  const internalCoverageByDate = calcInternalMedicineDailyMetricsFromBq_(bqData);
  const dailyMetrics = (pastedData && pastedData.dailyMetricsByDate) ? pastedData.dailyMetricsByDate : {};
  const allDates = new Set([...Object.keys(dailyMetrics), ...Object.keys(internalCoverageByDate)]);
  const weekdays = ['日', '月', '火', '水', '木', '金', '土'];
  const nowStr = Utilities.formatDate(new Date(), 'Asia/Tokyo', 'yyyy/MM/dd HH:mm:ss');
  const dataPointStr = (pastedData && pastedData.generatedAt) || (bqData && bqData.generatedAt) || nowStr;

  allDates.forEach(dStr => {
    const dObj = new Date(dStr);
    if (isNaN(dObj.getTime())) return;
    const pm = dailyMetrics[dStr], im = internalCoverageByDate[dStr];
    const prev = existingMap.get(dStr) || new Array(18).fill('');

    const pedReqMin = (pm && pm.req1stMin > 0) ? pm.req1stMin : Number(prev[2] || 0);
    const pedGapMin = (pm && pm.req1stMin > 0) ? pm.gap1stMin : Number(prev[3] || 0);
    const pedRate = pedReqMin > 0 ? Math.floor(((pedReqMin - pedGapMin) / pedReqMin) * 100) : 100;
    const intReqMin = im ? im.reqMin : Number(prev[5] || 1140);
    let intGapMin = im ? im.gapMin : Number(prev[6] || 0);
    if (pm && Array.isArray(pm.absences) && pm.req1stMin > 0) {
      intGapMin = pm.absences.filter(a => a.dept === '内科').reduce((sum, a) => sum + (Number(a.gapMin) || 0), 0);
    }
    const intRate = intReqMin > 0 ? Math.floor((Math.max(0, intReqMin - intGapMin) / intReqMin) * 100) : 100;
    const filled2ndMin = (pm && pm.req1stMin > 0) ? pm.filled2ndMin : Number(prev[8] || 0);
    const req2ndMin = (pm && pm.req1stMin > 0) ? pm.req2ndMin : Number(prev[9] || 0);
    const rate2nd = (filled2ndMin + req2ndMin) > 0 ? Math.floor((filled2ndMin / (filled2ndMin + req2ndMin)) * 100) : 100;
    const cooReqMin = pm && pm.cooReqMin > 0 ? pm.cooReqMin : Number(prev[11] || 0);
    const cooFilledMin = pm && pm.cooReqMin > 0 ? pm.cooFilledMin : Number(prev[12] || 0);
    const cooFMin = pm && pm.cooReqMin > 0 ? pm.cooFMin : Number(prev[13] || 0);
    const cooRate = cooReqMin > 0 ? Math.floor((cooFilledMin / cooReqMin) * 100) : 0;
    const absJson = (pm && pm.absences && pm.req1stMin > 0) ? JSON.stringify(pm.absences) : (prev[15] || '[]');

    existingMap.set(dStr, [dStr, weekdays[dObj.getDay()], pedReqMin, pedGapMin, pedRate, intReqMin, intGapMin, intRate, filled2ndMin, req2ndMin, rate2nd, cooReqMin, cooFilledMin, cooFMin, cooRate, absJson, dataPointStr, nowStr]);
  });

  const sortedRows = Array.from(existingMap.entries()).sort((a, b) => a[0].localeCompare(b[0])).map(e => e[1]);
  if (sortedRows.length > 0) {
    sheet.getRange(2, 1, sortedRows.length, 1).setNumberFormat('@');
    sheet.getRange(2, 1, sortedRows.length, 18).setValues(sortedRows);
  }
}