/**
 * Interactive DOM Live Preview Renderer.
 * Mirrors the exact pagination, glyph-aware typography, tables, and
 * hand-drawn connection diagrams of the Canvas PDF exporter.
 */

import { drawDiagram, getLineTiltDeg, getRunFont, splitGlyphRuns } from './layout.js';
import { drawMyFontChar, measureMyFontChar } from './myfont.js';
import { resolveHighlightColor, resolveSegmentColor } from './pdf.js';

function buildPaperCssBackground(geom, settings) {
  const { paper, lineHeight, topHeaderHeight, marginLeft } = geom;
  const layers = [];

  if (paper.pattern === 'ruled') {
    layers.push(
      `repeating-linear-gradient(to bottom, transparent 0px, transparent ${lineHeight - 1}px, ${paper.ruleColor} ${lineHeight - 1}px, ${paper.ruleColor} ${lineHeight}px)`
    );
  } else if (paper.pattern === 'grid') {
    const step = Math.max(20, Math.round(lineHeight * 0.75));
    layers.push(
      `linear-gradient(to right, ${paper.ruleColor} 1px, transparent 1px)`,
      `linear-gradient(to bottom, ${paper.ruleColor} 1px, transparent 1px)`
    );
    return {
      backgroundColor: paper.bg,
      backgroundImage: layers.join(', '),
      backgroundSize: `${step}px ${step}px`,
      backgroundPosition: '0 0',
    };
  } else if (paper.pattern === 'dotted') {
    const step = Math.max(20, Math.round(lineHeight * 0.75));
    return {
      backgroundColor: paper.bg,
      backgroundImage: `radial-gradient(${paper.ruleColor} 1.25px, transparent 1.25px)`,
      backgroundSize: `${step}px ${step}px`,
      backgroundPosition: `${Math.round(step / 2)}px ${Math.round(step / 2)}px`,
    };
  }

  return {
    backgroundColor: paper.bg,
    backgroundImage: layers.join(', ') || 'none',
    backgroundSize: paper.pattern === 'ruled' ? `100% ${lineHeight}px` : 'auto',
    backgroundPosition: paper.pattern === 'ruled' ? `0 ${topHeaderHeight}px` : '0 0',
    marginLineX: paper.showMargin ? marginLeft - 14 : null,
    wideMargin: !!(paper.wideMargin || paper.doubleMargin),
    marginColor: paper.marginColor,
  };
}

function appendGlyphAwareText(
  parentEl,
  text,
  handFontCss,
  fontSize,
  weight,
  color,
  alpha,
  useMyFont = false
) {
  const runs = splitGlyphRuns(text, useMyFont);
  const isBold = weight === '700' || Number(weight) >= 600;

  for (const run of runs) {
    if (run.glyphType === 'myfont') {
      let totalW = 0;
      for (const ch of run.text) {
        totalW += measureMyFontChar(ch, fontSize) ?? fontSize * 0.5;
      }
      const cssW = Math.max(2, Math.ceil(totalW));
      const cssH = Math.ceil(fontSize * 1.55);
      const baseY = Math.round(fontSize * 1.12);
      const dpr = 2;

      const c = document.createElement('canvas');
      c.width = cssW * dpr;
      c.height = cssH * dpr;
      c.style.width = `${cssW}px`;
      c.style.height = `${cssH}px`;
      c.style.display = 'inline-block';
      c.style.verticalAlign = `${-(cssH - baseY)}px`;

      const ctx = c.getContext('2d');
      ctx.scale(dpr, dpr);
      let cx = 0;
      for (const ch of run.text) {
        const adv = drawMyFontChar(ctx, ch, cx, baseY, fontSize, color, isBold, alpha ?? 0.94);
        cx += adv ?? fontSize * 0.5;
      }
      parentEl.appendChild(c);
      continue;
    }

    const rf = getRunFont(run.glyphType, handFontCss, fontSize, weight);
    const span = document.createElement('span');
    span.textContent = run.text;
    span.style.fontFamily = rf.fontFamily;
    span.style.fontSize = `${rf.fontSize}px`;
    span.style.fontWeight = rf.fontWeight;
    span.style.color = color;
    if (run.glyphType === 'emoji') {
      span.style.opacity = '1';
    } else if (alpha != null) {
      span.style.opacity = String(alpha);
    }
    parentEl.appendChild(span);
  }
}

function renderTableRowDom(item, geom, palette, settings) {
  const { lineHeight, font } = geom;
  const rowEl = document.createElement('div');
  rowEl.className = 'note-table-row';
  if (item.isTableHeader) rowEl.classList.add('is-header');

  rowEl.style.top = `${item.slotOffset * lineHeight}px`;
  rowEl.style.height = `${item.rowSpan * lineHeight}px`;
  rowEl.dataset.lineIndex = String(item.lineIndex);

  const alpha = settings.inkOpacity ?? 0.94;

  item.colWidths.forEach((colW, cIdx) => {
    const cellEl = document.createElement('div');
    cellEl.className = 'note-table-cell';
    cellEl.style.width = `${colW}px`;

    const cellLines = item.wrappedCells[cIdx] || [];
    cellLines.forEach((segs, lIdx) => {
      const lineDiv = document.createElement('div');
      lineDiv.className = 'note-table-cell-line';
      lineDiv.style.height = `${lineHeight}px`;
      lineDiv.style.lineHeight = `${lineHeight}px`;
      lineDiv.style.top = `${lIdx * lineHeight}px`;

      for (const seg of segs) {
        const weight =
          item.isTableHeader || cIdx === 0 || seg.role === 'label' ? '700' : '400';
        const color = resolveSegmentColor(seg.role, palette, null);
        appendGlyphAwareText(
          lineDiv,
          seg.text,
          font.css,
          item.tableFontSize,
          weight,
          color,
          alpha,
          geom.useMyFont
        );
      }
      cellEl.appendChild(lineDiv);
    });

    rowEl.appendChild(cellEl);
  });

  return rowEl;
}

function renderDiagramDom(item, geom, palette, callbacks) {
  const { lineHeight, contentWidth, font } = geom;
  const diagH = item.rowSpan * lineHeight;
  const wrap = document.createElement('div');
  wrap.className = 'note-diagram-slot';
  wrap.style.top = `${item.slotOffset * lineHeight}px`;
  wrap.style.width = `${contentWidth}px`;
  wrap.style.height = `${diagH}px`;

  const canvas = document.createElement('canvas');
  const dpr = 2;
  canvas.width = Math.round(contentWidth * dpr);
  canvas.height = Math.round(diagH * dpr);
  canvas.style.width = `${contentWidth}px`;
  canvas.style.height = `${diagH}px`;

  const ctx = canvas.getContext('2d');
  ctx.scale(dpr, dpr);
  drawDiagram(ctx, item.diagram, 0, 0, contentWidth, diagH, palette, font.css);

  wrap.appendChild(canvas);

  if (item.attachmentId && callbacks && callbacks.onRemoveAttachment) {
    const delBtn = document.createElement('button');
    delBtn.type = 'button';
    delBtn.className = 'attachment-remove-btn no-print';
    delBtn.textContent = '✕ Remove';
    delBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      callbacks.onRemoveAttachment(item.attachmentId);
    });
    wrap.appendChild(delBtn);
  }

  return wrap;
}

function renderImageAttachmentDom(item, geom, palette, callbacks) {
  const { lineHeight, contentWidth, font } = geom;
  const att = item.attachment;
  const slotH = item.rowSpan * lineHeight;

  const wrap = document.createElement('div');
  wrap.className = 'note-image-slot';
  wrap.style.top = `${item.slotOffset * lineHeight}px`;
  wrap.style.width = `${contentWidth}px`;
  wrap.style.height = `${slotH}px`;

  const inner = document.createElement('div');
  inner.className = 'note-image-inner';
  if (!att.blendPaper) inner.classList.add('has-frame');

  const maxW =
    att.size === 'small'
      ? contentWidth * 0.56
      : att.size === 'large'
      ? contentWidth
      : contentWidth * 0.82;
  const captionH = att.caption ? 22 : 0;
  const availH = Math.max(40, slotH - 12 - captionH);

  const img = document.createElement('img');
  img.src = att.dataUrl;
  img.alt = att.caption || 'Inserted note image';
  img.style.maxWidth = `${Math.round(maxW)}px`;
  img.style.maxHeight = `${Math.round(availH)}px`;
  if (att.blendPaper) {
    img.style.mixBlendMode = 'multiply';
  }
  inner.appendChild(img);
  wrap.appendChild(inner);

  if (att.caption) {
    const cap = document.createElement('div');
    cap.className = 'note-image-caption';
    appendGlyphAwareText(
      cap,
      att.caption,
      font.css,
      Math.max(13, Math.round(geom.effectiveFontSize * 0.84)),
      '700',
      palette.subheadingInk,
      0.95
    );
    wrap.appendChild(cap);
  }

  if (callbacks && callbacks.onRemoveAttachment) {
    const delBtn = document.createElement('button');
    delBtn.type = 'button';
    delBtn.className = 'attachment-remove-btn no-print';
    delBtn.textContent = '✕ Remove';
    delBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      callbacks.onRemoveAttachment(att.id);
    });
    wrap.appendChild(delBtn);
  }

  return wrap;
}

export function renderPreviewPages(container, layoutResult, palette, settings, callbacks) {
  const { geometry, pages, totalPages } = layoutResult;
  const {
    pageSize,
    font,
    effectiveFontSize,
    lineHeight,
    marginLeft,
    marginRight,
    topHeaderHeight,
  } = geometry;

  const bgInfo = buildPaperCssBackground(geometry, settings);
  container.innerHTML = '';

  const fragment = document.createDocumentFragment();
  const alpha = settings.inkOpacity ?? 0.94;

  for (const page of pages) {
    const sheet = document.createElement('article');
    sheet.className = 'note-page';
    sheet.style.width = `${pageSize.widthPx}px`;
    sheet.style.height = `${pageSize.heightPx}px`;
    sheet.style.backgroundColor = bgInfo.backgroundColor;
    sheet.style.backgroundImage = bgInfo.backgroundImage;
    sheet.style.backgroundSize = bgInfo.backgroundSize;
    sheet.style.backgroundPosition = bgInfo.backgroundPosition;
    sheet.style.fontFamily = font.css;
    sheet.dataset.pageNumber = String(page.pageNumber);

    if (geometry.paper.pattern === 'ruled') {
      const topBlank = document.createElement('div');
      topBlank.className = 'paper-top-blank';
      topBlank.style.height = `${topHeaderHeight}px`;
      topBlank.style.backgroundColor = bgInfo.backgroundColor;
      sheet.appendChild(topBlank);

      if (settings.showHeader) {
        const headerRule = document.createElement('div');
        headerRule.className = 'paper-header-double-line';
        headerRule.style.top = `${topHeaderHeight - 10}px`;
        headerRule.style.borderColor = geometry.paper.marginColor;
        sheet.appendChild(headerRule);
      }
    }

    if (geometry.paper.showMargin && bgInfo.marginLineX != null) {
      const mLine = document.createElement('div');
      mLine.className = 'paper-margin-line';
      mLine.style.left = `${bgInfo.marginLineX}px`;
      mLine.style.borderColor = bgInfo.marginColor;
      if (bgInfo.wideMargin) mLine.classList.add('wide-double');
      sheet.appendChild(mLine);
    }

    if (settings.spiralHoles) {
      const spiralCol = document.createElement('div');
      spiralCol.className = 'spiral-holes';
      const count = Math.floor((pageSize.heightPx - 60) / 44);
      for (let h = 0; h < count; h++) {
        const hole = document.createElement('span');
        hole.className = 'spiral-hole';
        hole.style.top = `${34 + h * 44}px`;
        spiralCol.appendChild(hole);
      }
      sheet.appendChild(spiralCol);
    }

    if (settings.showHeader) {
      const header = document.createElement('div');
      header.className = 'note-page-header';
      header.style.height = `${topHeaderHeight}px`;
      header.style.paddingLeft = `${marginLeft}px`;
      header.style.paddingRight = `${marginRight}px`;

      const titleEl = document.createElement('div');
      titleEl.className = 'note-header-title';
      appendGlyphAwareText(
        titleEl,
        (settings.noteTitle || 'Study Notes').trim(),
        font.css,
        Math.round(effectiveFontSize * 1.12),
        '700',
        palette.headingInk,
        1,
        geometry.useMyFont
      );

      const dateEl = document.createElement('div');
      dateEl.className = 'note-header-date';
      appendGlyphAwareText(
        dateEl,
        (settings.noteDate || '').trim(),
        font.css,
        Math.round(effectiveFontSize * 0.85),
        '500',
        palette.subheadingInk,
        1,
        geometry.useMyFont
      );

      header.appendChild(titleEl);
      header.appendChild(dateEl);
      sheet.appendChild(header);
    }

    const body = document.createElement('div');
    body.className = 'note-page-body';
    body.style.top = `${topHeaderHeight}px`;
    body.style.left = `${marginLeft}px`;
    body.style.right = `${marginRight}px`;

    for (const item of page.items) {
      if (item.kind === 'diagram') {
        body.appendChild(renderDiagramDom(item, geometry, palette, callbacks));
        continue;
      }

      if (item.kind === 'image-attachment') {
        body.appendChild(renderImageAttachmentDom(item, geometry, palette, callbacks));
        continue;
      }

      if (item.kind === 'table-row') {
        body.appendChild(renderTableRowDom(item, geometry, palette, settings));
        continue;
      }

      const rowEl = document.createElement('div');
      rowEl.className = `note-row kind-${item.kind}`;
      if (item.boxStyle) rowEl.classList.add('is-callout-box');
      if (item.override && item.override !== 'auto') rowEl.classList.add('has-override');

      rowEl.style.height = `${lineHeight}px`;
      rowEl.style.lineHeight = `${lineHeight}px`;
      rowEl.style.top = `${item.slotOffset * lineHeight}px`;
      rowEl.dataset.lineIndex = String(item.lineIndex);

      if (item.kind !== 'blank') {
        const isHeading = item.kind === 'heading';
        const isSubheading = item.kind === 'subheading';
        const rowFontSize = isHeading
          ? effectiveFontSize * 1.1
          : isSubheading
          ? effectiveFontSize * 1.04
          : effectiveFontSize;

        rowEl.style.fontSize = `${rowFontSize}px`;

        const tilt = getLineTiltDeg(item.lineIndex, settings.naturalTilt);
        if (tilt !== 0) {
          rowEl.style.transform = `rotate(${tilt.toFixed(3)}deg)`;
        }

        if (item.boxStyle) {
          rowEl.style.borderColor = palette.subheadingInk;
        }

        const contentSpan = document.createElement('span');
        contentSpan.className = 'note-row-content';
        if (isHeading) {
          contentSpan.classList.add('heading-double-underline');
          contentSpan.style.borderBottomColor = palette.headingInk;
          contentSpan.style.textDecorationColor = palette.headingInk;
        } else if (isSubheading) {
          contentSpan.classList.add('sub-underline');
          contentSpan.style.borderBottomColor = palette.subheadingInk;
        }

        if (item.highlightBg) {
          contentSpan.classList.add('has-row-highlight');
          contentSpan.style.backgroundColor = resolveHighlightColor(item.highlightBg, palette);
        }

        for (const seg of item.segments) {
          const segWrap = document.createElement('span');
          const segHighlight =
            seg.highlight || (seg.role === 'inline-highlight' ? 'yellow' : null);
          if (segHighlight && !item.highlightBg) {
            segWrap.className = 'inline-hl';
            segWrap.style.backgroundColor = resolveHighlightColor(segHighlight, palette);
          }

          const weight =
            seg.role === 'label' ||
            seg.role === 'callout-label' ||
            seg.role === 'emphasis' ||
            isHeading ||
            isSubheading
              ? '700'
              : '400';
          const color = resolveSegmentColor(seg.role, palette, item.inkOverride);

          appendGlyphAwareText(
            segWrap,
            seg.text,
            font.css,
            rowFontSize,
            weight,
            color,
            alpha,
            geometry.useMyFont
          );
          contentSpan.appendChild(segWrap);
        }

        rowEl.appendChild(contentSpan);

        rowEl.title = 'Click to customize this line’s pen color or highlight';
        rowEl.addEventListener('click', (e) => {
          e.stopPropagation();
          if (callbacks && callbacks.onLineClick) {
            callbacks.onLineClick(item.lineIndex, rowEl, e);
          }
        });
      }

      body.appendChild(rowEl);
    }

    sheet.appendChild(body);

    if (settings.showPageNumbers) {
      const footer = document.createElement('div');
      footer.className = 'note-page-footer';
      footer.style.right = `${marginRight}px`;
      appendGlyphAwareText(
        footer,
        `Page ${page.pageNumber} of ${totalPages}`,
        font.css,
        Math.max(13, Math.round(effectiveFontSize * 0.72)),
        '500',
        '#64748b',
        1,
        geometry.useMyFont
      );
      sheet.appendChild(footer);
    }

    fragment.appendChild(sheet);
  }

  container.appendChild(fragment);
}
