/**
 * ============================================================================
 * 03_1A_マスタ読込.gs
 * - 『シフトキャンセル履歴』シート（gid:1862797224）の動的ヘッダー読込を追加
 * ============================================================================
 */

function loadAgentAllContext_(ss) {
  const settings = loadAgentSettingsMap_(ss);
  const aiMeetingSsId = settings.get('AI_MEETING_SS_ID') || '1vh9hPfoaAGTZOm-GFtJQoSPgFB3GiABsbJ4ETgMqfbM';
  const aiSs = SpreadsheetApp.openById(aiMeetingSsId);

  return {
    ss, settings,
    clinics: loadClinicMasterFromAiSs_(aiSs),
    wages2026: loadWageTableFromAiSs_(aiSs, '2026時給'),
    wages2025: loadWageTableFromAiSs_(aiSs, '2025時給'),
    ftWages: loadFullTimeWageMasterFromAiSs_(aiSs),
    cancelHistory: loadCancelHistoryFromAiSs_(aiSs),
    specialDocs: loadSpecialDoctorsFromAiSs_(aiSs),
    sbuDocs: loadSimpleDoctorSetFromAiSs_(aiSs, 'SBU'),
    ftReqDocs: loadSimpleDoctorSetFromAiSs_(aiSs, '常勤依頼手当'),
    ledger: loadDoctorLedgerFromAgentSs_(ss),
    holidays: fetchHolidaySetForAgent_()
  };
}

function loadAgentSettingsMap_(ss) {
  const map = new Map();
  const sh = ss.getSheetByName('設定');
  if (!sh || sh.getLastRow() < 2) return map;
  sh.getRange(2, 1, sh.getLastRow() - 1, 2).getDisplayValues().forEach(r => {
    const k = String(r[0] || '').trim();
    if (k) map.set(k, String(r[1] || '').trim());
  });
  return map;
}

function normalizeLicenseKeyForMaster_(rawId) {
  const s = String(rawId || '').normalize('NFKC').replace(/\.0+$/, '').replace(/\s+/g, '').trim();
  if (!s || s === '0' || s === '-' || s === 'ー' || /^(なし|不明|未登録|null|none)$/i.test(s)) return '';
  return s;
}

function parseFlexibleYmdForMaster_(rawVal) {
  if (!rawVal) return '';
  if (rawVal instanceof Date && !isNaN(rawVal.getTime())) {
    return Utilities.formatDate(rawVal, 'Asia/Tokyo', 'yyyy/MM/dd');
  }
  const s = String(rawVal).normalize('NFKC').split(/[（(\s]/)[0].trim();
  if (!s || /^(在籍|在職|現職|-|ー|なし|未定)$/.test(s)) return '';
  const m = s.replace(/[年月.\-]/g, '/').replace(/日.*$/, '').match(/(19\d{2}|20\d{2})\/(\d{1,2})\/(\d{1,2})/);
  return m ? `${m[1]}/${('0' + m[2]).slice(-2)}/${('0' + m[3]).slice(-2)}` : '';
}

/**
 * ★caps側ベース台帳『シフトキャンセル履歴』（gid: 1862797224）の読込
 */
function loadCancelHistoryFromAiSs_(aiSs) {
  let sh = aiSs.getSheetByName('シフトキャンセル履歴');
  if (!sh) sh = aiSs.getSheets().find(s => s.getSheetId() === 1862797224) || null;
  if (!sh || sh.getLastRow() < 2) return [];

  const lastCol = Math.min(25, sh.getLastColumn());
  const vals = sh.getRange(1, 1, sh.getLastRow(), lastCol).getDisplayValues();
  let hIdx = 0;
  for (let r = 0; r < Math.min(5, vals.length); r++) {
    const j = vals[r].join('|');
    if (j.includes('医師') || j.includes('氏名') || j.includes('名前') || j.includes('拠点') || j.includes('勤務日')) {
      hIdx = r;
      break;
    }
  }
  const headers = vals[hIdx].map(c => String(c || '').normalize('NFKC').replace(/\s+/g, '').trim());
  const findCol = (cands, excludeRe, fb) => {
    for (const kw of cands) {
      const i = headers.findIndex(h => h === kw && (!excludeRe || !excludeRe.test(h)));
      if (i !== -1) return i;
    }
    for (const kw of cands) {
      const i = headers.findIndex(h => h.includes(kw) && (!excludeRe || !excludeRe.test(h)));
      if (i !== -1) return i;
    }
    return fb;
  };

  const iDetect = findCol(['申請日', 'タイムスタンプ', '受付日', 'キャンセル日', '連絡日', '登録日時', '日時'], /勤務|対象/, -1);
  const iWorkD = findCol(['勤務日', '対象勤務日', 'キャンセル対象日', '対象日', 'シフト日', '日付'], /申請|受付|連絡|タイムスタンプ/, -1);
  const iDoc = findCol(['医師名', '氏名', '名前', '先生名', '対象医師'], /カナ|担当/, -1);
  const iId = findCol(['医籍番号', '医籍'], null, -1);
  const iClinic = findCol(['拠点名', 'クリニック名', '拠点', 'クリニック', '勤務先'], /No|ID/i, -1);
  const iDept = findCol(['診療科', '科目'], null, -1);
  const iTime = findCol(['時間帯', '勤務時間', 'シフト時間', '不在時間', '時間'], /数|スタンプ|申請|連絡/, -1);
  const iStart = findCol(['開始時間', '勤務開始時間', '開始'], null, -1);
  const iEnd = findCol(['終了時間', '勤務終了時間', '終了'], null, -1);
  const iHours = findCol(['時間数', '喪失時間', '実働時間'], null, -1);
  const iCat = findCol(['区分', '雇用形態', '医師区分', '種別', '契約形態'], null, -1);
  const iReason = findCol(['理由', 'キャンセル理由', '備考', '内容'], null, -1);

  const defaultYear = new Date().getFullYear();
  const parseHistDate = raw => {
    const full = parseFlexibleYmdForMaster_(raw);
    if (full) return full;
    const mShort = String(raw || '').normalize('NFKC').split(/[（(\s]/)[0].replace(/[月.\-]/g, '/').replace(/日.*$/, '').match(/^(\d{1,2})\/(\d{1,2})$/);
    return mShort ? `${defaultYear}/${('0' + mShort[1]).slice(-2)}/${('0' + mShort[2]).slice(-2)}` : '';
  };

  const list = [];
  for (let r = hIdx + 1; r < vals.length; r++) {
    const row = vals[r];
    const workD = iWorkD !== -1 ? parseHistDate(row[iWorkD]) : '';
    const docRaw = iDoc !== -1 ? String(row[iDoc] || '').replace(/先生$/g, '').trim() : '';
    if (!workD || !docRaw) continue;

    const detectD = (iDetect !== -1 ? parseHistDate(row[iDetect]) : '') || workD;
    const clinicRaw = iClinic !== -1 ? String(row[iClinic] || '').trim() : '拠点未記載';
    const deptRaw = iDept !== -1 ? String(row[iDept] || '小児科').trim() : '小児科';
    const idStr = iId !== -1 ? normalizeLicenseKeyForMaster_(row[iId]) : '';

    let timeRangeStr = iTime !== -1 ? String(row[iTime] || '').trim() : '';
    if (!timeRangeStr && iStart !== -1 && iEnd !== -1 && row[iStart] && row[iEnd]) {
      timeRangeStr = `${row[iStart].trim()}-${row[iEnd].trim()}`;
    }

    let lostMin = 0;
    if (iHours !== -1 && row[iHours]) {
      const hm = String(row[iHours]).normalize('NFKC').match(/([0-9]+(?:\.[0-9]+)?)/);
      if (hm) lostMin = Math.round(parseFloat(hm[1]) * 60);
    }
    if (lostMin <= 0 && timeRangeStr) {
      const normT = timeRangeStr.replace(/[〜～~]/g, '-');
      lostMin = calcWorkMinutesExcludingBreak_(normT);
      if (lostMin <= 0) {
        if (/終日|通し/.test(timeRangeStr)) lostMin = clinicRaw.includes('北葛西') ? 540 : 600;
        else if (/午前/.test(timeRangeStr)) lostMin = 240;
        else if (/午後夜間/.test(timeRangeStr)) lostMin = 360;
        else if (/午後|夜間/.test(timeRangeStr)) lostMin = 180;
      }
    }
    if (lostMin <= 0) lostMin = 180; // 時間未記載時の標準1コマ(3h)

    list.push({
      detectD, workD, docName: docRaw, id: idStr,
      clinic: clinicRaw, dept: deptRaw,
      lostMin, timeStr: timeRangeStr,
      catHint: iCat !== -1 ? String(row[iCat] || '').trim() : '',
      reason: iReason !== -1 ? String(row[iReason] || '').trim() : ''
    });
  }
  return list;
}

function loadFullTimeWageMasterFromAiSs_(aiSs) {
  const byId = new Map(), byName = new Map(), rawRecords = [];
  let sh = aiSs.getSheetByName('常勤時給');
  if (!sh) sh = aiSs.getSheets().find(s => s.getSheetId() === 162461290) || null;
  if (!sh || sh.getLastRow() < 2) return { sheetFound: Boolean(sh), sheetName: sh ? sh.getName() : '未検出', headers: [], byId, byName, rawRecords };

  const vals = sh.getDataRange().getValues();
  let hRowIdx = 0;
  for (let r = 0; r < Math.min(5, vals.length); r++) {
    const j = vals[r].map(c => String(c || '')).join('|');
    if (j.includes('医籍') || j.includes('入職') || j.includes('時給')) { hRowIdx = r; break; }
  }
  const headers = vals[hRowIdx].map(c => String(c || '').normalize('NFKC').replace(/\s+/g, '').trim());
  const findIdx = (kwList, fb) => {
    for (const kw of kwList) { const i = headers.findIndex(h => h === kw); if (i !== -1) return i; }
    for (const kw of kwList) { const i = headers.findIndex(h => h.includes(kw)); if (i !== -1) return i; }
    return fb;
  };
  const iId = findIdx(['医籍番号', '医籍'], 0), iName = findIdx(['医師名', '氏名', '名前'], 1);
  const iHire = findIdx(['入職日', '入社日', '開始日'], 2), iRetire = findIdx(['退職日', '退社日', '終了日'], 3), iWage = findIdx(['時給', '常勤時給', '単価'], 4);

  for (let r = hRowIdx + 1; r < vals.length; r++) {
    const row = vals[r];
    const id = normalizeLicenseKeyForMaster_(row[iId]), rawName = String(row[iName] || '').trim(), normName = normalizeDoctorNameForAgent_(rawName);
    if (!id && !normName) continue;
    const hireStr = parseFlexibleYmdForMaster_(row[iHire]), retireStr = parseFlexibleYmdForMaster_(row[iRetire]);
    const parsedWage = Math.round(Number(String(row[iWage] === null || row[iWage] === undefined ? '' : row[iWage]).normalize('NFKC').replace(/[¥￥,円\s]/g, '').trim()) || 0);
    const hasExplicitWage = parsedWage > 0;
    const rec = { id, rawName, normName, hireDate: hireStr || '1900/01/01', retireDate: retireStr || '2099/12/31', rawHire: hireStr, rawRetire: retireStr, hourlyWage: hasExplicitWage ? parsedWage : 10000, hasExplicitWage };
    rawRecords.push(rec);
    if (id) {
      new Set([id, /^\d+$/.test(id) ? String(Number(id)) : id]).forEach(k => { if (!byId.has(k)) byId.set(k, []); byId.get(k).push(rec); });
    }
    if (normName) { if (!byName.has(normName)) byName.set(normName, []); byName.get(normName).push(rec); }
  }
  return { sheetFound: true, sheetName: sh.getName(), headers, byId, byName, rawRecords };
}

function cleanClinicRawNameForLookup_(rawName) {
  return String(rawName || '').normalize('NFKC').replace(/[【】\[\]]/g, '').replace(/^(キャップスクリニック|CAPSクリニック|キャップス|CAPS)/i, '').replace(/[（(]\s*(小児科|内科|皮膚科|耳鼻科)\s*[）)]/g, '').replace(/(クリニック|診療所)$/g, '').replace(/^セブンパーク/, '').replace(/\s+/g, '').trim();
}

function loadClinicMasterFromAiSs_(aiSs) {
  const byNoDept = new Map(), byNameDept = new Map(), byName = new Map();
  const sh = aiSs.getSheetByName('拠点名');
  if (!sh || sh.getLastRow() < 2) return { byNoDept, byNameDept, byName };
  const vals = sh.getDataRange().getDisplayValues();
  const h = vals[0].map(c => String(c || '').trim());
  const iName = h.indexOf('拠点名') !== -1 ? h.indexOf('拠点名') : 0, iGroup = h.indexOf('拠点グループ') !== -1 ? h.indexOf('拠点グループ') : 1;
  const iDept = h.indexOf('診療科') !== -1 ? h.indexOf('診療科') : 2, iArea = h.indexOf('エリア') !== -1 ? h.indexOf('エリア') : 3;
  const iOpen = h.indexOf('開院日') !== -1 ? h.indexOf('開院日') : 4, iNo = h.indexOf('クリニックNo') !== -1 ? h.indexOf('クリニックNo') : 5;

  for (let r = 1; r < vals.length; r++) {
    const row = vals[r];
    const name = cleanClinicRawNameForLookup_(row[iName]);
    if (!name) continue;
    const dept = String(row[iDept] || '小児科').trim(), group = String(row[iGroup] || '').trim(), rawArea = String(row[iArea] || '').trim();
    const openDate = normalizeYmdForAgent_(row[iOpen]), cNo = String(row[iNo] || '').trim();
    let area = group || rawArea || 'その他';
    if (area.includes('東京') || area.includes('関東')) area = '東京';
    else if (area.includes('神奈川')) area = '神奈川';
    else if (area.includes('埼玉')) area = '埼玉';
    else if (area.includes('千葉')) area = '千葉';
    else if (area.includes('茨城') || name.includes('つくば')) area = '茨城';
    else if (area.includes('大阪') || area.includes('関西') || rawArea.includes('関西')) area = '関西';

    const info = { name, dept, group, area, openDate, cNo };
    if (cNo) { byNoDept.set(`${Number(cNo)}_${dept}`, info); byNoDept.set(`${cNo}_${dept}`, info); }
    byNameDept.set(`${name}_${dept}`, info);
    byNameDept.set(`${name.replace(/ヶ/g, 'ケ')}_${dept}`, info);
    if (!byName.has(name)) { byName.set(name, info); byName.set(name.replace(/ヶ/g, 'ケ'), info); }
  }
  if (byName.has('千葉ニュータウン中央')) {
    const ntInfo = byName.get('千葉ニュータウン中央');
    byName.set('千葉NT', ntInfo);
    byNameDept.set('千葉NT_小児科', ntInfo);
  }
  return { byNoDept, byNameDept, byName };
}

function loadWageTableFromAiSs_(aiSs, sheetName) {
  const map = new Map();
  const sh = aiSs.getSheetByName(sheetName);
  if (!sh || sh.getLastRow() < 2) return map;
  const vals = sh.getDataRange().getDisplayValues();
  for (let r = 1; r < vals.length; r++) {
    const row = vals[r];
    const cId = String(row[0] || '').trim(), cName = cleanClinicRawNameForLookup_(row[1]), dept = String(row[2] || '小児科').trim();
    if (!cId && !cName) continue;
    const toNum = v => Number(String(v || '0').replace(/,/g, '').trim()) || 0;
    const entry = { wk: [toNum(row[3]), toNum(row[4]), toNum(row[5])], sat: [toNum(row[6]), toNum(row[7]), toNum(row[8])], hol: [toNum(row[9]), toNum(row[10]), toNum(row[11])] };
    if (cId) { map.set(`ID:${Number(cId)}_${dept}`, entry); map.set(`ID:${cId}_${dept}`, entry); }
    if (cName) map.set(`NAME:${cName}_${dept}`, entry);
  }
  return map;
}

function loadSpecialDoctorsFromAiSs_(aiSs) {
  const byId = new Map(), byName = new Map();
  const sh = aiSs.getSheetByName('特別対応医師');
  if (!sh || sh.getLastRow() < 2) return { byId, byName };
  sh.getDataRange().getDisplayValues().slice(1).forEach(r => {
    const normName = normalizeDoctorNameForAgent_(r[0]), id = String(r[1] || '').trim();
    const info = { normName, id, agency: String(r[2] || '紹介会社').trim(), contractText: String(r[3] || '').trim(), rules: parseRegularContractRules_(r[3]) };
    if (id) byId.set(id, info);
    if (normName) byName.set(normName, info);
  });
  return { byId, byName };
}

function loadSimpleDoctorSetFromAiSs_(aiSs, sheetName) {
  const ids = new Set(), names = new Set();
  const sh = aiSs.getSheetByName(sheetName);
  if (!sh || sh.getLastRow() < 2) return { ids, names };
  sh.getDataRange().getDisplayValues().slice(1).forEach(r => {
    const normName = normalizeDoctorNameForAgent_(r[0]), id = String(r[1] || '').trim();
    if (id) ids.add(id);
    if (normName) names.add(normName);
  });
  return { ids, names };
}

function loadDoctorLedgerFromAgentSs_(ss) {
  const byId = new Map(), byName = new Map();
  const sh = ss.getSheetByName('医師台帳_フォーム履歴');
  if (!sh || sh.getLastRow() < 2) return { byId, byName };
  sh.getRange(2, 1, sh.getLastRow() - 1, 10).getDisplayValues().forEach(r => {
    const rec = { src: r[0], normName: r[1], rawName: r[2], id: String(r[3] || '').trim(), cat: r[4] || '新規', firstDate: normalizeYmdForAgent_(r[5]), agency: r[6] || '', dept: r[7] || '', clinic: r[8] || '', syncTime: r[9] || '' };
    if (rec.id) { if (!byId.has(rec.id)) byId.set(rec.id, []); byId.get(rec.id).push(rec); }
    if (rec.normName) { if (!byName.has(rec.normName)) byName.set(rec.normName, []); byName.get(rec.normName).push(rec); }
  });
  return { byId, byName };
}

function fetchHolidaySetForAgent_() {
  const set = new Set();
  try {
    const cache = CacheService.getScriptCache();
    const cached = cache.get('AGENT_HOLIDAY_SET_JSON');
    if (cached) return new Set(JSON.parse(cached));
    const res = UrlFetchApp.fetch('https://www8.cao.go.jp/chosei/shukujitsu/syukujitsu.csv', { muteHttpExceptions: true });
    if (res.getResponseCode() === 200) {
      res.getContentText('Shift_JIS').split(/\r?\n/).slice(1).forEach(line => {
        const ymd = normalizeYmdForAgent_(line.split(',')[0]);
        if (ymd && ymd >= '2024/01/01') set.add(ymd);
      });
      cache.put('AGENT_HOLIDAY_SET_JSON', JSON.stringify(Array.from(set)), 21600);
    }
  } catch (e) {}
  return set;
}