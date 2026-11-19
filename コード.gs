/**
 * ============================================================================
 * 🔍 週次・月次報告AIエージェント：マスタ整合性＆パック突合デバッグスクリプト
 * ※完全読み取り専用（既存シート・メールには一切変更を加えません）
 * ============================================================================
 */

const DEBUG_CFG = {
  AGENT_SS_ID: "1ZEyI_QeJWK5-cVCiQ1-aoAPMEgTJSxjHglb32jzZh-E",     // 本エージェント専用スプシ
  KYOTEN_WAGE_SS_ID: "1bi9cBCsxcWRqAKbcpELrpSx0iBVDh5zJXgw2Bcn8QCk", // 拠点名・2026時給・2025時給
  AI_MEETING_SS_ID: "1vh9hPfoaAGTZOm-GFtJQoSPgFB3GiABsbJ4ETgMqfbM",  // SBU・常勤依頼手当・特別対応医師・クリニックNo
  CHECKLIST_SS_ID: "1he6rfVppfeeQF3LEfu8719nFb952L_zwMNtMFzCrShM",   // チェックリスト（初回勤務日）
  CLOSED_SS_ID: "1cbeXWojsxNMhQUo1c6VflF5hLUJUyfuOXCFbGP5jJEA",      // 休館日シート
  REPORT_FOLDER_ID: "1Rbi3xXFGQ9MIPSfiJpksFBd1l_1Wb9zN",            // 報告用データフォルダ

  MAIL_QUERY_PASTED: 'subject:"【AI連携暗号化JSON】医師不在・シフト状況パック"',
  MAIL_QUERY_BQ: 'subject:"【AI連携暗号化JSON】BQシフト状況パック"',
  DEFAULT_PASTED_KEY: "CAPS_MNYS_AI_AGENT_SECRET_2026_KEY_#9876",
  DEFAULT_BQ_KEY: "CAPS_AI_BRIDGE_SECRET_2026"
};

function debugVerifyCapsMastersAndPacks() {
  console.log("=== 🚀 caps側 マスタ構造＆パック突合チェック開始 ===");

  // 1. 拠点名・時給マスタスプレッドシートの確認
  const kyotenMapByName = new Map();
  const kyotenMapByNo = new Map();
  const wageMap2026 = new Map();

  try {
    const kwSs = SpreadsheetApp.openById(DEBUG_CFG.KYOTEN_WAGE_SS_ID);
    const sheetNames = kwSs.getSheets().map(s => `${s.getName()}(gid:${s.getSheetId()})`);
    console.log(`\n📂 [1] 拠点・時給スプシ (${DEBUG_CFG.KYOTEN_WAGE_SS_ID}) シート一覧:\n  ` + sheetNames.join(", "));

    kwSs.getSheets().forEach(sh => {
      const sName = sh.getName();
      const vals = sh.getDataRange().getDisplayValues();
      if (vals.length === 0) return;
      console.log(`  📄 『${sName}』 (${vals.length}行×${vals[0].length}列) ヘッダー: ${JSON.stringify(vals[0])}`);
      if (vals.length > 1) {
        console.log(`     サンプル1行目: ${JSON.stringify(vals[1])}`);
      }

      if (sName.includes("拠点")) {
        const h = vals[0].map(c => String(c || "").trim());
        const iNo = h.findIndex(x => /No|ID/i.test(x));
        const iDept = h.findIndex(x => x.includes("診療科") || x.includes("科目"));
        const iArea = h.findIndex(x => x.includes("エリア") || x.includes("地域"));
        const iGroup = h.findIndex(x => x.includes("グループ"));
        const iOpen = h.findIndex(x => x.includes("開院日"));

        for (let r = 1; r < vals.length; r++) {
          const row = vals[r];
          const mainName = String(row[0] || "").trim();
          if (!mainName) continue;
          const cNo = iNo !== -1 ? String(row[iNo] || "").trim() : "";
          const dept = iDept !== -1 ? String(row[iDept] || "小児科").trim() : "小児科";
          const area = iArea !== -1 ? String(row[iArea] || "").trim() : "";
          const group = iGroup !== -1 ? String(row[iGroup] || "").trim() : "";
          const openDate = iOpen !== -1 ? String(row[iOpen] || "").trim() : "";

          const info = { mainName, cNo, dept, area, group, openDate };
          if (cNo) {
            kyotenMapByNo.set(`${Number(cNo)}_${dept}`, info);
            kyotenMapByNo.set(`${cNo}_${dept}`, info);
          }
          // 表記揺れ列（0〜4列目）も登録
          for (let c = 0; c <= Math.min(4, row.length - 1); c++) {
            const alias = String(row[c] || "").trim();
            if (alias) {
              kyotenMapByName.set(`${alias}_${dept}`, info);
              kyotenMapByName.set(alias, info);
            }
          }
        }
      }

      if (sName.includes("2026") && sName.includes("時給")) {
        for (let r = 1; r < vals.length; r++) {
          const row = vals[r];
          const cId = String(row[0] || "").trim();
          const cName = String(row[1] || "").trim();
          const dept = String(row[2] || "").trim();
          if (!cId && !cName) continue;
          const entry = {
            cId, cName, dept,
            wk: [Number(row[3]?.replace(/,/g, "") || 0), Number(row[4]?.replace(/,/g, "") || 0), Number(row[5]?.replace(/,/g, "") || 0)],
            sat: [Number(row[6]?.replace(/,/g, "") || 0), Number(row[7]?.replace(/,/g, "") || 0), Number(row[8]?.replace(/,/g, "") || 0)],
            hol: [Number(row[9]?.replace(/,/g, "") || 0), Number(row[10]?.replace(/,/g, "") || 0), Number(row[11]?.replace(/,/g, "") || 0)]
          };
          if (cId) {
            wageMap2026.set(`ID:${Number(cId)}_${dept}`, entry);
            wageMap2026.set(`ID:${cId}_${dept}`, entry);
          }
          if (cName) {
            wageMap2026.set(`NAME:${cName}_${dept}`, entry);
          }
        }
      }
    });
  } catch (e) {
    console.log(`❌ [1] 拠点・時給スプシ読込エラー: ${e.message}`);
  }

  // 2. AI会議スプレッドシート（SBU・常勤依頼手当・特別対応医師・gid=110768271）の確認
  try {
    const aiSs = SpreadsheetApp.openById(DEBUG_CFG.AI_MEETING_SS_ID);
    const sheetNames = aiSs.getSheets().map(s => `${s.getName()}(gid:${s.getSheetId()})`);
    console.log(`\n📂 [2] AI会議スプシ (${DEBUG_CFG.AI_MEETING_SS_ID}) シート一覧:\n  ` + sheetNames.join(", "));

    aiSs.getSheets().forEach(sh => {
      const sName = sh.getName();
      const gid = sh.getSheetId();
      if (/SBU|常勤依頼|特別対応|時給|拠点/.test(sName) || gid === 110768271 || gid === 821229499) {
        const vals = sh.getDataRange().getDisplayValues();
        if (vals.length === 0) return;
        console.log(`  📄 『${sName}』(gid:${gid}, ${vals.length}行) ヘッダー: ${JSON.stringify(vals[0])}`);
        if (vals.length > 1) {
          // 医師名・医籍番号を含む場合は件数のみ、時給や拠点シートなら1行目サンプルを表示
          if (gid === 110768271 || /時給|拠点/.test(sName)) {
            console.log(`     サンプル1行目: ${JSON.stringify(vals[1])}`);
          }
        }
      }
    });
  } catch (e) {
    console.log(`❌ [2] AI会議スプシ読込エラー: ${e.message}`);
  }

  // 3. チェックリスト・休館日シート・報告用フォルダの確認
  try {
    const clSs = SpreadsheetApp.openById(DEBUG_CFG.CHECKLIST_SS_ID);
    console.log(`\n📂 [3] チェックリスト (${DEBUG_CFG.CHECKLIST_SS_ID}) シート一覧: ` + clSs.getSheets().map(s => `${s.getName()}(${s.getLastRow()}行)`).join(", "));
    const clSh = clSs.getSheets()[0];
    if (clSh && clSh.getLastRow() >= 1) {
      console.log(`  📄 『${clSh.getName()}』ヘッダー: ${JSON.stringify(clSh.getRange(1, 1, 1, clSh.getLastColumn()).getDisplayValues()[0])}`);
    }
  } catch (e) {
    console.log(`❌ [3] チェックリスト読込エラー: ${e.message}`);
  }

  try {
    const closedSs = SpreadsheetApp.openById(DEBUG_CFG.CLOSED_SS_ID);
    const closedSh = closedSs.getSheetByName("休館日") || closedSs.getSheets()[0];
    console.log(`\n📂 [4] 休館日スプシ (${DEBUG_CFG.CLOSED_SS_ID}) シート一覧: ` + closedSs.getSheets().map(s => s.getName()).join(", "));
    if (closedSh && closedSh.getLastRow() >= 1) {
      console.log(`  📄 『${closedSh.getName()}』ヘッダー: ${JSON.stringify(closedSh.getRange(1, 1, 1, closedSh.getLastColumn()).getDisplayValues()[0])}`);
    }
  } catch (e) {
    console.log(`❌ [4] 休館日スプシ読込エラー: ${e.message}`);
  }

  try {
    const folder = DriveApp.getFolderById(DEBUG_CFG.REPORT_FOLDER_ID);
    const files = folder.getFiles();
    const fileList = [];
    while (files.hasNext()) {
      const f = files.next();
      fileList.push(`${f.getName()} (${f.getId()})`);
    }
    console.log(`\n📂 [5] 報告用データフォルダ (${folder.getName()}) 内のファイル一覧 (${fileList.length}件):\n  ` + fileList.join("\n  "));
  } catch (e) {
    console.log(`❌ [5] 報告用データフォルダ読込エラー: ${e.message}`);
  }

  // 4. BQパック＆不在パックとの突合テスト
  console.log("\n=== 🔍 [6] 受信パックと拠点マスタ・時給マスタの突合検証 ===");
  const bqData = debugDecryptBqMail_();
  const pastedData = debugDecryptPastedMail_();

  if (pastedData) {
    const metricDates = Object.keys(pastedData.dailyMetricsByDate || {}).sort();
    console.log(`✅ 医師不在パック復号成功: 生成日時=${pastedData.generatedAt}, 不在枠=${(pastedData.unfilledList || []).length}件, 日別充足指標=${metricDates.length}日分 (${metricDates[0] || "なし"}〜${metricDates[metricDates.length - 1] || "なし"})`);
  } else {
    console.log("⚠️ 医師不在パックが取得または復号できませんでした。");
  }

  if (bqData && bqData.kakutei) {
    console.log(`✅ BQパック復号成功: 生成日時=${bqData.generatedAt}, 期間=${bqData.startDate || bqData.baseDate}〜${bqData.maxDate}, 確定シフト=${bqData.kakutei.length}件`);

    const matchedClinics = new Set();
    const unmappedClinics = new Map();
    const unmappedWages = new Map();

    bqData.kakutei.forEach(s => {
      if (s.tp === "有給" || s.tp === "欠勤" || /有給|欠勤|バックアップ|院外|ワクチン|医師会|嘱託医/.test(s.c)) return;
      const cNo = String(s.cNo || "").trim();
      const cName = String(s.c || "").trim().replace(/[（(]小児科[）)]/, "").trim();
      const dept = String(s.dp || "小児科").trim();

      // 拠点マスタ突合
      const kInfo = (cNo && (kyotenMapByNo.get(`${Number(cNo)}_${dept}`) || kyotenMapByNo.get(`${cNo}_${dept}`)))
        || kyotenMapByName.get(`${cName}_${dept}`)
        || kyotenMapByName.get(cName);

      if (!kInfo) {
        unmappedClinics.set(`${cNo}:${cName}(${dept})`, (unmappedClinics.get(`${cNo}:${cName}(${dept})`) || 0) + 1);
      } else {
        matchedClinics.add(`${cNo}:${kInfo.mainName}(${dept})[エリア:${kInfo.area || kInfo.group || "未設定"}]`);
      }

      // 時給マスタ突合
      const wInfo = (cNo && (wageMap2026.get(`ID:${Number(cNo)}_${dept}`) || wageMap2026.get(`ID:${cNo}_${dept}`)))
        || wageMap2026.get(`NAME:${cName}_${dept}`);

      if (!wInfo) {
        unmappedWages.set(`${cNo}:${cName}(${dept})`, (unmappedWages.get(`${cNo}:${cName}(${dept})`) || 0) + 1);
      }
    });

    console.log(`📊 拠点マスタ一致: ${matchedClinics.size} 拠点×診療科`);
    if (unmappedClinics.size > 0) {
      console.log(`⚠️ 拠点マスタ未一致 (${unmappedClinics.size}件): ` + Array.from(unmappedClinics.entries()).map(([k, v]) => `${k}[${v}行]`).join(", "));
    } else {
      console.log(`🎉 すべての診療拠点が拠点マスタと100%一致しました！`);
    }

    if (unmappedWages.size > 0) {
      console.log(`⚠️ 2026時給マスタ未一致 (${unmappedWages.size}件): ` + Array.from(unmappedWages.entries()).map(([k, v]) => `${k}[${v}行]`).join(", "));
    } else if (wageMap2026.size > 0) {
      console.log(`🎉 すべての診療拠点が2026時給マスタと100%一致しました！`);
    }
  } else {
    console.log("⚠️ BQパックが取得または復号できませんでした。");
  }

  console.log("\n=== ✅ デバッグ検証完了 ===");
}

function debugDecryptPastedMail_() {
  try {
    const threads = GmailApp.search(DEBUG_CFG.MAIL_QUERY_PASTED, 0, 1);
    if (!threads || threads.length === 0) return null;
    const msgs = threads[0].getMessages();
    const rawBody = String(msgs[msgs.length - 1].getPlainBody() || "").trim();
    const bIdx = rawBody.indexOf("---BEGIN_ENCRYPTED_AI_PAYLOAD---");
    const eIdx = rawBody.indexOf("---END_ENCRYPTED_AI_PAYLOAD---");
    if (bIdx === -1 || eIdx <= bIdx) return null;
    const pkg = JSON.parse(rawBody.slice(bIdx + 32, eIdx).trim());
    const key = PropertiesService.getScriptProperties().getProperty("AI_BRIDGE_SECRET_KEY") || DEBUG_CFG.DEFAULT_PASTED_KEY;
    const cipherBytes = Utilities.base64Decode(pkg.data);
    const output = new Array(cipherBytes.length);
    let keyStream = [], blockIndex = 0;
    for (let i = 0; i < cipherBytes.length; i++) {
      if (i % 32 === 0) {
        keyStream = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, `${key}|${pkg.iv}|${blockIndex}`, Utilities.Charset.UTF_8);
        blockIndex++;
      }
      output[i] = (cipherBytes[i] ^ keyStream[i % 32]) & 0xff;
      if (output[i] > 127) output[i] -= 256;
    }
    return JSON.parse(Utilities.ungzip(Utilities.newBlob(output, "application/x-gzip")).getDataAsString("UTF-8"));
  } catch (e) {
    console.log("不在パック復号エラー: " + e.message);
    return null;
  }
}

function debugDecryptBqMail_() {
  try {
    const threads = GmailApp.search(DEBUG_CFG.MAIL_QUERY_BQ, 0, 1);
    if (!threads || threads.length === 0) return null;
    const msgs = threads[0].getMessages();
    const latestMsg = msgs[msgs.length - 1];
    const atts = latestMsg.getAttachments();
    const rawText = (atts && atts.length > 0) ? String(atts[0].getDataAsString("UTF-8") || "").trim() : String(latestMsg.getPlainBody() || "").trim();
    const m = rawText.match(/ENC_V1:([A-Za-z0-9+\/=_\-\r\n]+)/);
    if (!m) return JSON.parse(rawText);
    const encBytes = Utilities.base64Decode(m[1].replace(/[\r\n\s]+/g, ""));
    const key = PropertiesService.getScriptProperties().getProperty("BQ_SYNC_SECRET_KEY") || DEBUG_CFG.DEFAULT_BQ_KEY;
    const keyBytes = Utilities.newBlob(key).getBytes();
    const out = new Array(encBytes.length);
    for (let i = 0; i < encBytes.length; i++) out[i] = encBytes[i] ^ keyBytes[i % keyBytes.length];
    return JSON.parse(Utilities.ungzip(Utilities.newBlob(out, "application/x-gzip")).getDataAsString("UTF-8"));
  } catch (e) {
    console.log("BQパック復号エラー: " + e.message);
    return null;
  }
}