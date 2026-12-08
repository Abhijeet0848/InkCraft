/**
 * Photo & Canvas Handwriting Extractor.
 * Extracts alpha-mask glyphs from:
 *  1. Printed Template Sheet Photos (with 4-corner projective warp)
 *  2. Plain Paper Photos (shadow-normalized row & character segmentation)
 *  3. Individual character draw pad
 */

import {
  ALL_TEMPLATE_CHARS,
  NORM_BASELINE_Y,
  NORM_BOX_H,
  TEMPLATE_SPEC,
} from './myfont.js';

/**
 * Computes smooth local background luminance on a coarse grid and bilinearly
 * evaluates local brightness so uneven phone shadows on paper disappear.
 */
function buildLocalBackgroundEstimator(gray, w, h, gridCols = 20, gridRows = 26) {
  const cellW = w / gridCols;
  const cellH = h / gridRows;
  const bgGrid = new Float32Array(gridCols * gridRows);

  for (let gy = 0; gy < gridRows; gy++) {
    const y0 = Math.floor(gy * cellH);
    const y1 = Math.min(h, Math.floor((gy + 1) * cellH));
    for (let gx = 0; gx < gridCols; gx++) {
      const x0 = Math.floor(gx * cellW);
      const x1 = Math.min(w, Math.floor((gx + 1) * cellW));

      // Sample ~250 pixels per cell and take the 85th percentile brightness (paper background)
      const samples = [];
      const stepX = Math.max(1, Math.floor((x1 - x0) / 14));
      const stepY = Math.max(1, Math.floor((y1 - y0) / 14));
      for (let y = y0; y < y1; y += stepY) {
        for (let x = x0; x < x1; x += stepX) {
          samples.push(gray[y * w + x]);
        }
      }
      samples.sort((a, b) => a - b);
      const idx = Math.min(samples.length - 1, Math.floor(samples.length * 0.86));
      bgGrid[gy * gridCols + gx] = samples.length ? samples[idx] : 245;
    }
  }

  return function getBg(x, y) {
    const fx = Math.max(0, Math.min(gridCols - 1.001, (x / w) * gridCols - 0.5));
    const fy = Math.max(0, Math.min(gridRows - 1.001, (y / h) * gridRows - 0.5));
    const ix = Math.floor(fx);
    const iy = Math.floor(fy);
    const tx = fx - ix;
    const ty = fy - iy;

    const c00 = bgGrid[iy * gridCols + ix];
    const c10 = bgGrid[iy * gridCols + Math.min(gridCols - 1, ix + 1)];
    const c01 = bgGrid[Math.min(gridRows - 1, iy + 1) * gridCols + ix];
    const c11 = bgGrid[Math.min(gridRows - 1, iy + 1) * gridCols + Math.min(gridCols - 1, ix + 1)];

    return (
      c00 * (1 - tx) * (1 - ty) +
      c10 * tx * (1 - ty) +
      c01 * (1 - tx) * ty +
      c11 * tx * ty
    );
  };
}

/**
 * Computes an alpha array (0..255) for an RGBA ImageData where dark ink > 0
 * and paper background = 0, removing uneven lighting/shadows.
 */
function computeInkAlphaMap(imageData, sensitivity = 28, suppressBlueRules = false) {
  const { width: w, height: h, data } = imageData;
  const gray = new Float32Array(w * h);

  for (let i = 0; i < w * h; i++) {
    const r = data[i * 4];
    const g = data[i * 4 + 1];
    const b = data[i * 4 + 2];
    // Standard luminance
    gray[i] = 0.299 * r + 0.587 * g + 0.114 * b;
  }

  const getBg = buildLocalBackgroundEstimator(gray, w, h);
  const alpha = new Uint8Array(w * h);
  const lowThresh = Math.max(6, sensitivity * 0.55);
  const highThresh = Math.max(lowThresh + 10, sensitivity * 1.45);

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const idx = y * w + x;
      const r = data[idx * 4];
      const g = data[idx * 4 + 1];
      const b = data[idx * 4 + 2];
      const diff = getBg(x, y) - gray[idx];

      // Optional faint light-blue notebook rule suppression
      if (suppressBlueRules && b > r + 24 && b > g + 8 && diff < sensitivity * 1.4) {
        continue;
      }

      if (diff > lowThresh) {
        const t = Math.min(1, (diff - lowThresh) / (highThresh - lowThresh));
        alpha[idx] = Math.round(t * 255);
      }
    }
  }

  return alpha;
}

/**
 * Crops a character alpha region tightly, removes tiny noise speckles,
 * and scales into a normalized NORM_BOX_H mask aligned to NORM_BASELINE_Y.
 */
function normalizeGlyphRegion(alphaMap, imgW, rx, ry, rw, rh, localBaselineY) {
  // Find tight ink bounding box inside region (ignoring isolated 1px speckles)
  let minX = rw;
  let maxX = -1;
  let minY = rh;
  let maxY = -1;
  let inkPixels = 0;

  for (let y = 1; y < rh - 1; y++) {
    for (let x = 1; x < rw - 1; x++) {
      const a = alphaMap[(ry + y) * imgW + (rx + x)];
      if (a < 38) continue;

      // Require at least 1 neighbor with ink to kill isolated camera grain
      const hasNeighbor =
        alphaMap[(ry + y) * imgW + (rx + x - 1)] > 28 ||
        alphaMap[(ry + y) * imgW + (rx + x + 1)] > 28 ||
        alphaMap[(ry + y - 1) * imgW + (rx + x)] > 28 ||
        alphaMap[(ry + y + 1) * imgW + (rx + x)] > 28;
      if (!hasNeighbor) continue;

      inkPixels++;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
  }

  // Empty cell check
  if (inkPixels < 14 || maxX < minX || maxY < minY) {
    return null;
  }

  const tightW = maxX - minX + 1;
  const tightH = maxY - minY + 1;

  // Target visual height around ~38-46px inside 72px box, keeping natural proportion
  const refHeight = Math.max(20, localBaselineY * 0.72);
  let scale = (NORM_BASELINE_Y * 0.74) / refHeight;
  // Clamp scale so huge scrawls or tiny punctuation stay readable
  const maxGlyphH = NORM_BOX_H - 8;
  if (tightH * scale > maxGlyphH) {
    scale = maxGlyphH / tightH;
  }

  const destW = Math.max(8, Math.ceil(tightW * scale) + 6);
  const destH = NORM_BOX_H;

  // Map localBaselineY inside the tight crop onto NORM_BASELINE_Y
  const relBaseFromTop = localBaselineY - minY;
  let destY = Math.round(NORM_BASELINE_Y - relBaseFromTop * scale);
  // Keep completely inside [2, NORM_BOX_H - scaledH - 2]
  const scaledH = Math.ceil(tightH * scale);
  if (destY < 2) destY = 2;
  if (destY + scaledH > destH - 2) destY = Math.max(2, destH - 2 - scaledH);

  // Extract raw tightly cropped source alpha into temp canvas
  const srcCanvas = document.createElement('canvas');
  srcCanvas.width = tightW;
  srcCanvas.height = tightH;
  const sctx = srcCanvas.getContext('2d');
  const simg = sctx.createImageData(tightW, tightH);
  for (let y = 0; y < tightH; y++) {
    for (let x = 0; x < tightW; x++) {
      const a = alphaMap[(ry + minY + y) * imgW + (rx + minX + x)];
      const p = (y * tightW + x) * 4;
      simg.data[p] = 0;
      simg.data[p + 1] = 0;
      simg.data[p + 2] = 0;
      simg.data[p + 3] = a;
    }
  }
  sctx.putImageData(simg, 0, 0);

  const outCanvas = document.createElement('canvas');
  outCanvas.width = destW;
  outCanvas.height = destH;
  const octx = outCanvas.getContext('2d');
  octx.imageSmoothingEnabled = true;
  octx.imageSmoothingQuality = 'high';
  octx.drawImage(srcCanvas, 3, destY, Math.max(2, tightW * scale), Math.max(2, tightH * scale));

  // Compute natural proportional advance width in em units
  const emPx = NORM_BOX_H / 1.48;
  const advanceRatio = Math.max(0.24, Math.min(1.15, (destW - 2) / emPx));

  return {
    maskDataUrl: outCanvas.toDataURL('image/png'),
    width: destW,
    height: destH,
    baselineY: NORM_BASELINE_Y,
    advanceRatio,
  };
}

/**
 * Solves 8x8 linear system for projective homography mapping (sx,sy) -> (dx,dy).
 */
function solveHomography(srcPts, dstPts) {
  const A = [];
  const b = [];
  for (let i = 0; i < 4; i++) {
    const sx = srcPts[i].x;
    const sy = srcPts[i].y;
    const dx = dstPts[i].x;
    const dy = dstPts[i].y;
    A.push([sx, sy, 1, 0, 0, 0, -dx * sx, -dx * sy]);
    b.push(dx);
    A.push([0, 0, 0, sx, sy, 1, -dy * sx, -dy * sy]);
    b.push(dy);
  }

  // Gaussian elimination with partial pivoting
  const n = 8;
  for (let col = 0; col < n; col++) {
    let maxRow = col;
    for (let row = col + 1; row < n; row++) {
      if (Math.abs(A[row][col]) > Math.abs(A[maxRow][col])) maxRow = row;
    }
    [A[col], A[maxRow]] = [A[maxRow], A[col]];
    [b[col], b[maxRow]] = [b[maxRow], b[col]];

    const pivot = A[col][col] || 1e-9;
    for (let row = col + 1; row < n; row++) {
      const factor = A[row][col] / pivot;
      for (let k = col; k < n; k++) A[row][k] -= factor * A[col][k];
      b[row] -= factor * b[col];
    }
  }

  const h = new Array(8).fill(0);
  for (let i = n - 1; i >= 0; i--) {
    let sum = b[i];
    for (let k = i + 1; k < n; k++) sum -= A[i][k] * h[k];
    h[i] = sum / (A[i][i] || 1e-9);
  }
  return [...h, 1];
}

/**
 * Warps the uploaded photo using the 4 user-aligned corner points onto canonical
 * TEMPLATE_SPEC coordinates and extracts all written A-Z, a-z, 0-9 glyphs.
 *
 * @param {HTMLImageElement} img
 * @param {Array<{x:number,y:number}>} photoCorners - [TL, TR, BL, BR] in image pixel coords
 * @param {number} sensitivity
 */
export function extractFromTemplatePhoto(img, photoCorners, sensitivity = 28) {
  const { width: tw, height: th, cols, rows, markerRect, headerRatio } = TEMPLATE_SPEC;

  // Canonical marker positions
  const canonicalCorners = [
    { x: markerRect.left, y: markerRect.top },
    { x: markerRect.right, y: markerRect.top },
    { x: markerRect.left, y: markerRect.bottom },
    { x: markerRect.right, y: markerRect.bottom },
  ];

  // Homography mapping canonical (tw, th) -> photo (imgW, imgH)
  const H = solveHomography(canonicalCorners, photoCorners);

  // Draw source photo into readable canvas
  const srcCanvas = document.createElement('canvas');
  srcCanvas.width = img.naturalWidth;
  srcCanvas.height = img.naturalHeight;
  const sctx = srcCanvas.getContext('2d');
  sctx.drawImage(img, 0, 0);
  const srcData = sctx.getImageData(0, 0, srcCanvas.width, srcCanvas.height);

  // Warp into canonical canvas (half resolution 827x1169 for fast crisp extraction)
  const warpScale = 0.5;
  const ww = Math.round(tw * warpScale);
  const wh = Math.round(th * warpScale);
  const warpCanvas = document.createElement('canvas');
  warpCanvas.width = ww;
  warpCanvas.height = wh;
  const wctx = warpCanvas.getContext('2d');
  const warpImg = wctx.createImageData(ww, wh);

  const sw = srcCanvas.width;
  const sh = srcCanvas.height;

  for (let wy = 0; wy < wh; wy++) {
    const cy = wy / warpScale;
    for (let wx = 0; wx < ww; wx++) {
      const cx = wx / warpScale;
      const denom = H[6] * cx + H[7] * cy + H[8];
      const sx = Math.round((H[0] * cx + H[1] * cy + H[2]) / denom);
      const sy = Math.round((H[3] * cx + H[4] * cy + H[5]) / denom);
      const dp = (wy * ww + wx) * 4;

      if (sx >= 0 && sx < sw && sy >= 0 && sy < sh) {
        const sp = (sy * sw + sx) * 4;
        warpImg.data[dp] = srcData.data[sp];
        warpImg.data[dp + 1] = srcData.data[sp + 1];
        warpImg.data[dp + 2] = srcData.data[sp + 2];
        warpImg.data[dp + 3] = 255;
      } else {
        warpImg.data[dp] = 255;
        warpImg.data[dp + 1] = 255;
        warpImg.data[dp + 2] = 255;
        warpImg.data[dp + 3] = 255;
      }
    }
  }
  wctx.putImageData(warpImg, 0, 0);

  const alphaMap = computeInkAlphaMap(warpImg, sensitivity, true);

  // Extract each cell inside grid bounds
  const gridLeft = (markerRect.left + 26) * warpScale;
  const gridTop = (markerRect.top + 26) * warpScale;
  const gridW = (markerRect.right - markerRect.left - 52) * warpScale;
  const gridH = (markerRect.bottom - markerRect.top - 52) * warpScale;
  const cellW = gridW / cols;
  const cellH = gridH / rows;

  const extracted = {};
  for (let idx = 0; idx < ALL_TEMPLATE_CHARS.length; idx++) {
    const ch = ALL_TEMPLATE_CHARS[idx];
    const r = Math.floor(idx / cols);
    const col = idx % cols;

    // Inset safely inside cell borders & skip header strip
    const padX = Math.round(cellW * 0.08);
    const topSkip = Math.round(cellH * (headerRatio + 0.05));
    const botPad = Math.round(cellH * 0.07);

    const rx = Math.round(gridLeft + col * cellW) + padX;
    const ry = Math.round(gridTop + r * cellH) + topSkip;
    const rw = Math.max(10, Math.round(cellW) - padX * 2);
    const rh = Math.max(10, Math.round(cellH) - topSkip - botPad);

    // Writing baseline is 72% down the writing area
    const writeAreaH = cellH * (1 - headerRatio);
    const localBaselineY = Math.round(writeAreaH * 0.72 - cellH * 0.05);

    const glyph = normalizeGlyphRegion(alphaMap, ww, rx, ry, rw, rh, localBaselineY);
    if (glyph) {
      extracted[ch] = glyph;
    }
  }

  return extracted;
}

/**
 * Segments a plain-paper / notebook photo into rows and character bounding boxes.
 */
export function detectPlainPaperBoxes(img, sensitivity = 28, suppressBlueRules = true) {
  const maxDim = 1350;
  let w = img.naturalWidth;
  let h = img.naturalHeight;
  if (w > maxDim || h > maxDim) {
    const s = Math.min(maxDim / w, maxDim / h);
    w = Math.round(w * s);
    h = Math.round(h * s);
  }

  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  ctx.drawImage(img, 0, 0, w, h);
  const imgData = ctx.getImageData(0, 0, w, h);
  const alphaMap = computeInkAlphaMap(imgData, sensitivity, suppressBlueRules);

  // 1. Horizontal projection -> detect text rows
  const rowDensity = new Int32Array(h);
  for (let y = 0; y < h; y++) {
    let count = 0;
    for (let x = 0; x < w; x++) {
      if (alphaMap[y * w + x] > 45) count++;
    }
    rowDensity[y] = count;
  }

  const minRowInk = Math.max(4, Math.floor(w * 0.004));
  const rawBands = [];
  let inBand = false;
  let bandStart = 0;

  for (let y = 0; y < h; y++) {
    if (rowDensity[y] >= minRowInk) {
      if (!inBand) {
        inBand = true;
        bandStart = y;
      }
    } else if (inBand) {
      inBand = false;
      rawBands.push({ y0: bandStart, y1: y - 1 });
    }
  }
  if (inBand) rawBands.push({ y0: bandStart, y1: h - 1 });

  // Merge small vertical gaps (so detached dots on i/j join the main row)
  const mergedBands = [];
  for (const b of rawBands) {
    const prev = mergedBands[mergedBands.length - 1];
    if (prev && b.y0 - prev.y1 <= Math.max(8, h * 0.012)) {
      prev.y1 = b.y1;
    } else if (b.y1 - b.y0 >= 8) {
      mergedBands.push({ ...b });
    }
  }

  // Filter out tiny noise rows (< 14px tall unless photo is tiny)
  const minBandH = Math.max(10, Math.floor(h * 0.012));
  const textRows = mergedBands.filter((b) => b.y1 - b.y0 >= minBandH);

  // 2. Vertical projection inside each row -> character boxes
  const boxes = [];
  for (const row of textRows) {
    const ry0 = Math.max(0, row.y0 - 3);
    const ry1 = Math.min(h - 1, row.y1 + 3);
    const colDensity = new Int32Array(w);
    for (let x = 0; x < w; x++) {
      let count = 0;
      for (let y = ry0; y <= ry1; y++) {
        if (alphaMap[y * w + x] > 45) count++;
      }
      colDensity[x] = count;
    }

    const rowBoxes = [];
    let inChar = false;
    let cx0 = 0;
    for (let x = 0; x < w; x++) {
      if (colDensity[x] >= 2) {
        if (!inChar) {
          inChar = true;
          cx0 = x;
        }
      } else if (inChar) {
        inChar = false;
        rowBoxes.push({ x0: cx0, x1: x - 1, y0: ry0, y1: ry1 });
      }
    }
    if (inChar) rowBoxes.push({ x0: cx0, x1: w - 1, y0: ry0, y1: ry1 });

    // Merge tiny horizontal gaps inside broken strokes (<= 3px) & compute tight Y bounds
    const cleanedRowBoxes = [];
    for (const b of rowBoxes) {
      const prev = cleanedRowBoxes[cleanedRowBoxes.length - 1];
      if (prev && b.x0 - prev.x1 <= 3) {
        prev.x1 = b.x1;
      } else if (b.x1 - b.x0 >= 3) {
        cleanedRowBoxes.push({ ...b });
      }
    }

    // Estimate shared row baseline (82nd percentile of character bottoms in this row)
    const charBottoms = [];
    for (const b of cleanedRowBoxes) {
      let maxY = b.y0;
      let count = 0;
      for (let y = b.y0; y <= b.y1; y++) {
        for (let x = b.x0; x <= b.x1; x++) {
          if (alphaMap[y * w + x] > 45) {
            count++;
            if (y > maxY) maxY = y;
          }
        }
      }
      if (count >= 12) charBottoms.push(maxY);
    }
    charBottoms.sort((a, b) => a - b);
    const rowBaselineAbsY = charBottoms.length
      ? charBottoms[Math.min(charBottoms.length - 1, Math.floor(charBottoms.length * 0.78))]
      : ry1 - 4;

    for (const b of cleanedRowBoxes) {
      boxes.push({
        x: Math.max(0, b.x0 - 2),
        y: ry0,
        w: Math.min(w - b.x0 + 2, b.x1 - b.x0 + 5),
        h: ry1 - ry0 + 1,
        baselineAbsY: rowBaselineAbsY,
      });
    }
  }

  return { width: w, height: h, alphaMap, boxes };
}

/**
 * Extracts normalized glyphs from detected plain-paper boxes mapped sequentially
 * to expectedChars (e.g. "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz").
 */
export function extractFromPlainPaperBoxes(detection, expectedChars) {
  const { width: w, alphaMap, boxes } = detection;
  const chars = Array.from(expectedChars.replace(/\s+/g, ''));
  const extracted = {};

  const count = Math.min(boxes.length, chars.length);
  for (let i = 0; i < count; i++) {
    const ch = chars[i];
    const b = boxes[i];
    const localBaseY = b.baselineAbsY - b.y;
    const glyph = normalizeGlyphRegion(alphaMap, w, b.x, b.y, b.w, b.h, localBaseY);
    if (glyph) {
      extracted[ch] = glyph;
    }
  }

  return extracted;
}

/**
 * Extracts a single normalized glyph from an interactive transparent drawing canvas
 * where the baseline is drawn at baselineRatio (e.g. 0.72 of canvas height).
 */
export function extractFromSingleCharCanvas(canvas, baselineRatio = 0.72) {
  const w = canvas.width;
  const h = canvas.height;
  const ctx = canvas.getContext('2d');
  const imgData = ctx.getImageData(0, 0, w, h);

  const alphaMap = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) {
    alphaMap[i] = imgData.data[i * 4 + 3];
  }

  const localBaselineY = Math.round(h * baselineRatio);
  return normalizeGlyphRegion(alphaMap, w, 0, 0, w, h, localBaselineY);
}
