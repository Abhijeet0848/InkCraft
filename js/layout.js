/**
 * Unified Layout & Pagination Engine.
 * Handles glyph-aware text wrapping (handwriting + math symbols + emoji),
 * tab-separated tables, and hand-drawn connection diagrams with exact
 * ruled-line alignment and clean page breaks.
 */

import { HANDWRITING_FONTS, PAGE_SIZES, PAPER_STYLES } from './themes.js';
import { getRunFont, measureGlyphAwareText, splitGlyphRuns } from './glyphs.js';
import { drawDiagram, extractDiagrams, getDiagramRowSpan } from './diagrams.js';

let measureCanvas = null;
function getMeasureContext() {
  if (!measureCanvas) {
    measureCanvas = document.createElement('canvas');
  }
  return measureCanvas.getContext('2d');
}

export function getPageGeometry(settings) {
  const pageSize = PAGE_SIZES[settings.pageSize] || PAGE_SIZES.a4;
  const paper = PAPER_STYLES[settings.paperStyle] || PAPER_STYLES.ruled;
  const font = HANDWRITING_FONTS.find((f) => f.id === settings.fontId) || HANDWRITING_FONTS[0];

  const baseFontSize = Number(settings.fontSize) || 17;
  const effectiveFontSize = Math.round(baseFontSize * font.sizeScale * 10) / 10;
  const lineHeight = Math.round(Number(settings.lineSpacing) || 32);

  const marginLeft = paper.showMargin
    ? (paper.wideMargin ? 128 : 94)
    : 56;
  const marginRight = 44;
  const topHeaderHeight = settings.showHeader ? 92 : 56;
  const bottomFooterHeight = 46;

  const contentWidth = pageSize.widthPx - marginLeft - marginRight;
  const availableHeight = pageSize.heightPx - topHeaderHeight - bottomFooterHeight;
  const rowsPerPage = Math.max(6, Math.floor(availableHeight / lineHeight));

  return {
    pageSize,
    paper,
    font,
    useMyFont: Boolean(font.isCustomFont),
    baseFontSize,
    effectiveFontSize,
    lineHeight,
    marginLeft,
    marginRight,
    topHeaderHeight,
    bottomFooterHeight,
    contentWidth,
    rowsPerPage,
  };
}

function getSegmentWeight(role, lineKind) {
  if (
    lineKind === 'heading' ||
    lineKind === 'subheading' ||
    role === 'label' ||
    role === 'callout-label' ||
    role === 'emphasis' ||
    role === 'heading' ||
    role === 'subheading'
  ) {
    return '700';
  }
  return '400';
}

function getLineFontSize(lineKind, effectiveFontSize) {
  if (lineKind === 'heading') return effectiveFontSize * 1.1;
  if (lineKind === 'subheading') return effectiveFontSize * 1.04;
  return effectiveFontSize;
}

function splitIntoMeasurableTokens(segments) {
  const tokens = [];
  for (const seg of segments) {
    if (seg.text === '') continue;
    const parts = seg.text.match(/(\s+|\S+)/g) || [seg.text];
    for (const part of parts) {
      tokens.push({
        text: part,
        role: seg.role,
        highlight: seg.highlight || null,
      });
    }
  }
  return tokens;
}

function mergeAdjacentSegments(tokens) {
  if (tokens.length === 0) return [];
  const merged = [{ ...tokens[0] }];
  for (let i = 1; i < tokens.length; i++) {
    const prev = merged[merged.length - 1];
    const curr = tokens[i];
    if (prev.role === curr.role && prev.highlight === curr.highlight) {
      prev.text += curr.text;
    } else {
      merged.push({ ...curr });
    }
  }
  return merged;
}

function breakLongToken(token, maxWidth, ctx, handFontCss, fontSize, weight, useMyFont) {
  const chunks = [];
  let current = '';
  for (const ch of token.text) {
    const next = current + ch;
    if (
      current.length > 0 &&
      measureGlyphAwareText(ctx, next, handFontCss, fontSize, weight, useMyFont) > maxWidth
    ) {
      chunks.push({ ...token, text: current });
      current = ch;
    } else {
      current = next;
    }
  }
  if (current.length > 0) {
    chunks.push({ ...token, text: current });
  }
  return chunks;
}

function wrapSegmentsToLines(segments, maxWidth, ctx, handFontCss, fontSize, lineKind, useMyFont) {
  const rawTokens = splitIntoMeasurableTokens(segments);
  const tokens = [];

  for (const tok of rawTokens) {
    const weight = getSegmentWeight(tok.role, lineKind);
    const w = measureGlyphAwareText(ctx, tok.text, handFontCss, fontSize, weight, useMyFont);
    if (!/^\s+$/.test(tok.text) && w > maxWidth) {
      tokens.push(...breakLongToken(tok, maxWidth, ctx, handFontCss, fontSize, weight, useMyFont));
    } else {
      tokens.push(tok);
    }
  }

  const rows = [];
  let currentRowTokens = [];
  let currentWidth = 0;

  for (const tok of tokens) {
    const weight = getSegmentWeight(tok.role, lineKind);
    const tokWidth = measureGlyphAwareText(ctx, tok.text, handFontCss, fontSize, weight, useMyFont);
    const isWhitespace = /^\s+$/.test(tok.text);

    if (
      currentRowTokens.length > 0 &&
      !isWhitespace &&
      currentWidth + tokWidth > maxWidth
    ) {
      rows.push(mergeAdjacentSegments(currentRowTokens));
      currentRowTokens = [tok];
      currentWidth = tokWidth;
    } else {
      currentRowTokens.push(tok);
      currentWidth += tokWidth;
    }
  }

  if (currentRowTokens.length > 0) {
    rows.push(mergeAdjacentSegments(currentRowTokens));
  }

  return rows.length > 0 ? rows : [[]];
}

function wrapPhysicalLine(lineNode, maxWidth, ctx, geom) {
  if (lineNode.kind === 'blank' || lineNode.raw === '') {
    return [
      {
        lineIndex: lineNode.index,
        rowSpan: 1,
        isFirstRowOfLine: true,
        isLastRowOfLine: true,
        kind: 'blank',
        override: lineNode.override,
        highlightBg: null,
        boxStyle: false,
        segments: [],
        rawRowText: '',
      },
    ];
  }

  const fontSize = getLineFontSize(lineNode.kind, geom.effectiveFontSize);
  const boxPadding = lineNode.boxStyle ? 24 : 0;
  const safeMaxWidth = Math.max(120, maxWidth - boxPadding - 6);

  const wrappedRows = wrapSegmentsToLines(
    lineNode.segments,
    safeMaxWidth,
    ctx,
    geom.font.css,
    fontSize,
    lineNode.kind,
    geom.useMyFont
  );

  return wrappedRows.map((merged, rIdx) => ({
    lineIndex: lineNode.index,
    rowSpan: 1,
    isFirstRowOfLine: rIdx === 0,
    isLastRowOfLine: rIdx === wrappedRows.length - 1,
    kind: lineNode.kind,
    override: lineNode.override,
    highlightBg: lineNode.highlightBg,
    boxStyle: lineNode.boxStyle,
    inkOverride: lineNode.inkOverride,
    segments: merged,
    rawRowText: merged.map((s) => s.text).join(''),
  }));
}

/**
 * Computes proportional column widths for each detected table block, then wraps
 * every cell inside its column width cleanly.
 */
function buildTableLayoutMap(parsedLines, ctx, geom) {
  const tables = new Map(); // tableId -> { rows: [], colWidths: [] }
  for (const line of parsedLines) {
    if (line.kind !== 'table-row') continue;
    if (!tables.has(line.tableId)) {
      tables.set(line.tableId, { rows: [], colCount: line.tableColCount });
    }
    tables.get(line.tableId).rows.push(line);
  }

  const tableFontSize = Math.max(13, Math.round(geom.effectiveFontSize * 0.88));
  const cellPadX = 12;
  const result = new Map(); // lineIndex -> tableRowItem

  for (const [, tbl] of tables) {
    const colCount = tbl.colCount;
    const maxDesired = new Array(colCount).fill(48);

    for (const row of tbl.rows) {
      for (let c = 0; c < colCount; c++) {
        const segs = row.cells[c] || [{ text: '', role: 'body' }];
        const txt = segs.map((s) => s.text).join('');
        const weight = row.isTableHeader || c === 0 ? '700' : '400';
        const w =
          measureGlyphAwareText(ctx, txt, geom.font.css, tableFontSize, weight, geom.useMyFont) +
          cellPadX;
        maxDesired[c] = Math.max(maxDesired[c], Math.min(w, geom.contentWidth * 0.65));
      }
    }

    const totalDesired = maxDesired.reduce((a, b) => a + b, 0);
    const colWidths = maxDesired.map((w) =>
      Math.max(46, Math.floor((w / totalDesired) * geom.contentWidth))
    );
    // Adjust rounding remainder on last column
    const used = colWidths.reduce((a, b) => a + b, 0);
    colWidths[colWidths.length - 1] += geom.contentWidth - used;

    tbl.rows.forEach((row, rIdx) => {
      const wrappedCells = [];
      let maxLines = 1;

      for (let c = 0; c < colCount; c++) {
        const segs = row.cells[c] || [{ text: '', role: 'body' }];
        const lineKind = row.isTableHeader ? 'heading' : c === 0 ? 'keyvalue' : 'body';
        const lines = wrapSegmentsToLines(
          segs,
          Math.max(28, colWidths[c] - cellPadX),
          ctx,
          geom.font.css,
          tableFontSize,
          lineKind,
          geom.useMyFont
        );
        wrappedCells.push(lines);
        maxLines = Math.max(maxLines, lines.length);
      }

      result.set(row.index, {
        lineIndex: row.index,
        kind: 'table-row',
        rowSpan: maxLines,
        isTableHeader: row.isTableHeader,
        isLastTableRow: rIdx === tbl.rows.length - 1,
        tableFontSize,
        colWidths,
        wrappedCells,
      });
    });
  }

  return result;
}

export function getLineTiltDeg(lineIndex, enabled) {
  if (!enabled) return 0;
  const seed = Math.sin((lineIndex + 1) * 12.9898) * 43758.5453;
  const frac = seed - Math.floor(seed);
  return (frac - 0.5) * 0.28;
}

function buildAttachmentFlowItem(att, geom) {
  if (att.type === 'custom-diagram' && att.diagramSpec) {
    return {
      lineIndex: att.afterLineIndex,
      kind: 'diagram',
      attachmentId: att.id,
      rowSpan: getDiagramRowSpan(att.diagramSpec, geom.lineHeight),
      diagram: att.diagramSpec,
    };
  }

  const sizeTargetRows = att.size === 'small' ? 5 : att.size === 'large' ? 11 : 8;
  const maxAllowedRows = Math.max(4, geom.rowsPerPage - 2);
  let rowSpan = Math.min(sizeTargetRows, maxAllowedRows);

  if (att.aspectRatio && att.aspectRatio > 0) {
    const maxW =
      att.size === 'small'
        ? geom.contentWidth * 0.56
        : att.size === 'large'
        ? geom.contentWidth
        : geom.contentWidth * 0.82;
    const captionPx = att.caption ? 24 : 8;
    const desiredH = maxW / att.aspectRatio + captionPx;
    rowSpan = Math.max(
      3,
      Math.min(maxAllowedRows, Math.ceil(desiredH / geom.lineHeight))
    );
  }

  return {
    lineIndex: att.afterLineIndex,
    kind: 'image-attachment',
    attachmentId: att.id,
    rowSpan,
    attachment: att,
  };
}

/**
 * Computes paginated sheets of visual rows, table rows, diagrams, and user pictures.
 */
export function paginateNotes(parsedLines, settings, customAttachments = []) {
  const geom = getPageGeometry(settings);
  const ctx = getMeasureContext();

  const tableRowMap = buildTableLayoutMap(parsedLines, ctx, geom);
  const diagramMap = extractDiagrams(parsedLines, settings);

  const customByPos = new Map();
  const maxLineIdx = parsedLines.length > 0 ? parsedLines.length - 1 : 0;
  for (const att of customAttachments) {
    const pos =
      att.afterLineIndex < 0
        ? -1
        : att.afterLineIndex > maxLineIdx
        ? maxLineIdx
        : att.afterLineIndex;
    if (!customByPos.has(pos)) customByPos.set(pos, []);
    customByPos.get(pos).push(att);
  }

  const flowItems = [];

  // Attachments placed at top of notes (-1)
  if (customByPos.has(-1)) {
    for (const att of customByPos.get(-1)) {
      flowItems.push(buildAttachmentFlowItem(att, geom));
    }
  }

  for (const line of parsedLines) {
    if (line.kind === 'table-row' && tableRowMap.has(line.index)) {
      flowItems.push(tableRowMap.get(line.index));
    } else {
      const wrapped = wrapPhysicalLine(line, geom.contentWidth, ctx, geom);
      flowItems.push(...wrapped);
    }

    // Auto connection diagrams attached after this line
    if (diagramMap.has(line.index)) {
      for (const diag of diagramMap.get(line.index)) {
        const rowSpan = getDiagramRowSpan(diag, geom.lineHeight);
        flowItems.push({
          lineIndex: line.index,
          kind: 'diagram',
          rowSpan,
          diagram: diag,
        });
      }
    }

    // User-added pictures / custom diagrams attached after this line
    if (customByPos.has(line.index)) {
      for (const att of customByPos.get(line.index)) {
        flowItems.push(buildAttachmentFlowItem(att, geom));
      }
    }
  }

  // Split into pages respecting multi-row items (tables & diagrams never split mid-item)
  const pages = [];
  let currentItems = [];
  let slotsUsed = 0;

  for (let i = 0; i < flowItems.length; i++) {
    const item = flowItems[i];

    // Skip stray blank row at very top of a page
    if (slotsUsed === 0 && item.kind === 'blank' && i < flowItems.length - 1) {
      continue;
    }

    const span = Math.min(item.rowSpan || 1, geom.rowsPerPage);
    if (slotsUsed > 0 && slotsUsed + span > geom.rowsPerPage) {
      pages.push({
        pageNumber: pages.length + 1,
        items: currentItems,
      });
      currentItems = [];
      slotsUsed = 0;
      if (item.kind === 'blank' && i < flowItems.length - 1) {
        continue;
      }
    }

    currentItems.push({
      ...item,
      slotOffset: slotsUsed,
    });
    slotsUsed += span;
  }

  if (currentItems.length > 0 || pages.length === 0) {
    pages.push({
      pageNumber: pages.length + 1,
      items: currentItems,
    });
  }

  return {
    geometry: geom,
    pages,
    totalPages: pages.length,
    diagramCount: Array.from(diagramMap.values()).reduce((sum, a) => sum + a.length, 0),
  };
}

// Re-export helpers for preview & pdf renderers
export { getRunFont, splitGlyphRuns, measureGlyphAwareText, drawDiagram };
