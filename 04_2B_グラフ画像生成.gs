/**
 * ============================================================================
 * 04_2B_グラフ画像生成.gs
 * - 折れ線（今年 vs 前年同週の充足率%）＋ 棒グラフ（今年 vs 前年同週の1診目未充足時間h）の4系列比較に対応
 * ============================================================================
 */

function appendComboTrendChartImage_(body, ss, chartTitle, labels, primaryRates, secondaryRates, gapHoursList, customHeightPt, secondaryLabel, secondaryGapHoursList) {
  const validRates = [...primaryRates, ...secondaryRates].filter(v => v !== null && v !== undefined && !isNaN(v));
  const minRate = validRates.length > 0 ? Math.min(...validRates) : 90;
  const yMin = Math.max(0, Math.min(90, Math.floor((minRate - 3) / 5) * 5));

  const allGaps = [...gapHoursList, ...(secondaryGapHoursList || [])].map(v => Number(v) || 0);
  const maxGap = Math.max(...allGaps, 20);
  const yRightMax = Math.ceil((maxGap * 1.35) / 10) * 10;
  const docImgHeight = customHeightPt || 138;
  const apiHeight = Math.round(docImgHeight * 1.55);
  const line2Name = secondaryLabel || '前年同週 1診充足率(%)';

  let imgBlob = null;

  try {
    const datasets = [
      {
        type: 'line', label: '今年 小児科1診(%)', data: primaryRates,
        borderColor: '#2563EB', backgroundColor: '#2563EB', borderWidth: 3, pointRadius: 4, tension: 0.25,
        yAxisID: 'yRate', order: 1,
        datalabels: { display: true, align: 'top', anchor: 'end', color: '#1D4ED8', font: { size: 10, weight: 'bold' } }
      },
      {
        type: 'line', label: line2Name, data: secondaryRates,
        borderColor: '#64748B', backgroundColor: '#64748B', borderWidth: 2, borderDash: [5, 3], pointRadius: 3.5, tension: 0.25,
        yAxisID: 'yRate', order: 2,
        datalabels: { display: false }
      },
      {
        type: 'bar', label: '今年 1診未充足(h)', data: gapHoursList,
        backgroundColor: 'rgba(244, 63, 94, 0.25)', borderColor: 'rgba(225, 29, 72, 0.70)', borderWidth: 1,
        barPercentage: secondaryGapHoursList ? 0.75 : 0.42, categoryPercentage: 0.62,
        yAxisID: 'yGap', order: 3,
        datalabels: { display: true, align: 'end', anchor: 'end', color: '#BE123C', font: { size: 9, weight: 'bold' } }
      }
    ];

    if (Array.isArray(secondaryGapHoursList)) {
      datasets.push({
        type: 'bar', label: '前年同週 1診未充足(h)', data: secondaryGapHoursList,
        backgroundColor: 'rgba(148, 163, 184, 0.28)', borderColor: 'rgba(100, 116, 139, 0.55)', borderWidth: 1,
        barPercentage: 0.75, categoryPercentage: 0.62,
        yAxisID: 'yGap', order: 4,
        datalabels: { display: false }
      });
    }

    const chartConfig = {
      type: 'bar',
      data: { labels, datasets },
      options: {
        layout: { padding: { top: 8, right: 8, left: 4, bottom: 2 } },
        plugins: {
          title: { display: true, text: chartTitle, color: '#0F172A', font: { size: 13, weight: 'bold' } },
          legend: { position: 'top', labels: { boxWidth: 12, color: '#1E293B', font: { size: 10 } } },
          datalabels: { clamp: true }
        },
        scales: {
          x: { grid: { display: false }, ticks: { color: '#1E293B', font: { size: 10, weight: 'bold' } } },
          yRate: {
            type: 'linear', position: 'left', min: yMin, max: 101,
            title: { display: true, text: '充足率 (%)', color: '#1D4ED8', font: { size: 10, weight: 'bold' } },
            grid: { color: '#E2E8F0' }, ticks: { color: '#334155', font: { size: 10 } }
          },
          yGap: {
            type: 'linear', position: 'right', min: 0, max: yRightMax,
            title: { display: true, text: '1診目未充足 (h)', color: '#BE123C', font: { size: 10, weight: 'bold' } },
            grid: { drawOnChartArea: false }, ticks: { color: '#BE123C', font: { size: 10 } }
          }
        }
      }
    };

    const res = UrlFetchApp.fetch('https://quickchart.io/chart', {
      method: 'post', contentType: 'application/json', muteHttpExceptions: true,
      payload: JSON.stringify({ version: '3', width: 780, height: apiHeight, devicePixelRatio: 2, backgroundColor: '#F8FAFC', chart: chartConfig })
    });
    if (res.getResponseCode() === 200) imgBlob = res.getBlob();
  } catch (e) {}

  if (!imgBlob && ss) {
    let sh = ss.getSheetByName('_グラフ描画用');
    try {
      if (!sh) sh = ss.insertSheet('_グラフ描画用');
      sh.showSheet();
      sh.clear();
      sh.getCharts().forEach(ch => sh.removeChart(ch));

      const matrix = [['区分', '今年 小児科1診(%)', line2Name]];
      labels.forEach((lb, i) => matrix.push([lb, Number(primaryRates[i] || 100), Number(secondaryRates[i] || 100)]));
      const range = sh.getRange(1, 1, matrix.length, 3);
      range.setValues(matrix);
      SpreadsheetApp.flush();

      const chart = sh.newChart()
        .setChartType(Charts.ChartType.LINE)
        .addRange(range).setNumHeaders(1).setPosition(1, 1, 0, 0)
        .setOption('useFirstColumnAsDomain', true).setOption('title', chartTitle)
        .setOption('colors', ['#2563EB', '#64748B']).setOption('lineWidth', 3).setOption('pointSize', 6)
        .setOption('legend', { position: 'top' }).setOption('vAxis', { minValue: yMin, maxValue: 100 })
        .setOption('width', 760).setOption('height', 215).build();

      sh.insertChart(chart);
      SpreadsheetApp.flush();
      const inserted = sh.getCharts()[0];
      if (inserted) { imgBlob = inserted.getAs('image/png'); sh.removeChart(inserted); }
    } catch (e) {} finally {
      if (sh) { try { sh.hideSheet(); } catch (e) {} }
    }
  }

  if (imgBlob) {
    const imgPara = body.appendParagraph('');
    imgPara.setAlignment(DocumentApp.HorizontalAlignment.CENTER);
    imgPara.setLineSpacing(1.0);
    imgPara.setSpacingBefore(2);
    imgPara.setSpacingAfter(4);
    const img = imgPara.appendInlineImage(imgBlob);
    img.setWidth(516);
    img.setHeight(docImgHeight);
  }
}