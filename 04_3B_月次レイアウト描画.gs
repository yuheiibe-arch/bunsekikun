/**
 * ============================================================================
 * 04_3B_月次レイアウト描画.gs
 * - 月次マトリクスの有給パートに「常勤 vs 定期非常勤」「平日 vs 土日祝」「定期非常勤の年度累計比較」の3段内訳を完備
 * - 全セクション見切れ防止トラッカー・左詰め1行収まり対応
 * ============================================================================
 */

function expandSlotDetailText_(slotDetailStr) {
  return String(slotDetailStr || '')
    .replace(/前/g, '午前')
    .replace(/後/g, '午後')
    .replace(/夜/g, '夜間')
    .replace(/\//g, ' / ');
}

function renderStylishMonthlyDoc_(doc, ss, m, aiCommentary) {
  const body = initReportPageStyle_(doc);
  const flow = createPageFlowTracker_(body);

  const cf = m.currentFulfillment || {};
  const lyf = m.lyFulfillment || {};
  const nf = m.nextFulfillment || {};
  const sc = m.scaleComparison || null;
  const hasCfData = Boolean((cf.pedReqHours || 0) > 0 && cf.pedRate !== null && cf.pedRate !== undefined);

  const a = m.appSummary || { totalCount: 0, totalUu: 0, totalHours: 0, directCount: 0 };
  const c = m.cancelSummary || { totalCount: 0, totalUu: 0, totalLostHours: 0 };
  const ops = m.shiftOpsComparison || { current: {}, prev: {}, lastYear: {} };
  const isPrevInc = Boolean(ops.isPrevIncomplete);
  const lv = m.leaveStats || null;

  const curG = getSafeAreaOps_(ops.current, 'グループ全体');
  const prevG = getSafeAreaOps_(ops.prev, 'グループ全体');
  const lyG = getSafeAreaOps_(ops.lastYear, 'グループ全体');

  const curClinics = sc ? sc.cur.clinicCount : (curG.baseCount || 0);
  const lyClinics = sc ? sc.ly.clinicCount : (lyG.baseCount || 0);
  const diffLyClinics = curClinics - lyClinics;
  const curScaleReqH = sc ? sc.cur.req1stHours : (cf.pedReqHours || 0);
  const lyScaleReqH = sc ? sc.ly.req1stHours : (cf.lyPedReqHours || 0);
  const diffLyReqH = curScaleReqH - lyScaleReqH;
  const diffLyReqPct = sc ? sc.diffLyReqPct : 0;

  const netHours = +((Number(a.totalHours) || 0) - (Number(c.totalLostHours) || 0)).toFixed(1);
  const directRatio = a.totalCount > 0 ? Math.round((a.directCount / a.totalCount) * 100) : 0;
  const wageDiffPrev = (!isPrevInc && prevG.avgWage > 0) ? Math.round(curG.avgWage - prevG.avgWage) : null;
  const wageDiffLy = lyG.avgWage > 0 ? Math.round(curG.avgWage - lyG.avgWage) : null;

  // ==================== Page 1：バナー・KPI・1.小児科シフト管理マトリクス ====================
  appendExecutiveBanner_(
    body,
    `CAPS CLINIC ｜ SHIFT MANAGEMENT MONTHLY REPORT [${m.targetYm}]`,
    `シフト管理レポート：月次 ${m.targetYm}`,
    `期間: ${m.periodStr} ｜ 比較: 当月(${m.targetYm}) / 前月(${m.prevYm}) / 昨年(${m.lyYm}) ｜ 作成: ${(m.generatedAt || '').slice(5)}`,
    flow
  );

  const cfRateDiff = (hasCfData && cf.lyPedRate !== null && cf.lyPedRate !== undefined)
    ? +(cf.pedRate - cf.lyPedRate).toFixed(1) : null;

  appendSectionHeader_(
    body,
    `月次重要サマリー（${m.targetYm} 実績・昨年同月比）`,
    '運営拠点・1診必要時間は『拠点名』マスタの開院日から算出 ｜ 1診基準時給＝常勤込・2診増枠分を除いたベース単価',
    flow
  );
  appendKpiCardRow_(body, [
    {
      title: `当月(${m.targetYm}) 1診充足率`,
      value: hasCfData ? `${cf.pedRate.toFixed(1)}%` : 'データ未取込',
      lines: [
        hasCfData && cf.lyPedRate !== null ? `昨年同月: ${cf.lyPedRate.toFixed(1)}% (${fmtSignedNum_(cfRateDiff, 'pt')})` : `昨年同月: ${cf.lyPedRate !== null && cf.lyPedRate !== undefined ? cf.lyPedRate.toFixed(1) + '%' : '-'}`,
        `空き枠:${hasCfData ? (cf.pedGapHours || 0) + 'h' : '-'} (昨年${cf.lyPedGapHours || 0}h)`
      ],
      tone: hasCfData ? getToneByRate_(cf.pedRate) : 'ng'
    },
    {
      title: '運営拠点・1診必要時間',
      value: `${curClinics}拠点 (${diffLyClinics >= 0 ? '+' : ''}${diffLyClinics})`,
      lines: [
        `1診必要:${curScaleReqH.toLocaleString()}h (${diffLyReqH >= 0 ? '+' : ''}${diffLyReqH.toLocaleString()}h)`,
        `昨年同月:${lyClinics}拠点 / ${lyScaleReqH.toLocaleString()}h`
      ],
      tone: 'info'
    },
    {
      title: '1診基準時給（常勤込）',
      value: `¥${(curG.avgWage || 0).toLocaleString()}`,
      lines: [
        `前月:${isPrevInc ? '未補完' : fmtSignedYenInline_(wageDiffPrev)} / 昨年:${fmtSignedYenInline_(wageDiffLy)}`,
        `全枠平均(2診含): ¥${(curG.avgWageGross || 0).toLocaleString()}`
      ],
      tone: 'info'
    },
    {
      title: '月間の応募・取消（実質）',
      value: `${netHours >= 0 ? '+' : ''}${netHours.toFixed(1)}h`,
      lines: [
        `応募:+${Math.round(Number(a.totalHours || 0)).toLocaleString()}h (${a.totalCount || 0}件/${a.totalUu || 0}名)`,
        `取消:-${ +Number(c.totalLostHours || 0).toFixed(1) }h (${c.totalCount || 0}件/${c.totalUu || 0}名)`
      ],
      tone: netHours >= 0 ? 'ok' : 'ng'
    }
  ], flow);

  const pCell = valStr => isPrevInc ? '前月シート未補完' : valStr;
  const prevClinics = sc ? sc.prev.clinicCount : prevG.baseCount;
  const prevScaleReqH = sc ? sc.prev.req1stHours : 0;

  const curFt = curG.uu.fullTime !== undefined ? curG.uu.fullTime : curG.enrolled.reg;
  const curHol = curG.uu.ftHol !== undefined ? curG.uu.ftHol : curG.uu.hol;
  const curRegP = curG.uu.regPart !== undefined ? curG.uu.regPart : curG.enrolled.part;
  const curSpot = curG.uu.spot !== undefined ? curG.uu.spot : Math.max(0, curG.uu.total - curFt - curRegP);

  const prevFt = prevG.uu.fullTime !== undefined ? prevG.uu.fullTime : prevG.enrolled.reg;
  const prevHol = prevG.uu.ftHol !== undefined ? prevG.uu.ftHol : prevG.uu.hol;
  const prevRegP = prevG.uu.regPart !== undefined ? prevG.uu.regPart : prevG.enrolled.part;
  const prevSpot = prevG.uu.spot !== undefined ? prevG.uu.spot : Math.max(0, prevG.uu.total - prevFt - prevRegP);

  const lyFt = lyG.uu.fullTime !== undefined ? lyG.uu.fullTime : lyG.enrolled.reg;
  const lyHol = lyG.uu.ftHol !== undefined ? lyG.uu.ftHol : lyG.uu.hol;
  const lyRegP = lyG.uu.regPart !== undefined ? lyG.uu.regPart : lyG.enrolled.part;
  const lySpot = lyG.uu.spot !== undefined ? lyG.uu.spot : Math.max(0, lyG.uu.total - lyFt - lyRegP);

  const fmtSubWage = g => `常勤¥${(g.avgWageFtOnly || 0).toLocaleString()} / 非常勤¥${(g.avgWagePartOnly || 0).toLocaleString()}`;
  const fmtSpotHours = g => `直接${Math.round(g.hours.dir).toLocaleString()}h / 紹介${Math.round(g.hours.agc).toLocaleString()}h`;

  const threePeriodRows = [
    ['運営拠点数（開院日基準）', `${curClinics}拠点`, `${prevClinics}拠点 (${fmtSignedNum_(curClinics - prevClinics, '拠点')})`, `${lyClinics}拠点 (${fmtSignedNum_(diffLyClinics, '拠点')})`],
    ['1診必要時間（開院日基準）', `${curScaleReqH.toLocaleString()}h`, `${prevScaleReqH.toLocaleString()}h (${fmtSignedNum_(curScaleReqH - prevScaleReqH, 'h')})`, `${lyScaleReqH.toLocaleString()}h (${fmtSignedNum_(diffLyReqH, 'h')})`],
    ['1診基準時給（常勤込）', `¥${(curG.avgWage || 0).toLocaleString()}`, pCell(fmtDiffSimple_(curG.avgWage, prevG.avgWage, '', true)), fmtDiffSimple_(curG.avgWage, lyG.avgWage, '', true)],
    ['全枠平均時給（2診含む）', `¥${(curG.avgWageGross || 0).toLocaleString()}`, pCell(fmtDiffSimple_(curG.avgWageGross, prevG.avgWageGross, '', true)), fmtDiffSimple_(curG.avgWageGross, lyG.avgWageGross, '', true)],
    [' └ 常勤 / 非常勤 平均時給', fmtSubWage(curG), pCell(fmtSubWage(prevG)), fmtSubWage(lyG)],
    ['稼働医師の実人数（合計）', `${curG.uu.total}名`, pCell(fmtDiffSimple_(curG.uu.total, prevG.uu.total, '名', false)), fmtDiffSimple_(curG.uu.total, lyG.uu.total, '名', false)],
    [' ├ 常勤医師（休日出勤）', `${curFt}名 (休日出勤${curHol}名)`, pCell(`${prevFt}名 (休日出勤${prevHol}名)`), `${lyFt}名 (休日出勤${lyHol}名)`],
    [' ├ 定期非常勤医師', `${curRegP}名`, pCell(fmtDiffSimple_(curRegP, prevRegP, '名', false)), fmtDiffSimple_(curRegP, lyRegP, '名', false)],
    [' └ スポット非常勤医師', `${curSpot}名`, pCell(fmtDiffSimple_(curSpot, prevSpot, '名', false)), fmtDiffSimple_(curSpot, lySpot, '名', false)],
    ['総勤務時間（小児科合計）', `${curG.hours.total.toLocaleString()}h`, pCell(fmtDiffSimple_(curG.hours.total, prevG.hours.total, 'h', false)), fmtDiffSimple_(curG.hours.total, lyG.hours.total, 'h', false)],
    [' ├ 常勤（通常勤務）', fmtHoursAndShare_(curG.hours.reg, curG.ratioPct.reg), pCell(fmtHoursAndShare_(prevG.hours.reg, prevG.ratioPct.reg)), fmtHoursAndShare_(lyG.hours.reg, lyG.ratioPct.reg)],
    [' ├ 定期非常勤（契約勤務）', fmtHoursAndShare_(curG.hours.part, curG.ratioPct.part), pCell(fmtHoursAndShare_(prevG.hours.part, prevG.ratioPct.part)), fmtHoursAndShare_(lyG.hours.part, lyG.ratioPct.part)],
    [' ├ スポット（直接 / 紹介）', fmtSpotHours(curG), pCell(fmtSpotHours(prevG)), fmtSpotHours(lyG)],
    [' └ 常勤（休日出勤）', fmtHoursAndShare_(curG.hours.hol, curG.ratioPct.hol), pCell(fmtHoursAndShare_(prevG.hours.hol, prevG.ratioPct.hol)), fmtHoursAndShare_(lyG.hours.hol, lyG.ratioPct.hol)],
    ['2診実働時間 / 医師残業時間', `2診${curG.twoDocHours}h / 残業${curG.overtimeHours}h`, pCell(`2診${prevG.twoDocHours}h / 残業${prevG.overtimeHours}h`), `2診${lyG.twoDocHours}h / 残業${lyG.overtimeHours}h`]
  ];

  if (lv && lv.cur && lv.prev && lv.ly) {
    const fmtLvMain = x => `${ +Number(x.yukyuHours || 0).toFixed(1) }h (${x.yukyuDays || 0}件 / ${x.yukyuUu || 0}名)`;
    const fmtLvCat = x => `常勤${x.ftYukyuDays || 0}件(${x.ftYukyuUu || 0}名)・定期${x.partYukyuDays || 0}件(${x.partYukyuUu || 0}名)`;
    const fmtLvDow = x => `平日${x.wkYukyuDays || 0}件(${x.wkYukyuUu || 0}名)・土日祝${x.holYukyuDays || 0}件(${x.holYukyuUu || 0}名)`;
    threePeriodRows.push(['有給取得（合計）', fmtLvMain(lv.cur), pCell(fmtLvMain(lv.prev)), fmtLvMain(lv.ly)]);
    threePeriodRows.push([' ├ 常勤 / 定期非常勤 内訳', fmtLvCat(lv.cur), pCell(fmtLvCat(lv.prev)), fmtLvCat(lv.ly)]);
    threePeriodRows.push([' ├ 平日 / 土日祝 内訳', fmtLvDow(lv.cur), pCell(fmtLvDow(lv.prev)), fmtLvDow(lv.ly)]);
    if (lv.fyComp) {
      const fc = lv.fyComp;
      const sign = fc.diffYtdDays >= 0 ? '+' : '';
      threePeriodRows.push([
        ' └ 定期非常勤の有給累計',
        `${fc.curYtd.partYukyuHours}h (${fc.curYtd.partYukyuDays}件 / ${fc.curYtd.partYukyuUu}名)`,
        `昨年度同期比 ${sign}${fc.diffYtdDays}件 (${sign}${fc.diffYtdUu}名)`,
        `昨年度同期 ${fc.prevYtd.partYukyuHours}h (${fc.prevYtd.partYukyuDays}件)`
      ]);
    }
  }

  const matHeaders = ['シフト管理指標（小児科）', `当月 (${m.targetYm})`, `前月・同期比 (${m.prevYm})`, `昨年・昨年度 (${m.lyYm})`];
  const matOpts = { colWidths: [134, 128, 127, 127], aligns: ['L', 'L', 'L', 'L'], boldFirstCol: true, fontSize: 8, cellPadV: 1.5 };

  appendSectionHeader_(
    body,
    '1. 小児科シフト管理マトリクス（3期間比較）',
    '稼働医師の実人数は排他内訳 ｜ 有給は「常勤 / 定期非常勤」と「平日 / 土日祝」の両軸で件数・実人数を併記',
    flow
  );
  appendStyledDataTable_(body, matHeaders, threePeriodRows, matOpts, flow);

  flow.forceBreak();

  // ==================== Page 2：エリア別比較・運営規模＆充足・曜日別トレンド ====================
  const areaHeaders = ['エリア', '拠点(昨年差)', '1診基準時給(昨年差)', '全枠平均', '常勤比率', '総勤務時間', '募集時間', '2診時間(拠点)'];
  const areaOrder = ['グループ全体', '関東', '東京', '神奈川', '千葉', '茨城', '埼玉', '関西'];
  const areaCompRows = areaOrder.map(ar => {
    const d = getSafeAreaOps_(ops.current, ar), lyD = getSafeAreaOps_(ops.lastYear, ar);
    const curCnt = sc ? (sc.cur.byAreaCount[ar] || d.baseCount) : d.baseCount;
    const lyCnt = sc ? (sc.ly.byAreaCount[ar] || lyD.baseCount) : lyD.baseCount;
    const diffCnt = curCnt - lyCnt;
    const baseStr = diffCnt !== 0 ? `${curCnt} (${diffCnt > 0 ? '+' : ''}${diffCnt})` : `${curCnt}`;
    return [
      ar, baseStr, fmtWageWithYoY_(d.avgWage, lyD.avgWage),
      d.avgWageGross ? `¥${d.avgWageGross.toLocaleString()}` : '-',
      `${d.ratioPct.reg}%`, `${Math.round(d.hours.total)}h`, `${Math.round(d.hours.recruit)}h`, `${Math.round(d.twoDocHours)}h(${d.twoDocBaseCount})`
    ];
  });
  const areaOpts = { colWidths: [62, 58, 104, 58, 48, 58, 52, 76], aligns: ['L', 'L', 'L', 'L', 'L', 'L', 'L', 'L'], boldFirstCol: true, fontSize: 8, cellPadV: 2 };

  flow.prepareSectionWithTable(true, areaHeaders, areaCompRows, areaOpts);
  appendSectionHeader_(
    body,
    `2. エリア別 時給・常勤比率・稼働実績（${m.targetYm}）`,
    '1診基準時給の ( ) 内は昨年同月との単価差額 ｜ 拠点(昨年差)は開院日マスタに基づく昨年同月からの拠点増減数',
    flow
  );
  appendStyledDataTable_(body, areaHeaders, areaCompRows, areaOpts, flow);

  const nextClinics = sc ? sc.next.clinicCount : curClinics;
  const nextReqH = (nf.pedReqHours || 0) > 0 ? nf.pedReqHours : (sc ? sc.next.req1stHours : 0);
  const lyCooStr = (lyf.cooReqHours || 0) > 0 ? `${lyf.cooRate}% (${Math.round(lyf.cooFilledHours)}/${Math.round(lyf.cooReqHours)}h)` : '記録なし';
  const curCooStr = (cf.cooReqHours || 0) > 0 ? `${cf.cooRate}% (${Math.round(cf.cooFilledHours)}/${Math.round(cf.cooReqHours)}h)` : '依頼0h';
  const nextCooStr = (nf.cooReqHours || 0) > 0 ? `${nf.cooRate}% (${Math.round(nf.cooFilledHours)}/${Math.round(nf.cooReqHours)}h)` : '依頼0h';

  const cur2ndH = Math.round(curG.twoDocHours || cf.filled2ndHours || 0);
  const ly2ndH = Math.round(lyG.twoDocHours || lyf.filled2ndHours || 0);

  const scaleHeaders = ['対象月', '運営拠点', '1診必要時間', '1診充足率', '1診空き枠', '2診実働計', 'COO依頼2診'];
  const scaleAndFulfillRows = [
    [
      `昨年同月\n${m.lyYm}`, `${lyClinics}拠点`, `${lyScaleReqH.toLocaleString()}h`,
      lyf.pedRate !== null && lyf.pedRate !== undefined ? `${lyf.pedRate.toFixed(1)}%` : '-',
      `${lyf.pedGapHours || 0}h (${lyf.pedAbsClinicCount || 0}拠点)`, `${ly2ndH.toLocaleString()}h`, lyCooStr
    ],
    [
      `本年当月\n${m.targetYm}`, `${curClinics}拠点\n(${fmtSignedNum_(diffLyClinics, '拠点')})`, `${curScaleReqH.toLocaleString()}h\n(${fmtSignedNum_(diffLyReqH, 'h')})`,
      hasCfData ? `${cf.pedRate.toFixed(1)}%\n(${fmtSignedNum_(cfRateDiff, 'pt')})` : '未算出',
      hasCfData ? `${cf.pedGapHours || 0}h (${cf.pedAbsClinicCount || 0}拠点)\n(${fmtSignedNum_((cf.pedGapHours || 0) - (lyf.pedGapHours || 0), 'h')})` : '-',
      hasCfData ? `${cur2ndH.toLocaleString()}h\n(${fmtSignedNum_(cur2ndH - ly2ndH, 'h')})` : '-',
      curCooStr
    ],
    [
      `翌月見込\n${m.nextYm}`, `${nextClinics}拠点`, `${nextReqH.toLocaleString()}h`,
      nf.pedRate !== null && nf.pedRate !== undefined ? `${nf.pedRate.toFixed(1)}%` : '-',
      `${nf.pedGapHours || 0}h (${nf.pedAbsClinicCount || 0}拠点)`,
      `${Math.round(nf.filled2ndHours || 0)}h${nf.rate2nd !== null && nf.rate2nd !== undefined ? ` (${nf.rate2nd}%)` : ''}`, nextCooStr
    ]
  ];
  const scaleOpts = { colWidths: [64, 58, 74, 66, 92, 76, 86], aligns: ['L', 'L', 'L', 'L', 'L', 'L', 'L'], rateCols: [3], gapCols: [4], boldFirstCol: true, fontSize: 8, cellPadV: 2 };

  flow.prepareSectionWithTable(true, scaleHeaders, scaleAndFulfillRows, scaleOpts);
  appendSectionHeader_(
    body,
    '3. 運営規模・1診充足・2診実績（昨年同月比・翌月見込）',
    '開院日マスタに基づく昨年同月⇔本年当月の運営拠点数・1診必要時間の変化と充足率・COO依頼2診の比較',
    flow
  );
  appendStyledDataTable_(body, scaleHeaders, scaleAndFulfillRows, scaleOpts, flow);

  if (sc && sc.newlyOpenedSinceLy && sc.newlyOpenedSinceLy.length > 0) {
    const openedText = shortClinicText_(sc.newlyOpenedSinceLy.join('・'));
    const openNote = body.appendParagraph(`※開院日マスタ引用：昨年同月(${m.lyYm})以降の新規開院 +${sc.newlyOpenedSinceLy.length}拠点［${openedText}］に伴い、月間1診必要時間が +${diffLyReqH.toLocaleString()}h (+${diffLyReqPct}%) 拡大。`);
    styleParagraphSafe_(openNote, { size: 7, color: '#334155', spaceBefore: 2, spaceAfter: 3 });
    flow.add(22);
  }

  const dowList = m.dowBreakdown || [];
  if (dowList.length > 0 && hasCfData) {
    const dowHeaders = ['指標 ＼ 曜日', ...dowList.map(d => `${d.dow}曜`)];
    const dowRows = [
      ['小児科1診 充足率', ...dowList.map(d => d.pedRate !== null && d.pedRate !== undefined ? `${d.pedRate.toFixed(1)}%` : '-')],
      ['小児科1診 必要時間', ...dowList.map(d => `${d.pedReqHours || 0}h`)],
      ['1診空き枠 (延べ日数)', ...dowList.map(d => `${d.pedGapHours || 0}h/${d.absSlots || 0}日`)],
      ['2診目全体 充足率', ...dowList.map(d => d.rate2nd !== null && d.rate2nd !== undefined ? `${d.rate2nd}%` : '-')]
    ];
    const dowOpts = { colWidths: [110, 58, 58, 58, 58, 58, 58, 58], aligns: ['L', 'L', 'L', 'L', 'L', 'L', 'L', 'L'], rateCols: [1, 2, 3, 4, 5, 6, 7], boldFirstCol: true, fontSize: 8, cellPadV: 2 };

    flow.prepareChartSection(true, 120, dowHeaders, dowRows, dowOpts);
    appendSectionHeader_(body, '4. 曜日別の小児科1診充足率・空き枠トレンド', '青実線＝小児科1診充足率(%) ／ 灰点線＝2診充足率(%) ／ 赤棒＝1診空き枠(h)', flow);
    appendComboTrendChartImage_(
      body, ss,
      `${m.targetYm} 曜日別：小児科1診充足率(%) ＆ 1診空き枠(h)`,
      dowList.map(d => `${d.dow}曜`),
      dowList.map(d => d.pedRate !== null && d.pedRate !== undefined ? d.pedRate : 100),
      dowList.map(d => d.rate2nd !== null && d.rate2nd !== undefined ? d.rate2nd : 100),
      dowList.map(d => d.pedGapHours || 0),
      120,
      '2診目全体充足率(%)'
    );
    flow.add(134);
    appendStyledDataTable_(body, dowHeaders, dowRows, dowOpts, flow);
  }

  // ==================== 5〜10：見切れ防止トラッカーによるクリーン連続配置 ====================
  const ranking = m.clinicRanking || { worstList: [], fullFulfilledNote: '' };
  const rankHeaders = ['エリア', '拠点名', '月間空き枠 / 日数', '発生時間帯内訳', '区分'];
  const rankRows = hasCfData
    ? (ranking.worstList || []).map(w => {
        const sLbl = String(w.slotLabel || '').trim();
        const sDet = expandSlotDetailText_(w.slotDetail || '');
        const timeDisp = sLbl.startsWith('終日') && sDet ? `${sLbl} (${sDet})` : (sDet || sLbl || '-');
        return [
          w.area || '-', shortClinicText_(w.clinic || '-'), `${w.gapHours || 0}h / 延べ${w.slots || 0}日`,
          timeDisp, (w.gapHours || 0) >= 20 ? '最優先対策' : ((w.gapHours || 0) >= 10 ? '要注視' : '軽微')
        ];
      })
    : [['データ未取込', `${m.targetYm} 確定シフト`, '-', 'BQパック同期後に自動反映されます', '要補完']];
  const rankOpts = { colWidths: [50, 134, 96, 158, 78], aligns: ['L', 'L', 'L', 'L', 'L'], gapCols: [2], boldFirstCol: true, fontSize: 8, cellPadV: 2 };

  flow.prepareSectionWithTable(true, rankHeaders, rankRows, rankOpts);
  appendSectionHeader_(
    body,
    '5. 小児科1診空き枠 重点対策拠点（上位8拠点）',
    `${hasCfData ? (ranking.fullFulfilledNote || '') + ' ｜ ' : ''}月間空き枠の大きい上位拠点を発生時間帯の内訳とともに表示`,
    flow
  );
  appendStyledDataTable_(body, rankHeaders, rankRows, rankOpts, flow);

  const appHeaders = ['経路・リードタイム', '件数 / 実人数 (構成比)', 'エリア', '件数 / 実人数 (構成比)'];
  const appRows = buildSideBySideAppRows_(a);
  const appOpts = { colWidths: [132, 126, 132, 126], aligns: ['L', 'L', 'L', 'L'], boldFirstCol: false, fontSize: 8, cellPadV: 2 };

  flow.prepareSectionWithTable(true, appHeaders, appRows, appOpts);
  appendSectionHeader_(
    body,
    '6. スポット応募内訳・インセンティブ手当実績',
    `月間獲得計: +${a.totalHours || 0}h ／ ${a.totalCount || 0}件 ／ 実人数 ${a.totalUu || 0}名（直接応募率 ${directRatio}%）`,
    flow
  );
  appendStyledDataTable_(body, appHeaders, appRows, appOpts, flow);

  const spW = m.specialWage || { count: 0, hours: 0 };
  const alw = m.allowances || { spotReqCount: 0, moveCount: 0, ftReqCount: 0, sbuCount: 0 };
  const costHeaders = ['手当・特別時給項目', '適用件数・内訳', '対象時間計'];
  const costRows = [
    ['特別時給 適用シフト', `${spW.count} 件`, `${spW.hours} h`],
    ['非常勤 依頼手当 ／ 移動手当', `依頼手当: ${alw.spotReqCount} 件 ／ 移動手当: ${alw.moveCount} 件`, '-'],
    ['常勤依頼手当 ／ SBU手当', `常勤依頼手当: ${alw.ftReqCount} 件 ／ SBU手当: ${alw.sbuCount} 件`, '-']
  ];
  const costOpts = { colWidths: [156, 270, 90], aligns: ['L', 'L', 'L'], boldFirstCol: true, fontSize: 8, cellPadV: 2 };
  flow.prepareSubTable(costHeaders, costRows, costOpts);
  appendStyledDataTable_(body, costHeaders, costRows, costOpts, flow);

  appendCancelDetailSection_(
    body,
    c,
    '7. 月間キャンセル・急遽欠勤集計（週別）',
    `月間喪失計: -${c.totalLostHours || 0}h (${c.totalCount || 0}件 / ${c.totalUu || 0}名)`,
    flow
  );

  appendNewFaceSectionWithCumulative_(
    body,
    m.newFaces,
    '8. 今月の新顔医師（新規初勤務・お久しぶり｜同日集約）',
    `${m.targetYm} 該当なし`,
    flow
  );

  const churnList = m.churnSigns || [];
  const fc = m.freqChanges || { increased: [], decreased: [] };
  const freqHeaders = ['変動区分', '医師名', '当月日数', '先月比較', '昨年同月実績'];
  const freqRows = [
    ...(fc.increased || []).map(f => ['増加 Top', `${f.name} 先生`, `${f.cur} 日`, `先月 ${f.prev}日 (+${f.diff}日)`, `昨年同月 ${f.ly}日`]),
    ...(fc.decreased || []).map(f => ['減少 Top', `${f.name} 先生`, `${f.cur} 日`, `先月 ${f.prev}日 (${f.diff}日)`, `昨年同月 ${f.ly}日`])
  ];
  if (freqRows.length === 0 && fc.skippedNote) {
    freqRows.push(['前月データ未補完', '-', '-', fc.skippedNote, '-']);
  }
  const freqOpts = { colWidths: [92, 116, 72, 144, 92], aligns: ['L', 'L', 'L', 'L', 'L'], boldFirstCol: true, fontSize: 8, cellPadV: 2 };

  if (churnList.length > 0) {
    const churnHeaders = ['区分', '医師名', '最終勤務日', '過去6ヶ月実績・主拠点'];
    const churnRows = churnList.slice(0, 8).map(d => ['離脱の兆し', `${d.name} 先生`, d.lastDate, `直近実績:${d.activeDays}日 / 主拠点:${shortClinicText_(d.clinics)}`]);
    const churnOpts = { colWidths: [86, 114, 96, 220], aligns: ['L', 'L', 'L', 'L'], boldFirstCol: true, fontSize: 8, cellPadV: 2 };
    flow.prepareSectionWithTable(true, churnHeaders, churnRows, churnOpts);
    appendSectionHeader_(body, '9. 医師リテンション・勤務頻度変動（離脱兆候・増減Top5）', '過去2ヶ月以上空白の定期稼働医と先月比±3日以上の変動医（常勤転換者を除く）', flow);
    appendStyledDataTable_(body, churnHeaders, churnRows, churnOpts, flow);
    flow.prepareSubTable(freqHeaders, freqRows, freqOpts);
    appendStyledDataTable_(body, freqHeaders, freqRows, freqOpts, flow);
  } else {
    flow.prepareSectionWithTable(true, freqHeaders, freqRows, freqOpts);
    appendSectionHeader_(body, '9. 医師リテンション・勤務頻度変動（離脱兆候・増減Top5）', '過去2ヶ月以上空白の定期稼働医と先月比±3日以上の変動医（常勤転換者を除く）', flow);
    appendStyledDataTable_(body, freqHeaders, freqRows, freqOpts, flow);
  }

  appendUnifiedAiReviewSection_(body, '10. AI アナリスト月次レビュー（総括・次月への示唆）', aiCommentary, flow);
  removeInitialEmptyParagraph_(body);
}