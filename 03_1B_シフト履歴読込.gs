/**
 * ============================================================================
 * 03_1B_シフト履歴読込.gs
 * - 『月次確定補完アーカイブ』読込時、A列の日付自動変換("2026/9"等のゼロ落ち)に影響されないよう
 *   B列(勤務日)から直接 yyyy/MM を0埋め正規化して抽出する安全設計
 * ============================================================================
 */

let _SHIFT_LOAD_MEM_CACHE = null;

function inferYearMonthAndPriorityFromSheetName_(sName, fiscalYear) {
  const s = String(sName || '').normalize('NFKC').trim();
  if (/グラフ|マスタ|テンプレ|ピボット|削除|ダミー|sample/i.test(s)) return null;
  const isFallbackTab = /コピー|copy|バックアップ|backup|下書き|テスト|旧/i.test(s) ? 1 : 0;

  const mFull = s.match(/(20\d{2})[\/.\-_年\s]*(\d{1,2})(?:月|度|分|確定|$|\D)/);
  if (mFull) {
    const mo = Number(mFull[2]);
    if (mo >= 1 && mo <= 12) {
      let yr = Number(mFull[1]);
      if (fiscalYear && yr < fiscalYear) yr = mo <= 3 ? fiscalYear + 1 : fiscalYear;
      return { ym: `${yr}/${('0' + mo).slice(-2)}`, priority: isFallbackTab };
    }
  }
  const mShortYr = s.match(/^(2\d)[\/.\-_](\d{1,2})(?:$|[^\d])/);
  if (mShortYr) {
    const mo = Number(mShortYr[2]);
    if (mo >= 1 && mo <= 12) return { ym: `20${mShortYr[1]}/${('0' + mo).slice(-2)}`, priority: isFallbackTab };
  }
  const mMonth = s.match(/^(?:.*?\D)?(1[0-2]|0?[1-9])\s*(?:月|月度)/) || s.match(/^0?(1[0-2]|[1-9])$/);
  if (mMonth && fiscalYear) {
    const mo = Number(mMonth[1]);
    const yr = mo <= 3 ? fiscalYear + 1 : fiscalYear;
    return { ym: `${yr}/${('0' + mo).slice(-2)}`, priority: isFallbackTab };
  }
  return null;
}

function parseShiftSheetDateYmdFast_(rawStr, fallbackYm) {
  if (!rawStr) return '';
  const fbYear = fallbackYm ? Number(fallbackYm.slice(0, 4)) : null;
  const fbMonth = fallbackYm ? Number(fallbackYm.slice(5, 7)) : null;

  const s = String(rawStr).normalize('NFKC').replace(/^[="']+|[="']+$/g, '').split(/[（(\s]/)[0].trim().replace(/[年月.\-]/g, '/').replace(/日.*$/, '');
  const mFull = s.match(/(20\d{2})\/(\d{1,2})\/(\d{1,2})/);
  if (mFull) {
    let y = Number(mFull[1]), m = Number(mFull[2]);
    if (fbYear && fbMonth && m === fbMonth && y !== fbYear) y = fbYear;
    return `${y}/${('0' + m).slice(-2)}/${('0' + mFull[3]).slice(-2)}`;
  }
  const mUs = s.match(/^(\d{1,2})\/(\d{1,2})\/(20\d{2})$/);
  if (mUs) {
    let y = Number(mUs[3]), m = Number(mUs[1]);
    if (fbYear && fbMonth && m === fbMonth && y !== fbYear) y = fbYear;
    return `${y}/${('0' + m).slice(-2)}/${('0' + mUs[2]).slice(-2)}`;
  }
  const mShort = s.match(/^(\d{1,2})\/(\d{1,2})$/);
  if (mShort && fbYear) {
    return `${fbYear}/${('0' + mShort[1]).slice(-2)}/${('0' + mShort[2]).slice(-2)}`;
  }
  return '';
}

function formatShiftSheetTimeHHMMFast_(rawStr) {
  if (!rawStr) return '';
  const m = String(rawStr).normalize('NFKC').trim().match(/(\d{1,2}):(\d{2})/);
  return m ? `${('0' + m[1]).slice(-2)}:${m[2]}` : '';
}

function buildShiftIntervalsExact_(stStr, sp1Str, sp2Str, etStr) {
  if (sp1Str && sp2Str && sp1Str < sp2Str && stStr < sp1Str && sp2Str < etStr) {
    return `${stStr}-${sp1Str}/${sp2Str}-${etStr}`;
  }
  const sMin = Number(stStr.slice(0, 2)) * 60 + Number(stStr.slice(3, 5));
  const eMin = Number(etStr.slice(0, 2)) * 60 + Number(etStr.slice(3, 5));
  return (sMin < 780 && eMin > 900) ? `${stStr}-13:00/15:00-${etStr}` : `${stStr}-${etStr}`;
}

function cleanCsvTokenStr_(rawVal) {
  return String(rawVal || '').replace(/^[="']+|[="']+$/g, '').replace(/\.0+$/, '').trim();
}

function cleanLicenseIdStr_(rawId) {
  const s = cleanCsvTokenStr_(rawId);
  if (!s || s === '0' || s === '-' || s === 'ー' || /^(なし|不明|未登録|null|none)$/i.test(s)) return '';
  return s;
}

function loadNormalizedShiftsInRange_(ctx, minDateStr, maxDateStr) {
  if (_SHIFT_LOAD_MEM_CACHE && _SHIFT_LOAD_MEM_CACHE.min <= minDateStr && _SHIFT_LOAD_MEM_CACHE.max >= maxDateStr) {
    ctx._lastLoadedMonthlyYmList = _SHIFT_LOAD_MEM_CACHE.ymList;
    ctx._allWorkedHistoryTracker = _SHIFT_LOAD_MEM_CACHE.historyTracker;
    return _SHIFT_LOAD_MEM_CACHE.shifts.filter(s => s.d >= minDateStr && s.d <= maxDateStr);
  }

  const minYm = minDateStr.slice(0, 7), maxYm = maxDateStr.slice(0, 7);
  const rawList = [];
  const completeMonthlyDates = new Set();
  const loadedYmCountMap = new Map();
  const dedupShiftKeySet = new Set();
  const allWorkedHistoryTracker = [];

  // ★Step 0: 母艦の『月次確定補完アーカイブ』から最優先ロード（B列の勤務日から yyyy/MM を0埋め正規化）
  const archSh = ctx.ss.getSheetByName('月次確定補完アーカイブ');
  if (archSh && archSh.getLastRow() >= 2) {
    const archVals = archSh.getRange(2, 1, archSh.getLastRow() - 1, 16).getDisplayValues();
    const byYm = new Map();
    archVals.forEach(r => {
      const d = normalizeYmdForAgent_(r[1]);
      if (!d || d.length < 10) return;
      const ym = d.slice(0, 7); // 常に "2026/09" 形式（7文字）を保証
      if (ym < minYm || ym > maxYm) return;
      if (!byYm.has(ym)) byYm.set(ym, []);
      byYm.get(ym).push({ d, r });
    });
    for (const [ym, items] of byYm.entries()) {
      if (items.length < 500) continue;
      let added = 0;
      items.forEach(({ d, r }) => {
        if (d < minDateStr || d > maxDateStr) return;
        const rawName = r[7].trim(), idStr = cleanLicenseIdStr_(r[8]);
        const cStr = r[3].trim(), dpStr = (r[4] || '小児科').trim(), tStr = r[5].trim(), tpStr = r[11].trim();
        if ((rawName || idStr) && tpStr !== '有給' && tpStr !== '欠勤' && !/有給|有休|欠勤/.test(cStr)) {
          allWorkedHistoryTracker.push({ d, rawName, id: idStr });
        }
        const dedupKey = `${d}|${cStr}|${dpStr}|${idStr || normalizeDoctorNameForAgent_(rawName)}|${tStr}`;
        if (dedupShiftKeySet.has(dedupKey)) return;
        dedupShiftKeySet.add(dedupKey);
        completeMonthlyDates.add(d);
        rawList.push({
          d, cNo: cleanCsvTokenStr_(r[2]), c: cStr, dp: dpStr, t: tStr, iv: (r[6] || tStr).trim(),
          n: rawName, id: idStr, w: (r[9] || '0').replace(/,/g, '').trim(), uMax: Number(r[10] || 0),
          tp: tpStr, ad: normalizeYmdForAgent_(r[12]), cd: normalizeYmdForAgent_(r[13]), rm: r[14].trim(), sc: r[15].trim()
        });
        added++;
      });
      if (added > 0) loadedYmCountMap.set(ym, added);
    }
  }

  const initCfg = getAgentInitConfig_();
  const bookList = [
    { ssId: initCfg.SHIFT_2025_SS_ID, fiscalYear: 2025 },
    { ssId: initCfg.SHIFT_2026_SS_ID, fiscalYear: 2026 }
  ];

  const openBookCached = (() => {
    const cache = new Map();
    return id => { if (!cache.has(id)) cache.set(id, SpreadsheetApp.openById(id)); return cache.get(id); };
  })();

  const readSingleMonthlySheet = (sh, targetYm) => {
    if (!sh || !targetYm || targetYm < minYm || targetYm > maxYm) return 0;
    if ((loadedYmCountMap.get(targetYm) || 0) >= 1000) return 0;

    const lastRow = sh.getLastRow();
    const lastCol = Math.min(65, sh.getLastColumn());
    if (lastRow < 2 || lastCol < 15) return 0;

    const vals = sh.getRange(1, 1, lastRow, lastCol).getDisplayValues();
    let hRowIdx = 0;
    for (let r = 0; r < Math.min(10, vals.length); r++) {
      const joined = vals[r].join('|');
      if (joined.includes('勤務日') || (joined.includes('クリニック') && joined.includes('開始'))) { hRowIdx = r; break; }
    }
    const h = vals[hRowIdx].map(c => String(c || '').normalize('NFKC').replace(/\s+/g, '').trim());

    let iName = h.findIndex(x => /^(氏名|医師氏名|医師名|名前|スタッフ氏名)$/.test(x));
    if (iName === -1) iName = h.findIndex(x => (x.includes('氏名') || x.includes('医師名') || x.includes('名前')) && !/カナ|カタカナ|ふりがな|フリガナ|口座|名義|担当|承認|変更|クリニック|拠点/.test(x));
    const iSei = h.findIndex(x => x === '姓' || x === '氏'), iMei = h.findIndex(x => x === '名');
    if (iName === -1 && iSei === -1) iName = 0;

    const findCol = (reExact, rePart, exRe, fb) => {
      let i = h.findIndex(x => reExact.test(x) && (!exRe || !exRe.test(x)));
      if (i === -1 && rePart) i = h.findIndex(x => rePart.test(x) && (!exRe || !exRe.test(x)));
      return (i !== -1 && i < lastCol) ? i : (fb >= 0 && fb < lastCol ? fb : -1);
    };

    const iId = findCol(/^医籍番号$/, /医籍/, null, 8);
    const iCNo = findCol(/^(クリニックNo|拠点No)$/i, /クリニックNo|拠点No/i, null, 11);
    const iC = findCol(/^(クリニック名|拠点名|勤務先)$/, /クリニック名|拠点名/, /No|コード/i, 12);
    const iDp = findCol(/^(診療科|科目)$/, /診療科/, null, 13);
    const iDate = findCol(/^(勤務日|日付)$/, /勤務日/, /応募|作成|元/, 14);
    const iSt = findCol(/^(勤務開始時間|開始時間)$/, /開始時間/, /元のシフト/, 15);
    const iSp1 = findCol(/^終了時間1$/, null, /元のシフト/, 16);
    const iSp2 = findCol(/^終了時間2$/, null, /元のシフト/, 17);
    const iEt = findCol(/^(勤務終了時間|終了時間)$/, /勤務終了時間/, /元のシフト/, 19);
    const iU1 = findCol(/^時給1$/, null, null, 25);
    const iWage = findCol(/^(時給合計|支払合計)$/, /時給合計/, null, 29);
    const iTp = findCol(/^勤務種別$/, /勤務種別/, null, -1);
    const iSc1 = findCol(/^スタッフコメント1?$/, /スタッフコメント1/, null, 44);
    const iRm = findCol(/^業務内容/, /業務内容|備考/, /入職経緯/, 53);
    const iAd = findCol(/^応募日$/, /応募日/, null, 59);
    const iCd = findCol(/^(シフト作成日|作成日)$/, /作成日/, null, 60);

    if (iDate === -1 || iSt === -1 || iEt === -1 || iC === -1) return 0;

    const sheetDates = [];
    let added = 0;

    for (let r = hRowIdx + 1; r < vals.length; r++) {
      const row = vals[r];
      const d = parseShiftSheetDateYmdFast_(row[iDate], targetYm);
      if (!d || d.slice(0, 7) !== targetYm || d < minDateStr || d > maxDateStr) continue;
      const stStr = formatShiftSheetTimeHHMMFast_(row[iSt]), etStr = formatShiftSheetTimeHHMMFast_(row[iEt]);
      if (!stStr || !etStr) continue;

      const sp1Str = iSp1 !== -1 ? formatShiftSheetTimeHHMMFast_(row[iSp1]) : '';
      const sp2Str = iSp2 !== -1 ? formatShiftSheetTimeHHMMFast_(row[iSp2]) : '';

      let rawName = iName !== -1 ? row[iName].trim() : '';
      if (!rawName && iSei !== -1 && iMei !== -1) rawName = `${row[iSei] || ''}${row[iMei] || ''}`.trim();
      const idStr = iId !== -1 ? cleanLicenseIdStr_(row[iId]) : '';
      const cStr = row[iC].trim();
      const dpStr = (iDp !== -1 && row[iDp]) ? row[iDp].trim() : '小児科';

      if ((rawName || idStr) && !/有給|有休|欠勤/.test(cStr)) {
        allWorkedHistoryTracker.push({ d, rawName, id: idStr });
      }

      const dedupKey = `${d}|${cStr}|${dpStr}|${idStr || normalizeDoctorNameForAgent_(rawName)}|${stStr}-${etStr}`;
      if (dedupShiftKeySet.has(dedupKey)) continue;
      dedupShiftKeySet.add(dedupKey);

      sheetDates.push(d);
      const sc = (iSc1 !== -1) ? [row[iSc1], row[iSc1 + 1], row[iSc1 + 2], row[iSc1 + 3], row[iSc1 + 4]].filter(Boolean).join(' ') : '';
      const uBase = iU1 !== -1 ? iU1 : 25;
      const uMax = Math.max(
        0,
        Number((row[uBase] || '0').replace(/,/g, '')) || 0,
        Number((row[uBase + 1] || '0').replace(/,/g, '')) || 0,
        Number((row[uBase + 2] || '0').replace(/,/g, '')) || 0,
        Number((row[uBase + 3] || '0').replace(/,/g, '')) || 0
      );

      rawList.push({
        d, cNo: iCNo !== -1 ? cleanCsvTokenStr_(row[iCNo]) : '', c: cStr, dp: dpStr,
        t: `${stStr}-${etStr}`, iv: buildShiftIntervalsExact_(stStr, sp1Str, sp2Str, etStr),
        n: rawName, id: idStr, w: iWage !== -1 ? row[iWage].replace(/,/g, '').trim() : '0', uMax,
        tp: iTp !== -1 ? row[iTp].trim() : '',
        ad: iAd !== -1 ? parseShiftSheetDateYmdFast_(row[iAd], null) : '',
        cd: iCd !== -1 ? parseShiftSheetDateYmdFast_(row[iCd], null) : '',
        rm: iRm !== -1 ? row[iRm].trim() : '', sc: sc.trim()
      });
      added++;
    }

    if (added >= 1000) sheetDates.forEach(d => completeMonthlyDates.add(d));
    if (added > (loadedYmCountMap.get(targetYm) || 0)) loadedYmCountMap.set(targetYm, added);
    return added;
  };

  bookList.forEach(({ ssId, fiscalYear }) => {
    if (!ssId) return;
    try {
      const candidates = [];
      openBookCached(ssId).getSheets().forEach(sh => {
        const info = inferYearMonthAndPriorityFromSheetName_(sh.getName(), fiscalYear);
        if (!info || info.ym < minYm || info.ym > maxYm || (loadedYmCountMap.get(info.ym) || 0) >= 1000) return;
        const rows = sh.getLastRow();
        if (rows < 50) return;
        candidates.push({ sh, ym: info.ym, priority: info.priority, rows });
      });
      candidates.sort((a, b) => {
        const aBig = a.rows >= 1000 ? 0 : 1, bBig = b.rows >= 1000 ? 0 : 1;
        return (aBig - bBig) || (a.priority - b.priority) || (b.rows - a.rows);
      });
      candidates.forEach(c => readSingleMonthlySheet(c.sh, c.ym));
    } catch (e) {
      logToAuditSheet_('WARN', 'loadNormalizedShiftsInRange_', `確定シフト読込エラー(${ssId}): ${e.message}`);
    }
  });

  const snapSheet = ctx.ss.getSheetByName('BQ最新スナップショット');
  if (snapSheet && snapSheet.getLastRow() >= 2) {
    snapSheet.getRange(2, 1, snapSheet.getLastRow() - 1, 17).getDisplayValues().forEach(r => {
      const d = normalizeYmdForAgent_(r[2]);
      if (!d || d < minDateStr || d > maxDateStr || completeMonthlyDates.has(d)) return;
      const rawName = r[8].trim(), idStr = cleanLicenseIdStr_(r[9]);
      const cStr = r[4].trim(), dpStr = (r[5] || '小児科').trim(), tStr = r[6].trim(), tpStr = r[12].trim();

      if ((rawName || idStr) && tpStr !== '有給' && tpStr !== '欠勤' && !/有給|有休|欠勤/.test(cStr)) {
        allWorkedHistoryTracker.push({ d, rawName, id: idStr });
      }
      const dedupKey = `${d}|${cStr}|${dpStr}|${idStr || normalizeDoctorNameForAgent_(rawName)}|${tStr}`;
      if (dedupShiftKeySet.has(dedupKey)) return;
      dedupShiftKeySet.add(dedupKey);

      rawList.push({
        d, cNo: cleanCsvTokenStr_(r[3]), c: cStr, dp: dpStr, t: tStr, iv: (r[7] || tStr).trim(),
        n: rawName, id: idStr, w: (r[10] || '0').replace(/,/g, '').trim(), uMax: Number(r[11] || 0),
        tp: tpStr, ad: normalizeYmdForAgent_(r[13]), cd: normalizeYmdForAgent_(r[14]), rm: r[15].trim(), sc: r[16].trim()
      });
    });
  }

  const ymList = Array.from(loadedYmCountMap.entries()).sort((a, b) => a[0].localeCompare(b[0])).map(([ym, cnt]) => `${ym}(${cnt}件)`);
  const classified = rawList.map(item => classifySingleShiftRecord_(item, ctx)).filter(Boolean);

  _SHIFT_LOAD_MEM_CACHE = { min: minDateStr, max: maxDateStr, shifts: classified, ymList, historyTracker: allWorkedHistoryTracker };
  ctx._lastLoadedMonthlyYmList = ymList;
  ctx._allWorkedHistoryTracker = allWorkedHistoryTracker;
  return classified;
}