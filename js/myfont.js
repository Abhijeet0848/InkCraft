/**
 * Custom Photo/Drawn Handwriting Profile Manager & Tint Renderer.
 * Stores normalized alpha-mask glyphs for A-Z, a-z, 0-9 (plus punctuation),
 * caches color-tinted canvases, and generates a printable A4 template sheet.
 */

const MY_FONT_STORAGE_KEY = 'inkcraft_my_handwriting_v1';

export const CHARSET_UPPER = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('');
export const CHARSET_LOWER = 'abcdefghijklmnopqrstuvwxyz'.split('');
export const CHARSET_DIGITS = '0123456789'.split('');
export const ALL_TEMPLATE_CHARS = [
  ...CHARSET_UPPER,
  ...CHARSET_LOWER,
  ...CHARSET_DIGITS,
];

// Canonical normalized box height for stored glyph masks
export const NORM_BOX_H = 72;
export const NORM_BASELINE_Y = 52; // 72% down from top, leaves room for descenders (g, j, p, q, y)

const profile = {
  name: 'My Handwriting',
  glyphs: {}, // char -> { maskDataUrl, width, height, baselineY, advanceRatio }
};

const imageCache = new Map(); // char -> HTMLImageElement (loaded mask)
const tintCache = new Map();  // `${char}|${color}|${bold}` -> HTMLCanvasElement

export function getMyFontProfile() {
  return profile;
}

export function getMyFontGlyphCount() {
  return Object.keys(profile.glyphs).length;
}

export function hasMyFontGlyph(ch) {
  return Boolean(profile.glyphs[ch]);
}

export function setMyFontGlyph(ch, glyphData) {
  profile.glyphs[ch] = glyphData;
  // Clear caches for this char
  imageCache.delete(ch);
  for (const key of Array.from(tintCache.keys())) {
    if (key.startsWith(`${ch}|`)) tintCache.delete(key);
  }

  // Preload HTMLImageElement immediately
  if (typeof Image !== 'undefined' && glyphData.maskDataUrl) {
    const img = new Image();
    img.src = glyphData.maskDataUrl;
    imageCache.set(ch, img);
  }
}

export function removeMyFontGlyph(ch) {
  delete profile.glyphs[ch];
  imageCache.delete(ch);
  for (const key of Array.from(tintCache.keys())) {
    if (key.startsWith(`${ch}|`)) tintCache.delete(key);
  }
}

export function clearMyFontProfile() {
  profile.glyphs = {};
  imageCache.clear();
  tintCache.clear();
  saveMyFontProfile();
}

export function saveMyFontProfile() {
  try {
    localStorage.setItem(MY_FONT_STORAGE_KEY, JSON.stringify(profile));
    return true;
  } catch {
    return false;
  }
}

export function loadMyFontProfile() {
  try {
    const raw = localStorage.getItem(MY_FONT_STORAGE_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw);
    if (parsed && parsed.glyphs && typeof parsed.glyphs === 'object') {
      profile.name = parsed.name || 'My Handwriting';
      profile.glyphs = parsed.glyphs;
      preloadAllMyFontMasks();
    }
  } catch {
    // Ignore storage errors
  }
}

export function importMyFontJson(jsonString) {
  const parsed = JSON.parse(jsonString);
  if (!parsed || typeof parsed.glyphs !== 'object') {
    throw new Error('Invalid handwriting JSON file');
  }
  profile.name = parsed.name || 'My Handwriting';
  profile.glyphs = parsed.glyphs;
  imageCache.clear();
  tintCache.clear();
  preloadAllMyFontMasks();
  saveMyFontProfile();
  return Object.keys(profile.glyphs).length;
}

export function exportMyFontJson() {
  return JSON.stringify(profile, null, 2);
}

export async function preloadAllMyFontMasks() {
  if (typeof Image === 'undefined') return;
  const tasks = [];
  for (const [ch, g] of Object.entries(profile.glyphs)) {
    if (!g || !g.maskDataUrl) continue;
    const existing = imageCache.get(ch);
    if (existing && existing.complete && existing.naturalWidth > 0) continue;

    tasks.push(
      new Promise((resolve) => {
        const img = new Image();
        img.onload = () => {
          imageCache.set(ch, img);
          resolve();
        };
        img.onerror = () => resolve();
        img.src = g.maskDataUrl;
      })
    );
  }
  await Promise.all(tasks);
}

/**
 * Measures advance width in px for a character in My Handwriting at given fontSizePx.
 */
export function measureMyFontChar(ch, fontSizePx) {
  const g = profile.glyphs[ch];
  if (!g) return null;
  // Scale so NORM_BOX_H corresponds to ~1.48 * fontSizePx (ascender-to-descender em-box)
  return Math.max(fontSizePx * 0.24, g.advanceRatio * fontSizePx);
}

function getTintedGlyphCanvas(ch, colorHex, isBold) {
  const key = `${ch}|${colorHex}|${isBold ? 1 : 0}`;
  if (tintCache.has(key)) return tintCache.get(key);

  const g = profile.glyphs[ch];
  const img = imageCache.get(ch);
  if (!g || !img || !img.complete || img.naturalWidth === 0) return null;

  const c = document.createElement('canvas');
  c.width = g.width + (isBold ? 2 : 0);
  c.height = g.height;
  const ctx = c.getContext('2d');

  ctx.drawImage(img, 0, 0);
  if (isBold) {
    ctx.globalAlpha = 0.72;
    ctx.drawImage(img, 1.1, 0);
    ctx.globalAlpha = 1;
  }

  ctx.globalCompositeOperation = 'source-in';
  ctx.fillStyle = colorHex;
  ctx.fillRect(0, 0, c.width, c.height);

  tintCache.set(key, c);
  return c;
}

/**
 * Draws a single character from My Handwriting onto ctx at (x, baselineY).
 * Returns the advance width used.
 */
export function drawMyFontChar(ctx, ch, x, baselineY, fontSizePx, colorHex, isBold, alpha = 0.95) {
  const g = profile.glyphs[ch];
  if (!g) return null;

  const tinted = getTintedGlyphCanvas(ch, colorHex, isBold);
  const scale = (fontSizePx * 1.48) / NORM_BOX_H;
  const adv = measureMyFontChar(ch, fontSizePx);

  if (tinted) {
    const drawW = tinted.width * scale;
    const drawH = tinted.height * scale;
    const drawY = baselineY - g.baselineY * scale;
    const drawX = x + Math.max(0, (adv - drawW) * 0.35);

    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.drawImage(tinted, drawX, drawY, drawW, drawH);
    ctx.restore();
  }

  return adv;
}

/**
 * Template Sheet Geometry (normalized in 0..1 coordinates for 8x8 grid).
 * 62 cells used (A-Z, a-z, 0-9), 2 spare cells at end.
 */
export const TEMPLATE_SPEC = {
  width: 1654,
  height: 2339,
  cols: 8,
  rows: 8,
  // Bounding rectangle defined by centers of the 4 corner calibration squares
  markerRect: {
    left: 110,
    top: 230,
    right: 1544,
    bottom: 2210,
  },
  headerRatio: 0.24, // top 24% of each cell holds the character label
};

/**
 * Generates a crisp printable A4 template image (PNG dataURL) with 4 black
 * corner alignment squares and 62 labeled boxes for A-Z, a-z, 0-9.
 */
export function generateTemplateSheetDataUrl() {
  const { width, height, cols, rows, markerRect, headerRatio } = TEMPLATE_SPEC;
  const c = document.createElement('canvas');
  c.width = width;
  c.height = height;
  const ctx = c.getContext('2d');

  // Crisp white sheet
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, width, height);

  // Instructions Header
  ctx.fillStyle = '#0f172a';
  ctx.font = '700 40px Inter, Arial, sans-serif';
  ctx.fillText('InkCraft — My Handwriting Template Sheet', 110, 95);

  ctx.fillStyle = '#475569';
  ctx.font = '500 24px Inter, Arial, sans-serif';
  ctx.fillText(
    'Write each letter & number clearly inside its white box with a dark blue or black pen.',
    110,
    138
  );
  ctx.fillText(
    'Keep strokes on the faint dashed baseline. Take a clear photo including all 4 black corner squares.',
    110,
    172
  );

  // 4 Solid Black Corner Registration Squares
  const sq = 34;
  const corners = [
    [markerRect.left, markerRect.top],
    [markerRect.right, markerRect.top],
    [markerRect.left, markerRect.bottom],
    [markerRect.right, markerRect.bottom],
  ];
  ctx.fillStyle = '#000000';
  for (const [cx, cy] of corners) {
    ctx.fillRect(cx - sq / 2, cy - sq / 2, sq, sq);
  }

  // Inner Grid Bounds (inset slightly inside the 4 corner markers)
  const gridLeft = markerRect.left + 26;
  const gridTop = markerRect.top + 26;
  const gridW = markerRect.right - markerRect.left - 52;
  const gridH = markerRect.bottom - markerRect.top - 52;
  const cellW = gridW / cols;
  const cellH = gridH / rows;

  for (let idx = 0; idx < ALL_TEMPLATE_CHARS.length; idx++) {
    const ch = ALL_TEMPLATE_CHARS[idx];
    const r = Math.floor(idx / cols);
    const col = idx % cols;
    const x = gridLeft + col * cellW;
    const y = gridTop + r * cellH;
    const headH = cellH * headerRatio;

    // Header label strip (light sky blue, excluded during ink extraction)
    ctx.fillStyle = '#e0f2fe';
    ctx.fillRect(x, y, cellW, headH);

    // Outer box
    ctx.strokeStyle = '#64748b';
    ctx.lineWidth = 2;
    ctx.strokeRect(x, y, cellW, cellH);

    // Divider below label
    ctx.beginPath();
    ctx.moveTo(x, y + headH);
    ctx.lineTo(x + cellW, y + headH);
    ctx.stroke();

    // Label text
    ctx.fillStyle = '#0369a1';
    ctx.font = '700 28px Inter, Arial, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(ch, x + cellW / 2, y + headH / 2 + 1);

    // Faint dashed writing baseline inside writing area (72% down writing area)
    const writeY = y + headH;
    const writeH = cellH - headH;
    const baseLineY = writeY + writeH * 0.72;
    ctx.save();
    ctx.strokeStyle = '#bae6fd';
    ctx.lineWidth = 1.5;
    ctx.setLineDash([6, 6]);
    ctx.beginPath();
    ctx.moveTo(x + 12, baseLineY);
    ctx.lineTo(x + cellW - 12, baseLineY);
    ctx.stroke();
    ctx.restore();
  }

  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';

  return c.toDataURL('image/png');
}
