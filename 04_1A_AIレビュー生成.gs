/**
 * ============================================================================
 * 04_1A_AIレビュー生成.gs
 * - 集計JSONの軽量化・Gemini API 多段自動フォールバック・途中切れ防止チェック
 * ============================================================================
 */

function buildCompactMetricsForAiPrompt_(metrics) {
  const clone = JSON.parse(JSON.stringify(metrics || {}));
  if (clone.cancelSummary && Array.isArray(clone.cancelSummary.details)) {
    clone.cancelSummary.details = clone.cancelSummary.details.slice(0, 15);
  }
  if (clone.cancelSummary && Array.isArray(clone.cancelSummary.rows)) {
    delete clone.cancelSummary.rows;
  }
  if (Array.isArray(clone.weekFulfillment)) {
    clone.weekFulfillment.forEach(w => { delete w.clinicMapObj; });
  }
  if (clone.currentFulfillment) delete clone.currentFulfillment.clinicMapObj;
  if (clone.lyFulfillment) delete clone.lyFulfillment.clinicMapObj;
  if (clone.nextFulfillment) delete clone.nextFulfillment.clinicMapObj;
  if (clone.recentFulfillment) delete clone.recentFulfillment.clinicMapObj;
  if (clone.scaleComparison) {
    ['cur', 'prev', 'ly', 'next'].forEach(k => {
      if (clone.scaleComparison[k]) delete clone.scaleComparison[k].openClinics;
    });
  }
  return clone;
}

function generateAiInsightsWithGemini_(ctx, metrics) {
  const apiKey = (PropertiesService.getScriptProperties().getProperty('GEMINI_API_KEY') || '').trim();
  if (!apiKey) {
    return '■ AIレビュー未設定\n・スクリプトプロパティに GEMINI_API_KEY を設定してください。';
  }

  const rawConfigured = String(ctx.settings.get('GEMINI_MODEL_NAME') || '').replace(/^models\//, '').trim();
  const isDeprecated25 = /^gemini-2\.5-(flash|pro)$/i.test(rawConfigured);

  const modelChain = Array.from(new Set([
    ...(!isDeprecated25 && rawConfigured ? [rawConfigured] : []),
    'gemini-3.6-flash',
    'gemini-3-flash-preview',
    'gemini-3.5-flash',
    'gemini-3.5-flash-lite',
    'gemini-3.1-flash-lite',
    'gemini-flash-lite-latest'
  ]));

  const compactMetrics = buildCompactMetricsForAiPrompt_(metrics);

  const prompt = [
    'あなたは医療法人（小児科・内科クリニック群）のシニア・シフト戦略データアナリストです。以下の集計JSONを分析し、経営陣・DS部門向けの鋭いレビューを生成してください。',
    '',
    '【前提知識（必ず考慮すること）】',
    '・開院日基準の運営拠点数・1診必要時間数の拡大に伴い稼働医師の総数が増えるのは当然のため、単なる人数増を称賛せず、「実人数の内訳（常勤/定期非常勤/スポット）」「時間構成比（常勤通常/定期非常勤/直接応募/紹介会社/常勤休日出勤）」「1診基準時給・全枠平均時給」「充足効率」の中身の変化を評価すること。',
    '・有給・欠勤の分析では、「常勤医師の有給」と「定期非常勤医師の有給（昨年度同期比含む）」、「平日と土日祝の有給の偏り」を明確に切り分けて評価すること（有給の回数単位は「日」ではなく「件」、人数は「名」と表記すること）。',
    '・小児科の繁忙期は10月〜1月。連休や土日祝の有給・欠勤が集中すると常勤・定期の固定供給が削られ募集負荷が跳ね上がるため、具体的な要注意日・重点対策拠点に踏み込むこと。',
    '',
    '【厳守する用語・トーン・出力形式】',
    '・「UU」「グロス」「σ」などの専門用語・統計記号は一切使わず、「実人数（名）」「1診基準時給（常勤込）」「全枠平均時給（2診含）」と分かりやすい日本語で記述すること。',
    '・「千葉ニュータウン中央」は必ず「千葉NT」と省略表記すること。',
    '・「依頼手当総額」には一切言及しないこと。',
    '・「市場競争力を維持しつつ」「適正なコスト管理が功を奏し」「非常に安定した運営」などの定型的な企業構文・美辞麗句は一切禁止。事実ベースでドライかつ端的に記述すること。',
    '・見出し記号（#）は使わず、必ず以下の4つの見出し（■から始める）をすべて出力し、各見出しの下に「・」始まりの箇条書き（各1〜2項目、全体で500〜650文字、最後まで必ず句点「。」で完結させること）で出力すること。重要な数値・拠点名は **太字** にすること。',
    '■ 1診基準時給・稼働構成の評価',
    '■ 充足ギャップ・有給（常勤/定非・平日/土日祝）・2診の評価',
    '■ 応募・キャンセル・医師動向の特徴',
    '■ 季節性トレンドと次週/次月の打ち手',
    '',
    JSON.stringify(compactMetrics)
  ].join('\n');

  const errorLogs = [];

  for (let i = 0; i < modelChain.length; i++) {
    const modelName = modelChain[i];
    const isThinkingModel = /^gemini-3\.[5678]-flash$/i.test(modelName);
    const genConfig = { temperature: 0.25 };
    if (isThinkingModel) genConfig.thinkingConfig = { thinkingBudget: 1024 };

    const fetchOnce = (cfg) => {
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${modelName}:generateContent?key=${encodeURIComponent(apiKey)}`;
      return UrlFetchApp.fetch(url, {
        method: 'post', contentType: 'application/json', muteHttpExceptions: true,
        payload: JSON.stringify({ contents: [{ parts: [{ text: prompt }] }], generationConfig: cfg })
      });
    };

    try {
      let res = fetchOnce(genConfig);
      if (res.getResponseCode() === 400 && genConfig.thinkingConfig) res = fetchOnce({ temperature: 0.25 });

      const code = res.getResponseCode();
      const bodyText = res.getContentText();

      if (code === 200) {
        const json = JSON.parse(bodyText);
        const cand = json.candidates?.[0] || {};
        const finishReason = String(cand.finishReason || '');
        const parts = cand.content?.parts || [];

        let answerText = parts.filter(p => !p.thought && typeof p.text === 'string').map(p => p.text).join('').trim();
        const headingCount = (answerText.match(/^■/gm) || []).length;
        const hasLastSection = /季節性トレンド|打ち手/.test(answerText);
        const endsCleanly = /[。！）)」』]$/.test(answerText);

        if (finishReason !== 'MAX_TOKENS' && headingCount >= 4 && hasLastSection && endsCleanly) {
          if (((answerText.match(/\*\*/g) || []).length % 2) !== 0) {
            const lastIdx = answerText.lastIndexOf('**');
            answerText = answerText.slice(0, lastIdx) + answerText.slice(lastIdx + 2);
          }
          console.log(`🤖 [Gemini生成成功] 使用モデル: ${modelName} (${answerText.length}文字 / finish:${finishReason})`);
          return answerText.replace(/千葉ニュータウン中央/g, '千葉NT');
        }

        const cutReason = `途中切れ検知(finish:${finishReason}, 見出し:${headingCount}/4, 文字数:${answerText.length})`;
        errorLogs.push(`${modelName}: ${cutReason}`);
        console.warn(`⚠️ [Gemini再試行] ${modelName} が不完全なため次モデルへ切替 ➔ ${cutReason}`);
      } else {
        let errMsg = `HTTP ${code}`;
        try { errMsg = `HTTP ${code} (${JSON.parse(bodyText).error.message.slice(0, 60)})`; } catch (e) {}
        errorLogs.push(`${modelName}: ${errMsg}`);
        console.warn(`⚠️ [Geminiフォールバック] ${modelName} 失敗 ➔ 次候補を試行 (${errMsg})`);
      }
    } catch (e) {
      errorLogs.push(`${modelName}: 例外(${e.message})`);
      console.warn(`⚠️ [Gemini例外] ${modelName}: ${e.message}`);
    }
  }

  logToAuditSheet_('WARN', 'generateAiInsightsWithGemini_', `全候補モデル失敗: ${errorLogs.join(' | ')}`);
  return `■ AIレビュー取得エラー\n・一時的なAPI混雑により取得できませんでした（試行結果: ${errorLogs.slice(0, 2).join(' / ')}）。時間を置いて再実行してください。`;
}