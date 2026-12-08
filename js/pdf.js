/**
 * Zero-dependency High-DPI Canvas Renderer & Pure JS PDF 1.4 Exporter.
 * Renders text runs (handwriting + math symbols + emojis), wrapped tables,
 * and hand-drawn connection diagrams into a valid multi-page PDF.
 */

import {
  drawDiagram,
  getLineTiltDeg,
  getRunFont,
  measureGlyphAwareText,
  splitGlyphRuns,
} from './layout.js';
import { drawMyFontChar, preloadAllMyFontMasks } from './myfont.js';

export function resolveSegmentColor(role, palette, rowInkOverride) {
  if (rowInkOverride) {
    const map = {
      red: palette.headingInk,
      green: palette.accentInk,
      purple: palette.subheadingInk,
      blue: palette.bodyInk,
    };
    if (map[rowInkOverride]) return map[rowInkOverride];
  }

  switch (role) {
    case 'heading':
      return palette.headingInk;
    case 'subheading':
    case 'callout-label':
      return palette.subheadingInk;
    case 'label':
    case 'accent':
    case 'emphasis':
    case 'inline-highlight':
      return palette.accentInk;
    case 'bullet-marker':
    case 'number-marker':
      return palette.markerInk;
    case 'code-inline':
      return palette.subheadingInk;
    case 'muted-symbol':
      return '#64748b';
    case 'callout-body':
    case 'body':
    default:
      return palette.bodyInk;
  }
}

export function resolveHighlightColor(highlightName, palette) {
  switch (highlightName) {
    case 'pink':
      return palette.highlightPink;
    case 'mint':
      return palette.highlightMint;
    case 'blue':
      return palette.highlightBlue;
    case 'yellow':
    default:
      return palette.highlightYellow;
  }
}

function drawPaperBackground(ctx, geom, settings) {
  const { pageSize, paper, lineHeight, topHeaderHeight, marginLeft } = geom;
  const W = pageSize.widthPx;
  const H = pageSize.heightPx;

  ctx.fillStyle = paper.bg;
  ctx.fillRect(0, 0, W, H);

  const grad = ctx.createLinearGradient(0, 0, W, H);
  grad.addColorStop(0, 'rgba(255,255,255,0.18)');
  grad.addColorStop(1, 'rgba(210,195,170,0.08)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, W, H);

  if (paper.pattern === 'ruled') {
    ctx.strokeStyle = paper.ruleColor;
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let y = topHeaderHeight + lineHeight; y < H - 30; y += lineHeight) {
      ctx.moveTo(0, y + 0.5);
      ctx.lineTo(W, y + 0.5);
    }
    ctx.stroke();

    if (settings.showHeader) {
      ctx.strokeStyle = paper.marginColor;
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.moveTo(0, topHeaderHeight - 10);
      ctx.lineTo(W, topHeaderHeight - 10);
      ctx.moveTo(0, topHeaderHeight - 6);
      ctx.lineTo(W, topHeaderHeight - 6);
      ctx.stroke();
    }
  } else if (paper.pattern === 'grid') {
    const step = Math.max(20, Math.round(lineHeight * 0.75));
    ctx.strokeStyle = paper.ruleColor;
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let x = step; x < W; x += step) {
      ctx.moveTo(x + 0.5, 0);
      ctx.lineTo(x + 0.5, H);
    }
    for (let y = step; y < H; y += step) {
      ctx.moveTo(0, y + 0.5);
      ctx.lineTo(W, y + 0.5);
    }
    ctx.stroke();
  } else if (paper.pattern === 'dotted') {
    const step = Math.max(20, Math.round(lineHeight * 0.75));
    ctx.fillStyle = paper.ruleColor;
    for (let y = step; y < H - 20; y += step) {
      for (let x = step; x < W - 20; x += step) {
        ctx.beginPath();
        ctx.arc(x, y, 1.25, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }

  if (paper.showMargin) {
    const lineX = marginLeft - 14;
    ctx.strokeStyle = paper.marginColor;
    ctx.lineWidth = 1.25;
    ctx.beginPath();
    ctx.moveTo(lineX, 0);
    ctx.lineTo(lineX, H);
    if (paper.wideMargin || paper.doubleMargin) {
      ctx.moveTo(lineX - 4, 0);
      ctx.lineTo(lineX - 4, H);
    }
    ctx.stroke();
  }

  if (settings.spiralHoles) {
    const holeSpacing = 44;
    for (let y = 42; y < H - 30; y += holeSpacing) {
      ctx.fillStyle = '#e2e8f0';
      ctx.beginPath();
      ctx.arc(24, y, 7.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = 'rgba(100, 116, 139, 0.35)';
      ctx.lineWidth = 1;
      ctx.stroke();
    }
  }
}

function drawHeadingDoubleUnderline(ctx, x, y, width, color) {
  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineWidth = 1.4;
  ctx.beginPath();
  ctx.moveTo(x, y);
  ctx.lineTo(x + width, y);
  ctx.moveTo(x, y + 3);
  ctx.lineTo(x + width * 0.96, y + 3);
  ctx.stroke();
  ctx.restore();
}

function drawHighlighterStroke(ctx, x, yTop, width, height, color) {
  if (width <= 0) return;
  ctx.save();
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.roundRect(x - 2, yTop, width + 4, height, 4);
  ctx.fill();
  ctx.restore();
}

export function drawGlyphAwareSegment(
  ctx,
  text,
  x,
  y,
  handFontCss,
  fontSize,
  weight,
  color,
  alpha,
  useMyFont = false
) {
  const runs = splitGlyphRuns(text, useMyFont);
  let cursorX = x;
  const isBold = weight === '700' || Number(weight) >= 600;
  for (const run of runs) {
    if (run.glyphType === 'myfont') {
      for (const ch of run.text) {
        const adv = drawMyFontChar(ctx, ch, cursorX, y, fontSize, color, isBold, alpha);
        cursorX += adv ?? fontSize * 0.5;
      }
      continue;
    }
    const rf = getRunFont(run.glyphType, handFontCss, fontSize, weight);
    ctx.font = rf.css;
    ctx.fillStyle = color;
    ctx.globalAlpha = run.glyphType === 'emoji' ? 1 : alpha;
    ctx.fillText(run.text, cursorX, y);
    cursorX += ctx.measureText(run.text).width;
  }
  return cursorX - x;
}

function measureSegmentsTotalWidth(
  ctx,
  segments,
  handFontCss,
  fontSize,
  lineKind,
  useMyFont = false
) {
  let w = 0;
  for (const seg of segments) {
    const weight =
      seg.role === 'label' ||
      seg.role === 'callout-label' ||
      seg.role === 'emphasis' ||
      lineKind === 'heading' ||
      lineKind === 'subheading'
        ? '700'
        : '400';
    w += measureGlyphAwareText(ctx, seg.text, handFontCss, fontSize, weight, useMyFont);
  }
  return w;
}

function renderTableRowOnCanvas(ctx, item, geom, palette, settings) {
  const { lineHeight, marginLeft, topHeaderHeight, font } = geom;
  const topY = topHeaderHeight + item.slotOffset * lineHeight;
  const rowH = item.rowSpan * lineHeight;
  const fontSize = item.tableFontSize;
  const alpha = settings.inkOpacity ?? 0.94;

  ctx.save();
  let colX = marginLeft;
  const totalW = item.colWidths.reduce((a, b) => a + b, 0);

  // Header or alternating soft tint
  if (item.isTableHeader) {
    ctx.fillStyle = 'rgba(186, 230, 253, 0.42)';
    ctx.fillRect(colX, topY + 2, totalW, rowH - 2);
  } else {
    ctx.fillStyle = 'rgba(255, 255, 255, 0.52)';
    ctx.fillRect(colX, topY, totalW, rowH);
  }

  // Borders
  ctx.strokeStyle = 'rgba(100, 116, 139, 0.55)';
  ctx.lineWidth = item.isTableHeader ? 1.5 : 1;
  ctx.strokeRect(colX, topY + (item.isTableHeader ? 2 : 0), totalW, rowH - (item.isTableHeader ? 2 : 0));

  for (let c = 0; c < item.colWidths.length; c++) {
    const colW = item.colWidths[c];
    if (c > 0) {
      ctx.beginPath();
      ctx.moveTo(colX, topY);
      ctx.lineTo(colX, topY + rowH);
      ctx.stroke();
    }

    const cellLines = item.wrappedCells[c] || [];
    cellLines.forEach((segs, lIdx) => {
      const textY = topY + (lIdx + 1) * lineHeight - Math.round(lineHeight * 0.24);
      let cx = colX + 6;
      for (const seg of segs) {
        const weight =
          item.isTableHeader || c === 0 || seg.role === 'label' ? '700' : '400';
        const color = resolveSegmentColor(seg.role, palette, null);
        cx += drawGlyphAwareSegment(
          ctx,
          seg.text,
          cx,
          textY,
          font.css,
          fontSize,
          weight,
          color,
          alpha,
          geom.useMyFont
        );
      }
    });

    colX += colW;
  }

  ctx.restore();
}

function drawImageAttachmentOnCanvas(ctx, item, geom, palette, loadedImages) {
  const { lineHeight, marginLeft, topHeaderHeight, contentWidth, font } = geom;
  const att = item.attachment;
  const img = loadedImages.get(att.id);
  if (!img) return;

  const topY = topHeaderHeight + item.slotOffset * lineHeight + 4;
  const slotH = item.rowSpan * lineHeight - 8;
  const captionH = att.caption ? 22 : 0;
  const availH = Math.max(40, slotH - captionH);

  const maxW =
    att.size === 'small'
      ? contentWidth * 0.56
      : att.size === 'large'
      ? contentWidth
      : contentWidth * 0.82;

  const natW = img.naturalWidth || maxW;
  const natH = img.naturalHeight || availH;
  const ratio = Math.min(maxW / natW, availH / natH);
  const drawW = Math.round(natW * ratio);
  const drawH = Math.round(natH * ratio);
  const drawX = marginLeft + Math.round((contentWidth - drawW) / 2);

  ctx.save();
  if (!att.blendPaper) {
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(drawX - 4, topY, drawW + 8, drawH + 4);
    ctx.strokeStyle = 'rgba(100, 116, 139, 0.4)';
    ctx.lineWidth = 1.2;
    ctx.strokeRect(drawX - 4, topY, drawW + 8, drawH + 4);
  } else {
    ctx.globalCompositeOperation = 'multiply';
  }

  ctx.drawImage(img, drawX, topY + 2, drawW, drawH);
  ctx.restore();

  if (att.caption) {
    const capSize = Math.max(13, Math.round(geom.effectiveFontSize * 0.84));
    const capW = measureGlyphAwareText(ctx, att.caption, font.css, capSize, '700');
    const capX = marginLeft + Math.round((contentWidth - capW) / 2);
    drawGlyphAwareSegment(
      ctx,
      att.caption,
      capX,
      topY + drawH + 18,
      font.css,
      capSize,
      '700',
      palette.subheadingInk,
      0.95
    );
  }
}

function renderPageToCanvas(page, totalPages, geom, palette, settings, scale, loadedImages) {
  const { pageSize, font, effectiveFontSize, lineHeight, marginLeft, marginRight, topHeaderHeight } = geom;
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(pageSize.widthPx * scale);
  canvas.height = Math.round(pageSize.heightPx * scale);

  const ctx = canvas.getContext('2d');
  ctx.scale(scale, scale);

  drawPaperBackground(ctx, geom, settings);

  if (settings.showHeader) {
    const title = (settings.noteTitle || 'Study Notes').trim();
    const dateStr = (settings.noteDate || '').trim();
    drawGlyphAwareSegment(
      ctx,
      title,
      marginLeft,
      topHeaderHeight - 24,
      font.css,
      Math.round(effectiveFontSize * 1.12),
      '700',
      palette.headingInk,
      1,
      geom.useMyFont
    );

    if (dateStr) {
      const dw = measureGlyphAwareText(
        ctx,
        dateStr,
        font.css,
        Math.round(effectiveFontSize * 0.85),
        '500',
        geom.useMyFont
      );
      drawGlyphAwareSegment(
        ctx,
        dateStr,
        pageSize.widthPx - marginRight - dw,
        topHeaderHeight - 24,
        font.css,
        Math.round(effectiveFontSize * 0.85),
        '500',
        palette.subheadingInk,
        1,
        geom.useMyFont
      );
    }
  }

  const alpha = settings.inkOpacity ?? 0.94;

  for (const item of page.items) {
    if (item.kind === 'blank') continue;

    if (item.kind === 'diagram') {
      const topY = topHeaderHeight + item.slotOffset * lineHeight;
      const diagH = item.rowSpan * lineHeight;
      drawDiagram(
        ctx,
        item.diagram,
        marginLeft,
        topY,
        geom.contentWidth,
        diagH,
        palette,
        font.css
      );
      continue;
    }

    if (item.kind === 'image-attachment') {
      drawImageAttachmentOnCanvas(ctx, item, geom, palette, loadedImages);
      continue;
    }

    if (item.kind === 'table-row') {
      renderTableRowOnCanvas(ctx, item, geom, palette, settings);
      continue;
    }

    if (!item.segments || item.segments.length === 0) continue;

    const ruleY = topHeaderHeight + (item.slotOffset + 1) * lineHeight;
    const textY = ruleY - Math.round(lineHeight * 0.22);
    const tiltDeg = getLineTiltDeg(item.lineIndex, settings.naturalTilt);
    const tiltRad = (tiltDeg * Math.PI) / 180;

    ctx.save();
    ctx.translate(marginLeft, textY);
    if (tiltRad !== 0) ctx.rotate(tiltRad);

    const isHeading = item.kind === 'heading';
    const isSubheading = item.kind === 'subheading';
    const rowFontSize = isHeading
      ? effectiveFontSize * 1.1
      : isSubheading
      ? effectiveFontSize * 1.04
      : effectiveFontSize;

    if (item.boxStyle) {
      ctx.fillStyle = 'rgba(255, 251, 235, 0.72)';
      ctx.strokeStyle = palette.subheadingInk;
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.roundRect(0, -rowFontSize * 0.92, geom.contentWidth, lineHeight - 3, 5);
      ctx.fill();
      ctx.stroke();
    }

    let cursorX = item.boxStyle ? 12 : 0;

    if (item.highlightBg) {
      const totalRowW = measureSegmentsTotalWidth(
        ctx,
        item.segments,
        font.css,
        rowFontSize,
        item.kind,
        geom.useMyFont
      );
      drawHighlighterStroke(
        ctx,
        cursorX,
        -rowFontSize * 0.85,
        totalRowW,
        rowFontSize * 1.08,
        resolveHighlightColor(item.highlightBg, palette)
      );
    }

    const rowStartX = cursorX;
    for (const seg of item.segments) {
      const segWeight =
        seg.role === 'label' ||
        seg.role === 'callout-label' ||
        seg.role === 'emphasis' ||
        isHeading ||
        isSubheading
          ? '700'
          : '400';

      const segWidth = measureGlyphAwareText(
        ctx,
        seg.text,
        font.css,
        rowFontSize,
        segWeight,
        geom.useMyFont
      );

      const segHighlight =
        seg.highlight || (seg.role === 'inline-highlight' ? 'yellow' : null);
      if (segHighlight && !item.highlightBg) {
        drawHighlighterStroke(
          ctx,
          cursorX,
          -rowFontSize * 0.72,
          segWidth,
          rowFontSize * 0.92,
          resolveHighlightColor(segHighlight, palette)
        );
      }

      const color = resolveSegmentColor(seg.role, palette, item.inkOverride);
      drawGlyphAwareSegment(
        ctx,
        seg.text,
        cursorX,
        0,
        font.css,
        rowFontSize,
        segWeight,
        color,
        alpha,
        geom.useMyFont
      );
      cursorX += segWidth;
    }

    if (isHeading && cursorX > rowStartX) {
      drawHeadingDoubleUnderline(
        ctx,
        rowStartX,
        3.5,
        Math.min(geom.contentWidth, cursorX - rowStartX),
        palette.headingInk
      );
    } else if (isSubheading && cursorX > rowStartX) {
      ctx.strokeStyle = palette.subheadingInk;
      ctx.lineWidth = 1.1;
      ctx.beginPath();
      ctx.moveTo(rowStartX, 3);
      ctx.lineTo(Math.min(geom.contentWidth, cursorX), 3);
      ctx.stroke();
    }

    ctx.restore();
  }

  if (settings.showPageNumbers) {
    const footerText = `Page ${page.pageNumber} of ${totalPages}`;
    const fSize = Math.max(13, Math.round(effectiveFontSize * 0.72));
    const fw = measureGlyphAwareText(ctx, footerText, font.css, fSize, '500');
    drawGlyphAwareSegment(
      ctx,
      footerText,
      pageSize.widthPx - marginRight - fw,
      pageSize.heightPx - 18,
      font.css,
      fSize,
      '500',
      '#64748b',
      1
    );
  }

  return canvas;
}

function dataUrlToUint8Array(dataUrl) {
  const base64 = dataUrl.split(',')[1];
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

export function buildPdfFromJpegs(pageImages) {
  const encoder = new TextEncoder();
  const chunks = [];
  let byteOffset = 0;

  const pushBytes = (bytes) => {
    chunks.push(bytes);
    byteOffset += bytes.length;
  };
  const pushStr = (str) => pushBytes(encoder.encode(str));

  pushStr('%PDF-1.4\n');
  pushBytes(new Uint8Array([0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a]));

  const objectOffsets = [0];
  const numPages = pageImages.length;

  objectOffsets[1] = byteOffset;
  pushStr('1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n');

  const kidsRefs = pageImages.map((_, idx) => `${3 + idx * 3} 0 R`).join(' ');
  objectOffsets[2] = byteOffset;
  pushStr(`2 0 obj\n<< /Type /Pages /Kids [${kidsRefs}] /Count ${numPages} >>\nendobj\n`);

  for (let i = 0; i < numPages; i++) {
    const img = pageImages[i];
    const pageObjId = 3 + i * 3;
    const contentObjId = pageObjId + 1;
    const imageObjId = pageObjId + 2;

    const W = img.ptWidth.toFixed(2);
    const H = img.ptHeight.toFixed(2);

    objectOffsets[pageObjId] = byteOffset;
    pushStr(
      `${pageObjId} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${W} ${H}] ` +
        `/Resources << /XObject << /Im0 ${imageObjId} 0 R >> >> /Contents ${contentObjId} 0 R >>\nendobj\n`
    );

    const contentStream = `q\n${W} 0 0 ${H} 0 0 cm\n/Im0 Do\nQ\n`;
    objectOffsets[contentObjId] = byteOffset;
    pushStr(
      `${contentObjId} 0 obj\n<< /Length ${contentStream.length} >>\nstream\n${contentStream}endstream\nendobj\n`
    );

    objectOffsets[imageObjId] = byteOffset;
    pushStr(
      `${imageObjId} 0 obj\n<< /Type /XObject /Subtype /Image /Width ${img.widthPx} /Height ${img.heightPx} ` +
        `/ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${img.jpegBytes.length} >>\nstream\n`
    );
    pushBytes(img.jpegBytes);
    pushStr('\nendstream\nendobj\n');
  }

  const totalObjects = 2 + numPages * 3;
  const xrefStart = byteOffset;
  pushStr(`xref\n0 ${totalObjects + 1}\n`);
  pushStr('0000000000 65535 f \n');
  for (let id = 1; id <= totalObjects; id++) {
    const offStr = String(objectOffsets[id]).padStart(10, '0');
    pushStr(`${offStr} 00000 n \n`);
  }

  pushStr(
    `trailer\n<< /Size ${totalObjects + 1} /Root 1 0 R >>\nstartxref\n${xrefStart}\n%%EOF\n`
  );

  return new Blob(chunks, { type: 'application/pdf' });
}

async function preloadAttachmentImages(pages) {
  const map = new Map();
  const promises = [];
  for (const page of pages) {
    for (const item of page.items) {
      if (item.kind === 'image-attachment' && item.attachment && !map.has(item.attachment.id)) {
        const att = item.attachment;
        map.set(att.id, null);
        promises.push(
          new Promise((resolve) => {
            const img = new Image();
            img.onload = () => {
              map.set(att.id, img);
              resolve();
            };
            img.onerror = () => resolve();
            img.src = att.dataUrl;
          })
        );
      }
    }
  }
  await Promise.all(promises);
  return map;
}

export async function exportHandwrittenPdf(layoutResult, palette, settings, onProgress) {
  if (document.fonts && document.fonts.ready) {
    await document.fonts.ready;
  }

  const { geometry, pages } = layoutResult;
  if (geometry.useMyFont) {
    await preloadAllMyFontMasks();
  }
  const loadedImages = await preloadAttachmentImages(pages);
  const pageImages = [];
  const scale = pages.length > 35 ? 1.5 : pages.length > 16 ? 1.8 : 2.1;
  const jpegQuality = pages.length > 30 ? 0.88 : 0.92;

  for (let i = 0; i < pages.length; i++) {
    if (onProgress) onProgress(i + 1, pages.length);
    await new Promise((r) => setTimeout(r, 12));

    const canvas = renderPageToCanvas(
      pages[i],
      pages.length,
      geometry,
      palette,
      settings,
      scale,
      loadedImages
    );
    const dataUrl = canvas.toDataURL('image/jpeg', jpegQuality);
    const wPx = canvas.width;
    const hPx = canvas.height;

    // Release backing store immediately for large multi-page exports
    canvas.width = 0;
    canvas.height = 0;

    pageImages.push({
      jpegBytes: dataUrlToUint8Array(dataUrl),
      widthPx: wPx,
      heightPx: hPx,
      ptWidth: geometry.pageSize.ptWidth,
      ptHeight: geometry.pageSize.ptHeight,
    });
  }

  const pdfBlob = buildPdfFromJpegs(pageImages);
  const safeBase =
    (settings.noteTitle || 'handwritten-notes')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '') || 'handwritten-notes';
  const filename = `${safeBase}.pdf`;

  const url = URL.createObjectURL(pdfBlob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 5000);

  return { filename, pageCount: pages.length, sizeBytes: pdfBlob.size };
}
