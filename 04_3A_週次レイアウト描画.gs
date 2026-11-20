/**
 * ============================================================================
 * 04_3A_週次レイアウト描画.gs
 * - 専門用語・統計記号（UU・σ・グロス）を全廃し、現場で直感的に伝わる日本語表記に統一
 * - 全テーブル左詰め（'L'）・途中改行ゼロ・『千葉NT』省略対応
 * ============================================================================
 */

function renderStylishWeeklyDoc_(doc, ss, m, aiCommentary) {
  const body = initReportPageStyle_(doc);
  const wList = m.weekFulfillment || [];
  const w0 = wList[0] || {}, w1 = wList[1] || {}, w2 = wList[2] || {}, w3 = wList[3] || {};
  const a = m.appSummary || { totalCount: 0, totalUu: 0, totalHours: 0, directCount: 0 };
  const c = m.cancelSummary || { totalCount: 0, totalUu: 0, totalLostHours: 0 };
  const lv4w = m.totalLeave4w || { yukyuDays: 0, yukyuHours: 0, ftYukyuDays: 0, ftYukyuHours: 0, ftYukyuUu: 0, partYukyuDays: 0, partYukyuHours: 0, partYukyuUu: 0 };
  const pyComp = m.partYukyuFyComp || null;
  const lossAna = m.horizonLossAnalysis || null;

  const netHours = +((Number(a.totalHours) || 0) - (Number(c.totalLostHours) || 0)).toFixed(1);
  const directRatio = a.totalCount > 0 ? Math.round((a.directCount / a.totalCount) * 100) : 0;
  const gOps = (m.weeklyOps && m.weeklyOps['グループ全体']) || null;
  const fyOps = (m.fyWeeklyAvgOps && m.fyWeeklyAvgOps['グループ全体']) || null;
  const lyOps = (m.lyWeeklyOps && m.lyWeeklyOps['グループ全体']) || null;

  const totalPedGap4w = +wList.reduce((s, w) => s + (w.pedGapHours || 0), 0).toFixed(1);

  // ==================== 【Page 1：重要サマリー ＆ 今後4週間トレンド】 ====================
  appendExecutiveBanner_(
    body,
    'CAPS CLINIC ｜ SHIFT MANAGEMENT WEEKLY REPORT',
    `シフト管理レポート：週次 ${m.actStartStr}~${(m.actEndStr || '').slice(5)}`,
    `基準日: ${m.execDateStr} ｜ 向こう4週対象: ${m.horizonShort} ｜ 直近7日集計: ${(m.actStartStr || '').slice(5)}〜${(m.actEndStr || '').slice(5)}`
  );

  const w0RateDiff = (w0.pedRate !== null && w0.pedRate !== undefined && w0.lyPedRate !== null && w0.lyPedRate !== undefined)
    ? +(w0.pedRate - w0.lyPedRate).toFixed(1) : null;

  appendSectionHeader_(
    body,
    `今週の重要サマリー（向こう4週間［${m.horizonShort}］の充足・応募取消・有給予定）`,
    'すべて「時間(h)」を主軸に、件数（日数）と実人数（名）を統一併記'
  );
  appendKpiCardRow_(body, [
    {
      title: '今週の小児科1診充足率',
      value: w0.pedRate !== null && w0.pedRate !== undefined ? `${w0.pedRate.toFixed(1)}%` : '-',
      lines: [
        `今週空き枠: ${w0.pedGapHours || 0}h (${w0.pedAbsClinicCount || 0}拠点)`,
        w0.lyPedRate !== null && w0.lyPedRate !== undefined ? `前年同週: ${w0.lyPedRate.toFixed(1)}% (${fmtSignedNum_(w0RateDiff, 'pt')})` : '前年データなし'
      ],
      tone: getToneByRate_(w0.pedRate)
    },
    {
      title: '向こう4週間の空き枠計',
      value: `${totalPedGap4w}h`,
      lines: [
        `今週${w0.pedGapHours || 0}h ➔ 来週${w1.pedGapHours || 0}h`,
        `再来週${w2.pedGapHours || 0}h ➔ 3週後${w3.pedGapHours || 0}h`
      ],
      tone: totalPedGap4w === 0 ? 'ok' : ((w0.pedRate || 0) >= 95 ? 'warn' : 'ng')
    },
    {
      title: '直近7日の応募・取消（実質）',
      value: `${netHours >= 0 ? '+' : ''}${netHours.toFixed(1)}h`,
      lines: [
        `応募:+${ +Number(a.totalHours || 0).toFixed(1) }h (${a.totalCount}件/${a.totalUu || 0}名)`,
        `取消:-${ +Number(c.totalLostHours || 0).toFixed(1) }h (${c.totalCount}件/${c.totalUu || 0}名)`
      ],
      tone: netHours >= 0 ? 'ok' : 'ng'
    },
    {
      title: '向こう4週間の有給予定',
      value: `${ +Number(lv4w.yukyuHours || 0).toFixed(1) }h (${lv4w.yukyuDays || 0}日)`,
      lines: [
        `常勤:${ +Number(lv4w.ftYukyuHours || 0).toFixed(1) }h (${lv4w.ftYukyuDays || 0}日/${lv4w.ftYukyuUu || 0}名)`,
        `定非:${ +Number(lv4w.partYukyuHours || 0).toFixed(1) }h (${lv4w.partYukyuDays || 0}日/${lv4w.partYukyuUu || 0}名)`
      ],
      tone: 'info'
    }
  ]);

  appendSectionHeader_(
    body,
    '1. 今後4週間の小児科1診充足・有給予定・2診トレンド（前年同週［52週前］比較）',
    '折れ線＝1診充足率［青:今年 / 灰:前年］ ／ 棒＝1診目未充足時間［赤:今年 / 灰:前年］'
  );
  appendComboTrendChartImage_(
    body, ss,
    '今後4週間（小児科）：1診充足率(%) ＆ 1診目未充足(h) ［今年 vs 前年同週］',
    wList.map(w => `${w.label}(${w.startStr.slice(5)}~)`),
    wList.map(w => w.pedRate !== null ? w.pedRate : 100),
    wList.map(w => w.lyPedRate !== null && w.lyPedRate !== undefined ? w.lyPedRate : 100),
    wList.map(w => w.pedGapHours || 0),
    136,
    '前年同週 1診充足率(%)',
    wList.map(w => w.lyPedGapHours || 0)
  );

  const weekRows = wList.map(w => {
    const estMark = w.bqEstDays > 0 ? '*' : '';
    const reqDiff = w.lyPedReqHours ? Math.round(w.pedReqHours - w.lyPedReqHours) : null;
    const rateDiff = (w.pedRate !== null && w.lyPedRate !== null && w.lyPedRate !== undefined) ? +(w.pedRate - w.lyPedRate).toFixed(1) : null;
    const gapDiff = (w.lyPedGapHours !== null && w.lyPedGapHours !== undefined && w.lyPedReqHours > 0) ? +(w.pedGapHours - w.lyPedGapHours).toFixed(1) : null;
    const f2Diff = (w.lyFilled2ndHours !== null && w.lyFilled2ndHours !== undefined && w.lyPedReqHours > 0) ? Math.round(w.filled2ndHours - w.lyFilled2ndHours) : null;

    const leaveTop = `${ +Number(w.yukyuHours || 0).toFixed(1) }h (${w.yukyuDays || 0}日)`;
    const leaveBot = `常${w.ftYukyuDays || 0}・定${w.partYukyuDays || 0}日`;
    const cooTop = w.cooReqHours > 0 ? `${w.cooRate}% (${Math.round(w.cooFilledHours)}/${Math.round(w.cooReqHours)}h)` : '依頼0h';
    const cooBot = (w.lyCooReqHours && w.lyCooReqHours > 0) ? `昨${w.lyCooRate}% (${Math.round(w.lyCooFilledHours)}/${Math.round(w.lyCooReqHours)}h)` : '昨 依頼0h';

    return [
      `${w.label}${estMark}\n${w.startStr.slice(5)}~${w.endStr.slice(5)}`,
      `${(w.pedReqHours || 0).toLocaleString()}h\n${w.lyPedReqHours ? `昨${w.lyPedReqHours.toLocaleString()}h(${fmtSignedNum_(reqDiff, 'h')})` : '-'}`,
      w.pedRate !== null ? `${w.pedRate.toFixed(1)}%\n${w.lyPedRate !== null ? `昨${w.lyPedRate.toFixed(1)}%(${fmtSignedNum_(rateDiff, 'pt')})` : '-'}` : '-',
      `${w.pedGapHours}h (${w.pedAbsClinicCount}拠点)\n${gapDiff !== null ? `昨${w.lyPedGapHours}h(${fmtSignedNum_(gapDiff, 'h')})` : '-'}`,
      `${leaveTop}\n${leaveBot}`,
      `${ +Number(w.filled2ndHours || 0).toFixed(1) }h\n${f2Diff !== null ? `昨${Math.round(w.lyFilled2ndHours)}h(${fmtSignedNum_(f2Diff, 'h')})` : '-'}`,
      `${cooTop}\n${cooBot}`
    ];
  });
  appendStyledDataTable_(
    body,
    ['週区分', '1診必要計', '1診充足率', '1診空き枠', '有給予定', '2診実働計', 'COO依頼2診'],
    weekRows,
    { colWidths: [62, 78, 74, 82, 66, 76, 78], aligns: ['L', 'L', 'L', 'L', 'L', 'L', 'L'], rateCols: [2], gapCols: [3], boldFirstCol: true, cellPadV: 2.5, fontSize: 8 }
  );

  const intNoteStr = wList.map(w => `${w.label}:${w.intRate !== null ? w.intRate.toFixed(1) + '%' : '-'}(未${w.intGapHours}h)`).join(' ／ ');
  const subNote = body.appendParagraph(`※内科2拠点(北葛西・亀有 / 週133h固定)： ${intNoteStr} ｜ 有給予定の下段「常」=常勤、「定」=定期非常勤の有給日数`);
  styleParagraphSafe_(subNote, { size: 7, color: '#64748B', spaceBefore: 2, spaceAfter: 0 });

  // ==================== 改ページ（Page 2：拠点別未充足） ====================
  appendCleanPageBreak_(body);

  appendSectionHeader_(body, '2. 小児科1診目未充足 重点対策拠点マトリクス（上位8拠点 × 4週間）', '各週の1診空き枠時間と主な発生時間帯・推定要因を表示');
  appendInfoNoteBox_(body, [
    '【発生時間帯の判定ルールと表記の見方】',
    '・09:00-13:00＝「午前(前)」、15:00-18:00＝「午後(後)」、18:00-21:00＝「夜間(夜)」。17:00-21:00等の跨ぎ枠は比重の大きい時間帯(夜)へ集約。',
    '・丸1日空きの日のみで構成される週は「終日1日/2日」、複数帯が混在する週は「前4/後3/夜6」「後3・夜3」のように時間数をそのまま表示しています。'
  ]);

  const crossRows = (m.absenceCrossMatrix || []).map(item => [
    `${shortClinicText_(item.clinic)}\n[${item.area}]`,
    `${item.totalHours}h\n延べ${item.totalSlots}日`,
    ...item.weeklyCells,
    shortClinicText_(item.reasonSummary)
  ]);
  appendStyledDataTable_(
    body,
    ['拠点名 [エリア]', '4週計', ...wList.map(w => `${w.label}\n${w.startStr.slice(5)}~`), '4週時間帯内訳・推定要因'],
    crossRows,
    { colWidths: [84, 48, 58, 58, 58, 58, 152], aligns: ['L', 'L', 'L', 'L', 'L', 'L', 'L'], gapCols: [2, 3, 4, 5], patternCols: [6], boldFirstCol: true, fontSize: 8, cellPadV: 2.5 }
  );

  appendSectionHeader_(body, '3. 週別・エリア別 1診目未充足拠点一覧（全発生箇所）', '左列に週全体の小児科時間帯別内訳（午前・午後・夜間）を併記');
  const areaAbsRows = wList
    .filter(w => w.totalGapHours > 0)
    .map(w => {
      const sh = w.pedSlotHours || { am: 0, pm: 0, nt: 0 };
      const intTag = w.intGapHours > 0 ? ` (+内${w.intGapHours}h)` : '';
      return [
        `${w.label}\n${w.startStr.slice(5)}~${w.endStr.slice(5)}`,
        `小児 ${w.pedGapHours}h${intTag}\n前${sh.am}/後${sh.pm}/夜${sh.nt}h`,
        shortClinicText_(w.areaAbsenceLines.join('\n'))
      ];
    });
  appendStyledDataTable_(
    body,
    ['週区分', '未充足計・時間帯内訳', 'エリア別 発生拠点内訳'],
    areaAbsRows,
    { colWidths: [64, 100, 352], aligns: ['L', 'L', 'L'], boldFirstCol: true, areaBulletCols: [2], fontSize: 8, cellPadV: 2.5 }
  );

  // ==================== 改ページ（Page 3〜：曜日別喪失分析・稼働構造・応募取消・新顔・AI総括） ====================
  appendCleanPageBreak_(body);

  if (lossAna && Array.isArray(lossAna.dowRows) && lossAna.dowRows.length > 0) {
    appendSectionHeader_(
      body,
      `4. 向こう4週間（${m.horizonShort}）曜日別：全体充足・有給率・欠勤率マトリクス`,
      '有給率・欠勤率の分母＝本来の固定シフト供給力（常勤＋定非の実働＋有給＋欠勤）｜ 全体募集・実充足は2診枠を含む'
    );
    const dowTableRows = lossAna.dowRows.map(r => [
      `${r.bucket} (${r.days}日)`,
      `${r.req1stH.toLocaleString()}h`,
      `${r.allReqH.toLocaleString()}h`,
      `${r.allFilledH.toLocaleString()}h`,
      `${r.allRate.toFixed(1)}%`,
      `${r.gap1stH}h`,
      `${r.yukyuH}h(${r.yukyuUu}名)`,
      `${r.yukyuRate.toFixed(1)}%`,
      `${r.kekkinH}h(${r.kekkinUu}名)`,
      `${r.kekkinRate.toFixed(1)}%`
    ]);
    appendStyledDataTable_(
      body,
      ['曜日区分', '1診必要', '全体募集', '実充足数', '全体率', '1診不在', '有給(人数)', '有給率', '欠勤(人数)', '欠勤率'],
      dowTableRows,
      { colWidths: [60, 46, 48, 48, 42, 44, 72, 42, 72, 42], aligns: ['L', 'L', 'L', 'L', 'L', 'L', 'L', 'L', 'L', 'L'], rateCols: [4], gapCols: [5], boldFirstCol: true, fontSize: 7.5, cellPadV: 2 }
    );

    if (Array.isArray(lossAna.highlightDays) && lossAna.highlightDays.length > 0) {
      appendSectionHeader_(
        body,
        '連休・要注意日の「有給・欠勤による固定戦力喪失 vs 医師不在」インパクト（上位抽出）',
        '本来勤務すべき固定戦力が有給・欠勤で何時間抜け、スポット補填後に何時間の1診不在が残っているかを可視化'
      );
      const hlRows = lossAna.highlightDays.map(d => [
        d.shortDate,
        `${d.req1stH}h / ${d.allReqH}h`,
        `${d.allFilledH}h (${d.allRate.toFixed(1)}%)`,
        `${d.gap1stH}h`,
        `-${d.yukyuH}h(${d.yukyuUu}名/${d.yukyuRate}%)`,
        `-${d.kekkinH}h(${d.kekkinUu}名/${d.kekkinRate}%)`,
        `+${d.spotFilledH}h`,
        d.causeTag
      ]);
      appendStyledDataTable_(
        body,
        ['対象日', '1診/全体必要', '実充足(全体率)', '1診不在', '有給喪失(人数/率)', '欠勤喪失(人数/率)', '募集補填', '主因診断'],
        hlRows,
        { colWidths: [62, 66, 72, 44, 82, 82, 50, 58], aligns: ['L', 'L', 'L', 'L', 'L', 'L', 'L', 'L'], gapCols: [3], boldFirstCol: true, fontSize: 7.5, cellPadV: 2 }
      );
    }
  }

  if (gOps && fyOps && lyOps) {
    appendSectionHeader_(
      body,
      '5. 直近7日間の稼働構造・常勤込時給・定期非常勤の有給比較',
      `1診基準時給＝常勤給与込・2診増枠や突発的な高額外れ値を除いたベース単価 ｜ 本年度平均は${m.fyPeriodLabel}から算出`
    );
    const fmtSubWages = g => `常¥${(g.avgWageFtOnly || 0).toLocaleString()} / 非¥${(g.avgWagePartOnly || 0).toLocaleString()}`;
    const snapRows = [
      ['1診基準時給 (常勤込)', `¥${gOps.avgWage.toLocaleString()}`, fmtDiffSimple_(gOps.avgWage, fyOps.avgWage, '', true), fmtDiffSimple_(gOps.avgWage, lyOps.avgWage, '', true)],
      ['全枠平均時給 (2診含む)', `¥${(gOps.avgWageGross || 0).toLocaleString()}`, fmtDiffSimple_(gOps.avgWageGross, fyOps.avgWageGross, '', true), fmtDiffSimple_(gOps.avgWageGross, lyOps.avgWageGross, '', true)],
      [' └ 常勤 / 非常勤 単価', fmtSubWages(gOps), fmtSubWages(fyOps), fmtSubWages(lyOps)],
      ['稼働医師の実人数 (非常勤)', `${gOps.uu.total}名 (非常勤${gOps.uu.nonReg}名)`, '週平均の対象外', fmtDiffSimple_(gOps.uu.total, lyOps.uu.total, '名', false)],
      ['固定医師の実人数 (休出)', `常${gOps.enrolled.reg}・定${gOps.enrolled.part}名 (休出${gOps.uu.hol}名)`, '週平均の対象外', `常${lyOps.enrolled.reg}・定${lyOps.enrolled.part}名 (休出${lyOps.uu.hol}名)`],
      ['総勤務時間 (営業拠点数)', `${gOps.hours.total}h (${gOps.baseCount}拠点)`, fmtDiffSimple_(gOps.hours.total, fyOps.hours.total, 'h', false), fmtDiffSimple_(gOps.hours.total, lyOps.hours.total, 'h', false)],
      [' ├ 固定シフト (常勤+定非)', `${gOps.hours.fixed}h`, fmtDiffSimple_(gOps.hours.fixed, fyOps.hours.fixed, 'h', false), fmtDiffSimple_(gOps.hours.fixed, lyOps.hours.fixed, 'h', false)],
      [' └ 募集稼働計 (直+紹+休)', `${gOps.hours.recruit}h`, fmtDiffSimple_(gOps.hours.recruit, fyOps.hours.recruit, 'h', false), fmtDiffSimple_(gOps.hours.recruit, lyOps.hours.recruit, 'h', false)],
      ['時間構成比 (5区分)', fmtCompactRatio5_(gOps), fmtCompactRatio5_(fyOps), fmtCompactRatio5_(lyOps)],
      ['2診重複 / 医師残業時間', `2診${gOps.twoDocHours}h / 残${gOps.overtimeHours}h`, `2診${fyOps.twoDocHours}h / 残${fyOps.overtimeHours}h`, `2診${lyOps.twoDocHours}h / 残${lyOps.overtimeHours}h`]
    ];

    if (pyComp) {
      const dSign = pyComp.diffYtdDays >= 0 ? '+' : '';
      snapRows.push([
        '定非有給 (今年度vs昨年度)',
        `4週:${lv4w.partYukyuHours}h (${lv4w.partYukyuDays}日/${lv4w.partYukyuUu}名)`,
        `累計:${pyComp.curYtd.partYukyuHours}h (${pyComp.curYtd.partYukyuDays}日/${pyComp.curYtd.partYukyuUu}名)`,
        `昨同期:${pyComp.prevYtd.partYukyuHours}h (${pyComp.prevYtd.partYukyuDays}日/${dSign}${pyComp.diffYtdDays}日)`
      ]);
    }

    appendStyledDataTable_(
      body,
      ['シフト構造指標（小児科）', '直近7日 / 4週予定', '本年度週平均・累計', '前年同週・昨年度同期'],
      snapRows,
      { colWidths: [122, 130, 132, 132], aligns: ['L', 'L', 'L', 'L'], boldFirstCol: true, fontSize: 8, cellPadV: 2.5 }
    );

    appendSectionHeader_(body, 'エリア別 1診基準時給（前年差・年度平均差）＆ 全枠平均時給', '1診基準時給の ( ) 内は前年同週との単価差額 ｜ 全枠平均は2診増枠分を含めた実平均時給');
    const areaOrder = ['グループ全体', '関東', '東京', '神奈川', '千葉', '茨城', '埼玉', '関西'];
    const wkAreaRows = areaOrder.map(ar => {
      const d = getSafeAreaOps_(m.weeklyOps, ar), fyD = getSafeAreaOps_(m.fyWeeklyAvgOps, ar), lyD = getSafeAreaOps_(m.lyWeeklyOps, ar);
      const fyDiff = (d.avgWage && fyD.avgWage) ? Math.round(d.avgWage - fyD.avgWage) : null;
      const fyStr = fyDiff !== null ? fmtSignedYenInline_(fyDiff) : '-';
      const grossStr = d.avgWageGross ? `¥${d.avgWageGross.toLocaleString()}` : '-';
      return [ar, fmtWageWithYoY_(d.avgWage, lyD.avgWage), fyStr, grossStr, `${d.ratioPct.reg}%`, `${d.hours.total}h`, `${d.hours.recruit}h`];
    });
    appendStyledDataTable_(
      body,
      ['エリア', '1診基準時給(前年差)', '年度平均差', '全枠平均', '常勤率', '総時間', '募集時間'],
      wkAreaRows,
      { colWidths: [66, 112, 62, 64, 52, 80, 80], aligns: ['L', 'L', 'L', 'L', 'L', 'L', 'L'], boldFirstCol: true, fontSize: 8, cellPadV: 2.5 }
    );
  }

  const lyA = m.lyAppSummary || { totalCount: 0, totalUu: 0 };
  const lyAppCaption = lyA.totalCount > 0 ? ` ｜ 前年同条件 ${lyA.totalCount}件/${lyA.totalUu}名` : '';
  appendSectionHeader_(
    body,
    `6. 向こう4週間への新規スポット応募内訳（+${a.totalHours}h / ${a.totalCount}件 / ${a.totalUu || 0}名）`,
    `直近7日応募分（直接応募率 ${directRatio}%${lyAppCaption}）｜ 向こう4週間の募集枠に対する件数・実人数・構成比`
  );
  appendStyledDataTable_(
    body,
    ['経路・リードタイム', '件数 / 実人数 (構成比)', 'エリア', '件数 / 実人数 (構成比)'],
    buildSideBySideAppRows_(a),
    { colWidths: [132, 126, 132, 126], aligns: ['L', 'L', 'L', 'L'], boldFirstCol: false, fontSize: 8, cellPadV: 2.5 }
  );

  appendCancelDetailSection_(
    body,
    c,
    `7. 向こう4週間のキャンセル・急遽欠勤明細（-${c.totalLostHours}h / ${c.totalCount}件 / ${c.totalUu || 0}名）`
  );

  appendNewFaceSectionWithCumulative_(
    body,
    m.newFaces,
    `8. 今週（${(w0.startStr || '').slice(5)}~${(w0.endStr || '').slice(5)}）の新顔医師（新規初勤務・お久しぶり）`,
    '今週該当なし'
  );

  appendUnifiedAiReviewSection_(body, '9. AI アナリスト総括・推奨アクション（向こう4週間の充足戦略）', aiCommentary);
  removeInitialEmptyParagraph_(body);
}