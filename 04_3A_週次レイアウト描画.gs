/**
 * ============================================================================
 * 04_3A_週次レイアウト描画.gs
 * - KPIカード・4週間トレンド表で「常勤有給 vs 定期非常勤有給」を明記
 * - セクション4に「定期非常勤の有給消化（今年度累計 ⇔ 昨年度同期・通期比較）」を追加
 * ============================================================================
 */

function renderStylishWeeklyDoc_(doc, ss, m, aiCommentary) {
  const body = initReportPageStyle_(doc);
  const w0 = (m.weekFulfillment && m.weekFulfillment[0]) || {};
  const a = m.appSummary || { totalCount: 0, totalUu: 0, totalHours: 0, directCount: 0 };
  const lyA = m.lyAppSummary || { totalCount: 0, totalUu: 0, totalHours: 0 };
  const c = m.cancelSummary || { totalCount: 0, totalLostHours: 0 };
  const lv4w = m.totalLeave4w || { totalDays: 0, yukyuDays: 0, ftYukyuDays: 0, partYukyuDays: 0, kekkinDays: 0, uu: 0 };
  const lyLv4w = m.lyTotalLeave4w || { totalDays: 0, partYukyuDays: 0 };
  const pyComp = m.partYukyuFyComp || null;

  const netHours = +((Number(a.totalHours) || 0) - (Number(c.totalLostHours) || 0)).toFixed(1);
  const directRatio = a.totalCount > 0 ? Math.round((a.directCount / a.totalCount) * 100) : 0;
  const gOps = (m.weeklyOps && m.weeklyOps['グループ全体']) || null;
  const fyOps = (m.fyWeeklyAvgOps && m.fyWeeklyAvgOps['グループ全体']) || null;
  const lyOps = (m.lyWeeklyOps && m.lyWeeklyOps['グループ全体']) || null;

  const totalPedGap4w = +(m.weekFulfillment || []).reduce((s, w) => s + (w.pedGapHours || 0), 0).toFixed(1);
  const totalLyPedGap4w = +(m.weekFulfillment || []).reduce((s, w) => s + (w.lyPedGapHours || 0), 0).toFixed(1);

  // ==================== 【Page 1：KPIサマリー ＆ 今後4週間トレンド】 ====================
  appendExecutiveBanner_(
    body,
    'CAPS CLINIC ｜ SHIFT MANAGEMENT WEEKLY REPORT',
    `シフト管理レポート：週次 ${m.actStartStr}~${(m.actEndStr || '').slice(5)}`,
    `基準日: ${m.execDateStr} ｜ 向こう4週対象: ${m.horizonShort} ｜ 直近7日観測: ${(m.actStartStr || '').slice(5)}〜${(m.actEndStr || '').slice(5)}`
  );

  const w0RateDiff = (w0.pedRate !== null && w0.pedRate !== undefined && w0.lyPedRate !== null && w0.lyPedRate !== undefined)
    ? +(w0.pedRate - w0.lyPedRate).toFixed(1) : null;
  const w0ReqDiff = w0.lyPedReqHours ? (w0.pedReqHours - w0.lyPedReqHours) : null;
  const w0GapDiff = (w0.lyPedGapHours !== null && w0.lyPedGapHours !== undefined) ? +(w0.pedGapHours - w0.lyPedGapHours).toFixed(1) : null;

  appendSectionHeader_(
    body,
    `エグゼクティブ KPI サマリー（向こう4週間［${m.horizonShort}］に対する需給・充足・有給）`,
    '直近7日間の応募・取消・有給欠勤（常勤／定期非常勤の内訳付）をすべて向こう4週間対象で統一'
  );
  appendKpiCardRow_(body, [
    {
      title: '今週 小児科1診充足率',
      value: w0.pedRate !== null && w0.pedRate !== undefined ? `${w0.pedRate.toFixed(1)}%` : '-',
      lines: [
        w0.lyPedRate !== null && w0.lyPedRate !== undefined ? `前年: ${w0.lyPedRate.toFixed(1)}% (${fmtSignedNum_(w0RateDiff, 'pt')})` : '前年データなし',
        `必要: ${(w0.pedReqHours || 0).toLocaleString()}h (${w0ReqDiff !== null ? '昨' + fmtSignedNum_(w0ReqDiff, 'h') : '-'})`
      ],
      tone: getToneByRate_(w0.pedRate)
    },
    {
      title: '1診目未充足（小児科）',
      value: `${w0.pedGapHours || 0}h`,
      lines: [
        w0GapDiff !== null ? `前年今週: ${w0.lyPedGapHours}h (${fmtSignedNum_(w0GapDiff, 'h')})` : `今週: ${w0.pedAbsClinicCount || 0}拠点`,
        `4週計: ${totalPedGap4w}h (昨${totalLyPedGap4w}h)`
      ],
      tone: (w0.pedGapHours || 0) === 0 ? 'ok' : ((w0.pedRate || 0) >= 95 ? 'warn' : 'ng')
    },
    {
      title: '直近7日応募（向こう4週枠）',
      value: `${a.totalCount}件 (${a.totalUu || 0}名)`,
      lines: [
        `獲得: +${a.totalHours}h (直接 ${directRatio}%)`,
        lyA.totalCount > 0 ? `前年同条件: ${lyA.totalCount}件 (${lyA.totalUu}名)` : '前年応募日記録なし'
      ],
      tone: 'info'
    },
    {
      title: '4週枠 純増減・有給内訳',
      value: `${netHours >= 0 ? '+' : ''}${netHours}h`,
      lines: [
        `4週取消: ${c.totalCount}件 (-${c.totalLostHours}h)`,
        `4週有給: 常${lv4w.ftYukyuDays} / 定非${lv4w.partYukyuDays}日 (昨定${lyLv4w.partYukyuDays}日)`
      ],
      tone: netHours >= 0 ? 'ok' : 'ng'
    }
  ]);

  appendSectionHeader_(
    body,
    '1. 今後4週間の小児科1診充足・有給(常勤/定非)・2診トレンド（前年同週［52週前］比較）',
    '折れ線＝1診充足率［青:今年 / 灰:前年］ ／ 棒＝1診目未充足時間［赤:今年 / 灰:前年］'
  );
  appendComboTrendChartImage_(
    body, ss,
    '今後4週間（小児科）：1診充足率(%) ＆ 1診目未充足(h) ［今年 vs 前年同週］',
    m.weekFulfillment.map(w => `${w.label}(${w.startStr.slice(5)}~)`),
    m.weekFulfillment.map(w => w.pedRate !== null ? w.pedRate : 100),
    m.weekFulfillment.map(w => w.lyPedRate !== null && w.lyPedRate !== undefined ? w.lyPedRate : 100),
    m.weekFulfillment.map(w => w.pedGapHours || 0),
    136,
    '前年同週 1診充足率(%)',
    m.weekFulfillment.map(w => w.lyPedGapHours || 0)
  );

  const weekRows = m.weekFulfillment.map(w => {
    const estMark = w.bqEstDays > 0 ? '*' : '';
    const reqDiff = w.lyPedReqHours ? (w.pedReqHours - w.lyPedReqHours) : null;
    const rateDiff = (w.pedRate !== null && w.lyPedRate !== null && w.lyPedRate !== undefined) ? +(w.pedRate - w.lyPedRate).toFixed(1) : null;
    const gapDiff = (w.lyPedGapHours !== null && w.lyPedGapHours !== undefined && w.lyPedReqHours > 0) ? +(w.pedGapHours - w.lyPedGapHours).toFixed(1) : null;
    const f2Diff = (w.lyFilled2ndHours !== null && w.lyFilled2ndHours !== undefined && w.lyPedReqHours > 0) ? +(w.filled2ndHours - w.lyFilled2ndHours).toFixed(1) : null;

    // ★有給・欠勤セル：常勤有給(常)と定期非常勤有給(定)の内訳を明示
    const kTag = w.kekkinDays > 0 ? `/欠${w.kekkinDays}` : '';
    const leaveTop = `${w.leaveDays}日(常${w.ftYukyuDays || 0}/定${w.partYukyuDays || 0}${kTag})`;
    const leaveBot = w.lyPedReqHours > 0 ? `昨${w.lyLeaveDays || 0}日 (定${w.lyPartYukyuDays || 0})` : '-';
    const cooTop = w.cooReqHours > 0 ? `${w.cooRate}% (${w.cooFilledHours}/${w.cooReqHours}h)` : '依頼0h';
    const cooBot = (w.lyCooReqHours && w.lyCooReqHours > 0) ? `昨${w.lyCooRate}% (${w.lyCooFilledHours}/${w.lyCooReqHours}h)` : '昨 依頼0h';

    return [
      `${w.label}${estMark}\n${w.startStr.slice(5)}~${w.endStr.slice(5)}`,
      `${(w.pedReqHours || 0).toLocaleString()}h\n${w.lyPedReqHours ? `昨${w.lyPedReqHours.toLocaleString()}h (${fmtSignedNum_(reqDiff, 'h')})` : '-'}`,
      w.pedRate !== null ? `${w.pedRate.toFixed(1)}%\n${w.lyPedRate !== null ? `昨${w.lyPedRate.toFixed(1)}% (${fmtSignedNum_(rateDiff, 'pt')})` : '-'}` : '-',
      `${w.pedGapHours}h (${w.pedAbsClinicCount}拠点)\n${gapDiff !== null ? `昨${w.lyPedGapHours}h (${fmtSignedNum_(gapDiff, 'h')})` : '-'}`,
      `${leaveTop}\n${leaveBot}`,
      `${w.filled2ndHours}h\n${f2Diff !== null ? `昨${w.lyFilled2ndHours}h (${fmtSignedNum_(f2Diff, 'h')})` : '-'}`,
      `${cooTop}\n${cooBot}`
    ];
  });
  appendStyledDataTable_(
    body,
    ['週区分', '1診必要計', '1診充足率', '1診目未充足', '有給(常/定非)', '2診実働計', 'COO依頼2診'],
    weekRows,
    { colWidths: [60, 74, 74, 82, 78, 66, 82], aligns: ['C', 'R', 'C', 'C', 'C', 'C', 'C'], rateCols: [2], gapCols: [3], boldFirstCol: true, cellPadV: 3, fontSize: 8 }
  );

  const intNoteStr = m.weekFulfillment.map(w => `${w.label}:${w.intRate !== null ? w.intRate.toFixed(1) + '%' : '-'}(未${w.intGapHours}h)`).join(' ／ ');
  const subNote = body.appendParagraph(`※内科2拠点(北葛西・亀有 / 週133h固定)： ${intNoteStr} ｜ 有給列の「常」=常勤、「定」=定期非常勤の有給登録日数`);
  styleParagraphSafe_(subNote, { size: 7, color: '#64748B', spaceBefore: 2, spaceAfter: 0 });

  // ==================== 改ページ（Page 2：医師不在の時間帯・拠点深掘り） ====================
  appendCleanPageBreak_(body);

  appendSectionHeader_(body, '2. 小児科1診目未充足 重点対策拠点マトリクス（上位8拠点 × 4週間 × 発生時間帯）', '東京→神奈川→千葉→茨城→埼玉→関西順 ｜ 各週の未充足時間と時間帯内訳を明記');
  appendInfoNoteBox_(body, [
    '【発生時間帯の判定ルールと表記の見方】',
    '・09:00-13:00＝「午前(前)」、15:00-18:00＝「午後(後)」、18:00-21:00＝「夜間(夜)」。17:00-21:00等の跨ぎ枠は比重の大きい時間帯(夜)へ集約。',
    '・丸1日空きの日のみで構成される週は「終日1日/2日」、複数帯が混在する週は「前4/後3/夜6」「後3・夜3」のように時間数をそのまま表示しています。'
  ]);

  const crossRows = (m.absenceCrossMatrix || []).map(item => [
    `${item.clinic}\n[${item.area}]`,
    `${item.totalHours}h\n延べ${item.totalSlots}日`,
    ...item.weeklyCells,
    item.reasonSummary
  ]);
  appendStyledDataTable_(
    body,
    ['拠点名 [エリア]', '4週計', ...m.weekFulfillment.map(w => `${w.label}\n${w.startStr.slice(5)}~`), '4週時間帯内訳・推定要因'],
    crossRows,
    { colWidths: [88, 48, 58, 58, 58, 58, 148], aligns: ['L', 'R', 'C', 'C', 'C', 'C', 'L'], gapCols: [2, 3, 4, 5], patternCols: [6], boldFirstCol: true, fontSize: 8, cellPadV: 3 }
  );

  appendSectionHeader_(body, '3. 週別・エリア別 1診目未充足拠点一覧（全発生箇所）', '左列に週全体の小児科時間帯別内訳（午前・午後・夜間）を併記');
  const areaAbsRows = m.weekFulfillment
    .filter(w => w.totalGapHours > 0)
    .map(w => {
      const sh = w.pedSlotHours || { am: 0, pm: 0, nt: 0 };
      const intTag = w.intGapHours > 0 ? ` (+内${w.intGapHours}h)` : '';
      return [
        `${w.label}\n${w.startStr.slice(5)}~${w.endStr.slice(5)}`,
        `小児 ${w.pedGapHours}h${intTag}\n前${sh.am} / 後${sh.pm} / 夜${sh.nt}h`,
        w.areaAbsenceLines.join('\n')
      ];
    });
  appendStyledDataTable_(
    body,
    ['週区分', '未充足計・時間帯内訳', 'エリア別 発生拠点内訳'],
    areaAbsRows,
    { colWidths: [66, 98, 352], aligns: ['C', 'C', 'L'], boldFirstCol: true, areaBulletCols: [2], fontSize: 8, cellPadV: 3 }
  );

  // ==================== 改ページ（Page 3〜：連続配置） ====================
  appendCleanPageBreak_(body);

  if (gOps && fyOps && lyOps) {
    appendSectionHeader_(
      body,
      '4. 直近7日間の稼働構造・常勤込時給・定期非常勤の有給比較（本年度 ＆ 前年比較）',
      '基準時給＝1診偏差補正単価 ｜ 末尾行に『定期非常勤の有給消化（今年度累計 ⇔ 昨年度同期・通期）』を収録'
    );
    const fmtRatio = g => `常:${g.ratioPct.reg}% / 定:${g.ratioPct.part}% / 直:${g.ratioPct.dir}% / 紹:${g.ratioPct.agc}% / 休:${g.ratioPct.hol}%`;
    const fmtSubWages = g => `常勤:¥${(g.avgWageFtOnly || 0).toLocaleString()} / 非常勤:¥${(g.avgWagePartOnly || 0).toLocaleString()}`;
    const snapRows = [
      ['基準平均時給（常勤込・1診偏差補正）', `¥${gOps.avgWage.toLocaleString()} (σ¥${(gOps.wageStdDev || 0).toLocaleString()})`, fmtDiffSimple_(gOps.avgWage, fyOps.avgWage, '', true), fmtDiffSimple_(gOps.avgWage, lyOps.avgWage, '', true)],
      ['総合平均時給（常勤込・2診含グロス）', `¥${(gOps.avgWageGross || 0).toLocaleString()}`, fmtDiffSimple_(gOps.avgWageGross, fyOps.avgWageGross, '', true), fmtDiffSimple_(gOps.avgWageGross, lyOps.avgWageGross, '', true)],
      [' └ 単価内訳（常勤平均 / 非常勤平均）', fmtSubWages(gOps), fmtSubWages(fyOps), fmtSubWages(lyOps)],
      ['稼働医師UU（常勤除くUU）', `${gOps.uu.total}人 (${gOps.uu.nonReg}人)`, '(通期ため週換算対象外)', fmtDiffSimple_(gOps.uu.total, lyOps.uu.total, '人', false)],
      ['総勤務時間（営業拠点数）', `${gOps.hours.total}h (${gOps.baseCount}拠点)`, fmtDiffSimple_(gOps.hours.total, fyOps.hours.total, 'h', false), fmtDiffSimple_(gOps.hours.total, lyOps.hours.total, 'h', false)],
      [' ├ 固定シフト（常勤＋定非）', `${gOps.hours.fixed}h`, fmtDiffSimple_(gOps.hours.fixed, fyOps.hours.fixed, 'h', false), fmtDiffSimple_(gOps.hours.fixed, lyOps.hours.fixed, 'h', false)],
      [' └ 募集稼働総数（直＋紹＋休）', `${gOps.hours.recruit}h`, fmtDiffSimple_(gOps.hours.recruit, fyOps.hours.recruit, 'h', false), fmtDiffSimple_(gOps.hours.recruit, lyOps.hours.recruit, 'h', false)],
      ['時間構成比（5区分）', fmtRatio(gOps), fmtRatio(fyOps), fmtRatio(lyOps)],
      ['2診重複時間 ／ 医師残業時間', `2診 ${gOps.twoDocHours}h / 残 ${gOps.overtimeHours}h`, `2診 ${fyOps.twoDocHours}h / 残 ${fyOps.overtimeHours}h`, `2診 ${lyOps.twoDocHours}h / 残 ${lyOps.overtimeHours}h`]
    ];

    // ★定期非常勤の有給消化（昨年度 ⇔ 今年度比較）を追加
    if (pyComp) {
      const dSign = pyComp.diffYtdDays >= 0 ? '+' : '';
      snapRows.push([
        '定期非常勤の有給（今年度 vs 昨年度）',
        `4週計: ${lv4w.partYukyuDays}日 (${lv4w.partYukyuUu}名)`,
        `今年度累計: ${pyComp.curYtd.partYukyuDays}日/${pyComp.curYtd.partYukyuUu}名 (月${pyComp.curMonthlyAvgDays}日)`,
        `昨年度同期: ${pyComp.prevYtd.partYukyuDays}日 (${dSign}${pyComp.diffYtdDays}日) / 通期${pyComp.prevFull.partYukyuDays}日`
      ]);
    }

    appendStyledDataTable_(
      body,
      ['シフト構造指標（小児科）', '直近7日 / 4週実績', '本年度平均・累計 [比較]', '前年同週・昨年度実績 [比較]'],
      snapRows,
      { colWidths: [142, 114, 130, 130], aligns: ['L', 'R', 'R', 'R'], boldFirstCol: true, fontSize: 8, cellPadV: 3 }
    );

    appendSectionHeader_(body, 'エリア別 1診補正時給（前年差・年度平均差）＆ グロス時給', '東京→神奈川→千葉→茨城→埼玉→関西順 ｜ 2診拠点の多寡に左右されない1診補正時給とグロス時給を併記');
    const areaOrder = ['グループ全体', '関東', '東京', '神奈川', '千葉', '茨城', '埼玉', '関西'];
    const wkAreaRows = areaOrder.map(ar => {
      const d = getSafeAreaOps_(m.weeklyOps, ar), fyD = getSafeAreaOps_(m.fyWeeklyAvgOps, ar), lyD = getSafeAreaOps_(m.lyWeeklyOps, ar);
      const fyDiff = (d.avgWage && fyD.avgWage) ? Math.round(d.avgWage - fyD.avgWage) : null;
      const fyStr = fyDiff !== null ? `${fyDiff >= 0 ? '+' : '-'}¥${Math.abs(fyDiff).toLocaleString()}` : '-';
      const grossStr = d.avgWageGross ? `¥${d.avgWageGross.toLocaleString()}` : '-';
      return [ar, fmtWageWithYoY_(d.avgWage, lyD.avgWage), fyStr, grossStr, `${d.ratioPct.reg}%`, `${d.hours.total}h`, `${d.hours.recruit}h`];
    });
    appendStyledDataTable_(
      body,
      ['エリア', '1診補正時給 (前年差)', '年度平均差', '総合グロス', '常勤率', '総時間', '募集時間'],
      wkAreaRows,
      { colWidths: [68, 114, 62, 66, 48, 78, 80], aligns: ['L', 'R', 'R', 'R', 'R', 'R', 'R'], boldFirstCol: true, fontSize: 8, cellPadV: 3 }
    );
  }

  const lyAppCaption = lyA.totalCount > 0 ? ` ｜ 前年同条件 ${lyA.totalCount}件/${lyA.totalUu}名` : '';
  appendSectionHeader_(
    body,
    `5. 向こう4週間（${m.horizonShort}）へのスポット応募内訳（計 ${a.totalCount}件 / 実人数 ${a.totalUu || 0}名 / +${a.totalHours}h${lyAppCaption}）`,
    `直近7日応募分（直接 ${directRatio}%）｜ 向こう4週間の募集枠に対する件数・実人数・構成比`
  );
  appendStyledDataTable_(
    body,
    ['経路・リードタイム', '件数 / 実人数 (構成比)', 'エリア', '件数 / 実人数 (構成比)'],
    buildSideBySideAppRows_(a),
    { colWidths: [132, 126, 132, 126], aligns: ['L', 'R', 'L', 'R'], boldFirstCol: false, fontSize: 8, cellPadV: 3 }
  );

  appendCancelDetailSection_(
    body,
    c,
    `6. 向こう4週間（${m.horizonShort}）のキャンセル・欠勤明細（計 ${c.totalCount}件 / -${c.totalLostHours}h）`
  );

  appendNewFaceSectionWithCumulative_(
    body,
    m.newFaces,
    `7. 今週（${(w0.startStr || '').slice(5)}~${(w0.endStr || '').slice(5)}）の新顔医師（新規初勤務・お久しぶり）`,
    '今週該当なし'
  );

  appendUnifiedAiReviewSection_(body, '8. AI アナリスト総括・推奨アクション（向こう4週間の充足戦略）', aiCommentary);
  removeInitialEmptyParagraph_(body);
}