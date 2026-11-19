/**
 * ============================================================================
 * 02_2A_シフト差分検知.gs
 * - 時系列メール比較用の explicitPrevBqData 引数に対応し、検知日を bqData.baseDate で正確に記録
 * - 「昨日いたが今日いない＝キャンセル」「勤務➔欠勤＝定期/常勤欠勤」「時間短縮＝部分キャンセル」「移動」を厳密分離
 * ============================================================================
 */

function detectAndRecordBqShiftChanges_(ss, bqData, explicitPrevBqData) {
  const snapSheet = ss.getSheetByName('BQ最新スナップショット');
  const diffSheet = ss.getSheetByName('シフト差分記録');
  if (!diffSheet || !bqData || !Array.isArray(bqData.kakutei)) return;

  let prevItems = null;
  let isPrevFromSheet = false;

  if (explicitPrevBqData && Array.isArray(explicitPrevBqData.kakutei)) {
    if (explicitPrevBqData.generatedAt === bqData.generatedAt) return;
    prevItems = explicitPrevBqData.kakutei;
    isPrevFromSheet = false;
  } else {
    if (!snapSheet || snapSheet.getLastRow() < 2) return;
    const prevRows = snapSheet.getRange(2, 1, snapSheet.getLastRow() - 1, 17).getDisplayValues();
    if ((prevRows[0][0] || '') === bqData.generatedAt) return;
    prevItems = prevRows;
    isPrevFromSheet = true;
  }

  const detectDateStr = normalizeYmdForAgent_(bqData.baseDate) || Utilities.formatDate(new Date(), 'Asia/Tokyo', 'yyyy/MM/dd');

  const buildGroupedMap = (items, isFromSheet) => {
    const byDocDate = new Map();
    items.forEach(item => {
      const d = normalizeYmdForAgent_(isFromSheet ? item[2] : item.d);
      if (!d || d < detectDateStr) return;

      const cNo = String(isFromSheet ? item[3] : (item.cNo || '')).trim();
      const c = String(isFromSheet ? item[4] : (item.c || '')).trim();
      const dp = String(isFromSheet ? item[5] : (item.dp || '')).trim();
      const t = String(isFromSheet ? item[6] : (item.t || '')).trim();
      const iv = String(isFromSheet ? (item[7] || t) : (item.iv || t)).trim();
      const rawName = String(isFromSheet ? item[8] : (item.n || '')).trim();
      const normName = normalizeDoctorNameForAgent_(rawName);
      const id = String(isFromSheet ? item[9] : (item.id || '')).replace(/\.0+$/, '').trim();
      const w = String(isFromSheet ? item[10] : (item.w || '')).replace(/,/g, '').trim();
      const tp = String(isFromSheet ? item[12] : (item.tp || '')).trim();

      if (!normName && !id) return;
      const docKey = id || normName;
      const key = `${d}_${docKey}`;

      if (!byDocDate.has(key)) {
        byDocDate.set(key, {
          date: d, docKey, docName: rawName || normName, id,
          isFullTime: (w === '0'),
          isRegular: (tp === '定期'),
          hasYukyu: false, hasKekkin: false, kekkinMin: 0,
          clinics: new Map()
        });
      }
      const entry = byDocDate.get(key);
      if (w === '0') entry.isFullTime = true;
      if (tp === '定期') entry.isRegular = true;

      const workMin = calcWorkMinutesExcludingBreak_(iv || t);

      if (tp === '有給' || c === '有給' || c === '有休' || cNo === '1017') { entry.hasYukyu = true; return; }
      if (tp === '欠勤' || c === '欠勤' || cNo === '1018') { entry.hasKekkin = true; entry.kekkinMin += workMin; return; }
      if (/バックアップ|院外|ワクチン|医師会|嘱託医|休館/.test(c) || (cNo && Number(cNo) >= 1000)) return;
      if (dp && !/小児科|内科/.test(dp)) return;

      const cleanC = c.replace(/[（(]小児科[）)]/, '').trim();
      const cKey = `${cleanC}_${dp || '小児科'}`;
      if (!entry.clinics.has(cKey)) {
        entry.clinics.set(cKey, { cNo, c: cleanC, dp: dp || '小児科', workMin: 0, ivList: [] });
      }
      const cEntry = entry.clinics.get(cKey);
      cEntry.workMin += workMin;
      cEntry.ivList.push(iv || t);
    });
    return byDocDate;
  };

  const prevMap = buildGroupedMap(prevItems, isPrevFromSheet);
  const currMap = buildGroupedMap(bqData.kakutei || [], false);

  const existingDiffKeys = new Set();
  if (diffSheet.getLastRow() >= 2) {
    diffSheet.getRange(2, 12, diffSheet.getLastRow() - 1, 1).getDisplayValues().forEach(r => { if (r[0]) existingDiffKeys.add(String(r[0]).trim()); });
  }

  const diffRowsToAdd = [];
  const calcDaysBefore = workDateStr => Math.max(0, Math.round((new Date(workDateStr).getTime() - new Date(detectDateStr).getTime()) / 86400000));

  for (const [key, prev] of prevMap.entries()) {
    const curr = currMap.get(key);
    const daysBefore = calcDaysBefore(prev.date);

    for (const [cKey, prevClinic] of prev.clinics.entries()) {
      const currClinic = curr ? curr.clinics.get(cKey) : null;

      if (currClinic) {
        if (currClinic.workMin + 15 <= prevClinic.workMin) {
          const lostMin = prevClinic.workMin - currClinic.workMin;
          const uKey = `${detectDateStr}_${prev.date}_${prev.docKey}_${cKey}_PARTIAL_${lostMin}`;
          if (!existingDiffKeys.has(uKey)) {
            existingDiffKeys.add(uKey);
            diffRowsToAdd.push([
              detectDateStr, prev.date, daysBefore, prevClinic.cNo, prevClinic.c, prevClinic.dp,
              prev.docName, prev.id, '部分キャンセル', lostMin,
              `${prevClinic.ivList.join(',')} ➔ ${currClinic.ivList.join(',')}`, uKey
            ]);
          }
        }
      } else {
        // ① 勤務シフトから『欠勤』シフトへ変更されたケース（定期非常勤または常勤のキャンセル）
        if (curr && curr.hasKekkin) {
          const uKey = `${detectDateStr}_${prev.date}_${prev.docKey}_${cKey}_TO_KEKKIN`;
          if (!existingDiffKeys.has(uKey)) {
            existingDiffKeys.add(uKey);
            diffRowsToAdd.push([
              detectDateStr, prev.date, daysBefore, prevClinic.cNo, prevClinic.c, prevClinic.dp,
              prev.docName, prev.id, '欠勤', prevClinic.workMin || curr.kekkinMin || 540,
              `${prevClinic.ivList.join(',')} ➔ 欠勤シフトへ変更`, uKey
            ]);
          }
          continue;
        }
        // ② 有給へ変更されたケース
        if (curr && curr.hasYukyu) continue;

        // ③ 同日の他拠点へ移動したケース（玉突き要因として記録）
        const movedToOtherClinic = curr && curr.clinics.size > 0 && Array.from(curr.clinics.keys()).some(k => !prev.clinics.has(k));
        if (movedToOtherClinic) {
          const newClinics = Array.from(curr.clinics.values()).map(x => x.c).join('・');
          const uKey = `${detectDateStr}_${prev.date}_${prev.docKey}_${cKey}_MOVE`;
          if (!existingDiffKeys.has(uKey)) {
            existingDiffKeys.add(uKey);
            diffRowsToAdd.push([
              detectDateStr, prev.date, daysBefore, prevClinic.cNo, prevClinic.c, prevClinic.dp,
              prev.docName, prev.id, '移動', prevClinic.workMin,
              `${prevClinic.c} ➔ ${newClinics}`, uKey
            ]);
          }
          continue;
        }

        // ④ 昨日いたが今日いない（非常勤・スポットはすべてシフトキャンセルとして記録。常勤の公休調整のみ除外）
        if (prev.isFullTime) continue;
        const uKey = `${detectDateStr}_${prev.date}_${prev.docKey}_${cKey}_CANCEL`;
        if (!existingDiffKeys.has(uKey)) {
          existingDiffKeys.add(uKey);
          diffRowsToAdd.push([
            detectDateStr, prev.date, daysBefore, prevClinic.cNo, prevClinic.c, prevClinic.dp,
            prev.docName, prev.id, 'キャンセル', prevClinic.workMin,
            `${prevClinic.ivList.join(',')} が消滅`, uKey
          ]);
        }
      }
    }
  }

  // ⑤ 前日データ外から直接『欠勤』シフトが新規追加されたケースも補完
  for (const [key, curr] of currMap.entries()) {
    if (!curr.hasKekkin) continue;
    const prev = prevMap.get(key);
    if (prev && (prev.hasKekkin || prev.clinics.size > 0)) continue;

    const daysBefore = calcDaysBefore(curr.date);
    const uKey = `${detectDateStr}_${curr.date}_${curr.docKey}_NEW_KEKKIN`;
    if (!existingDiffKeys.has(uKey)) {
      existingDiffKeys.add(uKey);
      diffRowsToAdd.push([
        detectDateStr, curr.date, daysBefore, '1018', '欠勤枠', '小児科',
        curr.docName, curr.id, '欠勤', curr.kekkinMin || 540,
        '欠勤シフトへの新規登録', uKey
      ]);
    }
  }

  if (diffRowsToAdd.length > 0) {
    diffSheet.getRange(diffSheet.getLastRow() + 1, 1, diffRowsToAdd.length, 12).setValues(diffRowsToAdd);
    console.log(`  🚨 [${detectDateStr}] シフト変動を ${diffRowsToAdd.length} 件検知し記録しました。`);
  }
}

function saveBqSnapshotToSheet_(ss, bqData) {
  const sheet = ss.getSheetByName('BQ最新スナップショット');
  if (!sheet || !bqData || !Array.isArray(bqData.kakutei)) return;
  const genAt = bqData.generatedAt || '', baseDate = bqData.baseDate || '';
  const rows = bqData.kakutei.map(s => [
    genAt, baseDate, s.d || '', s.cNo || '', s.c || '', s.dp || '',
    s.t || '', s.iv || s.t || '', s.n || '', s.id || '', s.w || '',
    s.uMax || '', s.tp || '', s.ad || '', s.cd || '', s.rm || '', s.sc || ''
  ]);
  if (sheet.getLastRow() >= 2) sheet.getRange(2, 1, sheet.getLastRow() - 1, 17).clearContent();
  if (rows.length > 0) sheet.getRange(2, 1, rows.length, 17).setValues(rows);
}