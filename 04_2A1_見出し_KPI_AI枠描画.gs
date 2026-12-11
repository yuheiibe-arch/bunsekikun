/**
 * ============================================================================
 * 04_2A1_見出し_KPI_AI枠描画.gs
 * - トップバナー・セクション見出し・注釈ボックス・KPIカード・AIインディゴ総括枠
 * ============================================================================
 */

function appendExecutiveBanner_(body, badgeText, mainTitle, metaSubtitle, flowOpt) {
  const theme = getReportTheme_();
  const tbl = body.appendTable([['']]);
  tbl.setBorderWidth(0);
  tbl.setColumnWidth(0, theme.PAGE_WIDTH_PT);

  const cell = tbl.getRow(0).getCell(0);
  cell.setBackgroundColor(theme.NAVY_DARK);
  cell.setPaddingTop(8);
  cell.setPaddingBottom(8);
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
  if (flowOpt) flowOpt.add(58);
}

function appendSectionHeader_(body, sectionTitle, subCaption, flowOpt) {
  const theme = getReportTheme_();
  const textStr = `▎ ${sectionTitle}`;
  const p = body.appendParagraph(textStr);
  styleParagraphSafe_(p, { size: 10, bold: true, color: theme.NAVY_DARK, spaceBefore: 6, spaceAfter: subCaption ? 1 : 2 });
  if (textStr.length > 0) p.editAsText().setForegroundColor(0, 0, theme.ACCENT_BLUE);

  if (subCaption) {
    const sp = body.appendParagraph(`    ${subCaption}`);
    styleParagraphSafe_(sp, { size: 8, bold: false, color: theme.TEXT_MUTED, spaceBefore: 0, spaceAfter: 2 });
  }
  if (flowOpt) flowOpt.add(subCaption ? 36 : 24);
}

function appendInfoNoteBox_(body, noteLines, flowOpt) {
  const theme = getReportTheme_();
  const tbl = body.appendTable([['']]);
  tbl.setBorderColor(theme.INFO_BORDER);
  tbl.setBorderWidth(0.75);
  tbl.setColumnWidth(0, theme.PAGE_WIDTH_PT);

  const cell = tbl.getRow(0).getCell(0);
  cell.setBackgroundColor(theme.INFO_BG);
  cell.setPaddingTop(4);
  cell.setPaddingBottom(4);
  cell.setPaddingLeft(10);
  cell.setPaddingRight(10);

  (noteLines || []).forEach((line, idx) => {
    const p = idx === 0 ? cell.getChild(0).asParagraph() : cell.appendParagraph('');
    p.setText(String(line));
    styleParagraphSafe_(p, {
      size: 7, bold: idx === 0,
      color: idx === 0 ? theme.INFO_TEXT : theme.TEXT_MAIN,
      spaceBefore: 0, spaceAfter: idx === noteLines.length - 1 ? 0 : 1, lineSpacing: 1.12
    });
  });
  if (flowOpt) flowOpt.add(12 + (noteLines || []).length * 12);
}

function appendKpiCardRow_(body, cards, flowOpt) {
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
    cell.setPaddingTop(6);
    cell.setPaddingBottom(6);
    cell.setPaddingLeft(7);
    cell.setPaddingRight(5);

    const pTitle = cell.getChild(0).asParagraph();
    pTitle.setText(String(c.title || ''));
    styleParagraphSafe_(pTitle, { size: 8, bold: true, color: theme.TEXT_MUTED, spaceBefore: 0, spaceAfter: 2, lineSpacing: 1.08 });

    const pVal = cell.appendParagraph(String(c.value || ''));
    styleParagraphSafe_(pVal, { size: 13, bold: true, color: valColor, spaceBefore: 0, spaceAfter: 2, lineSpacing: 1.08 });

    const subLines = Array.isArray(c.lines) ? c.lines : (c.sub ? [c.sub] : []);
    subLines.forEach((lineStr, lIdx) => {
      const pSub = cell.appendParagraph(String(lineStr));
      styleParagraphSafe_(pSub, {
        size: 7, bold: false, color: theme.TEXT_MAIN,
        spaceBefore: 0, spaceAfter: lIdx === subLines.length - 1 ? 0 : 1, lineSpacing: 1.08
      });
    });
  });
  if (flowOpt) flowOpt.add(68);
}

function appendAiInsightCallout_(body, rawAiText, flowOpt) {
  const theme = getReportTheme_();
  const tbl = body.appendTable([['']]);
  tbl.setBorderColor(theme.INDIGO_BORDER);
  tbl.setBorderWidth(1);
  tbl.setColumnWidth(0, theme.PAGE_WIDTH_PT);

  const cell = tbl.getRow(0).getCell(0);
  cell.setBackgroundColor(theme.INDIGO_BG);
  cell.setPaddingTop(7);
  cell.setPaddingBottom(7);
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
      size: isHeading ? 9 : 8, bold: isHeading,
      color: isHeading ? theme.INDIGO_TEXT : theme.TEXT_MAIN,
      spaceBefore: isHeading ? 3.5 : 1, spaceAfter: 1.5, lineSpacing: 1.18
    });

    const t = p.editAsText();
    boldRanges.forEach(r => {
      if (r.start >= 0 && r.start <= r.end && r.end < plain.length) {
        t.setBold(r.start, r.end, true);
        t.setForegroundColor(r.start, r.end, theme.NAVY_DARK);
      }
    });
  });
  if (flowOpt) flowOpt.add(estimateAiCalloutHeightPt_(rawAiText));
}