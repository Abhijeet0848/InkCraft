/**
 * Auto-Detected Hand-Drawn Memory Diagrams (Flowcharts, Hierarchy Ladders, Topic Mind-Maps).
 * Never alters user text — attaches visual connection diagrams below matching lines/sections
 * to make complex sequences, hierarchies, and unit structures easy to remember.
 */

import { getRunFont, splitGlyphRuns } from './glyphs.js';

const NODE_FILLS = [
  'rgba(254, 240, 138, 0.44)', // warm yellow
  'rgba(186, 230, 253, 0.44)', // sky blue
  'rgba(167, 243, 208, 0.44)', // mint green
  'rgba(251, 207, 232, 0.44)', // pastel pink
  'rgba(221, 214, 254, 0.44)', // soft lavender
  'rgba(254, 215, 170, 0.44)', // peach
];

const NODE_STROKES = [
  '#b45309',
  '#0369a1',
  '#047857',
  '#be185d',
  '#6d28d9',
  '#c2410c',
];

function drawGlyphTextCentered(ctx, text, cx, cy, handFontCss, fontSize, weight, color) {
  const runs = splitGlyphRuns(text);
  let totalW = 0;
  const measured = runs.map((r) => {
    const f = getRunFont(r.glyphType, handFontCss, fontSize, weight);
    ctx.font = f.css;
    const w = ctx.measureText(r.text).width;
    totalW += w;
    return { ...r, f, w };
  });

  let x = cx - totalW / 2;
  ctx.fillStyle = color;
  ctx.textBaseline = 'middle';
  for (const m of measured) {
    ctx.font = m.f.css;
    ctx.fillText(m.text, x, cy);
    x += m.w;
  }
  ctx.textBaseline = 'alphabetic';
}

function truncateToFit(ctx, text, maxW, handFontCss, fontSize, weight) {
  const runs = splitGlyphRuns(text);
  const measure = (str) => {
    let w = 0;
    for (const r of splitGlyphRuns(str)) {
      const f = getRunFont(r.glyphType, handFontCss, fontSize, weight);
      ctx.font = f.css;
      w += ctx.measureText(r.text).width;
    }
    return w;
  };

  if (measure(text) <= maxW) return text;
  const chars = Array.from(text);
  while (chars.length > 3 && measure(chars.join('') + '…') > maxW) {
    chars.pop();
  }
  return chars.join('') + '…';
}

function drawSketchyRect(ctx, x, y, w, h, r, fill, stroke, lineWidth = 1.6) {
  ctx.save();
  ctx.fillStyle = fill;
  ctx.strokeStyle = stroke;
  ctx.lineWidth = lineWidth;
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
  ctx.fill();
  ctx.stroke();

  // Subtle second hand-drawn pass for authentic sketch feel
  ctx.globalAlpha = 0.28;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.roundRect(x + 1.2, y + 0.8, w - 1.5, h - 1.2, r);
  ctx.stroke();
  ctx.restore();
}

function drawHandArrow(ctx, x1, y1, x2, y2, color, label = '') {
  ctx.save();
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = 1.8;

  ctx.beginPath();
  ctx.moveTo(x1, y1);
  const mx = (x1 + x2) / 2;
  const my = (y1 + y2) / 2 - 2;
  ctx.quadraticCurveTo(mx, my, x2, y2);
  ctx.stroke();

  const angle = Math.atan2(y2 - my, x2 - mx);
  const headLen = 7;
  ctx.beginPath();
  ctx.moveTo(x2, y2);
  ctx.lineTo(x2 - headLen * Math.cos(angle - Math.PI / 6), y2 - headLen * Math.sin(angle - Math.PI / 6));
  ctx.moveTo(x2, y2);
  ctx.lineTo(x2 - headLen * Math.cos(angle + Math.PI / 6), y2 - headLen * Math.sin(angle + Math.PI / 6));
  ctx.stroke();

  if (label) {
    ctx.font = '700 11px Inter, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(label, mx, my - 5);
  }
  ctx.restore();
}

function cleanNodeLabel(s) {
  return s
    .replace(/^["'`]+|["'`]+$/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function parseChainLine(raw) {
  let title = '';
  let body = raw.trim();

  // Strip prefix like "Sequence: A -> B -> C" or "Mnemonic: ..."
  const colonIdx = body.indexOf(':');
  if (colonIdx > 0 && colonIdx < 36 && !/^https?:/i.test(body)) {
    const afterColon = body.slice(colonIdx + 1).trim();
    if (afterColon.includes('→') || afterColon.includes('->')) {
      title = body.slice(0, colonIdx).trim();
      body = afterColon;
    }
  }

  // Must have at least 2 arrows (3+ nodes) and not be comma-separated FD rules
  if (/,[ ]*[A-Za-z0-9_]+\s*→/.test(body)) return null;

  const arrowParts = body.split(/\s*(?:→|->)\s*/);
  if (arrowParts.length >= 3 && arrowParts.length <= 9) {
    const nodes = arrowParts.map(cleanNodeLabel).filter(Boolean);
    if (
      nodes.length >= 3 &&
      nodes.every((n) => n.length >= 1 && n.length <= 42)
    ) {
      return { kind: 'flow', title: title || 'Connection Flow', nodes };
    }
  }

  return null;
}

function parseHierarchyLine(raw) {
  let title = '';
  let body = raw.trim();

  const colonIdx = body.indexOf(':');
  if (colonIdx > 0 && colonIdx < 36) {
    const afterColon = body.slice(colonIdx + 1).trim();
    if (/[<⊊⊂⊆⊇⊃>]/.test(afterColon)) {
      title = body.slice(0, colonIdx).trim();
      body = afterColon;
    }
  }

  // Match chains with ⊊, ⊆, ⊇, <, >
  const opMatch = body.match(/\s+(⊊|⊆|⊇|⊂|⊃|<|>)\s+/g);
  if (!opMatch || opMatch.length < 2 || opMatch.length > 8) return null;

  // Split preserving operators
  const parts = body.split(/\s+(⊊|⊆|⊇|⊂|⊃|<|>)\s+/);
  const nodes = [];
  const ops = [];
  for (let i = 0; i < parts.length; i++) {
    if (i % 2 === 0) nodes.push(cleanNodeLabel(parts[i]));
    else ops.push(parts[i]);
  }

  if (
    nodes.length >= 3 &&
    nodes.every((n) => n.length >= 2 && n.length <= 36 && /[a-zA-Z]/.test(n))
  ) {
    return {
      kind: 'hierarchy',
      title: title || 'Hierarchy Ladder',
      nodes,
      ops,
    };
  }
  return null;
}

function isMajorUnitHeading(line) {
  const t = line.raw.trim();
  if (!t) return false;
  return (
    /^(?:📘|📕|📗|📙|🧩|💡)?\s*(?:UNIT|CHAPTER|MODULE|PART)\s+\d+/i.test(t) ||
    /^#\s+/.test(t)
  );
}

function isTopicSubheading(line) {
  const t = line.raw.trim();
  if (!t || t.length > 72) return false;
  if (/^\d+\.\s+[A-Z]/.test(t) && !t.endsWith('.')) return true;
  if (/^##\s+/.test(t)) return true;
  return false;
}

/**
 * Scans parsed lines and returns a map: { [lineIndex]: Array<DiagramSpec> }
 */
export function extractDiagrams(parsedLines, settings) {
  const map = new Map();
  const addDiagram = (idx, spec) => {
    if (!map.has(idx)) map.set(idx, []);
    map.get(idx).push(spec);
  };

  const seenFingerprints = new Set();

  // 1. Flowchains & Hierarchies
  if (settings.autoDiagrams) {
    for (const line of parsedLines) {
      if (line.kind === 'blank' || line.kind === 'table-row') continue;
      const flow = parseChainLine(line.raw);
      if (flow) {
        const fp = 'flow:' + flow.nodes.join('|').toLowerCase();
        if (!seenFingerprints.has(fp)) {
          seenFingerprints.add(fp);
          addDiagram(line.index, flow);
        }
        continue;
      }

      const hier = parseHierarchyLine(line.raw);
      if (hier) {
        const fp = 'hier:' + hier.nodes.join('|').toLowerCase();
        if (!seenFingerprints.has(fp)) {
          seenFingerprints.add(fp);
          addDiagram(line.index, hier);
        }
      }
    }
  }

  // 2. Unit / Major Section Mind-Maps
  if (settings.sectionMindMaps) {
    for (let i = 0; i < parsedLines.length; i++) {
      const line = parsedLines[i];
      if (!isMajorUnitHeading(line)) continue;

      const topics = [];
      for (let j = i + 1; j < parsedLines.length; j++) {
        if (isMajorUnitHeading(parsedLines[j])) break;
        if (isTopicSubheading(parsedLines[j])) {
          topics.push(
            parsedLines[j].raw
              .trim()
              .replace(/^##\s+/, '')
              .replace(/\s*—.*$/, '')
              .trim()
          );
        }
      }

      if (topics.length >= 2 && topics.length <= 10) {
        const hubLabel = line.raw
          .trim()
          .replace(/^#\s+/, '')
          .replace(/\s*—.*$/, '')
          .trim();
        addDiagram(line.index, {
          kind: 'mindmap',
          title: 'Unit Connection Map',
          hub: hubLabel,
          branches: topics,
        });
      }
    }
  }

  return map;
}

/**
 * Returns diagram height as an exact integer multiple of lineHeight
 * so ruled notebook lines stay aligned below every diagram.
 */
export function getDiagramRowSpan(diagram, lineHeight) {
  let targetPx = 112;
  if (diagram.kind === 'flow') {
    const rows = diagram.nodes.length > 4 ? 2 : 1;
    targetPx = rows === 1 ? 94 : 156;
  } else if (diagram.kind === 'hierarchy') {
    const rows = diagram.nodes.length > 4 ? 2 : 1;
    targetPx = rows === 1 ? 98 : 158;
  } else if (diagram.kind === 'mindmap') {
    const pairs = Math.ceil(diagram.branches.length / 2);
    targetPx = Math.max(132, 62 + pairs * 34);
  }
  return Math.max(3, Math.ceil(targetPx / lineHeight));
}

/**
 * Renders a hand-drawn connection diagram onto any Canvas2D context
 * (used identically by both Live DOM Preview canvases and PDF Export canvases).
 */
export function drawDiagram(ctx, diagram, x, y, width, height, palette, handFontCss) {
  ctx.save();

  // Card background
  const padY = 6;
  const cardH = height - padY * 2;
  const cardY = y + padY;

  drawSketchyRect(
    ctx,
    x,
    cardY,
    width,
    cardH,
    10,
    'rgba(255, 255, 255, 0.86)',
    'rgba(100, 116, 139, 0.45)',
    1.3
  );

  // Top badge
  const badgeText =
    diagram.kind === 'flow'
      ? `🔗 ${diagram.title}`
      : diagram.kind === 'hierarchy'
      ? `📶 ${diagram.title}`
      : `🧠 ${diagram.title}`;

  ctx.save();
  const badgeW = Math.min(width - 24, 240);
  drawSketchyRect(
    ctx,
    x + 12,
    cardY + 7,
    badgeW,
    20,
    6,
    palette.highlightYellow,
    palette.subheadingInk,
    1.1
  );
  drawGlyphTextCentered(
    ctx,
    truncateToFit(ctx, badgeText, badgeW - 14, handFontCss, 12.5, '700'),
    x + 12 + badgeW / 2,
    cardY + 17.5,
    handFontCss,
    12.5,
    '700',
    palette.headingInk
  );
  ctx.restore();

  const innerX = x + 14;
  const innerY = cardY + 34;
  const innerW = width - 28;
  const innerH = cardH - 42;

  if (diagram.kind === 'flow' || diagram.kind === 'hierarchy') {
    const nodes = diagram.nodes;
    const ops = diagram.ops || [];
    const maxPerRow = nodes.length <= 4 ? nodes.length : Math.ceil(nodes.length / 2);
    const numRows = Math.ceil(nodes.length / maxPerRow);
    const arrowGap = 24;
    const rowH = Math.min(44, Math.floor((innerH - (numRows - 1) * 16) / numRows));

    const centers = [];

    for (let r = 0; r < numRows; r++) {
      const start = r * maxPerRow;
      const slice = nodes.slice(start, start + maxPerRow);
      const count = slice.length;
      const boxW = Math.floor((innerW - (count - 1) * arrowGap) / count);
      const boxY =
        innerY +
        (numRows === 1
          ? Math.floor((innerH - rowH) / 2)
          : r * (rowH + 16));

      for (let c = 0; c < count; c++) {
        const globalIdx = start + c;
        const boxX = innerX + c * (boxW + arrowGap);
        const fill = NODE_FILLS[globalIdx % NODE_FILLS.length];
        const stroke = NODE_STROKES[globalIdx % NODE_STROKES.length];

        drawSketchyRect(ctx, boxX, boxY, boxW, rowH, 8, fill, stroke, 1.5);

        const fontSize = boxW < 105 ? 12.5 : 14;
        const label = truncateToFit(
          ctx,
          slice[c],
          boxW - 12,
          handFontCss,
          fontSize,
          '700'
        );
        drawGlyphTextCentered(
          ctx,
          label,
          boxX + boxW / 2,
          boxY + rowH / 2,
          handFontCss,
          fontSize,
          '700',
          palette.bodyInk
        );

        centers.push({
          x: boxX,
          y: boxY,
          w: boxW,
          h: rowH,
          row: r,
        });
      }
    }

    // Draw connectors
    for (let i = 0; i < centers.length - 1; i++) {
      const a = centers[i];
      const b = centers[i + 1];
      const opLabel = diagram.kind === 'hierarchy' ? ops[i] || '<' : '';

      if (a.row === b.row) {
        drawHandArrow(
          ctx,
          a.x + a.w + 2,
          a.y + a.h / 2,
          b.x - 2,
          b.y + b.h / 2,
          palette.subheadingInk,
          opLabel
        );
      } else {
        // Snake connector from end of row 1 to start of row 2
        ctx.save();
        ctx.strokeStyle = palette.subheadingInk;
        ctx.lineWidth = 1.6;
        ctx.setLineDash([4, 3]);
        const startX = a.x + a.w / 2;
        const startY = a.y + a.h;
        const endX = b.x + b.w / 2;
        const endY = b.y;
        const midY = (startY + endY) / 2;
        ctx.beginPath();
        ctx.moveTo(startX, startY);
        ctx.lineTo(startX, midY);
        ctx.lineTo(endX, midY);
        ctx.lineTo(endX, endY - 2);
        ctx.stroke();
        ctx.setLineDash([]);
        drawHandArrow(ctx, endX, endY - 8, endX, endY - 1, palette.subheadingInk, opLabel);
        ctx.restore();
      }
    }
  } else if (diagram.kind === 'mindmap') {
    const branches = diagram.branches;
    const leftCount = Math.ceil(branches.length / 2);
    const leftItems = branches.slice(0, leftCount);
    const rightItems = branches.slice(leftCount);

    const hubW = Math.min(180, Math.round(innerW * 0.27));
    const hubH = 44;
    const hubX = innerX + Math.round((innerW - hubW) / 2);
    const hubY = innerY + Math.round((innerH - hubH) / 2);

    const sideColW = Math.round((innerW - hubW - 64) / 2);

    const drawSide = (items, isLeft) => {
      if (items.length === 0) return;
      const itemH = Math.min(30, Math.floor((innerH - (items.length - 1) * 6) / items.length));
      const totalStackH = items.length * itemH + (items.length - 1) * 6;
      const startY = innerY + Math.floor((innerH - totalStackH) / 2);

      items.forEach((label, idx) => {
        const bx = isLeft ? innerX : innerX + innerW - sideColW;
        const by = startY + idx * (itemH + 6);
        const colorIdx = (isLeft ? idx : idx + leftItems.length) % NODE_FILLS.length;

        // Curved branch line from hub to node
        ctx.save();
        ctx.strokeStyle = NODE_STROKES[colorIdx];
        ctx.lineWidth = 1.7;
        const hx = isLeft ? hubX : hubX + hubW;
        const hy = hubY + hubH / 2;
        const nx = isLeft ? bx + sideColW : bx;
        const ny = by + itemH / 2;
        const cp1x = hx + (isLeft ? -24 : 24);
        const cp2x = nx + (isLeft ? 24 : -24);
        ctx.beginPath();
        ctx.moveTo(hx, hy);
        ctx.bezierCurveTo(cp1x, hy, cp2x, ny, nx, ny);
        ctx.stroke();
        ctx.restore();

        drawSketchyRect(
          ctx,
          bx,
          by,
          sideColW,
          itemH,
          7,
          NODE_FILLS[colorIdx],
          NODE_STROKES[colorIdx],
          1.4
        );
        const txt = truncateToFit(ctx, label, sideColW - 10, handFontCss, 12.5, '700');
        drawGlyphTextCentered(
          ctx,
          txt,
          bx + sideColW / 2,
          by + itemH / 2,
          handFontCss,
          12.5,
          '700',
          palette.bodyInk
        );
      });
    };

    drawSide(leftItems, true);
    drawSide(rightItems, false);

    // Draw Central Hub on top
    drawSketchyRect(
      ctx,
      hubX,
      hubY,
      hubW,
      hubH,
      20,
      'rgba(254, 240, 138, 0.9)',
      palette.headingInk,
      2
    );
    const hubTxt = truncateToFit(ctx, diagram.hub, hubW - 14, handFontCss, 14, '700');
    drawGlyphTextCentered(
      ctx,
      hubTxt,
      hubX + hubW / 2,
      hubY + hubH / 2,
      handFontCss,
      14,
      '700',
      palette.headingInk
    );
  }

  ctx.restore();
}
