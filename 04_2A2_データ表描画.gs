/**
 * ============================================================================
 * 04_2A2_データ表描画.gs
 * - パステルヒートマップ（充足率・未充足時間）・ゼブラ配色・複数行セル装飾付きデータ表描画
 * ============================================================================
 */

function appendStyledDataTable_(body, headers, rows, opts, flowOpt) {
  const theme = getReportTheme_();
  const safeRows = rows.length > 0 ? rows : [headers.map((_, i) => i === 0 ? '該当データなし' : '-')];
  const matrix = [headers, ...safeRows].map(r => r.map(c => String(c === undefined || c === null ? '' : c)));

  const tbl = body.appendTable(matrix);
  tbl.setBorderColor(theme.BORDER_LIGHT);
  tbl.setBorderWidth(0.5);

  if (opts.colWidths) opts.colWidths.forEach((w, idx) => tbl.setColumnWidth(idx, w));

  const alignMap = {
    L: DocumentApp.HorizontalAlignment.LEFT,
    C: DocumentApp.HorizontalAlignment.CENTER,
    R: DocumentApp.HorizontalAlignment.RIGHT
  };
  const padV = opts.cellPadV !== undefined ? opts.cellPadV : 2.5;
  const padH = opts.cellPadH !== undefined ? opts.cellPadH : 4;
  const baseFontSize = Math.floor(opts.fontSize || 8);

  for (let r = 0; r < matrix.length; r++) {
    const rowObj = tbl.getRow(r);
    const isHeader = (r === 0);
    for (let c = 0; c < headers.length; c++) {
      const cell = rowObj.getCell(c);
      cell.setPaddingTop(isHeader ? 4 : padV);
      cell.setPaddingBottom(isHeader ? 4 : padV);
      cell.setPaddingLeft(padH);
      cell.setPaddingRight(padH);
      cell.setVerticalAlignment(DocumentApp.VerticalAlignment.CENTER);

      let bg = isHeader ? theme.NAVY_SUB : (r % 2 === 0 ? theme.ZEBRA_BG : '#FFFFFF');
      let fg = isHeader ? '#FFFFFF' : theme.TEXT_MAIN;
      let isBold = isHeader || (c === 0 && opts.boldFirstCol);

      if (!isHeader && opts.rateCols && opts.rateCols.includes(c)) {
        const numMatch = matrix[r][c].match(/(\d+(?:\.\d+)?)%/);
        if (numMatch) {
          const val = Number(numMatch[1]);
          isBold = true;
          if (val >= 99.95) { bg = theme.OK_BG; fg = theme.OK_TEXT; }
          else if (val >= 95.0) { bg = theme.WARN_BG; fg = theme.WARN_TEXT; }
          else { bg = theme.NG_BG; fg = theme.NG_TEXT; }
        }
      }

      if (!isHeader && opts.gapCols && opts.gapCols.includes(c)) {
        const gMatch = matrix[r][c].match(/^(\d+(?:\.\d+)?)h/);
        if (gMatch) {
          const hVal = Number(gMatch[1]);
          if (hVal >= 10.0) { bg = theme.NG_BG; fg = theme.NG_TEXT; isBold = true; }
          else if (hVal >= 5.0) { bg = theme.WARN_BG; fg = theme.WARN_TEXT; }
          else if (hVal > 0) { bg = theme.ACCENT_LIGHT; fg = '#1E40AF'; isBold = false; }
        } else if (matrix[r][c] === '-') {
          fg = '#94A3B8';
        }
      }

      cell.setBackgroundColor(bg);
      const alKey = isHeader ? 'L' : ((opts.aligns && opts.aligns[c]) || 'L');
      const isAreaBulletCell = (!isHeader && opts.areaBulletCols && opts.areaBulletCols.includes(c));
      const isMultiLineMain = (!isHeader && opts.multiLineCols && opts.multiLineCols.includes(c));
      const isPatternCell = (!isHeader && opts.patternCols && opts.patternCols.includes(c));

      const numChildren = cell.getNumChildren();
      for (let ch = 0; ch < numChildren; ch++) {
        const child = cell.getChild(ch);
        if (child.getType() === DocumentApp.ElementType.PARAGRAPH) {
          const p = child.asParagraph();
          const lineText = p.getText();
          const isSubLine = (!isHeader && ch > 0 && !isAreaBulletCell && !isMultiLineMain);

          let lineColor = isSubLine ? theme.TEXT_MUTED : fg;
          let lineBold = isSubLine ? false : isBold;

          if (isPatternCell && ch === 0) {
            lineBold = true;
            if (lineText.startsWith('常在')) lineColor = theme.NG_TEXT;
            else if (lineText.startsWith('特定')) lineColor = theme.WARN_TEXT;
          }

          styleParagraphSafe_(p, {
            size: isHeader ? Math.min(8, baseFontSize) : (isSubLine ? 7 : baseFontSize),
            bold: lineBold, color: lineColor, align: alignMap[alKey],
            lineSpacing: (isAreaBulletCell || isMultiLineMain) ? 1.15 : 1.08,
            spaceAfter: ((isAreaBulletCell || isMultiLineMain) && ch < numChildren - 1) ? 1.5 : 0
          });

          if (isAreaBulletCell && lineText.length > 0) {
            const colonIdx = lineText.indexOf('：');
            if (colonIdx > 0 && colonIdx < lineText.length) {
              const t = p.editAsText();
              t.setBold(0, colonIdx, true);
              t.setForegroundColor(0, colonIdx, '#1E3A8A');
            }
          }
        }
      }
    }
  }
  if (flowOpt) flowOpt.add(estimateTableHeightPt_(headers, safeRows, opts));
}