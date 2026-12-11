/**
 * ============================================================================
 * 04_1C_Slackリッチ通知.gs
 * - Slack日本語特有の「*アスタリスク露出問題」を完全解消（本文中の*除去＋不要スペース整形）
 * - AI総括を4つの見出しごとに独立ブロック化し、箇条書き間にも空行を入れて可読性を大幅向上
 * ============================================================================
 */

/**
 * AI総括内の不要なアスタリスクと、AIが太字前後に挿入した不自然な半角スペースを除去
 */
function cleanInlineMarkdownForSlackText_(line) {
  return String(line || '')
    .replace(/千葉ニュータウン中央/g, '千葉NT')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/\*([^*\n]+)\*/g, '$1')
    .replace(/\*/g, '')
    .replace(/([ぁ-んァ-ヶー一-龠々])\s+([0-9A-Za-z¥+-])/g, '$1$2')
    .replace(/([0-9A-Za-z%円名件時間hpt])\s+([ぁ-んァ-ヶー一-龠々])/g, '$1$2')
    .replace(/([ぁ-んァ-ヶー一-龠々])\s+([ぁ-んァ-ヶー一-龠々])/g, '$1$2')
    .trim();
}

/**
 * AI総括テキストを見出し（■）単位でSlackのsectionブロック配列へ分割整形
 */
function buildAiCommentarySlackBlocks_(aiCommentary) {
  const rawLines = String(aiCommentary || '')
    .split(/\r?\n/)
    .map(l => l.trim())
    .filter(Boolean);

  const sections = [];
  let currentSection = null;

  rawLines.forEach(line => {
    if (line.startsWith('■') || line.startsWith('【')) {
      if (currentSection) sections.push(currentSection);
      const titleClean = cleanInlineMarkdownForSlackText_(line.replace(/^[■【]\s*/, '').replace(/】$/, ''));
      currentSection = { title: titleClean, bullets: [] };
    } else {
      const bulletClean = cleanInlineMarkdownForSlackText_(line.replace(/^[・•*\-]\s*/, ''));
      if (!bulletClean) return;
      if (!currentSection) {
        currentSection = { title: '総括ポイント', bullets: [] };
      }
      currentSection.bullets.push(`• ${bulletClean}`);
    }
  });
  if (currentSection) sections.push(currentSection);

  const blocks = [
    {
      type: 'section',
      text: {
        type: 'mrkdwn',
        text: '*🤖 AI アナリスト総括・推奨アクション*'
      }
    }
  ];

  sections.forEach(sec => {
    const bodyText = [
      `🔹 *${sec.title}*`,
      sec.bullets.join('\n\n')
    ].filter(Boolean).join('\n');

    blocks.push({
      type: 'section',
      text: {
        type: 'mrkdwn',
        text: bodyText.slice(0, 2900)
      }
    });
  });

  return blocks;
}

function getRateStatusEmojiForSlack_(rate) {
  if (rate === null || rate === undefined || isNaN(rate)) return '⚪';
  if (rate >= 99.95) return '🟢';
  if (rate >= 95.0) return '🟡';
  return '🔴';
}

function notifyReportCompletionToSlack_(ctx, mode, docTitle, periodStr, docUrl, folderUrl, metrics, aiCommentary, mentionOverride) {
  const token = (PropertiesService.getScriptProperties().getProperty('SLACK_BOT_TOKEN') || '').trim();
  const rawChannel = String(ctx.settings.get('SLACK_CHANNEL_ID') || '').trim();
  const channel = (!rawChannel || rawChannel === 'C0AJTMLF0UD') ? DEFAULT_REPORT_SLACK_CHANNEL_ID : rawChannel;
  if (!token || !channel) return false;

  const mentionTag = mentionOverride !== undefined ? mentionOverride : '<!channel>';
  const a = metrics.appSummary || { totalCount: 0, totalUu: 0, totalHours: 0 };
  const c = metrics.cancelSummary || { totalCount: 0, totalUu: 0, totalLostHours: 0 };
  const netH = +((Number(a.totalHours) || 0) - (Number(c.totalLostHours) || 0)).toFixed(1);
  const netSign = netH >= 0 ? '+' : '';

  let subMetaLine = '';
  let kpiFields = [];

  if (mode === 'WEEKLY') {
    const wList = metrics.weekFulfillment || [];
    const w0 = wList[0] || {};
    const w1 = wList[1] || {}, w2 = wList[2] || {}, w3 = wList[3] || {};
    const totalGap4w = +wList.reduce((s, w) => s + (w.pedGapHours || 0), 0).toFixed(1);
    const lv = metrics.totalLeave4w || { yukyuHours: 0, yukyuDays: 0, yukyuUu: 0, wkYukyuDays: 0, holYukyuDays: 0 };
    const rateEmoji = getRateStatusEmojiForSlack_(w0.pedRate);
    const rateStr = (w0.pedRate !== null && w0.pedRate !== undefined) ? `${w0.pedRate.toFixed(1)}%` : '-';

    subMetaLine = `📅 *先週実績*：\`${metrics.actStartStr}〜${metrics.actEndStr.slice(5)}\` ｜ 🔭 *向こう4週対象*：\`${metrics.horizonShort}\``;
    kpiFields = [
      {
        type: 'mrkdwn',
        text: `*${rateEmoji} 今週の小児科1診充足率*\n*${rateStr}*  _(空き ${w0.pedGapHours || 0}h / ${w0.pedAbsClinicCount || 0}拠点)_`
      },
      {
        type: 'mrkdwn',
        text: `*📉 向こう4週間の空き枠計*\n*${totalGap4w}h*  _(今週${w0.pedGapHours || 0} ➔ 来週${w1.pedGapHours || 0} ➔ 再来${w2.pedGapHours || 0} ➔ 3週後${w3.pedGapHours || 0}h)_`
      },
      {
        type: 'mrkdwn',
        text: `*🔄 先週7日の応募・取消（実質）*\n*${netSign}${netH}h*  _(応募+${a.totalHours}h[${a.totalCount}件] / 取消-${c.totalLostHours}h[${c.totalCount}件])_`
      },
      {
        type: 'mrkdwn',
        text: `*🏖️ 向こう4週間の有給予定*\n*${lv.yukyuHours || 0}h (${lv.yukyuDays || 0}件/${lv.yukyuUu || 0}名)*  _(平日${lv.wkYukyuDays || 0}・土日祝${lv.holYukyuDays || 0}件)_`
      }
    ];
  } else {
    const cf = metrics.currentFulfillment || {};
    const nf = metrics.nextFulfillment || {};
    const sc = metrics.scaleComparison || null;
    const opsG = (metrics.shiftOpsComparison && metrics.shiftOpsComparison.current && metrics.shiftOpsComparison.current['グループ全体']) || { avgWage: 0, avgWageGross: 0 };
    const curClinics = sc ? sc.cur.clinicCount : '-';
    const diffLyClinics = sc ? sc.diffLyClinics : 0;
    const rateEmoji = getRateStatusEmojiForSlack_(cf.pedRate);
    const rateStr = (cf.pedRate !== null && cf.pedRate !== undefined) ? `${cf.pedRate.toFixed(1)}%` : '-';
    const nextRateStr = (nf.pedRate !== null && nf.pedRate !== undefined) ? `${nf.pedRate.toFixed(1)}%` : '-';

    subMetaLine = `📅 *当月対象*：\`${metrics.periodStr}\`（月末までの予定含む） ｜ 🔭 *翌月(${metrics.nextYm})見込*：充足率 \`${nextRateStr}\` (空き \`${nf.pedGapHours || 0}h\`)`;
    kpiFields = [
      {
        type: 'mrkdwn',
        text: `*${rateEmoji} 当月(${metrics.targetYm}) 1診充足率*\n*${rateStr}*  _(空き枠 ${cf.pedGapHours || 0}h / ${cf.pedAbsClinicCount || 0}拠点)_`
      },
      {
        type: 'mrkdwn',
        text: `*🏥 運営規模（開院日基準）*\n*${curClinics}拠点* _(昨年比 ${diffLyClinics >= 0 ? '+' : ''}${diffLyClinics})_ ／ 1診必要 *${(sc ? sc.cur.req1stHours : 0).toLocaleString()}h*`
      },
      {
        type: 'mrkdwn',
        text: `*💰 1診基準時給（常勤込）*\n*¥${Number(opsG.avgWage || 0).toLocaleString()}*  _(全枠平均 ¥${Number(opsG.avgWageGross || 0).toLocaleString()})_`
      },
      {
        type: 'mrkdwn',
        text: `*🔄 月間の応募・取消（実質）*\n*${netSign}${netH}h*  _(応募+${Math.round(a.totalHours || 0)}h[${a.totalCount}件] / 取消-${c.totalLostHours}h[${c.totalCount}件])_`
      }
    ];
  }

  const badgeEmoji = mode === 'WEEKLY' ? '📘' : '📙';
  const aiSectionBlocks = buildAiCommentarySlackBlocks_(aiCommentary);

  const blocks = [
    {
      type: 'section',
      text: {
        type: 'mrkdwn',
        text: `${mentionTag ? mentionTag + ' ' : ''}*医師シフト管理レポートが発行されました*`
      }
    },
    {
      type: 'header',
      text: {
        type: 'plain_text',
        text: `${badgeEmoji} ${docTitle}`,
        emoji: true
      }
    },
    {
      type: 'context',
      elements: [{ type: 'mrkdwn', text: subMetaLine }]
    },
    { type: 'divider' },
    {
      type: 'section',
      fields: kpiFields
    },
    { type: 'divider' },
    ...aiSectionBlocks,
    { type: 'divider' },
    {
      type: 'actions',
      elements: [
        {
          type: 'button',
          style: 'primary',
          text: { type: 'plain_text', text: '📄 レポート全文を開く (Google Doc)', emoji: true },
          url: docUrl
        },
        {
          type: 'button',
          text: { type: 'plain_text', text: '📁 年月フォルダを開く', emoji: true },
          url: folderUrl
        }
      ]
    }
  ];

  const fallbackText = `${mentionTag ? mentionTag + ' ' : ''}📊 ${docTitle} を発行しました 👉 ${docUrl}`;

  try {
    const res = UrlFetchApp.fetch('https://slack.com/api/chat.postMessage', {
      method: 'post',
      contentType: 'application/json',
      headers: { Authorization: 'Bearer ' + token },
      payload: JSON.stringify({ channel, text: fallbackText, blocks }),
      muteHttpExceptions: true
    });
    const resJson = JSON.parse(res.getContentText());
    if (!resJson.ok) {
      console.error(`❌ Slack送信エラー (${channel}): ${resJson.error} | ${res.getContentText().slice(0, 200)}`);
      logToAuditSheet_('ERROR', 'notifyReportCompletionToSlack_', `Slack送信失敗(${channel}): ${resJson.error}`);
      return false;
    }
    return true;
  } catch (e) {
    console.error(`❌ Slack通信例外: ${e.message}`);
    return false;
  }
}