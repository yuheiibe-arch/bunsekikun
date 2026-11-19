/**
 * ============================================================================
 * 04_2A_デザイン部品_表描画.gs
 * - 視認性の高いパステル3段階ヒートマップ配色（エメラルド・アンバー・ソフトローズ・ブルー）復活
 * - 空白ページ発生を完全に防ぐクリーン改ページ＆コンパクト余白制御
 * ============================================================================
 */

function getReportTheme_() {
  return {
    FONT: 'Noto Sans JP',
    PAGE_WIDTH_PT: 516,
    NAVY_DARK: '#0F172A',
    NAVY_SUB: '#1E293B',
    ACCENT_BLUE: '#2563EB',
    ACCENT_LIGHT: '#EFF6FF',
    INDIGO_BG: '#EEF2FF',
    INDIGO_BORDER: '#C7D2FE',
    INDIGO_TEXT: '#3730A3',
    INFO_BG: '#F0F9FF',
    INFO_BORDER: '#BAE6FD',
    INFO_TEXT: '#0369A1',
    BORDER_LIGHT: '#CBD5E1',
    ZEBRA_BG: '#F8FAFC',
    TEXT_MAIN: '#1E293B',
    TEXT_MUTED: '#64748B',
    OK_BG: '#ECFDF5', OK_TEXT: '#047857',
    WARN_BG: '#FFFBEB', WARN_TEXT: '#B45309',
    NG_BG: '#FEF2F2', NG_TEXT: '#B91C1C',
    SOFT_BLUE_BG: '#F1F5F9', SOFT_BLUE_TEXT: '#334155'
  };
}

function initReportPageStyle_(doc) {
  const body = doc.getBody();
  body.setMarginTop(24);
  body.setMarginBottom(24);
  body.setMarginLeft(39);
  body.setMarginRight(39);
  return body;
}

function removeInitialEmptyParagraph_(body) {
  if (body.getNumChildren() > 1) {
    const first = body.getChild(0);
    if (first.getType() === DocumentApp.ElementType.PARAGRAPH && first.asParagraph().getText() === '') {
      body.removeChild(first);
    }
  }
}

/**
 * 余分な行高を持たないクリーンな改ページ挿入（空白ページの発生を防止）
 */
function appendCleanPageBreak_(body) {
  const pb = body.appendPageBreak();
  try {
    const p = pb.getParent().asParagraph();
    p.setSpacingBefore(0);
    p.setSpacingAfter(0);
    p.setLineSpacing(1.0);
  } catch (e) {}
}

function styleParagraphSafe_(p, opts) {
  const theme = getReportTheme_();
  p.setSpacingBefore(opts.spaceBefore || 0);
  p.setSpacingAfter(opts.spaceAfter || 0);
  p.setLineSpacing(opts.lineSpacing || 1.15);
  if (opts.align) p.setAlignment(opts.align);

  const txt = p.editAsText();
  if (txt.getText().length === 0) return;
  txt.setFontFamily(theme.FONT);
  txt.setFontSize(Math.round(opts.size || 9));
  txt.setForegroundColor(opts.color || theme.TEXT_MAIN);
  txt.setBold(Boolean(opts.bold));
}

function appendExecutiveBanner_(body, badgeText, mainTitle, metaSubtitle) {
  const theme = getReportTheme_();
  const tbl = body.appendTable([['']]);
  tbl.setBorderWidth(0);
  tbl.setColumnWidth(0, theme.PAGE_WIDTH_PT);

  const cell = tbl.getRow(0).getCell(0);
  cell.setBackgroundColor(theme.NAVY_DARK);
  cell.setPaddingTop(9);
  cell.setPaddingBottom(9);
  cell.setPaddingLeft(14);
  cell.setPaddingRight(14);

  const p1 = cell.getChild(0).asParagraph();
  p1.setText(String(badgeText || ''));
  styleParagraphSafe_(p1, { size: 8, bold: true, color: '#93C5FD', spaceBefore: 0, spaceAfter: 1 });

  const p2 = cell.appendParagraph(String(mainTitle || ''));
  styleParagraphSafe_(p2, { size: 14, bold: true, color: '#FFFFFF', spaceBefore: 0, spaceAfter: 2 });

  if (metaSubtitle) {
    const p3 = cell.appendParagraph(String(metaSubtitle));
    styleParagraphSafe_(p3, { size: 8, bold: false, color: '#CBD5E1', spaceBefore: 0, spaceAfter: 0 });
  }
}

function appendSectionHeader_(body, sectionTitle, subCaption) {
  const theme = getReportTheme_();
  const textStr = `▎ ${sectionTitle}`;
  const p = body.appendParagraph(textStr);
  styleParagraphSafe_(p, { size: 11, bold: true, color: theme.NAVY_DARK, spaceBefore: 8, spaceAfter: subCaption ? 1 : 3 });
  if (textStr.length > 0) p.editAsText().setForegroundColor(0, 0, theme.ACCENT_BLUE);

  if (subCaption) {
    const sp = body.appendParagraph(`    ${subCaption}`);
    styleParagraphSafe_(sp, { size: 8, bold: false, color: theme.TEXT_MUTED, spaceBefore: 0, spaceAfter: 3 });
  }
}

function appendInfoNoteBox_(body, noteLines) {
  const theme = getReportTheme_();
  const tbl = body.appendTable([['']]);
  tbl.setBorderColor(theme.INFO_BORDER);
  tbl.setBorderWidth(0.75);
  tbl.setColumnWidth(0, theme.PAGE_WIDTH_PT);

  const cell = tbl.getRow(0).getCell(0);
  cell.setBackgroundColor(theme.INFO_BG);
  cell.setPaddingTop(5);
  cell.setPaddingBottom(5);
  cell.setPaddingLeft(10);
  cell.setPaddingRight(10);

  (noteLines || []).forEach((line, idx) => {
    const p = idx === 0 ? cell.getChild(0).asParagraph() : cell.appendParagraph('');
    p.setText(String(line));
    styleParagraphSafe_(p, {
      size: 8, bold: idx === 0,
      color: idx === 0 ? theme.INFO_TEXT : theme.TEXT_MAIN,
      spaceBefore: 0, spaceAfter: idx === noteLines.length - 1 ? 0 : 1, lineSpacing: 1.15
    });
  });
}

function appendKpiCardRow_(body, cards) {
  const theme = getReportTheme_();
  const tbl = body.appendTable([cards.map(() => '')]);
  tbl.setBorderColor('#FFFFFF');
  tbl.setBorderWidth(3);

  cards.forEach((c, idx) => {
    tbl.setColumnWidth(idx, 129);
    const cell = tbl.getRow(0).getCell(idx);
    let bg = theme.ACCENT_LIGHT, valColor = theme.ACCENT_BLUE;
    if (c.tone === 'ok') { bg = theme.OK_BG; valColor = theme.OK_TEXT; }
    else if (c.tone === 'warn') { bg = theme.WARN_BG; valColor = theme.WARN_TEXT; }
    else if (c.tone === 'ng') { bg = theme.NG_BG; valColor = theme.NG_TEXT; }

    cell.setBackgroundColor(bg);
    cell.setPaddingTop(7);
    cell.setPaddingBottom(7);
    cell.setPaddingLeft(8);
    cell.setPaddingRight(6);

    const pTitle = cell.getChild(0).asParagraph();
    pTitle.setText(String(c.title || ''));
    styleParagraphSafe_(pTitle, { size: 8, bold: true, color: theme.TEXT_MUTED, spaceBefore: 0, spaceAfter: 2, lineSpacing: 1.1 });

    const pVal = cell.appendParagraph(String(c.value || ''));
    styleParagraphSafe_(pVal, { size: 14, bold: true, color: valColor, spaceBefore: 0, spaceAfter: 2, lineSpacing: 1.1 });

    const subLines = Array.isArray(c.lines) ? c.lines : (c.sub ? [c.sub] : []);
    subLines.forEach((lineStr, lIdx) => {
      const pSub = cell.appendParagraph(String(lineStr));
      styleParagraphSafe_(pSub, {
        size: 8, bold: false, color: theme.TEXT_MAIN,
        spaceBefore: 0, spaceAfter: lIdx === subLines.length - 1 ? 0 : 1, lineSpacing: 1.1
      });
    });
  });
}

function appendAiInsightCallout_(body, rawAiText) {
  const theme = getReportTheme_();
  const tbl = body.appendTable([['']]);
  tbl.setBorderColor(theme.INDIGO_BORDER);
  tbl.setBorderWidth(1);
  tbl.setColumnWidth(0, theme.PAGE_WIDTH_PT);

  const cell = tbl.getRow(0).getCell(0);
  cell.setBackgroundColor(theme.INDIGO_BG);
  cell.setPaddingTop(8);
  cell.setPaddingBottom(8);
  cell.setPaddingLeft(12);
  cell.setPaddingRight(12);

  const lines = String(rawAiText || '').replace(/^#+\s*/gm, '■ ').split(/\r?\n/).map(l => l.trim()).filter(Boolean);
  let firstUsed = false;

  lines.forEach(line => {
    const isHeading = line.startsWith('■') || line.startsWith('【');
    const cleanRaw = line.replace(/^\*\s+/, '・');
    const boldRanges = [];
    let plain = '', lastIdx = 0;
    const re = /\*\*(.+?)\*\*/g;
    let m;
    while ((m = re.exec(cleanRaw)) !== null) {
      plain += cleanRaw.slice(lastIdx, m.index);
      boldRanges.push({ start: plain.length, end: plain.length + m[1].length - 1 });
      plain += m[1];
      lastIdx = re.lastIndex;
    }
    plain += cleanRaw.slice(lastIdx);

    const p = !firstUsed ? cell.getChild(0).asParagraph() : cell.appendParagraph('');
    firstUsed = true;
    p.setText(plain);
    styleParagraphSafe_(p, {
      size: isHeading ? 10 : 9, bold: isHeading,
      color: isHeading ? theme.INDIGO_TEXT : theme.TEXT_MAIN,
      spaceBefore: isHeading ? 4 : 1, spaceAfter: 2, lineSpacing: 1.22
    });

    const t = p.editAsText();
    boldRanges.forEach(r => {
      if (r.start >= 0 && r.start <= r.end && r.end < plain.length) {
        t.setBold(r.start, r.end, true);
        t.setForegroundColor(r.start, r.end, theme.NAVY_DARK);
      }
    });
  });
}

function appendStyledDataTable_(body, headers, rows, opts) {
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
  const padV = opts.cellPadV !== undefined ? opts.cellPadV : 4;

  for (let r = 0; r < matrix.length; r++) {
    const rowObj = tbl.getRow(r);
    const isHeader = (r === 0);
    for (let c = 0; c < headers.length; c++) {
      const cell = rowObj.getCell(c);
      cell.setPaddingTop(isHeader ? 5 : padV);
      cell.setPaddingBottom(isHeader ? 5 : padV);
      cell.setPaddingLeft(5);
      cell.setPaddingRight(5);
      cell.setVerticalAlignment(DocumentApp.VerticalAlignment.CENTER);

      let bg = isHeader ? theme.NAVY_SUB : (r % 2 === 0 ? theme.ZEBRA_BG : '#FFFFFF');
      let fg = isHeader ? '#FFFFFF' : theme.TEXT_MAIN;
      let isBold = isHeader || (c === 0 && opts.boldFirstCol);

      // 充足率3段階カラー（100%＝緑、95〜99.9%＝アンバー、95%未満＝ローズ赤）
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

      // 不在時間ヒートマップ（10h以上＝ローズ赤、5〜9.9h＝アンバー黄、0.5〜4.9h＝淡ブルー）
      if (!isHeader && opts.gapCols && opts.gapCols.includes(c)) {
        const gMatch = matrix[r][c].match(/^(\d+(?:\.\d+)?)h/);
        if (gMatch) {
          const hVal = Number(gMatch[1]);
          if (hVal >= 10.0) { bg = theme.NG_BG; fg = theme.NG_TEXT; isBold = true; }
          else if (hVal >= 5.0) { bg = theme.WARN_BG; fg = theme.WARN_TEXT; isBold = true; }
          else if (hVal > 0) { bg = theme.ACCENT_LIGHT; fg = '#1E40AF'; isBold = false; }
        } else if (matrix[r][c] === '-') {
          fg = '#94A3B8';
        }
      }

      cell.setBackgroundColor(bg);
      const alKey = isHeader ? 'C' : ((opts.aligns && opts.aligns[c]) || 'L');
      const isAreaBulletCell = (!isHeader && opts.areaBulletCols && opts.areaBulletCols.includes(c));
      const isPatternCell = (!isHeader && opts.patternCols && opts.patternCols.includes(c));

      const numChildren = cell.getNumChildren();
      for (let ch = 0; ch < numChildren; ch++) {
        const child = cell.getChild(ch);
        if (child.getType() === DocumentApp.ElementType.PARAGRAPH) {
          const p = child.asParagraph();
          const lineText = p.getText();
          const isSubLine = (!isHeader && ch > 0 && !isAreaBulletCell);

          let lineColor = isSubLine ? theme.TEXT_MUTED : fg;
          let lineBold = isSubLine ? false : isBold;

          if (isPatternCell && ch === 0) {
            lineBold = true;
            if (lineText.startsWith('常在不足')) lineColor = theme.NG_TEXT;
            else if (lineText.startsWith('特定週集中')) lineColor = theme.WARN_TEXT;
          }

          styleParagraphSafe_(p, {
            size: isHeader ? 8 : (isSubLine ? 8 : (opts.fontSize || 9)),
            bold: lineBold, color: lineColor, align: alignMap[alKey],
            lineSpacing: isAreaBulletCell ? 1.2 : 1.12,
            spaceAfter: (isAreaBulletCell && ch < numChildren - 1) ? 2 : 0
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
}