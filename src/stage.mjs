// Stage texture workshop for Glass Sort.
//
// The work order cuts one strip straight out of the *real* rendered board:
// row y = 1, columns x = 0..5 (six pixels). Every board pixel occupies a
// half-open unit cell [x, x+1) x [y, y+1); the crop is exactly the six
// cells (0,1)..(5,1). Anything outside that crop is fully transparent, even
// when the untouched board still carries glass there.
//
// The 4x1 map is then sampled by four equal boxes, each two original cells
// wide and one cell high, whose left edge lands on world column -1 or 0.
// Contributions are weighted by the exact area the box covers over each
// source cell. Source RGB is handled as linear 8-bit values; all arithmetic
// stays exact and channels are rounded only when an 8-bit PNG pixel is
// written. Straight RGBA is resampled in premultiplied form so a transparent
// half of a boundary box cannot dye the covered solid half black.

export const STAGE = Object.freeze({
  boardWidth: 8,
  cropY: 1,
  cropX0: 0,
  cropCount: 6,
  boxWidth: 2,
  boxCount: 4,
  boxHeight: 1,
  // Draft keys map to the world column of the left edge of box 0.
  starts: Object.freeze({ minus1: -1, zero: 0 }),
  backgrounds: Object.freeze([
    [20, 40, 80],
    [240, 80, 20],
  ]),
  defaultOrder: Object.freeze({ maxTexels: 4, maxEndDiff: 223 }),
});

// Same half-up rounding convention as src/blend.mjs (Math.round).
export const round8 = value => Math.round(value);

// Read the six crop pixels out of the actual board raster (never recompute
// the scene). The board itself is only read, never mutated.
export function cropStrip(raster, boardWidth = STAGE.boardWidth, y = STAGE.cropY) {
  if (!Array.isArray(raster) || raster.length < (y + 1) * boardWidth) {
    throw new RangeError('The real board raster does not contain the crop row.');
  }
  return Array.from({ length: STAGE.cropCount }, (_, k) => {
    const x = STAGE.cropX0 + k;
    const pixel = raster[y * boardWidth + x];
    if (!pixel || pixel.length !== 4) throw new RangeError('Crop source pixels must be RGBA.');
    return [...pixel];
  });
}

// Coverage of every output box against the six crop cells. `area` is the
// intersection area in original cell^2 (height is one cell, so it equals the
// intersection width here).
export function boxCoverages(left) {
  return Array.from({ length: STAGE.boxCount }, (_, j) => {
    const start = left + j * STAGE.boxWidth;
    const end = start + STAGE.boxWidth;
    const covers = [];
    for (let x = STAGE.cropX0; x < STAGE.cropX0 + STAGE.cropCount; x += 1) {
      const area = Math.max(0, Math.min(end, x + 1) - Math.max(start, x));
      if (area > 0) covers.push({ x, area });
    }
    return { index: j, start, end, area: STAGE.boxWidth * STAGE.boxHeight, covers };
  });
}

// Area-correct box resample of one layout.
//
// For a box B and source cell p with intersection area a:
//   W  = SUM(a * sourceAlpha)              (8-bit alpha units * cell^2)
//   PR = SUM(a * sourceR * sourceAlpha)
// The exact output alpha is W / boxArea; the exact straight output colour is
// PR / W (alpha-weighted area mean). When W is zero the whole box is outside
// the crop and the texel is RGBA (0,0,0,0).
export function sampleDraft(crop, key) {
  const left = STAGE.starts[key];
  if (!Number.isInteger(left)) throw new RangeError(`Unknown stage layout: ${String(key)}`);
  const boxes = boxCoverages(left).map(box => {
    let alphaSum = 0;
    const premul = [0, 0, 0];
    for (const { x, area } of box.covers) {
      const source = crop[x - STAGE.cropX0];
      if (!source) throw new RangeError(`Crop pixel x=${x} is missing.`);
      const [r, g, b, a] = source;
      alphaSum += area * a;
      premul[0] += area * r * a;
      premul[1] += area * g * a;
      premul[2] += area * b * a;
    }
    let exact;
    let pixel;
    if (alphaSum === 0) {
      exact = [0, 0, 0, 0];
      pixel = [0, 0, 0, 0];
    } else {
      const exactAlpha = alphaSum / box.area;
      exact = [premul[0] / alphaSum, premul[1] / alphaSum, premul[2] / alphaSum, exactAlpha];
      // Rounding happens here, at the 8-bit write boundary.
      pixel = exact.map(value => round8(value));
    }
    return { ...box, exact, pixel };
  });
  const pixels = boxes.map(box => [...box.pixel]);
  return { key, left, boxes, pixels, metrics: draftMetrics(pixels) };
}

// Order limits are judged on the actual 8-bit map: number of texels with
// non-zero alpha and the alpha difference between the two outer texels.
export function draftMetrics(pixels) {
  const nonzero = pixels.filter(pixel => Number(pixel[3]) > 0).length;
  const endDiff = Math.abs(pixels[0][3] - pixels[pixels.length - 1][3]);
  return { nonzero, endDiff };
}

export function buildStageModel(boardRaster, boardWidth = STAGE.boardWidth) {
  const crop = cropStrip(boardRaster, boardWidth);
  const drafts = Object.keys(STAGE.starts).map(key => sampleDraft(crop, key));
  return { crop, drafts, byKey: Object.fromEntries(drafts.map(draft => [draft.key, draft])) };
}

export function evaluateOrder(draft, order) {
  const maxTexels = Number(order.maxTexels);
  const maxEndDiff = Number(order.maxEndDiff);
  const texelsOk = draft.metrics.nonzero <= maxTexels;
  const fadeOk = draft.metrics.endDiff <= maxEndDiff;
  return { ok: texelsOk && fadeOk, texelsOk, fadeOk, ...draft.metrics };
}

// Deterministic system adoption policy. Limits are hard constraints; among
// compliant drafts the desk prefers symmetric end fade (smallest D), then
// more effective player texels, then the leftmost layout. At the baseline
// order (N<=4, D<=223) this adopts the L=-1 symmetric-edge draft; the
// N<=3 ticket forces the L=0 compact draft and the D=0 ticket forces L=-1.
export function selectAdoption(model, order) {
  const evaluations = model.drafts.map(draft => ({ draft, check: evaluateOrder(draft, order) }));
  const compliant = evaluations
    .filter(entry => entry.check.ok)
    .sort((a, b) =>
      a.draft.metrics.endDiff - b.draft.metrics.endDiff ||
      b.draft.metrics.nonzero - a.draft.metrics.nonzero ||
      a.draft.left - b.draft.left);
  return {
    order: { maxTexels: Number(order.maxTexels), maxEndDiff: Number(order.maxEndDiff) },
    evaluations,
    adopted: compliant[0] ? compliant[0].draft : null,
    policy: 'symmetry-first: min end alpha difference, then max effective texels, then left start',
  };
}

// Source-over composite of delivered 8-bit straight RGBA over an opaque
// background, in linear 8-bit units, rounded only for the written read RGB.
export function compositeOver(pixel, background) {
  const [r, g, b, a] = pixel;
  const [br, bg, bb] = background;
  if (a === 0) return [br, bg, bb];
  if (a === 255) return [r, g, b];
  return [
    round8((r * a + br * (255 - a)) / 255),
    round8((g * a + bg * (255 - a)) / 255),
    round8((b * a + bb * (255 - a)) / 255),
  ];
}

// The stage windows capture fixed output columns of the 4x1 map.
export const WINDOWS = Object.freeze([
  { key: 'standard', label: 'Standard window', zh: '标准窗', column: 0, captures: true },
  { key: 'offset', label: 'Offset window', zh: '偏窗', column: 1, captures: true },
  { key: 'covered', label: 'Covered window', zh: '遮窗', column: null, captures: false },
]);

export function windowRead(draft, windowKey, background, sourcePixels = draft.pixels) {
  const win = WINDOWS.find(item => item.key === windowKey);
  if (!win) throw new RangeError(`Unknown stage window: ${windowKey}`);
  if (!win.captures) {
    return { window: win, column: null, rgba: null, rgb: null, control: null, missing: true, match: null };
  }
  const rgba = [...sourcePixels[win.column]];
  const rgb = compositeOver(rgba, background);
  // The agreed column-0 colour is the same-background control for the
  // standard window, which is stipulated to grab output column 0.
  const control = win.key === 'standard' ? compositeOver(sourcePixels[0], background) : null;
  const match = control ? rgb.every((value, i) => value === control[i]) : null;
  return { window: win, column: win.column, rgba, rgb, control, missing: false, match };
}

// Compact deterministic fingerprint of the delivered PNG bytes.
export function fnv1aHex(bytes) {
  let hash = 2166136261;
  for (const byte of bytes) hash = Math.imul(hash ^ byte, 16777619);
  return (hash >>> 0).toString(16).padStart(8, '0');
}

export function formatExact(value) {
  return Number.isInteger(value) ? String(value) : value.toFixed(2).replace(/0+$/, '').replace(/\.$/, '');
}
