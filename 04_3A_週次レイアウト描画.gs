/**
 * ============================================================================
 * 04_3A_週次レイアウト描画.gs
 * - セクション5の有給内訳の中央列を「今年度累計の内訳」に揃え、昨年度同期の実件数も明記
 * - セクション4の欠勤見出し整合・セクション7の基準週開始日連携
 * ============================================================================
 */

function renderStylishWeeklyDoc_(doc, ss, m, aiCommentary) {
  const body = initReportPageStyle_(doc);
  const flow = createPageFlowTracker_(body);

  const wList = m.weekFulfillment || [];
  const w0 = wList[0] || {}, w1 = wList[1] || {}, w2 = wList[2] || {}, w3 = wList[3] || {};
  const a = m.appSummary || { totalCount: 0, totalUu: 0, totalHours: 0, directCount: 0 };
  const c = m.cancelSummary || { totalCount: 0, totalUu: 0, totalLostHours: 0 };
  const lv4w = m.totalLeave4w || {
    yukyuDays: 0, yukyuHours: 0, yukyuUu: 0,
    ftYukyuDays: 0, ftYukyuHours: 0, ftYukyuUu: 0,
    partYukyuDays: 0, partYukyuHours: 0, partYukyuUu: 0,
    wkYukyuDays: 0, wkYukyuHours: 0, wkYukyuUu: 0,
    holYukyuDays: 0, holYukyuHours: 0, holYukyuUu: 0
  };
  const pyComp = m.partYukyuFyComp || null;
  const lossAna = m.horizonLossAnalysis || null;

  const netHours = +((Number(a.totalHours) || 0) - (Number(c.totalLostHours) || 0)).toFixed(1);
  const directRatio = a.totalCount > 0 ? Math.round((a.directCount / a.totalCount) * 100) : 0;
  const gOps = (m.weeklyOps && m.weeklyOps['グループ全体']) || null;
  const fyOps = (m.fyWeeklyAvgOps && m.fyWeeklyAvgOps['グループ全体']) || null;
  const lyOps = (m.lyWeeklyOps && m.lyWeeklyOps['グループ全体']) || null;

  const totalPedGap4w = +wList.reduce((s, w) => s + (w.pedGapHours || 0), 0).toFixed(1);

  // ==================== Page 1：重要サマリー ＆ 今後4週間トレンド ====================
  appendExecutiveBanner_(
    body,
    'CAPS CLINIC ｜ SHIFT MANAGEMENT WEEKLY REPORT',
    `シフト管理レポート：週次 ${m.actStartStr}~${(m.actEndStr || '').slice(5)}`,
    `基準日: ${m.execDateStr} ｜ 向こう4週対象: ${m.horizonShort} ｜ 直近7日集計: ${(m.actStartStr || '').slice(5)}〜${(m.actEndStr || '').slice(5)}`,
    flow
  );

  const w0RateDiff = (w0.pedRate !== null && w0.pedRate !== undefined && w0.lyPedRate !== null && w0.lyPedRate !== undefined)
    ? +(w0.pedRate - w0.lyPedRate).toFixed(1) : null;

  appendSectionHeader_(
    body,
    `今週の重要サマリー（向こう4週間［${m.horizonShort}］の充足・応募取消・有給予定）`,
    'すべて「時間(h)」を主軸に、件数（件）・実人数（名）および「常勤/定期非常勤」「平日/土日祝」で切り分け併記',
    flow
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
      title: `向こう4週有給 (${lv4w.yukyuDays || 0}件/${lv4w.yukyuUu || 0}名)`,
      value: `${ +Number(lv4w.yukyuHours || 0).toFixed(1) }h`,
      lines: [
        `常勤:${Math.round(lv4w.ftYukyuHours || 0)}h(${lv4w.ftYukyuDays || 0}件)/定期:${Math.round(lv4w.partYukyuHours || 0)}h(${lv4w.partYukyuDays || 0}件)`,
        `平日:${Math.round(lv4w.wkYukyuHours || 0)}h(${lv4w.wkYukyuDays || 0}件)/土日祝:${Math.round(lv4w.holYukyuHours || 0)}h(${lv4w.holYukyuDays || 0}件)`
      ],
      tone: 'info'
    }
  ], flow);

  const weekRows = wList.map(w => {
    const estMark = w.bqEstDays > 0 ? '*' : '';
    const reqDiff = w.lyPedReqHours ? Math.round(w.pedReqHours - w.lyPedReqHours) : null;
    const rateDiff = (w.pedRate !== null && w.lyPedRate !== null && w.lyPedRate !== undefined) ? +(w.pedRate - w.lyPedRate).toFixed(1) : null;
    const gapDiff = (w.lyPedGapHours !== null && w.lyPedGapHours !== undefined && w.lyPedReqHours > 0) ? +(w.pedGapHours - w.lyPedGapHours).toFixed(1) : null;
    const f2Diff = (w.lyFilled2ndHours !== null && w.lyFilled2ndHours !== undefined && w.lyPedReqHours > 0) ? Math.round(w.filled2ndHours - w.lyFilled2ndHours) : null;

    const reqTop = `${(w.pedReqHours || 0).toLocaleString()}h${reqDiff !== null ? ` (${fmtSignedNum_(reqDiff, 'h')})` : ''}`;
    const reqBot = w.lyPedReqHours ? `前年 ${w.lyPedReqHours.toLocaleString()}h` : '-';
    const rateTop = w.pedRate !== null ? `${w.pedRate.toFixed(1)}%${rateDiff !== null ? ` (${fmtSignedNum_(rateDiff, 'pt')})` : ''}` : '-';
    const rateBot = w.lyPedRate !== null && w.lyPedRate !== undefined ? `前年 ${w.lyPedRate.toFixed(1)}%` : '-';
    const gapTop = `${w.pedGapHours}h (${w.pedAbsClinicCount}拠点)`;
    const gapBot = gapDiff !== null ? `前年${w.lyPedGapHours}h (${fmtSignedNum_(gapDiff, 'h')})` : '-';
    const leaveTop = `${ +Number(w.yukyuHours || 0).toFixed(1) }h (${w.yukyuDays || 0}件/${w.yukyuUu || 0}名)`;
    const leaveMid = `常勤${w.ftYukyuDays || 0}件・定期${w.partYukyuDays || 0}件`;
    const leaveBot = `平日${w.wkYukyuDays || 0}件・土日祝${w.holYukyuDays || 0}件`;
    const f2Top = `${ +Number(w.filled2ndHours || 0).toFixed(1) }h${f2Diff !== null ? ` (${fmtSignedNum_(f2Diff, 'h')})` : ''}`;
    const f2Bot = f2Diff !== null ? `前年 ${Math.round(w.lyFilled2ndHours)}h` : '-';
    const cooTop = w.cooReqHours > 0 ? `${w.cooRate}% (${Math.round(w.cooFilledHours)}/${Math.round(w.cooReqHours)}h)` : '依頼0h';
    const cooBot = (w.lyCooReqHours && w.lyCooReqHours > 0) ? `前年${w.lyCooRate}% (${Math.round(w.lyCooFilledHours)}/${Math.round(w.lyCooReqHours)}h)` : '前年 依頼0h';

    return [
      `${w.label}${estMark}\n${w.startStr.slice(5)}~${w.endStr.slice(5)}`,
      `${reqTop}\n${reqBot}`, `${rateTop}\n${rateBot}`, `${gapTop}\n${gapBot}`,
      `${leaveTop}\n${leaveMid}\n${leaveBot}`, `${f2Top}\n${f2Bot}`, `${cooTop}\n${cooBot}`
    ];
  });
  const wkTrendHeaders = ['週区分', '1診必要計', '1診充足率', '1診空き枠', '有給予定 (常勤/定期・平日/休)', '2診実働計', 'COO依頼2診'];
  const wkTrendOpts = { colWidths: [54, 74, 72, 76, 94, 68, 78], aligns: ['L', 'L', 'L', 'L', 'L', 'L', 'L'], rateCols: [2], gapCols: [3], boldFirstCol: true, cellPadV: 2, fontSize: 8 };

  appendSectionHeader_(
    body,
    '1. 今後4週間の小児科1診充足・有給予定・2診トレンド（前年同週比較）',
    '折れ線＝1診充足率［青:今年 / 灰:前年］ ／ 棒＝1診目未充足時間［赤:今年 / 灰:前年］',
    flow
  );
  appendComboTrendChartImage_(
    body, ss,
    '今後4週間（小児科）：1診充足率(%) ＆ 1診目未充足(h) ［今年 vs 前年同週］',
    wList.map(w => `${w.label}(${w.startStr.slice(5)}~)`),
    wList.map(w => w.pedRate !== null ? w.pedRate : 100),
    wList.map(w => w.lyPedRate !== null && w.lyPedRate !== undefined ? w.lyPedRate : 100),
    wList.map(w => w.pedGapHours || 0),
    126,
    '前年同週 1診充足率(%)',
    wList.map(w => w.lyPedGapHours || 0)
  );
  flow.add(140);
  appendStyledDataTable_(body, wkTrendHeaders, weekRows, wkTrendOpts, flow);

  const intNoteStr = wList.map(w => `${w.label}:${w.intRate !== null ? w.intRate.toFixed(1) + '%' : '-'}(空き${w.intGapHours}h)`).join(' ／ ');
  const subNote = body.appendParagraph(`※内科2拠点(北葛西・亀有 / 週133h固定)： ${intNoteStr} ｜ 有給予定欄の「定期」＝定期非常勤医師の有給件数`);
  styleParagraphSafe_(subNote, { size: 7, color: '#64748B', spaceBefore: 2, spaceAfter: 0 });
  flow.add(14);

  // ==================== Page 2：拠点別未充足深掘り ====================
  flow.forceBreak();

  const crossHeaders = ['拠点名 [エリア]', '4週計', ...wList.map(w => `${w.label}\n${w.startStr.slice(5)}~`), '4週時間帯内訳・推定要因'];
  const crossRows = (m.absenceCrossMatrix || []).map(item => [
    `${shortClinicText_(item.clinic)}\n[${item.area}]`,
    `${item.totalHours}h\n延べ${item.totalSlots}日`,
    ...item.weeklyCells,
    shortClinicText_(item.reasonSummary)
  ]);
  const crossOpts = { colWidths: [84, 48, 58, 58, 58, 58, 152], aligns: ['L', 'L', 'L', 'L', 'L', 'L', 'L'], gapCols: [2, 3, 4, 5], patternCols: [6], boldFirstCol: true, fontSize: 8, cellPadV: 2 };

  appendSectionHeader_(body, '2. 小児科1診目未充足 重点対策拠点マトリクス（上位8拠点 × 4週間）', '各週の1診空き枠時間と主な発生時間帯・推定要因を表示', flow);
  appendInfoNoteBox_(body, [
    '【発生時間帯の判定ルールと表記の見方】',
    '・09:00-13:00＝「午前(前)」、15:00-18:00＝「午後(後)」、18:00-21:00＝「夜間(夜)」。17:00-21:00等の跨ぎ枠は比重の大きい時間帯(夜)へ集約。',
    '・丸1日空きの日のみで構成される週は「終日1日/2日」、複数帯が混在する週は「前4/後3/夜6」のように時間数をそのまま表示しています。'
  ], flow);
  appendStyledDataTable_(body, crossHeaders, crossRows, crossOpts, flow);

  const areaAbsHeaders = ['週区分', '未充足計・時間帯内訳', 'エリア別 発生拠点内訳'];
  const areaAbsRows = wList
    .filter(w => w.totalGapHours > 0)
    .map(w => {
      const sh = w.pedSlotHours || { am: 0, pm: 0, nt: 0 };
      const intTag = w.intGapHours > 0 ? ` (+内科${w.intGapHours}h)` : '';
      return [
        `${w.label}\n${w.startStr.slice(5)}~${w.endStr.slice(5)}`,
        `小児科 ${w.pedGapHours}h${intTag}\n午前${sh.am} / 午後${sh.pm} / 夜間${sh.nt}h`,
        shortClinicText_(w.areaAbsenceLines.join('\n'))
      ];
    });
  const areaAbsOpts = { colWidths: [64, 114, 338], aligns: ['L', 'L', 'L'], boldFirstCol: true, areaBulletCols: [2], fontSize: 8, cellPadV: 2 };

  flow.prepareSectionWithTable(true, areaAbsHeaders, areaAbsRows, areaAbsOpts);
  appendSectionHeader_(body, '3. 週別・エリア別 1診目未充足拠点一覧（全発生箇所）', '左列に週全体の小児科時間帯別内訳（午前・午後・夜間）を併記', flow);
  appendStyledDataTable_(body, areaAbsHeaders, areaAbsRows, areaAbsOpts, flow);

  // ==================== Page 3〜：曜日別喪失分析・稼働構造・応募取消・新顔・AI総括 ====================
  flow.forceBreak();

  if (lossAna && Array.isArray(lossAna.dowRows) && lossAna.dowRows.length > 0) {
    const dowHeaders = ['曜日区分', '1診必要', '全体募集', '実充足数', '全体率', '1診不在', '有給 (常勤/定期)', '有給率', '欠勤 (件数)', '欠勤率'];
    const dowTableRows = lossAna.dowRows.map(r => [
      `${r.bucket}(${r.days}日)`,
      `${r.req1stH.toLocaleString()}h`,
      `${r.allReqH.toLocaleString()}h`,
      `${r.allFilledH.toLocaleString()}h`,
      `${r.allRate.toFixed(1)}%`,
      `${r.gap1stH}h`,
      `${r.yukyuH}h (${r.yukyuUu}件)\n常勤${r.ftYukyuCnt || 0}・定期${r.partYukyuCnt || 0}`,
      `${r.yukyuRate.toFixed(1)}%`,
      `${r.kekkinH}h (${r.kekkinUu}件)`,
      `${r.kekkinRate.toFixed(1)}%`
    ]);
    const dowOpts = { colWidths: [60, 44, 48, 48, 42, 42, 82, 38, 74, 38], aligns: ['L', 'L', 'L', 'L', 'L', 'L', 'L', 'L', 'L', 'L'], rateCols: [4], gapCols: [5], boldFirstCol: true, fontSize: 7, cellPadV: 2 };

    flow.prepareSectionWithTable(true, dowHeaders, dowTableRows, dowOpts);
    appendSectionHeader_(
      body,
      `4. 向こう4週間（${m.horizonShort}）曜日別：全体充足・有給率・欠勤率マトリクス`,
      '有給率・欠勤率の分母＝本来の固定シフト供給力（常勤＋定期非常勤の実働＋有給＋欠勤）｜ 有給欄の下段は常勤・定期非常勤の件数内訳',
      flow
    );
    appendStyledDataTable_(body, dowHeaders, dowTableRows, dowOpts, flow);

    if (Array.isArray(lossAna.highlightDays) && lossAna.highlightDays.length > 0) {
      const hlHeaders = ['対象日', '1診/全体必要', '実充足(全体率)', '1診不在', '有給喪失 (常勤/定期)', '欠勤喪失 (件数/率)', '募集補填', '主因診断'];
      const hlRows = lossAna.highlightDays.map(d => [
        d.shortDate,
        `${d.req1stH}h / ${d.allReqH}h`,
        `${d.allFilledH}h (${d.allRate.toFixed(1)}%)`,
        `${d.gap1stH}h`,
        `-${d.yukyuH}h (${d.yukyuRate}%)\n常勤${d.ftYukyuUu || 0}・定期${d.partYukyuUu || 0}名`,
        `-${d.kekkinH}h(${d.kekkinUu}件/${d.kekkinRate}%)`,
        `+${d.spotFilledH}h`,
        d.causeTag
      ]);
      const hlOpts = { colWidths: [62, 64, 72, 42, 86, 82, 50, 58], aligns: ['L', 'L', 'L', 'L', 'L', 'L', 'L', 'L'], gapCols: [3], boldFirstCol: true, fontSize: 7, cellPadV: 2 };

      flow.prepareSectionWithTable(true, hlHeaders, hlRows, hlOpts);
      appendSectionHeader_(
        body,
        '連休・要注意日の「有給・欠勤による固定戦力喪失 vs 医師不在」インパクト（上位抽出）',
        '本来勤務すべき固定戦力が常勤・定期非常勤の有給や欠勤で何時間抜け、募集補填後に何時間の1診不在が残っているかを可視化',
        flow
      );
      appendStyledDataTable_(body, hlHeaders, hlRows, hlOpts, flow);
    }
  }

  if (gOps && fyOps && lyOps) {
    const gFtCnt = gOps.uu.fullTime !== undefined ? gOps.uu.fullTime : gOps.enrolled.reg;
    const gFtHol = gOps.uu.ftHol !== undefined ? gOps.uu.ftHol : gOps.uu.hol;
    const gRegPart = gOps.uu.regPart !== undefined ? gOps.uu.regPart : gOps.enrolled.part;
    const gSpot = gOps.uu.spot !== undefined ? gOps.uu.spot : Math.max(0, gOps.uu.total - gFtCnt - gRegPart);

    const lyFtCnt = lyOps.uu.fullTime !== undefined ? lyOps.uu.fullTime : lyOps.enrolled.reg;
    const lyFtHol = lyOps.uu.ftHol !== undefined ? lyOps.uu.ftHol : lyOps.uu.hol;
    const lyRegPart = lyOps.uu.regPart !== undefined ? lyOps.uu.regPart : lyOps.enrolled.part;
    const lySpot = lyOps.uu.spot !== undefined ? lyOps.uu.spot : Math.max(0, lyOps.uu.total - lyFtCnt - lyRegPart);
    const ly4w = m.lyTotalLeave4w || { yukyuHours: 0, yukyuDays: 0, yukyuUu: 0, ftYukyuDays: 0, partYukyuDays: 0, wkYukyuDays: 0, holYukyuDays: 0 };
    const ytd = pyComp ? pyComp.curYtd : null;

    const snapHeaders = ['シフト構造指標（小児科）', '直近7日実績 / 4週予定', '本年度週平均・年度累計', '前年同週・昨年度同期'];
    const snapRows = [
      ['1診基準時給（常勤込）', `¥${gOps.avgWage.toLocaleString()}`, fmtDiffSimple_(gOps.avgWage, fyOps.avgWage, '', true), fmtDiffSimple_(gOps.avgWage, lyOps.avgWage, '', true)],
      ['全枠平均時給（2診含む）', `¥${(gOps.avgWageGross || 0).toLocaleString()}`, fmtDiffSimple_(gOps.avgWageGross, fyOps.avgWageGross, '', true), fmtDiffSimple_(gOps.avgWageGross, lyOps.avgWageGross, '', true)],
      [' ├ 常勤医師 平均時給', `¥${(gOps.avgWageFtOnly || 0).toLocaleString()}`, fmtDiffSimple_(gOps.avgWageFtOnly, fyOps.avgWageFtOnly, '', true), fmtDiffSimple_(gOps.avgWageFtOnly, lyOps.avgWageFtOnly, '', true)],
      [' └ 非常勤医師 平均時給', `¥${(gOps.avgWagePartOnly || 0).toLocaleString()}`, fmtDiffSimple_(gOps.avgWagePartOnly, fyOps.avgWagePartOnly, '', true), fmtDiffSimple_(gOps.avgWagePartOnly, lyOps.avgWagePartOnly, '', true)],
      ['稼働医師の実人数（合計）', `${gOps.uu.total}名`, '週平均の対象外', fmtDiffSimple_(gOps.uu.total, lyOps.uu.total, '名', false)],
      [' ├ 常勤医師（休日出勤）', `${gFtCnt}名 (休日出勤${gFtHol}名)`, '週平均の対象外', `${lyFtCnt}名 (休日出勤${lyFtHol}名)`],
      [' ├ 定期非常勤医師', `${gRegPart}名`, '週平均の対象外', fmtDiffSimple_(gRegPart, lyRegPart, '名', false)],
      [' └ スポット非常勤医師', `${gSpot}名`, '週平均の対象外', fmtDiffSimple_(gSpot, lySpot, '名', false)],
      ['総勤務時間（営業拠点数）', `${gOps.hours.total}h (${gOps.baseCount}拠点)`, fmtDiffSimple_(gOps.hours.total, fyOps.hours.total, 'h', false), fmtDiffSimple_(gOps.hours.total, lyOps.hours.total, 'h', false)],
      [' ├ 固定シフト計（常勤＋定期）', `${gOps.hours.fixed}h`, fmtDiffSimple_(gOps.hours.fixed, fyOps.hours.fixed, 'h', false), fmtDiffSimple_(gOps.hours.fixed, lyOps.hours.fixed, 'h', false)],
      [' └ 募集シフト計（スポット他）', `${gOps.hours.recruit}h`, fmtDiffSimple_(gOps.hours.recruit, fyOps.hours.recruit, 'h', false), fmtDiffSimple_(gOps.hours.recruit, lyOps.hours.recruit, 'h', false)],
      [' ・常勤（通常勤務）', fmtHoursAndShare_(gOps.hours.reg, gOps.ratioPct.reg), fmtHoursAndShare_(fyOps.hours.reg, fyOps.ratioPct.reg), fmtHoursAndShare_(lyOps.hours.reg, lyOps.ratioPct.reg)],
      [' ・定期非常勤（契約勤務）', fmtHoursAndShare_(gOps.hours.part, gOps.ratioPct.part), fmtHoursAndShare_(fyOps.hours.part, fyOps.ratioPct.part), fmtHoursAndShare_(lyOps.hours.part, lyOps.ratioPct.part)],
      [' ・スポット（直接応募）', fmtHoursAndShare_(gOps.hours.dir, gOps.ratioPct.dir), fmtHoursAndShare_(fyOps.hours.dir, fyOps.ratioPct.dir), fmtHoursAndShare_(lyOps.hours.dir, lyOps.ratioPct.dir)],
      [' ・スポット（紹介会社）', fmtHoursAndShare_(gOps.hours.agc, gOps.ratioPct.agc), fmtHoursAndShare_(fyOps.hours.agc, fyOps.ratioPct.agc), fmtHoursAndShare_(lyOps.hours.agc, lyOps.ratioPct.agc)],
      [' ・常勤（休日出勤）', fmtHoursAndShare_(gOps.hours.hol, gOps.ratioPct.hol), fmtHoursAndShare_(fyOps.hours.hol, fyOps.ratioPct.hol), fmtHoursAndShare_(lyOps.hours.hol, lyOps.ratioPct.hol)],
      ['2診重複時間 / 医師残業時間', `2診${gOps.twoDocHours}h / 残業${gOps.overtimeHours}h`, `2診${fyOps.twoDocHours}h / 残業${fyOps.overtimeHours}h`, `2診${lyOps.twoDocHours}h / 残業${lyOps.overtimeHours}h`],
      ['4週有給予定（合計）', `${lv4w.yukyuHours}h (${lv4w.yukyuDays}件/${lv4w.yukyuUu}名)`, ytd ? `今年度計:${ytd.yukyuHours}h (${ytd.yukyuDays}件)` : '-', `前年4週:${ly4w.yukyuHours}h (${ly4w.yukyuDays}件/${ly4w.yukyuUu}名)`],
      [' ├ 常勤 / 定期非常勤 内訳', `常勤:${lv4w.ftYukyuDays}件(${lv4w.ftYukyuUu}名)・定期:${lv4w.partYukyuDays}件(${lv4w.partYukyuUu}名)`, ytd ? `今年度 常勤${ytd.ftYukyuDays}件・定期${ytd.partYukyuDays}件` : '-', `前年 常勤:${ly4w.ftYukyuDays || 0}件・定期:${ly4w.partYukyuDays || 0}件`],
      [' ├ 平日 / 土日祝 内訳', `平日:${lv4w.wkYukyuDays}件(${lv4w.wkYukyuUu}名)・土日祝:${lv4w.holYukyuDays}件(${lv4w.holYukyuUu}名)`, ytd ? `今年度 平日${ytd.wkYukyuDays}件・土日祝${ytd.holYukyuDays}件` : '-', `前年 平日:${ly4w.wkYukyuDays || 0}件・土日祝:${ly4w.holYukyuDays || 0}件`]
    ];

    if (pyComp) {
      const dSign = pyComp.diffYtdDays >= 0 ? '+' : '';
      snapRows.push([
        ' └ 定期非常勤の有給（年度）',
        `4週:${lv4w.partYukyuHours}h (${lv4w.partYukyuDays}件/${lv4w.partYukyuUu}名)`,
        `今年度:${pyComp.curYtd.partYukyuHours}h (${pyComp.curYtd.partYukyuDays}件/${pyComp.curYtd.partYukyuUu}名)`,
        `昨同期:${pyComp.prevYtd.partYukyuHours}h (${pyComp.prevYtd.partYukyuDays}件 / ${dSign}${pyComp.diffYtdDays}件)`
      ]);
    }
    const snapOpts = { colWidths: [134, 128, 127, 127], aligns: ['L', 'L', 'L', 'L'], boldFirstCol: true, fontSize: 8, cellPadV: 1.5 };

    flow.prepareSectionWithTable(true, snapHeaders, snapRows, snapOpts);
    appendSectionHeader_(
      body,
      '5. 直近7日間の稼働構造・時給・実人数内訳・有給詳細（常勤 / 定期非常勤・平日 / 土日祝）',
      `1診基準時給＝常勤給与込・2診増枠分を除いた単価 ｜ 本年度週平均は${m.fyPeriodLabel}から算出`,
      flow
    );
    appendStyledDataTable_(body, snapHeaders, snapRows, snapOpts, flow);

    const wkAreaHeaders = ['エリア', '1診基準時給(前年差)', '年度平均差', '全枠平均', '常勤比率', '総勤務時間', '募集時間'];
    const areaOrder = ['グループ全体', '関東', '東京', '神奈川', '千葉', '茨城', '埼玉', '関西'];
    const wkAreaRows = areaOrder.map(ar => {
      const d = getSafeAreaOps_(m.weeklyOps, ar), fyD = getSafeAreaOps_(m.fyWeeklyAvgOps, ar), lyD = getSafeAreaOps_(m.lyWeeklyOps, ar);
      const fyDiff = (d.avgWage && fyD.avgWage) ? Math.round(d.avgWage - fyD.avgWage) : null;
      const fyStr = fyDiff !== null ? fmtSignedYenInline_(fyDiff) : '-';
      const grossStr = d.avgWageGross ? `¥${d.avgWageGross.toLocaleString()}` : '-';
      return [ar, fmtWageWithYoY_(d.avgWage, lyD.avgWage), fyStr, grossStr, `${d.ratioPct.reg}%`, `${d.hours.total}h`, `${d.hours.recruit}h`];
    });
    const wkAreaOpts = { colWidths: [66, 112, 62, 64, 52, 80, 80], aligns: ['L', 'L', 'L', 'L', 'L', 'L', 'L'], boldFirstCol: true, fontSize: 8, cellPadV: 2 };

    flow.prepareSectionWithTable(true, wkAreaHeaders, wkAreaRows, wkAreaOpts);
    appendSectionHeader_(body, 'エリア別 1診基準時給（前年差・年度平均差）＆ 全枠平均時給', '1診基準時給の ( ) 内は前年同週との単価差額 ｜ 全枠平均は2診増枠分を含めた実平均時給', flow);
    appendStyledDataTable_(body, wkAreaHeaders, wkAreaRows, wkAreaOpts, flow);
  }

  const lyA = m.lyAppSummary || { totalCount: 0, totalUu: 0 };
  const lyAppCaption = lyA.totalCount > 0 ? ` ｜ 前年同条件 ${lyA.totalCount}件/${lyA.totalUu}名` : '';
  const appHeaders = ['経路・リードタイム', '件数 / 実人数 (構成比)', 'エリア', '件数 / 実人数 (構成比)'];
  const appRows = buildSideBySideAppRows_(a);
  const appOpts = { colWidths: [132, 126, 132, 126], aligns: ['L', 'L', 'L', 'L'], boldFirstCol: false, fontSize: 8, cellPadV: 2 };

  flow.prepareSectionWithTable(true, appHeaders, appRows, appOpts);
  appendSectionHeader_(
    body,
    `6. 向こう4週間への新規スポット応募内訳（+${a.totalHours}h / ${a.totalCount}件 / ${a.totalUu || 0}名）`,
    `直近7日応募分（常勤休出を除く純非常勤応募 ｜ 直接応募率 ${directRatio}%${lyAppCaption}）`,
    flow
  );
  appendStyledDataTable_(body, appHeaders, appRows, appOpts, flow);

  appendCancelDetailSection_(
    body,
    c,
    `7. 向こう4週間のキャンセル・急遽欠勤集計（-${c.totalLostHours}h / ${c.totalCount}件 / ${c.totalUu || 0}名）`,
    '',
    flow,
    m.horizonStart
  );

  appendNewFaceSectionWithCumulative_(
    body,
    m.newFaces,
    `8. 今週（${(w0.startStr || '').slice(5)}~${(w0.endStr || '').slice(5)}）の新顔医師（新規初勤務・お久しぶり）`,
    '今週該当なし',
    flow
  );

  appendUnifiedAiReviewSection_(body, '9. AI アナリスト総括・推奨アクション（向こう4週間の充足戦略）', aiCommentary, flow);
  removeInitialEmptyParagraph_(body);
}