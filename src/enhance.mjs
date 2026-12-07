// Amber enhancement work-order engine.
//
// Rendering law (unchanged depth pipeline):
//   * pixels keep the original far-to-near depth order from scene.mjs
//   * positions, RGB colors and order are never modified
//   * each whole pane takes one opacity from {1/4, 1/2, 3/4}
//   * pane k contribution coefficient = own opacity *
//       product of (1 - opacity) over every pane nearer to the camera
//   * premultiplied RGB = sum(original color * coefficient)
//   * alpha = sum(coefficients)
//   * exported straight RGBA8 uses the original convention
//     (blend.composite): Math.round(premul / alpha), alpha byte =
//     Math.round(255 * alpha)
//
// The old reference is always the three panes at 1/2 over the same scene.

import { composite } from './blend.mjs';
import { frac, addF, mulF, subF, cmpF, formatF, parseFraction, minF } from './frac.mjs';
import { reference, sample } from './raster.mjs';
import { names, inRaster } from './scene.mjs';

export const OPACITY_LABELS = Object.freeze(['1/4', '1/2', '3/4']);
export const AMBER = 'Amber';
export const DEFAULT_WITNESSES = Object.freeze([[1, 1], [6, 1]]);
export const DEFAULT_LIMITS = Object.freeze({ minVisible: '3/16', alphaByteRange: [224, 245], maxRgbDiff: 60 });
export const STRICT_LIMITS = Object.freeze({ minVisible: '9/32', alphaByteRange: [224, 245], maxRgbDiff: 54 });

export function opacityFraction(label) {
  if (!OPACITY_LABELS.includes(label)) throw new RangeError(`Opacity must be one of ${OPACITY_LABELS.join(', ')} (got ${String(label)}).`);
  return parseFraction(label);
}

export function opacityNumber(label) {
  const f = opacityFraction(label);
  return f.n / f.d;
}

export function normalizeOpacities(input) {
  const result = {};
  for (const name of names) {
    const label = input?.[name];
    if (!OPACITY_LABELS.includes(label)) throw new RangeError(`Pane ${name} needs an opacity of 1/4, 1/2 or 3/4.`);
    result[name] = label;
  }
  return Object.freeze(result);
}

function depthOrder(scene, x) {
  return scene.panes
    .map(pane => ({ name: pane.name, depth: pane.offset + pane.slope * x }))
    .sort((first, second) => second.depth - first.depth || first.name.localeCompare(second.name))
    .map(entry => entry.name);
}

// Exact contribution coefficients for one pixel, keyed by pane name.
// The order list is far-to-near; panes later in the list stand in front.
export function coefficientsAt(scene, opacities, x, y) {
  if (!inRaster(x, y)) throw new RangeError('Witness pixel is outside the camera.');
  const order = depthOrder(scene, x);
  const labels = normalizeOpacities(opacities);
  const coefficients = {};
  const premultiplied = {};
  let alpha = frac(0);
  for (let i = 0; i < order.length; i += 1) {
    const name = order[i];
    const own = opacityFraction(labels[name]);
    let coefficient = own;
    for (let j = i + 1; j < order.length; j += 1) {
      const nearer = opacityFraction(labels[order[j]]);
      coefficient = mulF(coefficient, subF(frac(1), nearer));
    }
    coefficients[name] = coefficient;
    alpha = addF(alpha, coefficient);
  }
  for (const name of names) {
    const pane = scene.panes.find(candidate => candidate.name === name);
    const c = coefficients[name];
    premultiplied[name] = pane.color.map(channel => (channel * c.n) / c.d);
  }
  return { order, coefficients, alpha, premultiplied };
}

// Render a full 8x3 frame with per-pane uniform opacities, reusing the exact
// original straight-RGBA rounding convention.
export function renderAssignment(scene, opacities) {
  const labels = normalizeOpacities(opacities);
  const tuned = structuredClone(scene);
  for (const pane of tuned.panes) pane.opacity = opacityNumber(labels[pane.name]);
  return reference(tuned);
}

export function oldReference(scene) {
  // Mounted scenes already carry 1/2 on every pane; render defensively.
  const baseline = structuredClone(scene);
  for (const pane of baseline.panes) pane.opacity = 0.5;
  return reference(baseline);
}

export function validateWitnesses(witnesses) {
  if (!Array.isArray(witnesses) || witnesses.length !== 2) throw new RangeError('A work order names exactly two witness coordinates.');
  return witnesses.map((point, index) => {
    if (!Array.isArray(point) || point.length !== 2) throw new RangeError(`Witness ${index + 1} must be [x, y].`);
    const [x, y] = point.map(Number);
    if (!Number.isInteger(x) || !Number.isInteger(y) || !inRaster(x, y)) {
      throw new RangeError(`Witness ${index + 1} (${point.join(', ')}) is outside the 8x3 camera.`);
    }
    return Object.freeze([x, y]);
  });
}

export function validateLimits(limits = {}) {
  const minVisible = parseFraction(limits.minVisible ?? '3/16');
  const range = limits.alphaByteRange ?? [224, 245];
  if (!Array.isArray(range) || range.length !== 2 || range.some(v => !Number.isInteger(v) || v < 0 || v > 255) || range[0] > range[1]) {
    throw new RangeError('Alpha byte limit must be a closed [lo, hi] interval inside 0..255.');
  }
  const maxRgbDiff = Number(limits.maxRgbDiff ?? 60);
  if (!Number.isInteger(maxRgbDiff) || maxRgbDiff < 0 || maxRgbDiff > 255) throw new RangeError('Maximum RGB deviation must be an integer 0..255.');
  return Object.freeze({ minVisible: formatF(minVisible), minVisibleFrac: minVisible, alphaByteRange: Object.freeze([range[0], range[1]]), maxRgbDiff });
}

// Full metrics for one opacity assignment against the all-1/2 reference.
export function evaluateAssignment(scene, opacities, witnesses, baseline = oldReference(scene)) {
  const labels = normalizeOpacities(opacities);
  const points = validateWitnesses(witnesses);
  const raster = renderAssignment(scene, labels);
  let maxRgbDiff = 0;
  const perPixel = [];
  for (let i = 0; i < raster.length; i += 1) {
    let pixelMax = 0;
    for (let ch = 0; ch < 3; ch += 1) pixelMax = Math.max(pixelMax, Math.abs(raster[i][ch] - baseline[i][ch]));
    perPixel.push(pixelMax);
    maxRgbDiff = Math.max(maxRgbDiff, pixelMax);
  }
  const witnessInfo = points.map(([x, y]) => {
    const contribution = coefficientsAt(scene, labels, x, y);
    const amber = contribution.coefficients[AMBER];
    return {
      at: Object.freeze([x, y]),
      order: contribution.order,
      amberCoefficient: amber,
      amberCoefficientText: formatF(amber),
      rgba: Object.freeze(sample(raster, x, y)),
      referenceRgba: Object.freeze(sample(baseline, x, y)),
    };
  });
  const minVisible = witnessInfo.reduce((best, witness) => minF(best, witness.amberCoefficient), witnessInfo[0].amberCoefficient);
  const minVisibleIndex = witnessInfo.findIndex(witness => cmpF(witness.amberCoefficient, minVisible) === 0);
  const alphaBytes = raster.map(pixel => pixel[3]);
  return Object.freeze({
    opacities: Object.freeze({ ...labels }),
    raster,
    maxRgbDiff,
    perPixel,
    alphaMin: Math.min(...alphaBytes),
    alphaMax: Math.max(...alphaBytes),
    alphaBytes: Object.freeze(alphaBytes),
    witnesses: Object.freeze(witnessInfo),
    minVisible,
    minVisibleText: formatF(minVisible),
    minVisibleAt: witnessInfo[minVisibleIndex].at,
  });
}

export function assignmentIsFeasible(metrics, limits) {
  const visOk = cmpF(metrics.minVisible, limits.minVisibleFrac) >= 0;
  const [alphaLo, alphaHi] = limits.alphaByteRange;
  const alphaOk = metrics.alphaMin >= alphaLo && metrics.alphaMax <= alphaHi;
  const diffOk = metrics.maxRgbDiff <= limits.maxRgbDiff;
  return { ok: visOk && alphaOk && diffOk, visOk, alphaOk, diffOk };
}

// All 3^3 = 27 whole-pane opacity settings, in deterministic name/level order.
export function enumerateAssignments(scene, witnesses) {
  const points = validateWitnesses(witnesses);
  const baseline = oldReference(scene);
  const result = [];
  for (const a of OPACITY_LABELS) for (const teal of OPACITY_LABELS) for (const violet of OPACITY_LABELS) {
    result.push(evaluateAssignment(scene, { Amber: a, Teal: teal, Violet: violet }, points, baseline));
  }
  return result;
}

// Pareto frontier with respect to (maximise min Amber visibility,
// minimise whole-image max RGB deviation).
export function paretoFront(metricsList) {
  return metricsList.filter(candidate => !metricsList.some(other =>
    cmpF(other.minVisible, candidate.minVisible) >= 0 &&
    other.maxRgbDiff <= candidate.maxRgbDiff &&
    (cmpF(other.minVisible, candidate.minVisible) > 0 || other.maxRgbDiff < candidate.maxRgbDiff)));
}

function paneOrderRank(opacities) {
  let rank = 0;
  for (const name of names) rank = rank * 3 + OPACITY_LABELS.indexOf(opacities[name]);
  return rank;
}

// Deterministic auto-adoption policy: hard lines first, then keep original
// colors as faithfully as possible (smallest max RGB delta); visibility is
// a floor. Ties favour larger visibility, then the fixed pane/level order.
export function autoAdopt(front) {
  const ranked = [...front].sort((a, b) =>
    a.maxRgbDiff - b.maxRgbDiff ||
    cmpF(b.minVisible, a.minVisible) ||
    paneOrderRank(a.opacities) - paneOrderRank(b.opacities));
  return ranked[0] ?? null;
}

export function solveTicket(scene, rawTicket = {}) {
  const ticket = {
    stock: scene.stock,
    witnesses: validateWitnesses(rawTicket.witnesses ?? DEFAULT_WITNESSES),
    limits: validateLimits(rawTicket.limits ?? rawTicket),
  };
  const all = enumerateAssignments(scene, ticket.witnesses);
  const checked = all.length;
  const feasible = all.filter(metrics => assignmentIsFeasible(metrics, ticket.limits).ok);
  const pareto = paretoFront(feasible).sort((a, b) =>
    a.maxRgbDiff - b.maxRgbDiff || cmpF(b.minVisible, a.minVisible));
  if (feasible.length === 0) {
    return Object.freeze({ status: 'empty', ticket, checked, feasible: [], pareto: [], adopted: null });
  }
  const adopted = autoAdopt(pareto);
  return Object.freeze({ status: 'adopted', ticket, checked, feasible, pareto, adopted });
}

// Compact, JSON-safe summary of an assignment for the small work order.
export function assignmentSummary(metrics) {
  return {
    opacities: { ...metrics.opacities },
    minAmberVisible: metrics.minVisibleText,
    minAmberVisibleAt: [...metrics.minVisibleAt],
    amberWitnessCoefficients: metrics.witnesses.map(witness => ({
      at: [...witness.at], coefficient: witness.amberCoefficientText,
    })),
    alphaBytes: { min: metrics.alphaMin, max: metrics.alphaMax },
    maxRgbDiff: metrics.maxRgbDiff,
  };
}

// Build the standalone small work-order record: original scene (all 1/2),
// the two witnesses, the hard limits and the actually adopted setting plus
// the Pareto alternatives considered.
export function buildTicketRecord(scene, solution, adopted = solution.adopted) {
  if (solution.status !== 'adopted' || !adopted) throw new Error('Cannot issue a work order without an adopted setting.');
  const limits = solution.ticket.limits;
  return {
    schema: 'glass-sort.work-order/v1',
    kind: 'amber-enhancement-ticket',
    stock: scene.stock,
    scene: {
      stock: scene.stock,
      width: scene.width,
      height: scene.height,
      panes: scene.panes.map(pane => ({
        name: pane.name,
        color: [...pane.color],
        slope: pane.slope,
        offset: pane.offset,
        opacity: '1/2',
      })),
    },
    witnesses: solution.ticket.witnesses.map(point => [...point]),
    limits: {
      minAmberVisible: limits.minVisible,
      alphaByteClosedRange: [...limits.alphaByteRange],
      maxRgbDiff: limits.maxRgbDiff,
    },
    convention: {
      depthOrder: 'far to near by offset + slope*x, ties by name',
      coefficient: 'own opacity times transmittance product of nearer panes',
      premultipliedRgb: 'sum(original color * coefficient)',
      alpha: 'sum(coefficients)',
      straightRgba8: 'Math.round(premultipliedRgb / alpha); alpha byte Math.round(255*alpha)',
      backgroundDisplay: 'round(straightChannel * alphaByte/255 + background * (1 - alphaByte/255))',
    },
    adopted: {
      ...assignmentSummary(adopted),
      selection: 'auto: feasible and Pareto-non-dominated; smallest maxRgbDiff, then largest minVisible',
    },
    alternatives: solution.pareto
      .filter(candidate => candidate !== adopted)
      .map(assignmentSummary),
    enumeration: { choicesPerPane: OPACITY_LABELS, assignmentsChecked: solution.checked, feasibleCount: solution.feasible.length },
  };
}

// Deterministic desk plan consumed by operate({type:'enhance'}).
export function planFromSolution(scene, solution, adopted = solution.adopted) {
  if (solution.status !== 'adopted' || !adopted) throw new Error('No adopted assignment in solution.');
  const ticket = buildTicketRecord(scene, solution, adopted);
  return {
    mode: 'ticket',
    opacities: { ...adopted.opacities },
    witnesses: solution.ticket.witnesses.map(point => [...point]),
    limits: {
      minVisible: solution.ticket.limits.minVisible,
      alphaByteRange: [...solution.ticket.limits.alphaByteRange],
      maxRgbDiff: solution.ticket.limits.maxRgbDiff,
    },
    metrics: assignmentSummary(adopted),
    ticket,
  };
}

export function trialPlan(opacities = { Amber: '3/4', Teal: '1/2', Violet: '1/2' }) {
  const labels = normalizeOpacities(opacities);
  return {
    mode: 'trial',
    opacities: { ...labels },
    witnesses: [[1, 1], [6, 1]],
    limits: null,
    metrics: null,
    ticket: null,
  };
}

// Recompute a compact metrics summary for an arbitrary plan.
export function summarizePlan(scene, plan) {
  const witnesses = plan.witnesses ?? DEFAULT_WITNESSES;
  return assignmentSummary(evaluateAssignment(scene, plan.opacities, witnesses));
}

// Re-export the primitive for consumers that want the original compositor.
export { composite };
