/**
 * ============================================================================
 * 01_基盤初期化_台帳展開.gs（初回・対象勤務日での常時自動ソート対応版）
 * 1. 母艦スプレッドシート（8シート）の自動生成・ヘッダー＆初期設定の投入
 * 2. 『【AI連携暗号化JSON】チェックリスト医師台帳パック』の復号とシート展開
 * 3. 『医師台帳_フォーム履歴』を常に「初回・対象勤務日（F列）」で自動ソート
 * 4. 2025/04〜2026/10 の月次シートを『データソース』シートへ自動登録
 * ============================================================================
 */

function getAgentInitConfig_() {
  return {
    AGENT_SS_ID: '1ZEyI_QeJWK5-cVCiQ1-aoAPMEgTJSxjHglb32jzZh-E',
    REPORT_ROOT_FOLDER_ID: '1Rbi3xXFGQ9MIPSfiJpksFBd1l_1Wb9zN',
    AI_MEETING_SS_ID: '1vh9hPfoaAGTZOm-GFtJQoSPgFB3GiABsbJ4ETgMqfbM',
    SHIFT_2025_SS_ID: '17r0PojXXvF-Yx88WITp6wzzgavxo4mUS9DijUyjkqgM',
    SHIFT_2026_SS_ID: '15WUaPxCpfnejJ2hgI-w48KgkHFbJ6Mv9eWFPQ74UQVM',

    MAIL_QUERY_CHECKLIST: 'subject:"【AI連携暗号化JSON】チェックリスト医師台帳パック"',
    MAIL_QUERY_FORM_EVENT: 'subject:"【AI連携暗号化JSON】医師採用・初回・お久しぶり報告パック"',
    DEFAULT_SECRET_KEY: 'CAPS_MNYS_AI_AGENT_SECRET_2026_KEY_#9876',

    // ★ソート順設定：true = 古い順（昇順）、false = 新しい順（降順）
    SORT_DOCTOR_LEDGER_ASCENDING: false
  };
}

/**
 * 🚀 【メイン実行関数】母艦シート構築 ＆ チェックリスト医師台帳パック展開 ＆ 月次データソース登録
 */
function setupAgentSpreadsheetAndUnpackChecklist() {
  const cfg = getAgentInitConfig_();
  const ss = SpreadsheetApp.openById(cfg.AGENT_SS_ID);

  console.log('=== 🛠️ Step 1: 母艦スプレッドシート（8シート）の初期化を開始 ===');
  initAllAgentSheets_(ss, cfg);

  console.log('\n=== 📅 Step 2: 2025/04〜2026/10 月次シートを『データソース』へ自動登録 ===');
  registerExistingMonthlySheets_(ss, cfg);

  console.log('\n=== 🔓 Step 3: 『チェックリスト医師台帳パック』を復号してシートへ展開＆ソート ===');
  unpackChecklistMasterMailToSheet_(ss, cfg);

  console.log('\n=== 🎉 初期構築＆台帳展開・ソートがすべて完了しました！ ===');
}

/**
 * 1. 8つの専用シートと初期設定値を作成
 */
function initAllAgentSheets_(ss, cfg) {
  const sheetDefs = [
    {
      name: '成果物目次',
      headers: ['作成日時', '報告種別', '対象期間', 'ドキュメント名', 'ドキュメントURL', '保存先年月フォルダ', 'フォルダURL', 'Slack通知', 'AI所見要約'],
      color: '#1a73e8'
    },
    {
      name: '設定',
      headers: ['設定キー', '設定値', '説明・備考'],
      color: '#34a853'
    },
    {
      name: 'データソース',
      headers: ['年月', 'スプレッドシートURL', 'シート名', '行数（データ件数）', '取込ステータス', '最終確認日時'],
      color: '#fbbc04'
    },
    {
      name: '日別充足記録',
      headers: [
        '日付', '曜日', '小児科_1診必要分', '小児科_1診不在分', '小児科_1診充足率(%)',
        '内科_1診必要分', '内科_1診不在分', '内科_1診充足率(%)',
        '2診_実勤務分', '2診_募集分', '2診_全体充足率(%)',
        'COO依頼_依頼分', 'COO依頼_充足分', 'COO依頼_f判定分', 'COO依頼_充足率(%)',
        '不在拠点内訳JSON', 'データ基準日時', '更新日時'
      ],
      color: '#4285f4'
    },
    {
      name: 'シフト差分記録',
      headers: ['検知日', '勤務日', '何日前か', 'クリニックNo', '拠点', '診療科', '医師名', '医籍番号', '判定', '失われた時間(分)', '変化詳細', 'ユニークキー'],
      color: '#ea4335'
    },
    {
      name: '医師台帳_フォーム履歴',
      headers: ['登録元', '医師名(正規化)', '医師名(元表記)', '医籍番号', '判定区分', '初回・対象勤務日', '紹介会社・経路', '診療科', '拠点', '受信・同期日時', 'ユニークキー'],
      color: '#9334e6'
    },
    {
      name: 'BQ最新スナップショット',
      headers: ['パック生成日時', '基準日(baseDate)', '勤務日', 'クリニックNo', '拠点', '診療科', '時間帯', '実働区間(iv)', '医師名', '医籍番号', '時給合計', '単価最大(uMax)', '区分(tp)', '応募日(ad)', '作成日(cd)', '備考(rm)', 'スタッフコメント(sc)'],
      color: '#5f6368'
    },
    {
      name: '要確認ログ',
      headers: ['記録日時', '種別', '対象シート・処理', '内容・詳細', 'ステータス'],
      color: '#f29900'
    }
  ];

  sheetDefs.forEach(def => {
    let sh = ss.getSheetByName(def.name);
    if (!sh) {
      sh = ss.insertSheet(def.name);
      console.log(`  ➕ シート『${def.name}』を新規作成しました。`);
    }
    if (sh.getLastRow() === 0) {
      sh.getRange(1, 1, 1, def.headers.length)
        .setValues([def.headers])
        .setFontWeight('bold')
        .setBackground(def.color)
        .setFontColor('#ffffff');
      sh.setFrozenRows(1);
    }
  });

  const defaultSheet = ss.getSheetByName('シート1');
  if (defaultSheet && defaultSheet.getLastRow() === 0 && ss.getSheets().length > 1) {
    try { ss.deleteSheet(defaultSheet); } catch (e) {}
  }

  const settingSheet = ss.getSheetByName('設定');
  if (settingSheet && settingSheet.getLastRow() <= 1) {
    const defaultSettings = [
      ['SLACK_CHANNEL_ID', 'C0AJTMLF0UD', '週次・月次報告およびアラートのSlack通知先チャンネルID'],
      ['WEEKLY_REPORT_DAY_HOUR', 'FRI_19', '週次報告の自動実行タイミング（毎週金曜 19:00）'],
      ['MONTHLY_REPORT_HOUR', '14', '月次報告の自動実行時刻（毎月最終日 14:00）'],
      ['REPORT_PARENT_FOLDER_ID', cfg.REPORT_ROOT_FOLDER_ID, '報告書フォルダを作成する親DriveフォルダID（分析くん）'],
      ['REPORT_SUBFOLDER_NAME', '週次・月次報告書', '親フォルダ配下に作る報告書ルートフォルダ名（その下にYYYY-MMフォルダを自動生成）'],
      ['RETURN_DOCTOR_THRESHOLD_DAYS', '365', '新顔・復帰医師の判定基準日数（直近何日以上勤務がない場合を対象とするか：デフォルト365日＝1年）'],
      ['CHURN_SIGN_MONTHS', '2', '離脱の兆しの判定基準（最終勤務日から何ヶ月以上空いた非常勤医師を対象とするか：デフォルト2ヶ月）'],
      ['CHURN_MIN_PAST_WORK_DAYS', '2', '離脱の兆しの母集団条件（過去6ヶ月間に最低何日以上勤務実績がある医師を「定期的」とみなすか）'],
      ['FREQ_DIFF_THRESHOLD_DAYS', '3', '勤務頻度の増減の抽出基準（先月比または昨年同月比で±何日以上変化した医師を出すか：デフォルト3日）'],
      ['FREQ_TOP_LIMIT', '5', '勤務頻度の増加・減少それぞれ報告書に載せる最大人数（デフォルト5名）'],
      ['RANKING_TOP_ABSENCE_LIMIT', '5', '医師不在時間の多い拠点ランキングの表示上位件数（デフォルト5拠点）'],
      ['USE_SPECIAL_DOCTOR_AS_AGENCY', 'TRUE', '「特別対応医師」シートの医師を紹介会社経由とみなすか（TRUE / FALSE）'],
      ['AGENCY_KEYWORDS', 'MRT,MTR,エムスリー,m3,エムステージ,民間医局,マイナビ,Stylish,メディウェル,ATMS,総合メディカル,プリマ,ネクスウェイ,メディカルリソース', '紹介会社と判定するキーワード一覧（カンマ区切り）'],
      ['AI_MEETING_SS_ID', cfg.AI_MEETING_SS_ID, 'マスタ参照元（拠点名・2026時給・2025時給・SBU・常勤依頼手当・特別対応医師）のスプレッドシートID'],
      ['GEMINI_MODEL_NAME', 'gemini-2.5-flash', '所見生成に使用するGeminiモデル名（スクリプトプロパティ GEMINI_API_KEY を使用）']
    ];
    settingSheet.getRange(2, 1, defaultSettings.length, 3).setValues(defaultSettings);
    settingSheet.autoResizeColumns(1, 3);
    console.log('  ⚙️ 『設定』シートに初期パラメータ（15項目）を投入しました。');
  }
}

/**
 * 2. 2025確定シフト・2026確定シフトの各月シートを『データソース』シートへ自動登録
 */
function registerExistingMonthlySheets_(ss, cfg) {
  const dsSheet = ss.getSheetByName('データソース');
  if (!dsSheet) return;

  const existingMonths = new Set();
  if (dsSheet.getLastRow() >= 2) {
    dsSheet.getRange(2, 1, dsSheet.getLastRow() - 1, 1).getDisplayValues().forEach(r => {
      if (r[0]) existingMonths.add(String(r[0]).trim());
    });
  }

  const books = [
    { id: cfg.SHIFT_2025_SS_ID, label: '2025確定シフト' },
    { id: cfg.SHIFT_2026_SS_ID, label: '2026確定シフト' }
  ];

  const rowsToAdd = [];
  const nowStr = Utilities.formatDate(new Date(), 'Asia/Tokyo', 'yyyy/MM/dd HH:mm:ss');

  books.forEach(b => {
    try {
      const extSs = SpreadsheetApp.openById(b.id);
      const url = `https://docs.google.com/spreadsheets/d/${b.id}/edit`;
      extSs.getSheets().forEach(sh => {
        const sName = sh.getName().trim();
        if (/^\d{4}\/\d{2}$/.test(sName) && !existingMonths.has(sName)) {
          const rowCount = Math.max(0, sh.getLastRow() - 2);
          rowsToAdd.push([sName, url, sName, rowCount, '登録済', nowStr]);
          existingMonths.add(sName);
        }
      });
    } catch (e) {
      console.warn(`  ⚠️ ${b.label} (${b.id}) のスキャン失敗: ${e.message}`);
    }
  });

  if (rowsToAdd.length > 0) {
    rowsToAdd.sort((a, b) => String(a[0]).localeCompare(String(b[0])));
    dsSheet.getRange(dsSheet.getLastRow() + 1, 1, rowsToAdd.length, 6).setValues(rowsToAdd);
    console.log(`  ✅ 『データソース』シートに月次シート ${rowsToAdd.length}ヶ月分（${rowsToAdd[0][0]}〜${rowsToAdd[rowsToAdd.length - 1][0]}）を登録しました。`);
  } else {
    console.log('  ℹ️ 新規登録対象の月次シートはありませんでした（登録済み）。');
  }
}

/**
 * 3. 『チェックリスト医師台帳パック』およびフォーム通知メールを復号して『医師台帳_フォーム履歴』へ展開し、
 *    常に「初回・対象勤務日（F列）」でソートする
 */
function unpackChecklistMasterMailToSheet_(ss, cfg) {
  const targetSheet = ss.getSheetByName('医師台帳_フォーム履歴');
  if (!targetSheet) return;

  const existingKeys = new Set();
  if (targetSheet.getLastRow() >= 2) {
    targetSheet.getRange(2, 11, targetSheet.getLastRow() - 1, 1).getDisplayValues().forEach(r => {
      if (r[0]) existingKeys.add(String(r[0]).trim());
    });
  }

  const secretKey = PropertiesService.getScriptProperties().getProperty('AI_BRIDGE_SECRET_KEY') || cfg.DEFAULT_SECRET_KEY;
  const newRows = [];

  // ① 一括同期パック（添付ファイル）の復号
  const threads = GmailApp.search(cfg.MAIL_QUERY_CHECKLIST, 0, 5);
  if (threads && threads.length > 0) {
    const msgs = threads[0].getMessages();
    const latestMsg = msgs[msgs.length - 1];
    const atts = latestMsg.getAttachments();

    if (atts && atts.length > 0) {
      const pkgJson = String(atts[0].getDataAsString('UTF-8') || '').trim();
      const pkg = JSON.parse(pkgJson);
      const decryptedObj = decryptStreamPackage_(pkg, secretKey);

      if (decryptedObj && Array.isArray(decryptedObj.records)) {
        const syncTime = decryptedObj.generatedAt || Utilities.formatDate(latestMsg.getDate(), 'Asia/Tokyo', 'yyyy/MM/dd HH:mm:ss');
        console.log(`  📦 チェックリスト台帳パックを復号しました（生成日時: ${syncTime}, レコード数: ${decryptedObj.records.length}件）`);

        decryptedObj.records.forEach(rec => {
          const rawName = String(rec.n || '').trim();
          const normName = normalizeDoctorNameForAgent_(rawName);
          const lic = String(rec.id || '').trim();
          const firstDate = normalizeYmdForAgent_(rec.fd);
          const cat = String(rec.cat || '新規').trim();
          const agency = String(rec.ag || '').trim();
          const dept = String(rec.dp || '').trim();
          const clinic = String(rec.c || '').trim();
          const src = String(rec.src || 'CHECKLIST').trim();

          if (!normName && !lic) return;

          const uKey = `${src}_${lic || normName}_${firstDate}_${cat}`;
          if (existingKeys.has(uKey)) return;
          existingKeys.add(uKey);

          newRows.push([
            src,
            normName,
            rawName,
            lic,
            cat,
            firstDate,
            agency,
            dept,
            clinic,
            syncTime,
            uKey
          ]);
        });
      }
    }
  } else {
    console.warn('  ⚠️ 『チェックリスト医師台帳パック』のメールが見つかりませんでした。');
  }

  // ② 個別のフォーム通知メール（採用報告・DS承認・お久しぶり報告）があればあわせて取り込む
  const eventThreads = GmailApp.search(`${cfg.MAIL_QUERY_FORM_EVENT} newer_than:7d`, 0, 20);
  eventThreads.forEach(th => {
    th.getMessages().forEach(msg => {
      try {
        const body = String(msg.getPlainBody() || '');
        const bIdx = body.indexOf('---BEGIN_ENCRYPTED_AI_PAYLOAD---');
        const eIdx = body.indexOf('---END_ENCRYPTED_AI_PAYLOAD---');
        if (bIdx === -1 || eIdx <= bIdx) return;

        const pkg = JSON.parse(body.slice(bIdx + 32, eIdx).trim());
        const ev = decryptStreamPackage_(pkg, secretKey);
        if (!ev || ev.type !== 'DOCTOR_FORM_EVENT') return;

        const rawName = String(ev.doctorName || '').trim();
        const normName = normalizeDoctorNameForAgent_(rawName);
        const lic = String(ev.licenseNo || '').trim();
        const workDate = normalizeYmdForAgent_(ev.workDate);
        const cat = String(ev.category || '新規').trim();
        const src = String(ev.formSheetName || 'FORM').trim();

        const uKey = `${src}_${lic || normName}_${workDate}_${cat}`;
        if (existingKeys.has(uKey)) return;
        existingKeys.add(uKey);

        newRows.push([
          src,
          normName,
          rawName,
          lic,
          cat,
          workDate,
          String(ev.agency || ''),
          String(ev.dept || ''),
          String(ev.clinic || ''),
          String(ev.generatedAt || ''),
          uKey
        ]);
      } catch (e) {}
    });
  });

  if (newRows.length > 0) {
    const startRow = targetSheet.getLastRow() + 1;
    // 日付列（F列: 6列目）と医籍番号列（D列: 4列目）を文字列フォーマットに固定して型崩れを防止
    targetSheet.getRange(startRow, 4, newRows.length, 1).setNumberFormat('@');
    targetSheet.getRange(startRow, 6, newRows.length, 1).setNumberFormat('@');
    targetSheet.getRange(startRow, 1, newRows.length, 11).setValues(newRows);
    console.log(`  ✅ 『医師台帳_フォーム履歴』シートへ ${newRows.length} 件のデータを展開・保存しました！`);
  } else {
    console.log('  ℹ️ 新規に展開する台帳データはありませんでした（すべて展開済み）。');
  }

  // ★常に「初回・対象勤務日（F列＝6列目）」でソートを実行
  sortDoctorLedgerSheetByWorkDate_(targetSheet, cfg.SORT_DOCTOR_LEDGER_ASCENDING);
}

/**
 * ★『医師台帳_フォーム履歴』シートを常に「初回・対象勤務日（F列）」でソートする専用ヘルパー
 * （既存行の日付表記揺れも yyyy/MM/dd に正規化した上でソートし、空欄行は末尾に配置する）
 */
function sortDoctorLedgerSheetByWorkDate_(sheet, isAscending = false) {
  const lastRow = sheet.getLastRow();
  if (lastRow <= 2) return;

  const numRows = lastRow - 1;
  const numCols = Math.max(sheet.getLastColumn(), 11);
  const range = sheet.getRange(2, 1, numRows, numCols);
  const rows = range.getDisplayValues();

  // F列(index 5)の日付を yyyy/MM/dd に正規化し、メモリ上で確実にソート（空欄は常に一番下へ）
  rows.forEach(r => {
    r[5] = normalizeYmdForAgent_(r[5]);
  });

  rows.sort((a, b) => {
    const dA = String(a[5] || '').trim();
    const dB = String(b[5] || '').trim();
    if (!dA && !dB) return 0;
    if (!dA) return 1;  // 空欄は常に末尾
    if (!dB) return -1;
    return isAscending ? dA.localeCompare(dB) : dB.localeCompare(dA);
  });

  sheet.getRange(2, 4, numRows, 1).setNumberFormat('@');
  sheet.getRange(2, 6, numRows, 1).setNumberFormat('@');
  range.setValues(rows);

  console.log(`  🔄 『医師台帳_フォーム履歴』シート（全 ${numRows} 行）を「初回・対象勤務日」の${isAscending ? '古い順（昇順）' : '新しい順（降順）'}でソートしました。`);
}

/**
 * 暗号化パッケージ（v:1, iv, data, sig）の復号ヘルパー
 */
function decryptStreamPackage_(pkg, secretKey) {
  if (!pkg || !pkg.iv || !pkg.data) return null;
  const cipherBytes = Utilities.base64Decode(pkg.data);
  const output = new Array(cipherBytes.length);
  let keyStream = [];
  let blockIndex = 0;

  for (let i = 0; i < cipherBytes.length; i++) {
    if (i % 32 === 0) {
      keyStream = Utilities.computeDigest(
        Utilities.DigestAlgorithm.SHA_256,
        `${secretKey}|${pkg.iv}|${blockIndex}`,
        Utilities.Charset.UTF_8
      );
      blockIndex++;
    }
    output[i] = (cipherBytes[i] ^ keyStream[i % 32]) & 0xff;
    if (output[i] > 127) output[i] -= 256;
  }

  const unzippedBlob = Utilities.ungzip(Utilities.newBlob(output, 'application/x-gzip'));
  return JSON.parse(unzippedBlob.getDataAsString('UTF-8'));
}

/**
 * 要件定義書 5.3節準拠：医師名の正規化（異体字・旧字体の統一と空白除去のみ）
 */
function normalizeDoctorNameForAgent_(name) {
  if (!name) return '';
  return String(name)
    .replace(/[(（].*?[)）]/g, '')
    .replace(/先生$/g, '')
    .replace(/[\s\u3000]+/g, '')
    .replace(/﨑/g, '崎')
    .replace(/髙/g, '高')
    .replace(/澤/g, '沢')
    .replace(/齋/g, '斎')
    .replace(/齊/g, '斉')
    .replace(/邊/g, '辺')
    .replace(/邉/g, '辺')
    .replace(/濱/g, '浜')
    .replace(/廣/g, '広')
    .replace(/櫻/g, '桜')
    .replace(/國/g, '国')
    .replace(/德/g, '徳')
    .replace(/栁/g, '柳')
    .trim();
}

function normalizeYmdForAgent_(val) {
  if (!val) return '';
  const s = String(val).trim().replace(/[年月\.\-]/g, '/').replace(/日.*$/, '');
  const m = s.match(/(\d{4})\/(\d{1,2})\/(\d{1,2})/);
  return m ? `${m[1]}/${('0' + m[2]).slice(-2)}/${('0' + m[3]).slice(-2)}` : String(val).trim();
}