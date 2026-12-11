/**
 * ============================================================================
 * 04_2A_ページ制御_見切れ防止.gs
 * - カラーテーマ定義・A4ページ余白初期化・基本テキスト装飾
 * - Googleドキュメント特有の「表直後の自動空段落」「改ページ重複による空白行/白紙ページ」を
 *   描画完了時に一括除去・最小化する compactDocumentEmptyParagraphs_ を搭載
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
  try {
    body.setPageWidth(595.28);
    body.setPageHeight(841.89);
  } catch (e) {}
  body.setMarginTop(24);
  body.setMarginBottom(24);
  body.setMarginLeft(39);
  body.setMarginRight(39);
  return body;
}

/**
 * 段落内に PageBreak や InlineImage 等の非テキスト要素が含まれているか判定
 */
function hasNonTextChildInParagraph_(p) {
  const n = p.getNumChildren();
  for (let i = 0; i < n; i++) {
    const t = p.getChild(i).getType();
    if (t === DocumentApp.ElementType.PAGE_BREAK ||
        t === DocumentApp.ElementType.INLINE_IMAGE ||
        t === DocumentApp.ElementType.HORIZONTAL_RULE) {
      return true;
    }
  }
  return false;
}

/**
 * 文書全体の不要な空白行・表直後の幽霊段落を除去・極小化する仕上げクリーナー
 * （04_3A / 04_3B の末尾で呼ばれる removeInitialEmptyParagraph_ から自動実行）
 */
function removeInitialEmptyParagraph_(body) {
  compactDocumentEmptyParagraphs_(body);
}

function compactDocumentEmptyParagraphs_(body) {
  // 後ろから走査して安全に削除・圧縮
  for (let i = body.getNumChildren() - 1; i >= 0; i--) {
    const el = body.getChild(i);
    if (el.getType() !== DocumentApp.ElementType.PARAGRAPH) continue;

    const p = el.asParagraph();
    const isEmptyText = (p.getText().trim() === '');
    const hasSpecial = hasNonTextChildInParagraph_(p);

    // 改ページを含む段落は前後の余白を0・フォント1ptにして余分な空白行を作らせない
    if (hasSpecial) {
      p.setSpacingBefore(0);
      p.setSpacingAfter(0);
      p.setLineSpacing(1.0);
      try { p.editAsText().setFontSize(1); } catch (e) {}
      continue;
    }

    if (!isEmptyText) continue;

    const isLastChild = (i === body.getNumChildren() - 1);
    const prevType = i > 0 ? body.getChild(i - 1).getType() : null;
    const nextEl = !isLastChild ? body.getChild(i + 1) : null;
    const nextType = nextEl ? nextEl.getType() : null;

    // Google Docs仕様上「文書の最後の要素（Tableの直後）」だけは削除不可のため、1ptに極小化して見えなくする
    if (isLastChild) {
      p.setSpacingBefore(0);
      p.setSpacingAfter(0);
      p.setLineSpacing(0.5);
      try { p.editAsText().setFontSize(1); } catch (e) {}
      continue;
    }

    // 表と表が連続する箇所（バナー直後、注釈枠とデータ表の間など）は削除すると2つの表が結合してしまうため、2ptの極小スペーサーに圧縮
    if (prevType === DocumentApp.ElementType.TABLE && nextType === DocumentApp.ElementType.TABLE) {
      p.setSpacingBefore(0);
      p.setSpacingAfter(2);
      p.setLineSpacing(0.5);
      try { p.editAsText().setFontSize(2); } catch (e) {}
      continue;
    }

    // それ以外の空段落（先頭行、表と見出しの間の空行、改ページ前後の空行、連続する空行）は完全削除
    try {
      body.removeChild(el);
    } catch (e) {
      p.setSpacingBefore(0);
      p.setSpacingAfter(0);
      p.setLineSpacing(0.5);
      try { p.editAsText().setFontSize(1); } catch (err) {}
    }
  }
}

function appendCleanPageBreak_(body) {
  // 直前に空段落があればその中に改ページを入れ、無駄な改行増加を防ぐ
  const count = body.getNumChildren();
  if (count > 0) {
    const last = body.getChild(count - 1);
    if (last.getType() === DocumentApp.ElementType.PARAGRAPH) {
      const lp = last.asParagraph();
      if (lp.getText().trim() === '' && !hasNonTextChildInParagraph_(lp)) {
        lp.appendPageBreak();
        lp.setSpacingBefore(0);
        lp.setSpacingAfter(0);
        lp.setLineSpacing(1.0);
        return;
      }
    }
  }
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
  p.setLineSpacing(opts.lineSpacing || 1.12);
  if (opts.align) p.setAlignment(opts.align);

  const txt = p.editAsText();
  if (txt.getText().length === 0) return;
  txt.setFontFamily(theme.FONT);
  txt.setFontSize(Math.max(6, Math.floor(opts.size || 9)));
  txt.setForegroundColor(opts.color || theme.TEXT_MAIN);
  txt.setBold(Boolean(opts.bold));
}

function estimateVisualTextWidthPt_(str, fontSize) {
  let w = 0;
  const s = String(str || '');
  for (let i = 0; i < s.length; i++) {
    w += s.charCodeAt(i) > 255 ? fontSize * 1.03 : fontSize * 0.56;
  }
  return w;
}

function estimateTableHeightPt_(headers, rows, opts) {
  const safeRows = (rows && rows.length > 0) ? rows : [headers.map(() => '-')];
  const fSize = Math.floor((opts && opts.fontSize) || 8);
  const padV = (opts && opts.cellPadV !== undefined) ? opts.cellPadV : 2.5;
  const widths = (opts && opts.colWidths) || headers.map(() => Math.floor(516 / headers.length));
  const isMultiStyle = Boolean(
    (opts && opts.areaBulletCols && opts.areaBulletCols.length > 0) ||
    (opts && opts.multiLineCols && opts.multiLineCols.length > 0)
  );

  let maxHdrLines = 1;
  for (let c = 0; c < headers.length; c++) {
    const hInnerW = Math.max(20, (widths[c] || 70) - 8);
    const hVisW = estimateVisualTextWidthPt_(headers[c], Math.min(8, fSize));
    const hLines = Math.max(1, Math.ceil(hVisW / hInnerW));
    if (hLines > maxHdrLines) maxHdrLines = hLines;
  }
  let totalPt = 10 + maxHdrLines * 11.5;

  for (let r = 0; r < safeRows.length; r++) {
    let maxCellPt = 0;
    for (let c = 0; c < headers.length; c++) {
      const cellStr = String((safeRows[r] && safeRows[r][c]) || '');
      const innerW = Math.max(20, (widths[c] || 70) - 9);
      const parts = cellStr.split('\n');
      let linesInCell = 0;
      for (let p = 0; p < parts.length; p++) {
        const lineFSize = (p > 0 && !isMultiStyle) ? Math.max(7, fSize - 1) : fSize;
        const visW = estimateVisualTextWidthPt_(parts[p], lineFSize);
        linesInCell += Math.max(1, Math.ceil(visW / innerW));
      }
      const extraParaGap = (isMultiStyle && parts.length > 1) ? (parts.length - 1) * 1.5 : 0;
      const cellPt = padV * 2 + 2.0 + linesInCell * (fSize * 1.48) + extraParaGap;
      if (cellPt > maxCellPt) maxCellPt = cellPt;
    }
    totalPt += maxCellPt;
  }
  return Math.ceil(totalPt + 2);
}

function estimateAiCalloutHeightPt_(rawAiText) {
  const lines = String(rawAiText || '').replace(/^#+\s*/gm, '■ ').split(/\r?\n/).map(l => l.trim()).filter(Boolean);
  if (lines.length === 0) return 90;

  const INNER_W_PT = 460;
  let totalPt = 18;

  lines.forEach(line => {
    const isHeading = line.startsWith('■') || line.startsWith('【');
    const plain = line.replace(/^\*\s+/, '・').replace(/\*\*(.+?)\*\*/g, '$1');
    const fSize = isHeading ? 9 : 8;
    const visW = estimateVisualTextWidthPt_(plain, fSize);
    const wrappedLines = Math.max(1, Math.ceil(visW / INNER_W_PT));
    totalPt += isHeading ? (wrappedLines * 14.5 + 5.5) : (wrappedLines * 13.5 + 3);
  });

  return Math.ceil(totalPt * 1.1);
}

function createPageFlowTracker_(body) {
  // 空段落が除去されるため実効高さが引き締まり、二重改ページ（白紙ページ）も防止する
  const PAGE_SAFE_PT = 755;
  const PAGE_AI_SAFE_PT = 715;
  const PAGE_FULL_PT = 785;

  return {
    y: 0,
    yMax: 0,
    justAutoWrapped: false,
    add(pt) {
      if (this.y + pt <= PAGE_FULL_PT) {
        this.y += pt;
        this.yMax = Math.min(PAGE_FULL_PT, this.yMax + Math.ceil(pt * 1.05));
        this.justAutoWrapped = false;
      } else {
        const overflow = (this.y + pt) - PAGE_FULL_PT;
        this.y = Math.max(36, overflow % PAGE_FULL_PT);
        this.yMax = Math.min(PAGE_FULL_PT, this.y + 30);
        // 直前の表自体がページ境界をまたいで新ページに入った直後であることを記録（直後の強制改ページによる白紙ページ化を防ぐ）
        this.justAutoWrapped = (this.y < 120);
      }
    },
    forceBreak() {
      if (this.y > 30 && !this.justAutoWrapped) {
        appendCleanPageBreak_(body);
        this.y = 0;
        this.yMax = 0;
      }
      this.justAutoWrapped = false;
    },
    prepareSectionWithTable(hasSubCaption, headers, rows, opts) {
      const hdrPt = hasSubCaption ? 34 : 22;
      const tblPt = estimateTableHeightPt_(headers, rows, opts);
      const fullBlockPt = hdrPt + tblPt;
      const minKeepPt = hdrPt + 24 + Math.min(3, Math.max(1, (rows || []).length)) * 22;

      if (this.y > 60) {
        if (fullBlockPt <= 680 && (this.yMax + fullBlockPt > PAGE_SAFE_PT)) {
          this.forceBreak();
        } else if (this.yMax + minKeepPt > PAGE_SAFE_PT) {
          this.forceBreak();
        }
      }
    },
    prepareSubTable(headers, rows, opts) {
      const tblPt = estimateTableHeightPt_(headers, rows, opts);
      const minKeepPt = 24 + Math.min(3, Math.max(1, (rows || []).length)) * 22;
      if (this.y > 60) {
        if (tblPt <= 660 && (this.yMax + tblPt > PAGE_SAFE_PT)) {
          this.forceBreak();
        } else if (this.yMax + minKeepPt > PAGE_SAFE_PT) {
          this.forceBreak();
        }
      }
    },
    prepareChartSection(hasSubCaption, chartHeightPt, headers, rows, opts) {
      const hdrPt = hasSubCaption ? 34 : 22;
      const chartPt = (chartHeightPt || 130) + 10;
      const tblPt = headers ? estimateTableHeightPt_(headers, rows, opts) : 0;
      const totalPt = hdrPt + chartPt + tblPt;
      if (this.y > 60) {
        if (totalPt <= 680 && (this.yMax + totalPt > PAGE_SAFE_PT)) {
          this.forceBreak();
        } else if (this.yMax + hdrPt + chartPt + 55 > PAGE_SAFE_PT) {
          this.forceBreak();
        }
      }
    },
    prepareAiSection(rawAiText) {
      const aiBlockPt = 36 + estimateAiCalloutHeightPt_(rawAiText);
      if (this.y > 50 && (this.yMax + aiBlockPt > PAGE_AI_SAFE_PT)) {
        this.forceBreak();
      }
    }
  };
}