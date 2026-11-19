/**
 * ============================================================================
 * 04_3B_月次レイアウト描画.gs
 * - セクション1マトリクスに『有給消化日数（常勤／定期非常勤）』および『定期非常勤の有給 年度累計比較（今年度 vs 昨年度）』を追加
 * ============================================================================
 */

function renderStylishMonthlyDoc_(doc, ss, m, aiCommentary) {
  const body = initReportPageStyle_(doc);
  const cf = m.currentFulfillment || {};
  const nf = m.nextFulfillment || {};
  const a = m.appSummary || { totalCount: 0, totalUu: 0, totalHours: 0, directCount: 0 };
  const c = m.cancelSummary || { totalCount: 0, totalLostHours: 0 };
  const ops = m.shiftOpsComparison || { current: {}, prev: {}, lastYear: {} };
  const lv = m.leaveStats || null;

  const curG = getSafeAreaOps_(ops.current, 'グループ全体');
  const prevG = getSafeAreaOps_(ops.prev, 'グループ全体');
  const lyG = getSafeAreaOps_(ops.lastYear, 'グループ全体');

  const netHours = +((Number(a.totalHours) || 0) - (Number(c.totalLostHours) || 0)).toFixed(1);
  const directRatio = a.totalCount > 0 ? Math.round((a.directCount / a.totalCount) * 100) : 0;
  const wageDiffPrev = prevG.avgWage > 0 ? Math.round(curG.avgWage - prevG.avgWage) : 0;
  const wageDiffLy = lyG.avgWage > 0 ? Math.round(curG.avgWage - lyG.avgWage) : 0;

  // ==================== 【Page 1：KPI・3期間比較・エリア別構造】 ====================
  appendExecutiveBanner_(
    body,
    `CAPS CLINIC ｜ SHIFT MANAGEMENT MONTHLY REPORT [${m.targetYm}]`,
    `シフト管理レポート：月次 ${m.targetYm}`,
    `期間: ${m.periodStr} ｜ 比較: 当月(${m.targetYm}) / 前月(${m.prevYm}) / 昨年(${m.lyYm}) ｜ 作成: ${(m.generatedAt || '').slice(5)}`
  );

  const cfRateDiff = (cf.pedRate !== null && cf.pedRate !== undefined && cf.lyPedRate !== null && cf.lyPedRate !== undefined)
    ? +(cf.pedRate - cf.lyPedRate).toFixed(1) : null;
  const cfGapDiff = (cf.lyPedGapHours !== null && cf.lyPedGapHours !== undefined)
    ? +((cf.pedGapHours || 0) - cf.lyPedGapHours).toFixed(1) : null;

  appendSectionHeader_(body, '月次エグゼクティブ KPI サマリー（小児科1診・常勤込基準時給・需給収支）', '時給は常勤給与込・2診および外れ値(±1.5σ)の影響を補正した1診基準単価を表示');
  appendKpiCardRow_(body, [
    {
      title: `当月(${m.targetYm}) 小児科1診`,
      value: cf.pedRate !== null && cf.pedRate !== undefined ? `${cf.pedRate.toFixed(1)}%` : '100%',
      lines: [
        cf.lyPedRate !== null && cf.lyPedRate !== undefined ? `昨年: ${cf.lyPedRate.toFixed(1)}% (${fmtSignedNum_(cfRateDiff, 'pt')})` : '-',
        `翌月見込: ${nf.pedRate !== null && nf.pedRate !== undefined ? nf.pedRate.toFixed(1) + '%' : '-'}`
      ],
      tone: getToneByRate_(cf.pedRate)
    },
    {
      title: '当月 1診目未充足',
      value: `${cf.pedGapHours || 0}h`,
      lines: [
        cfGapDiff !== null ? `昨年同月: ${cf.lyPedGapHours}h (${fmtSignedNum_(cfGapDiff, 'h')})` : `${cf.pedAbsClinicCount || 0}拠点`,
        `1診必要計: ${(cf.pedReqHours || 0).toLocaleString()}h`
      ],
      tone: (cf.pedGapHours || 0) === 0 ? 'ok' : ((cf.pedRate || 0) >= 95 ? 'warn' : 'ng')
    },
    {
      title: '基準時給(常勤込・1診補正)',
      value: `¥${(curG.avgWage || 0).toLocaleString()}`,
      lines: [
        `前月:${wageDiffPrev >= 0 ? '+' : ''}¥${wageDiffPrev.toLocaleString()} / 昨年:${wageDiffLy >= 0 ? '+' : ''}¥${wageDiffLy.toLocaleString()}`,
        `総合グロス: ¥${(curG.avgWageGross || 0).toLocaleString()}`
      ],
      tone: 'info'
    },
    {
      title: 'スポット応募・純増減',
      value: `${netHours >= 0 ? '+' : ''}${netHours}h`,
      lines: [
        `応募: ${a.totalCount || 0}件 / ${a.totalUu || 0}名`,
        `取消: ${c.totalCount || 0}件 (-${c.totalLostHours || 0}h)`
      ],
      tone: netHours >= 0 ? 'ok' : 'ng'
    }
  ]);

  appendSectionHeader_(body, '1. 小児科シフト管理マトリクス（当月 / 前月比 / 昨年同月比）', '基準時給（常勤込・1診偏差補正）・稼働構成・2診・残業・有給消化（常勤 vs 定期非常勤の年度比較）');
  const fmtRatioLine = g => `常:${g.ratioPct.reg}% / 定:${g.ratioPct.part}% / 直:${g.ratioPct.dir}% / 紹:${g.ratioPct.agc}% / 休:${g.ratioPct.hol}%`;
  const fmtSubW = g => `常:¥${(g.avgWageFtOnly || 0).toLocaleString()} / 非:¥${(g.avgWagePartOnly || 0).toLocaleString()}`;
  const curKanto = getSafeAreaOps_(ops.current, '関東'), prevKanto = getSafeAreaOps_(ops.prev, '関東'), lyKanto = getSafeAreaOps_(ops.lastYear, '関東');
  const curKansai = getSafeAreaOps_(ops.current, '関西'), prevKansai = getSafeAreaOps_(ops.prev, '関西'), lyKansai = getSafeAreaOps_(ops.lastYear, '関西');

  const threePeriodRows = [
    ['基準平均時給（常勤込・1診偏差補正）', `¥${(curG.avgWage || 0).toLocaleString()} (σ¥${(curG.wageStdDev || 0).toLocaleString()})`, fmtDiffSimple_(curG.avgWage, prevG.avgWage, '', true), fmtDiffSimple_(curG.avgWage, lyG.avgWage, '', true)],
    ['総合平均時給（常勤込・2診含グロス）', `¥${(curG.avgWageGross || 0).toLocaleString()}`, fmtDiffSimple_(curG.avgWageGross, prevG.avgWageGross, '', true), fmtDiffSimple_(curG.avgWageGross, lyG.avgWageGross, '', true)],
    [' ├ 関東 / 関西 1診補正時給', `関¥${(curKanto.avgWage || 0).toLocaleString()} / 西¥${(curKansai.avgWage || 0).toLocaleString()}`, `関¥${(prevKanto.avgWage || 0).toLocaleString()} / 西¥${(prevKansai.avgWage || 0).toLocaleString()}`, `関¥${(lyKanto.avgWage || 0).toLocaleString()} / 西¥${(lyKansai.avgWage || 0).toLocaleString()}`],
    [' └ 単価内訳（常勤 / 非常勤のみ）', fmtSubW(curG), fmtSubW(prevG), fmtSubW(lyG)],
    ['稼働人員（全医師UU / 常勤除くUU）', `${curG.uu.total}人 (${curG.uu.nonReg}人)`, fmtDiffSimple_(curG.uu.total, prevG.uu.total, '人', false), fmtDiffSimple_(curG.uu.total, lyG.uu.total, '人', false)],
    ['所定休出UU / 在籍稼働', `休出:${curG.uu.hol}人 (常:${curG.enrolled.reg}/定:${curG.enrolled.part})`, `休出:${prevG.uu.hol}人 (常:${prevG.enrolled.reg}/定:${prevG.enrolled.part})`, `休出:${lyG.uu.hol}人 (常:${lyG.enrolled.reg}/定:${lyG.enrolled.part})`],
    ['時間構成比（5区分）', fmtRatioLine(curG), fmtRatioLine(prevG), fmtRatioLine(lyG)],
    ['総勤務時間（固定 / 募集総数）', `${curG.hours.total}h (固${curG.hours.fixed}/募${curG.hours.recruit})`, `${prevG.hours.total}h (固${prevG.hours.fixed}/募${prevG.hours.recruit})`, `${lyG.hours.total}h (固${lyG.hours.fixed}/募${lyG.hours.recruit})`],
    ['2診時間数 ／ 2診単価', `${curG.twoDocHours}h (¥${(curG.avgWage2nd || 0).toLocaleString()})`, `${prevG.twoDocHours}h (¥${(prevG.avgWage2nd || 0).toLocaleString()})`, `${lyG.twoDocHours}h (¥${(lyG.avgWage2nd || 0).toLocaleString()})`],
    ['医師残業時間 ／ 営業拠点数', `${curG.overtimeHours}h (${curG.baseCount}拠点)`, `${prevG.overtimeHours}h (${prevG.baseCount}拠点)`, `${lyG.overtimeHours}h (${lyG.baseCount}拠点)`],
    ['新規採用人数（直接 / 紹介）', `直:${curG.hires.direct}人 / 紹:${curG.hires.agency}人`, `直:${prevG.hires.direct}人 / 紹:${prevG.hires.agency}人`, `直:${lyG.hires.direct}人 / 紹:${lyG.hires.agency}人`]
  ];

  // ★月間および昨年度⇔今年度の「定期非常勤の有給消化」比較行を追加
  if (lv && lv.cur && lv.prev && lv.ly) {
    const fmtLv = x => `計${x.yukyuDays}日 (常${x.ftYukyuDays} / 定非${x.partYukyuDays}日[${x.partYukyuUu}名])`;
    threePeriodRows.push(['有給消化日数（常勤 / 定期非常勤）', fmtLv(lv.cur), fmtLv(lv.prev), fmtLv(lv.ly)]);
    if (lv.fyComp) {
      const fc = lv.fyComp;
      const sign = fc.diffYtdDays >= 0 ? '+' : '';
      threePeriodRows.push([
        ' └ 定期非常勤の有給（年度累計比較）',
        `今年度累計: ${fc.curYtd.partYukyuDays}日 (${fc.curYtd.partYukyuUu}名 / 月${fc.curMonthlyAvgDays}日)`,
        `昨年度同期比: ${sign}${fc.diffYtdDays}日 (${sign}${fc.diffYtdUu}名)`,
        `昨年度同期:${fc.prevYtd.partYukyuDays}日 / 通期:${fc.prevFull.partYukyuDays}日(${fc.prevFull.partYukyuUu}名)`
      ]);
    }
  }

  appendStyledDataTable_(
    body,
    ['シフト管理指標（小児科）', `当月 (${m.targetYm})`, `前月・同期比 (${m.prevYm})`, `昨年・昨年度 (${m.lyYm})`],
    threePeriodRows,
    { colWidths: [148, 124, 122, 122], aligns: ['L', 'R', 'R', 'R'], boldFirstCol: true, fontSize: 8, cellPadV: 2 }
  );

  appendSectionHeader_(body, `2. エリア別 1診補正時給・グロス時給・常勤率比較（${m.targetYm}）`, '東京→神奈川→千葉→茨城→埼玉→関西順（1診補正時給のカッコ内は昨年同月差）');
  const areaOrder = ['グループ全体', '関東', '東京', '神奈川', '千葉', '茨城', '埼玉', '関西'];
  const areaCompRows = areaOrder.map(ar => {
    const d = getSafeAreaOps_(ops.current, ar), lyD = getSafeAreaOps_(ops.lastYear, ar);
    return [
      ar, `${d.baseCount}`, fmtWageWithYoY_(d.avgWage, lyD.avgWage),
      d.avgWageGross ? `¥${d.avgWageGross.toLocaleString()}` : '-',
      `${d.ratioPct.reg}%`, `${d.hours.total}h`, `${d.hours.recruit}h`, `${d.twoDocHours}h(${d.twoDocBaseCount})`
    ];
  });
  appendStyledDataTable_(
    body,
    ['エリア', '拠点', '1診補正時給 (昨年差)', '総合グロス', '常勤率', '総時間', '募集時間', '2診時間(拠点)'],
    areaCompRows,
    { colWidths: [66, 28, 118, 60, 44, 54, 54, 92], aligns: ['L', 'C', 'R', 'R', 'R', 'R', 'R', 'R'], boldFirstCol: true, fontSize: 8, cellPadV: 2 }
  );

  // ==================== 改ページ（Page 2：充足・曜日別・重点対策拠点） ====================
  appendCleanPageBreak_(body);

  appendSectionHeader_(body, '3. 当月確定 vs 翌月見込み（小児科1診・1診目未充足・2診・COO依頼｜昨年比付）', '当月の下段には昨年同月実績を併記');
  appendStyledDataTable_(
    body,
    ['対象月', '1診必要計', '1診充足率', '1診目未充足', '2診実働計', 'COO依頼2診'],
    [cf, nf].map(x => {
      const hasLy = x.lyPedRate !== null && x.lyPedRate !== undefined;
      const stS = (x.startStr || '').slice(5), edS = (x.endStr || '').slice(5);
      return [
        `${x.label || '-'}\n${stS}~${edS}`,
        `${(x.pedReqHours || 0).toLocaleString()}h\n${hasLy && x.lyPedReqHours ? `昨${x.lyPedReqHours.toLocaleString()}h` : '-'}`,
        x.pedRate !== null && x.pedRate !== undefined ? `${x.pedRate.toFixed(1)}%\n${hasLy ? `昨${x.lyPedRate.toFixed(1)}%` : '-'}` : '-',
        `${x.pedGapHours || 0}h (${x.pedAbsClinicCount || 0}拠点)\n${hasLy ? `昨${x.lyPedGapHours}h` : `延べ${x.pedAbsSlotCount || 0}日`}`,
        `${x.filled2ndHours || 0}h${x.rate2nd !== null && x.rate2nd !== undefined ? ` (${x.rate2nd}%)` : ''}\n${hasLy ? `昨${x.lyFilled2ndHours || 0}h` : '-'}`,
        (x.cooReqHours || 0) > 0
          ? `${x.cooRate}% (${x.cooFilledHours}/${x.cooReqHours}h)\n${hasLy && x.lyCooReqHours > 0 ? `昨${x.lyCooRate}% (${x.lyCooFilledHours}/${x.lyCooReqHours}h)` : ''}`.trim()
          : '依頼0h'
      ];
    }),
    { colWidths: [76, 80, 80, 94, 90, 96], aligns: ['C', 'R', 'C', 'C', 'C', 'C'], rateCols: [2], gapCols: [3], boldFirstCol: true, fontSize: 8 }
  );

  const dowList = m.dowBreakdown || [];
  if (dowList.length > 0) {
    appendSectionHeader_(body, '4. 曜日別の小児科1診充足率・1診目未充足トレンド', '青実線＝小児科1診充足率(%) ／ 灰点線＝2診充足率(%) ／ 赤棒＝1診目未充足(h)');
    appendComboTrendChartImage_(
      body, ss,
      `${m.targetYm} 曜日別：小児科1診充足率(%) ＆ 1診目未充足(h)`,
      dowList.map(d => `${d.dow}曜`),
      dowList.map(d => d.pedRate !== null && d.pedRate !== undefined ? d.pedRate : 100),
      dowList.map(d => d.rate2nd !== null && d.rate2nd !== undefined ? d.rate2nd : 100),
      dowList.map(d => d.pedGapHours || 0),
      134,
      '2診目全体充足率(%)'
    );

    appendStyledDataTable_(
      body,
      ['指標 ＼ 曜日', ...dowList.map(d => `${d.dow}曜`)],
      [
        ['小児科1診 充足率', ...dowList.map(d => d.pedRate !== null && d.pedRate !== undefined ? `${d.pedRate.toFixed(1)}%` : '-')],
        ['小児科1診 必要時間', ...dowList.map(d => `${d.pedReqHours || 0}h`)],
        ['1診目未充足 (延べ日)', ...dowList.map(d => `${d.pedGapHours || 0}h / ${d.absSlots || 0}日`)],
        ['2診目全体 充足率', ...dowList.map(d => d.rate2nd !== null && d.rate2nd !== undefined ? `${d.rate2nd}%` : '-')]
      ],
      { colWidths: [110, 58, 58, 58, 58, 58, 58, 58], aligns: ['L', 'C', 'C', 'C', 'C', 'C', 'C', 'C'], rateCols: [1, 2, 3, 4, 5, 6, 7], boldFirstCol: true, fontSize: 8 }
    );
  }

  const ranking = m.clinicRanking || { worstList: [], fullFulfilledNote: '' };
  appendSectionHeader_(body, `5. 小児科1診目未充足 重点対策拠点（${ranking.fullFulfilledNote || '集計'}）`, '上位8拠点をエリア順で表示（主な発生時間帯と内訳を併記）');
  const rankRows = (ranking.worstList || []).map(w => [
    w.area || '-', w.clinic || '-', `${w.gapHours || 0}h / 延べ${w.slots || 0}日`,
    w.slotLabel ? `${w.slotLabel}\n${w.slotDetail || ''}`.trim() : '-',
    (w.gapHours || 0) >= 20 ? '最優先対策' : ((w.gapHours || 0) >= 10 ? '要注視' : '軽微')
  ]);
  appendStyledDataTable_(body, ['エリア', '拠点名', '月間未充足 / 日数', '主な発生時間帯', '区分'], rankRows, { colWidths: [54, 152, 96, 134, 80], aligns: ['C', 'L', 'R', 'C', 'C'], gapCols: [2], boldFirstCol: true, fontSize: 8, cellPadV: 3 });

  // ==================== 改ページ（Page 3〜：連続配置） ====================
  appendCleanPageBreak_(body);

  appendSectionHeader_(body, `6. スポット応募内訳（計 ${a.totalCount || 0}件 / 実人数 ${a.totalUu || 0}名 / +${a.totalHours || 0}h ｜ 直接 ${directRatio}%）＆ 手当`, '件数・ユニーク医師数（実人数）・インセンティブ実績');
  appendStyledDataTable_(
    body,
    ['経路・リードタイム', '件数 / 実人数 (構成比)', 'エリア', '件数 / 実人数 (構成比)'],
    buildSideBySideAppRows_(a),
    { colWidths: [132, 126, 132, 126], aligns: ['L', 'R', 'L', 'R'], boldFirstCol: false, fontSize: 8, cellPadV: 3 }
  );

  const spW = m.specialWage || { count: 0, hours: 0 };
  const alw = m.allowances || { spotReqCount: 0, moveCount: 0, ftReqCount: 0, sbuCount: 0 };
  const costAndAppRows = [
    ['特別時給 適用シフト', `${spW.count} 件`, `${spW.hours} h`],
    ['非常勤 依頼手当 ／ 移動手当', `依頼手当: ${alw.spotReqCount} 件 ／ 移動手当: ${alw.moveCount} 件`, '-'],
    ['常勤依頼手当 ／ SBU手当', `常勤依頼手当: ${alw.ftReqCount} 件 ／ SBU手当: ${alw.sbuCount} 件`, '-']
  ];
  appendStyledDataTable_(body, ['手当・特別時給項目', '適用件数・内訳', '対象時間計'], costAndAppRows, { colWidths: [156, 270, 90], aligns: ['L', 'L', 'R'], boldFirstCol: true, fontSize: 8, cellPadV: 3 });

  appendCancelDetailSection_(body, c, `7. 月間キャンセル・欠勤分析（計 ${c.totalCount || 0}件 / -${c.totalLostHours || 0}h）`);

  appendNewFaceSectionWithCumulative_(
    body,
    m.newFaces,
    `8. 今月（${m.targetYm}）の新顔医師（新規初勤務・お久しぶり）`,
    `${m.targetYm} 該当なし`
  );

  appendSectionHeader_(body, '9. 医師リテンション・勤務頻度変動（離脱の兆し・頻度増減Top5）', '過去2ヶ月以上空白の定期稼働医と先月比±3日以上の変動医');
  const churnList = m.churnSigns || [];
  if (churnList.length > 0) {
    const churnRows = churnList.slice(0, 8).map(d => ['離脱の兆し', `${d.name} 先生`, d.lastDate, `直近実績:${d.activeDays}日 / 主拠点:${d.clinics}`]);
    appendStyledDataTable_(body, ['区分', '医師名', '最終勤務日', '過去6ヶ月実績・主拠点'], churnRows, { colWidths: [86, 114, 96, 220], aligns: ['C', 'L', 'C', 'L'], boldFirstCol: true, fontSize: 8, cellPadV: 3 });
  }

  const fc = m.freqChanges || { increased: [], decreased: [] };
  const freqRows = [
    ...(fc.increased || []).map(f => ['増加 Top', `${f.name} 先生`, `${f.cur} 日`, `先月 ${f.prev}日 (+${f.diff}日)`, `前年同月 ${f.ly}日`]),
    ...(fc.decreased || []).map(f => ['減少 Top', `${f.name} 先生`, `${f.cur} 日`, `先月 ${f.prev}日 (${f.diff}日)`, `前年同月 ${f.ly}日`])
  ];
  appendStyledDataTable_(body, ['変動区分', '医師名', '当月日数', '先月比較', '前年同月実績'], freqRows, { colWidths: [86, 126, 90, 118, 96], aligns: ['C', 'L', 'R', 'C', 'C'], boldFirstCol: true, fontSize: 8, cellPadV: 3 });

  appendUnifiedAiReviewSection_(body, '10. AI アナリスト月次レビュー（総括・次月への示唆）', aiCommentary);
  removeInitialEmptyParagraph_(body);
}