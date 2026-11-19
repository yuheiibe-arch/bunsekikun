/**
 * ============================================================================
 * 02_2B_復号_補助計算.gs（旧 02_2 から分割②：内科1診計算・復号・監査ログ）
 * ============================================================================
 */

function calcInternalMedicineDailyMetricsFromBq_(bqData) {
  const result = {};
  if (!bqData || !Array.isArray(bqData.kakutei)) return result;

  const startStr = bqData.startDate || bqData.baseDate;
  const maxStr = bqData.maxDate;
  if (!startStr || !maxStr) return result;

  const byDateClinic = new Map();
  bqData.kakutei.forEach(s => {
    if (!s.d || s.tp === '有給' || s.tp === '欠勤') return;
    const isInternal = (s.dp && s.dp.includes('内科')) || (s.c && s.c.includes('内科'));
    if (!isInternal) return;

    let baseClinic = '';
    if (String(s.c).includes('北葛西') || s.cNo === '2' || s.cNo === '02') baseClinic = '北葛西';
    else if (String(s.c).includes('亀有') || s.cNo === '4' || s.cNo === '04') baseClinic = '亀有';
    if (!baseClinic) return;

    const key = `${s.d}_${baseClinic}`;
    if (!byDateClinic.has(key)) byDateClinic.set(key, []);
    byDateClinic.get(key).push(s.iv || s.t || '');
  });

  for (let d = new Date(startStr); d <= new Date(maxStr); d.setDate(d.getDate() + 1)) {
    const dStr = Utilities.formatDate(d, 'Asia/Tokyo', 'yyyy/MM/dd');
    const isSpecial = (d.getMonth() + 1 === 12 && d.getDate() === 31) || (d.getMonth() + 1 === 1 && d.getDate() <= 3);

    const targets = [
      { name: '北葛西', slots: isSpecial ? [[600, 780], [900, 1140]] : [[540, 780], [900, 1200]] },
      { name: '亀有',   slots: isSpecial ? [[600, 780], [900, 1140]] : [[540, 780], [900, 1260]] }
    ];

    let dayReqMin = 0, dayFilledMin = 0;
    targets.forEach(t => {
      const cov = new Array(1440).fill(false);
      const ivStrings = byDateClinic.get(`${dStr}_${t.name}`) || [];
      ivStrings.forEach(ivStr => {
        String(ivStr).split('/').forEach(part => {
          const m = part.trim().match(/^(\d{1,2}):(\d{2})-(\d{1,2}):(\d{2})$/);
          if (m) {
            const sMin = Number(m[1]) * 60 + Number(m[2]);
            const eMin = Number(m[3]) * 60 + Number(m[4]);
            for (let min = Math.max(0, sMin); min < Math.min(1440, eMin); min++) cov[min] = true;
          }
        });
      });

      t.slots.forEach(([sMin, eMin]) => {
        dayReqMin += (eMin - sMin);
        for (let min = sMin; min < eMin; min++) {
          if (cov[min]) dayFilledMin++;
        }
      });
    });

    result[dStr] = { reqMin: dayReqMin, filledMin: dayFilledMin, gapMin: Math.max(0, dayReqMin - dayFilledMin) };
  }
  return result;
}

function calcWorkMinutesExcludingBreak_(ivOrTimeStr) {
  if (!ivOrTimeStr) return 0;
  let totalMin = 0;
  String(ivOrTimeStr).split('/').forEach(p => {
    const m = p.trim().match(/^(\d{1,2}):(\d{2})-(\d{1,2}):(\d{2})$/);
    if (!m) return;
    const s = Number(m[1]) * 60 + Number(m[2]);
    const e = Number(m[3]) * 60 + Number(m[4]);
    if (e <= s) return;
    const breakOverlap = Math.max(0, Math.min(e, 900) - Math.max(s, 780));
    totalMin += (e - s - breakOverlap);
  });
  return totalMin;
}

function getLatestMailMetaForSync_(query) {
  const threads = GmailApp.search(query, 0, 1);
  if (!threads || threads.length === 0) return { id: '', msg: null };
  const msgs = threads[0].getMessages();
  const latest = msgs[msgs.length - 1];
  return { id: String(latest.getId() || ''), msg: latest };
}

function decryptPastedMailMsg_(msg, cfg) {
  try {
    const rawBody = String(msg.getPlainBody() || '').trim();
    const bIdx = rawBody.indexOf('---BEGIN_ENCRYPTED_AI_PAYLOAD---');
    const eIdx = rawBody.indexOf('---END_ENCRYPTED_AI_PAYLOAD---');
    if (bIdx === -1 || eIdx <= bIdx) return null;
    const pkg = JSON.parse(rawBody.slice(bIdx + 32, eIdx).trim());
    const key = PropertiesService.getScriptProperties().getProperty('AI_BRIDGE_SECRET_KEY') || cfg.DEFAULT_PASTED_KEY;
    return decryptStreamPackage_(pkg, key);
  } catch (e) {
    console.warn('医師不在パック復号失敗: ' + e.message);
    return null;
  }
}

function decryptBqMailMsg_(msg, cfg) {
  try {
    const atts = msg.getAttachments();
    const rawText = (atts && atts.length > 0) ? String(atts[0].getDataAsString('UTF-8') || '').trim() : String(msg.getPlainBody() || '').trim();
    const m = rawText.match(/ENC_V1:([A-Za-z0-9+\/=_\-\r\n]+)/);
    if (!m) return JSON.parse(rawText);
    const encBytes = Utilities.base64Decode(m[1].replace(/[\r\n\s]+/g, ''));
    const key = PropertiesService.getScriptProperties().getProperty('BQ_SYNC_SECRET_KEY') || cfg.DEFAULT_BQ_KEY;
    const keyBytes = Utilities.newBlob(key).getBytes();
    const out = new Array(encBytes.length);
    for (let i = 0; i < encBytes.length; i++) out[i] = encBytes[i] ^ keyBytes[i % keyBytes.length];
    return JSON.parse(Utilities.ungzip(Utilities.newBlob(out, 'application/x-gzip')).getDataAsString('UTF-8'));
  } catch (e) {
    console.warn('BQパック復号失敗: ' + e.message);
    return null;
  }
}

function logToAuditSheet_(type, target, detail) {
  try {
    const ss = SpreadsheetApp.openById(getDailySyncConfig_().AGENT_SS_ID);
    const sh = ss.getSheetByName('要確認ログ');
    if (sh) {
      sh.appendRow([
        Utilities.formatDate(new Date(), 'Asia/Tokyo', 'yyyy/MM/dd HH:mm:ss'),
        type, target, String(detail || '').substring(0, 500), '未確認'
      ]);
    }
  } catch (e) {}
}