/**
 * ============================================================================
 * 04_3B_月次レイアウト描画.gs
 * - 専門用語・統計記号（UU・σ・グロス）を全廃し、平易な日本語（実人数・名）に統一
 * - 全テーブル左詰め（'L'）・途中改行ゼロ・『千葉NT』省略対応
 * ============================================================================
 */

function renderStylishMonthlyDoc_(doc, ss, m, aiCommentary) {
  const body = initReportPageStyle_(doc);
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

  // ==================== バナー ＆ KPIサマリー ====================
  appendExecutiveBanner_(
    body,
    `CAPS CLINIC ｜ SHIFT MANAGEMENT MONTHLY REPORT [${m.targetYm}]`,
    `シフト管理レポート：月次 ${m.targetYm}`,
    `期間: ${m.periodStr} ｜ 比較: 当月(${m.targetYm}) / 前月(${m.prevYm}) / 昨年(${m.lyYm}) ｜ 作成: ${(m.generatedAt || '').slice(5)}`
  );

  const cfRateDiff = (hasCfData && cf.lyPedRate !== null && cf.lyPedRate !== undefined)
    ? +(cf.pedRate - cf.lyPedRate).toFixed(1) : null;

  appendSectionHeader_(
    body,
    `月次重要サマリー（${m.targetYm} 実績・前年同月比）`,
    '運営拠点・1診必要時間は『拠点名』マスタの開院日から算出 ｜ 1診基準時給＝常勤込・2診増枠分を除いたベース単価'
  );
  appendKpiCardRow_(body, [
    {
      title: `当月(${m.targetYm}) 1診充足率`,
      value: hasCfData ? `${cf.pedRate.toFixed(1)}%` : 'データ未取込',
      lines: [
        hasCfData && cf.lyPedRate !== null ? `昨年同月: ${cf.lyPedRate.toFixed(1)}% (${fmtSignedNum_(cfRateDiff, 'pt')})` : `昨年同月: ${cf.lyPedRate !== null && cf.lyPedRate !== undefined ? cf.lyPedRate.toFixed(1) + '%' : '-'}`,
        `1診空き枠: ${hasCfData ? (cf.pedGapHours || 0) + 'h' : '-'} (昨${cf.lyPedGapHours || 0}h)`
      ],
      tone: hasCfData ? getToneByRate_(cf.pedRate) : 'ng'
    },
    {
      title: '運営拠点・1診必要(開院日)',
      value: `${curClinics}拠点 (${diffLyClinics >= 0 ? '+' : ''}${diffLyClinics})`,
      lines: [
        `昨年同月: ${lyClinics}拠点 (${diffLyReqPct >= 0 ? '+' : ''}${diffLyReqPct}%)`,
        `必要:${curScaleReqH.toLocaleString()}h (昨${fmtSignedNum_(diffLyReqH, 'h')})`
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
  ]);

  // ==================== 1. 小児科シフト管理マトリクス ====================
  appendSectionHeader_(
    body,
    '1. 小児科シフト管理マトリクス（3期間比較）',
    '開院日基準の運営規模・1診基準時給（常勤込・2診除外）・全枠平均時給（2診含）・稼働実人数・有給消化の推移'
  );
  const fmtSubW = g => `常¥${(g.avgWageFtOnly || 0).toLocaleString()} / 非¥${(g.avgWagePartOnly || 0).toLocaleString()}`;
  const fmtFixedDocs = g => `常${g.enrolled.reg}・定${g.enrolled.part}名 (休出${g.uu.hol}名)`;
  const fmtHoursLine = g => `${Math.round(g.hours.total).toLocaleString()}h (固${Math.round(g.hours.fixed)}/募${Math.round(g.hours.recruit)})`;
  const curKanto = getSafeAreaOps_(ops.current, '関東'), prevKanto = getSafeAreaOps_(ops.prev, '関東'), lyKanto = getSafeAreaOps_(ops.lastYear, '関東');
  const curKansai = getSafeAreaOps_(ops.current, '関西'), prevKansai = getSafeAreaOps_(ops.prev, '関西'), lyKansai = getSafeAreaOps_(ops.lastYear, '関西');
  const pCell = valStr => isPrevInc ? '前月シート未補完' : valStr;

  const prevClinics = sc ? sc.prev.clinicCount : prevG.baseCount;
  const prevScaleReqH = sc ? sc.prev.req1stHours : 0;

  const threePeriodRows = [
    ['運営拠点数 (開院日基準)', `${curClinics}拠点`, `${prevClinics}拠点 (${fmtSignedNum_(curClinics - prevClinics, '拠点')})`, `${lyClinics}拠点 (${fmtSignedNum_(diffLyClinics, '拠点')})`],
    ['1診必要時間 (開院日基準)', `${curScaleReqH.toLocaleString()}h`, `${prevScaleReqH.toLocaleString()}h (${fmtSignedNum_(curScaleReqH - prevScaleReqH, 'h')})`, `${lyScaleReqH.toLocaleString()}h (${fmtSignedNum_(diffLyReqH, 'h')}/+${diffLyReqPct}%)`],
    ['1診基準時給 (常勤込)', `¥${(curG.avgWage || 0).toLocaleString()}`, pCell(fmtDiffSimple_(curG.avgWage, prevG.avgWage, '', true)), fmtDiffSimple_(curG.avgWage, lyG.avgWage, '', true)],
    ['全枠平均時給 (2診含む)', `¥${(curG.avgWageGross || 0).toLocaleString()}`, pCell(fmtDiffSimple_(curG.avgWageGross, prevG.avgWageGross, '', true)), fmtDiffSimple_(curG.avgWageGross, lyG.avgWageGross, '', true)],
    [' ├ 関東 / 関西 1診時給', `関¥${(curKanto.avgWage || 0).toLocaleString()} / 西¥${(curKansai.avgWage || 0).toLocaleString()}`, pCell(`関¥${(prevKanto.avgWage || 0).toLocaleString()} / 西¥${(prevKansai.avgWage || 0).toLocaleString()}`), `関¥${(lyKanto.avgWage || 0).toLocaleString()} / 西¥${(lyKansai.avgWage || 0).toLocaleString()}`],
    [' └ 常勤 / 非常勤 単価', fmtSubW(curG), pCell(fmtSubW(prevG)), fmtSubW(lyG)],
    ['稼働医師の実人数 (非常勤)', `${curG.uu.total}名 (非常勤${curG.uu.nonReg}名)`, pCell(fmtDiffSimple_(curG.uu.total, prevG.uu.total, '名', false)), fmtDiffSimple_(curG.uu.total, lyG.uu.total, '名', false)],
    ['固定医師の実人数 (休出)', fmtFixedDocs(curG), pCell(fmtFixedDocs(prevG)), fmtFixedDocs(lyG)],
    ['時間構成比 (5区分)', fmtCompactRatio5_(curG), pCell(fmtCompactRatio5_(prevG)), fmtCompactRatio5_(lyG)],
    ['総勤務時間 (固定/募集)', fmtHoursLine(curG), pCell(fmtHoursLine(prevG)), fmtHoursLine(lyG)],
    ['2診実働時間 / 2診単価', `${curG.twoDocHours}h (¥${(curG.avgWage2nd || 0).toLocaleString()})`, pCell(`${prevG.twoDocHours}h (¥${(prevG.avgWage2nd || 0).toLocaleString()})`), `${lyG.twoDocHours}h (¥${(lyG.avgWage2nd || 0).toLocaleString()})`],
    ['医師残業 / 新規採用数', `残${curG.overtimeHours}h (直${curG.hires.direct}/紹${curG.hires.agency}名)`, pCell(`残${prevG.overtimeHours}h (直${prevG.hires.direct}/紹${prevG.hires.agency}名)`), `残${lyG.overtimeHours}h (直${lyG.hires.direct}/紹${lyG.hires.agency}名)`]
  ];

  if (lv && lv.cur && lv.prev && lv.ly) {
    const fmtLv = x => `${ +Number(x.yukyuHours || 0).toFixed(1) }h (常${x.ftYukyuDays}・定${x.partYukyuDays}日/${x.partYukyuUu}名)`;
    threePeriodRows.push(['有給消化 (常勤/定非)', fmtLv(lv.cur), pCell(fmtLv(lv.prev)), fmtLv(lv.ly)]);
    if (lv.fyComp) {
      const fc = lv.fyComp;
      const sign = fc.diffYtdDays >= 0 ? '+' : '';
      threePeriodRows.push([
        ' └ 定非有給 (年度累計)',
        `累計:${fc.curYtd.partYukyuHours}h (${fc.curYtd.partYukyuDays}日/${fc.curYtd.partYukyuUu}名)`,
        `昨同期差: ${sign}${fc.diffYtdDays}日 (${sign}${fc.diffYtdUu}名)`,
        `昨同期:${fc.prevYtd.partYukyuHours}h (${fc.prevYtd.partYukyuDays}日)`
      ]);
    }
  }

  appendStyledDataTable_(
    body,
    ['シフト管理指標（小児科）', `当月 (${m.targetYm})`, `前月・同期比 (${m.prevYm})`, `昨年・昨年度 (${m.lyYm})`],
    threePeriodRows,
    { colWidths: [122, 130, 132, 132], aligns: ['L', 'L', 'L', 'L'], boldFirstCol: true, fontSize: 8, cellPadV: 2 }
  );

  // ==================== 2. エリア別比較 ====================
  appendSectionHeader_(
    body,
    `2. エリア別 時給・常勤率・稼働実績（${m.targetYm}）`,
    '1診基準時給の ( ) 内は昨年同月との単価差額 ｜ 拠点(差)の ( ) 内は開院日マスタに基づく昨年同月からの拠点増減数'
  );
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
  appendStyledDataTable_(
    body,
    ['エリア', '拠点(差)', '1診基準時給(昨差)', '全枠平均', '常勤率', '総時間', '募集時間', '2診時間(拠点)'],
    areaCompRows,
    { colWidths: [62, 52, 102, 60, 46, 58, 56, 80], aligns: ['L', 'L', 'L', 'L', 'L', 'L', 'L', 'L'], boldFirstCol: true, fontSize: 8, cellPadV: 2 }
  );

  // ==================== 3. 運営規模・1診充足・2診実績 ====================
  appendSectionHeader_(
    body,
    '3. 運営規模・1診充足・2診実績（前年比・翌月見込）',
    '開院日マスタに基づく昨年同月⇔本年当月の運営拠点数・1診必要時間の変化と充足率・COO依頼2診の比較'
  );
  const nextClinics = sc ? sc.next.clinicCount : curClinics;
  const nextReqH = (nf.pedReqHours || 0) > 0 ? nf.pedReqHours : (sc ? sc.next.req1stHours : 0);
  const lyCooStr = (lyf.cooReqHours || 0) > 0 ? `${lyf.cooRate}% (${Math.round(lyf.cooFilledHours)}/${Math.round(lyf.cooReqHours)}h)` : '記録なし';
  const curCooStr = (cf.cooReqHours || 0) > 0 ? `${cf.cooRate}% (${Math.round(cf.cooFilledHours)}/${Math.round(cf.cooReqHours)}h)` : '依頼0h';
  const nextCooStr = (nf.cooReqHours || 0) > 0 ? `${nf.cooRate}% (${Math.round(nf.cooFilledHours)}/${Math.round(nf.cooReqHours)}h)` : '依頼0h';

  const scaleAndFulfillRows = [
    [
      `昨年同月\n${m.lyYm}`, `${lyClinics}拠点`, `${lyScaleReqH.toLocaleString()}h`,
      lyf.pedRate !== null && lyf.pedRate !== undefined ? `${lyf.pedRate.toFixed(1)}%` : '-',
      `${lyf.pedGapHours || 0}h (${lyf.pedAbsClinicCount || 0}拠点)`, `${Math.round(lyf.filled2ndHours || 0)}h`, lyCooStr
    ],
    [
      `本年当月\n${m.targetYm}`, `${curClinics}拠点\n(${fmtSignedNum_(diffLyClinics, '拠点')})`, `${curScaleReqH.toLocaleString()}h\n(${fmtSignedNum_(diffLyReqH, 'h')})`,
      hasCfData ? `${cf.pedRate.toFixed(1)}%\n(${fmtSignedNum_(cfRateDiff, 'pt')})` : '未算出',
      hasCfData ? `${cf.pedGapHours || 0}h (${cf.pedAbsClinicCount || 0}拠点)\n(${fmtSignedNum_((cf.pedGapHours || 0) - (lyf.pedGapHours || 0), 'h')})` : '-',
      hasCfData ? `${Math.round(cf.filled2ndHours || 0)}h\n(${fmtSignedNum_(Math.round((cf.filled2ndHours || 0) - (lyf.filled2ndHours || 0)), 'h')})` : '-',
      curCooStr
    ],
    [
      `翌月見込\n${m.nextYm}`, `${nextClinics}拠点`, `${nextReqH.toLocaleString()}h`,
      nf.pedRate !== null && nf.pedRate !== undefined ? `${nf.pedRate.toFixed(1)}%` : '-',
      `${nf.pedGapHours || 0}h (${nf.pedAbsClinicCount || 0}拠点)`,
      `${Math.round(nf.filled2ndHours || 0)}h${nf.rate2nd !== null && nf.rate2nd !== undefined ? ` (${nf.rate2nd}%)` : ''}`, nextCooStr
    ]
  ];
  appendStyledDataTable_(
    body,
    ['対象月', '運営拠点', '1診必要時間', '1診充足率', '1診空き枠', '2診実働計', 'COO依頼2診'],
    scaleAndFulfillRows,
    { colWidths: [64, 58, 74, 66, 92, 76, 86], aligns: ['L', 'L', 'L', 'L', 'L', 'L', 'L'], rateCols: [3], gapCols: [4], boldFirstCol: true, fontSize: 8, cellPadV: 2.5 }
  );

  if (sc && sc.newlyOpenedSinceLy && sc.newlyOpenedSinceLy.length > 0) {
    const openedText = shortClinicText_(sc.newlyOpenedSinceLy.join('・'));
    const openNote = body.appendParagraph(`※開院日マスタ引用：前年同月(${m.lyYm})以降の新規開院 +${sc.newlyOpenedSinceLy.length}拠点［${openedText}］に伴い、月間1診必要時間が +${diffLyReqH.toLocaleString()}h (+${diffLyReqPct}%) 拡大。`);
    styleParagraphSafe_(openNote, { size: 7.5, color: '#334155', spaceBefore: 2, spaceAfter: 3 });
  }

  // ==================== 4. 曜日別トレンド ====================
  const dowList = m.dowBreakdown || [];
  if (dowList.length > 0 && hasCfData) {
    appendSectionHeader_(body, '4. 曜日別の小児科1診充足率・空き枠トレンド', '青実線＝小児科1診充足率(%) ／ 灰点線＝2診充足率(%) ／ 赤棒＝1診空き枠(h)');
    appendComboTrendChartImage_(
      body, ss,
      `${m.targetYm} 曜日別：小児科1診充足率(%) ＆ 1診空き枠(h)`,
      dowList.map(d => `${d.dow}曜`),
      dowList.map(d => d.pedRate !== null && d.pedRate !== undefined ? d.pedRate : 100),
      dowList.map(d => d.rate2nd !== null && d.rate2nd !== undefined ? d.rate2nd : 100),
      dowList.map(d => d.pedGapHours || 0),
      130,
      '2診目全体充足率(%)'
    );

    appendStyledDataTable_(
      body,
      ['指標 ＼ 曜日', ...dowList.map(d => `${d.dow}曜`)],
      [
        ['小児科1診 充足率', ...dowList.map(d => d.pedRate !== null && d.pedRate !== undefined ? `${d.pedRate.toFixed(1)}%` : '-')],
        ['小児科1診 必要時間', ...dowList.map(d => `${d.pedReqHours || 0}h`)],
        ['1診空き枠 (延べ日)', ...dowList.map(d => `${d.pedGapHours || 0}h/${d.absSlots || 0}日`)],
        ['2診目全体 充足率', ...dowList.map(d => d.rate2nd !== null && d.rate2nd !== undefined ? `${d.rate2nd}%` : '-')]
      ],
      { colWidths: [110, 58, 58, 58, 58, 58, 58, 58], aligns: ['L', 'L', 'L', 'L', 'L', 'L', 'L', 'L'], rateCols: [1, 2, 3, 4, 5, 6, 7], boldFirstCol: true, fontSize: 8, cellPadV: 2 }
    );
  }

  // ==================== 5. 重点対策拠点 ====================
  const ranking = m.clinicRanking || { worstList: [], fullFulfilledNote: '' };
  appendSectionHeader_(
    body,
    '5. 小児科1診空き枠 重点対策拠点（上位8拠点）',
    `${hasCfData ? (ranking.fullFulfilledNote || '') + ' ｜ ' : ''}月間空き枠の大きい上位拠点を発生時間帯の内訳とともに表示`
  );
  const rankRows = hasCfData
    ? (ranking.worstList || []).map(w => {
        const sLbl = String(w.slotLabel || '').trim();
        const sDet = String(w.slotDetail || '').trim();
        const timeDisp = sLbl.startsWith('終日') && sDet ? `${sLbl} (${sDet})` : (sDet || sLbl || '-');
        return [
          w.area || '-', shortClinicText_(w.clinic || '-'), `${w.gapHours || 0}h / 延べ${w.slots || 0}日`,
          timeDisp, (w.gapHours || 0) >= 20 ? '最優先対策' : ((w.gapHours || 0) >= 10 ? '要注視' : '軽微')
        ];
      })
    : [['データ未取込', `${m.targetYm} 確定シフト`, '-', 'BQパック同期後に自動反映されます', '要補完']];
  appendStyledDataTable_(body, ['エリア', '拠点名', '月間空き枠 / 日数', '発生時間帯内訳', '区分'], rankRows, { colWidths: [54, 148, 98, 138, 78], aligns: ['L', 'L', 'L', 'L', 'L'], gapCols: [2], boldFirstCol: true, fontSize: 8, cellPadV: 2.5 });

  // ==================== 6〜10. 応募・手当・取消・新顔・リテンション・AIレビュー ====================
  appendSectionHeader_(
    body,
    '6. スポット応募内訳・インセンティブ手当実績',
    `月間獲得計: +${a.totalHours || 0}h ／ ${a.totalCount || 0}件 ／ 実人数 ${a.totalUu || 0}名（直接応募率 ${directRatio}%）`
  );
  appendStyledDataTable_(
    body,
    ['経路・リードタイム', '件数 / 実人数 (構成比)', 'エリア', '件数 / 実人数 (構成比)'],
    buildSideBySideAppRows_(a),
    { colWidths: [132, 126, 132, 126], aligns: ['L', 'L', 'L', 'L'], boldFirstCol: false, fontSize: 8, cellPadV: 2.5 }
  );

  const spW = m.specialWage || { count: 0, hours: 0 };
  const alw = m.allowances || { spotReqCount: 0, moveCount: 0, ftReqCount: 0, sbuCount: 0 };
  const costAndAppRows = [
    ['特別時給 適用シフト', `${spW.count} 件`, `${spW.hours} h`],
    ['非常勤 依頼手当 ／ 移動手当', `依頼手当: ${alw.spotReqCount} 件 ／ 移動手当: ${alw.moveCount} 件`, '-'],
    ['常勤依頼手当 ／ SBU手当', `常勤依頼手当: ${alw.ftReqCount} 件 ／ SBU手当: ${alw.sbuCount} 件`, '-']
  ];
  appendStyledDataTable_(body, ['手当・特別時給項目', '適用件数・内訳', '対象時間計'], costAndAppRows, { colWidths: [156, 270, 90], aligns: ['L', 'L', 'L'], boldFirstCol: true, fontSize: 8, cellPadV: 2.5 });

  appendCancelDetailSection_(
    body,
    c,
    '7. 月間キャンセル・急遽欠勤分析',
    `月間喪失計: -${c.totalLostHours || 0}h (${c.totalCount || 0}件 / ${c.totalUu || 0}名)`
  );

  appendNewFaceSectionWithCumulative_(
    body,
    m.newFaces,
    '8. 今月の新顔医師（新規初勤務・お久しぶり｜同日集約）',
    `${m.targetYm} 該当なし`
  );

  appendSectionHeader_(body, '9. 医師リテンション・勤務頻度変動（離脱兆候・増減Top5）', '過去2ヶ月以上空白の定期稼働医と先月比±3日以上の変動医');
  const churnList = m.churnSigns || [];
  if (churnList.length > 0) {
    const churnRows = churnList.slice(0, 8).map(d => ['離脱の兆し', `${d.name} 先生`, d.lastDate, `直近実績:${d.activeDays}日 / 主拠点:${shortClinicText_(d.clinics)}`]);
    appendStyledDataTable_(body, ['区分', '医師名', '最終勤務日', '過去6ヶ月実績・主拠点'], churnRows, { colWidths: [86, 114, 96, 220], aligns: ['L', 'L', 'L', 'L'], boldFirstCol: true, fontSize: 8, cellPadV: 2.5 });
  }

  const fc = m.freqChanges || { increased: [], decreased: [] };
  const freqRows = [
    ...(fc.increased || []).map(f => ['増加 Top', `${f.name} 先生`, `${f.cur} 日`, `先月 ${f.prev}日 (+${f.diff}日)`, `前年同月 ${f.ly}日`]),
    ...(fc.decreased || []).map(f => ['減少 Top', `${f.name} 先生`, `${f.cur} 日`, `先月 ${f.prev}日 (${f.diff}日)`, `前年同月 ${f.ly}日`])
  ];
  if (freqRows.length === 0 && fc.skippedNote) {
    freqRows.push(['前月データ未補完', '-', '-', fc.skippedNote, '-']);
  }
  appendStyledDataTable_(body, ['変動区分', '医師名', '当月日数', '先月比較', '前年同月実績'], freqRows, { colWidths: [92, 116, 72, 144, 92], aligns: ['L', 'L', 'L', 'L', 'L'], boldFirstCol: true, fontSize: 8, cellPadV: 2.5 });

  appendUnifiedAiReviewSection_(body, '10. AI アナリスト月次レビュー（総括・次月への示唆）', aiCommentary);
  removeInitialEmptyParagraph_(body);
}