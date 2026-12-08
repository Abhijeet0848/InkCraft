/**
 * Glyph-aware run splitter & font resolver.
 * Supports:
 *  - 'myfont' (user's photo/drawn custom handwriting glyphs)
 *  - 'text'   (selected handwriting Google font)
 *  - 'symbol' (math, arrows, subscripts, Greek)
 *  - 'emoji'  (color emojis)
 */

import { hasMyFontGlyph, measureMyFontChar } from './myfont.js';

const EMOJI_REGEX = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{2B50}\u{2B55}\u{231A}-\u{23FF}\u{25AA}-\u{25FE}\u{FE0F}\u{200D}]/u;

// Math, arrows, logic, Greek, subscripts/superscripts, box-drawing, relational algebra
const SYMBOL_REGEX = /[\u0370-\u03FF\u2070-\u209F\u2190-\u21FF\u2200-\u22FF\u2300-\u23FF\u2500-\u257F\u27C0-\u27FF\u2900-\u297F\u2A00-\u2AFF\u00B0\u00B1\u00B7\u00D7\u00F7\u00AC\u2022\u2013\u2014\u2032\u2033]/;

export const SYMBOL_FONT_CSS =
  "'Cambria Math', 'Segoe UI Symbol', 'DejaVu Sans', 'Noto Sans Math', sans-serif";
export const EMOJI_FONT_CSS =
  "'Segoe UI Emoji', 'Apple Color Emoji', 'Noto Color Emoji', sans-serif";

export function classifyChar(ch, useMyFont = false) {
  if (useMyFont && hasMyFontGlyph(ch)) return 'myfont';
  if (EMOJI_REGEX.test(ch)) return 'emoji';
  if (SYMBOL_REGEX.test(ch)) return 'symbol';
  return 'text';
}

/**
 * Splits a string into contiguous runs of 'myfont' | 'text' | 'symbol' | 'emoji'
 * without altering or dropping any character.
 */
export function splitGlyphRuns(str, useMyFont = false) {
  if (!str) return [];
  const runs = [];
  let currentType = null;
  let buffer = '';

  for (const ch of str) {
    let type = classifyChar(ch, useMyFont);
    if ((ch === '\uFE0F' || ch === '\u200D') && currentType === 'emoji') {
      type = 'emoji';
    }

    if (currentType === null || type === currentType) {
      currentType = type;
      buffer += ch;
    } else {
      runs.push({ text: buffer, glyphType: currentType });
      currentType = type;
      buffer = ch;
    }
  }
  if (buffer) {
    runs.push({ text: buffer, glyphType: currentType });
  }
  return runs;
}

export function getRunFont(glyphType, handFontCss, fontSizePx, weight = '400') {
  if (glyphType === 'emoji') {
    const sz = Math.round(fontSizePx * 0.88 * 10) / 10;
    return {
      css: `400 ${sz}px ${EMOJI_FONT_CSS}`,
      fontFamily: EMOJI_FONT_CSS,
      fontSize: sz,
      fontWeight: '400',
    };
  }
  if (glyphType === 'symbol') {
    const sz = Math.round(fontSizePx * 0.9 * 10) / 10;
    return {
      css: `${weight} ${sz}px ${SYMBOL_FONT_CSS}`,
      fontFamily: SYMBOL_FONT_CSS,
      fontSize: sz,
      fontWeight: weight,
    };
  }
  return {
    css: `${weight} ${fontSizePx}px ${handFontCss}`,
    fontFamily: handFontCss,
    fontSize: fontSizePx,
    fontWeight: weight,
  };
}

export function measureGlyphAwareText(
  ctx,
  text,
  handFontCss,
  fontSizePx,
  weight = '400',
  useMyFont = false
) {
  const runs = splitGlyphRuns(text, useMyFont);
  let total = 0;
  for (const run of runs) {
    if (run.glyphType === 'myfont') {
      for (const ch of run.text) {
        total += measureMyFontChar(ch, fontSizePx) ?? fontSizePx * 0.5;
      }
      continue;
    }
    const f = getRunFont(run.glyphType, handFontCss, fontSizePx, weight);
    ctx.font = f.css;
    total += ctx.measureText(run.text).width;
  }
  return total;
}
