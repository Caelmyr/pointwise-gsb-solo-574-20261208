// Independent display station core.
//
// This module intentionally does NOT import the desk renderer or the
// enhancement engine. The station receives the actual PNG file bytes and the
// small work-order record, decodes/reads the received pixels itself, and
// recomputes the expected composite + old reference from the recorded scene
// with its own implementation. Sender and receiver therefore cross-check
// each other rather than trusting sender-side differences.

export const ACCEPT_MAX_CHANNEL_DELTA = 45;
export const LEDGER_STORAGE_KEY = 'glass-sort.station-ledger.v1';

export const STATIONS = Object.freeze({
  red: Object.freeze({ id: 'red', label: 'Red background station', background: Object.freeze([255, 0, 0]) }),
  black: Object.freeze({ id: 'black', label: 'Black background station', background: Object.freeze([0, 0, 0]) }),
});

// ---------------------------------------------------------------------------
// Tiny exact rational helpers (independent copy for cross-checking)
// ---------------------------------------------------------------------------

function gcd(a, b) { let x = Math.abs(a), y = Math.abs(b); while (y) [x, y] = [y, x % y]; return x || 1; }
function R(n, d = 1) { if (d < 0) { n = -n; d = -d; } const g = gcd(n, d); return { n: n / g, d: d / g }; }
const rmul = (a, b) => R(a.n * b.n, a.d * b.d);
const rsub = (a, b) => R(a.n * b.d - b.n * a.d, a.d * b.d);
const radd = (a, b) => R(a.n * b.d + b.n * a.d, a.d * b.d);
const rcmp = (a, b) => a.n * b.d - b.n * a.d;
const rtext = f => (f.d === 1 ? String(f.n) : `${f.n}/${f.d}`);
function parseFrac(text) {
  const m = /^\s*(-?\d+)\s*\/\s*(\d+)\s*$/.exec(String(text));
  return m ? R(Number(m[1]), Number(m[2])) : R(Number(String(text).trim()), 1);
}
function opacityNumber(value) {
  if (typeof value === 'number') return value;
  const f = parseFrac(value);
  return f.n / f.d;
}

// ---------------------------------------------------------------------------
// Independent renderer: same documented far-to-near law and byte convention
// ---------------------------------------------------------------------------

export function depthOrderNames(sceneRecord, x) {
  return sceneRecord.panes
    .map(pane => ({ name: pane.name, depth: pane.offset + pane.slope * x }))
    .sort((a, b) => b.depth - a.depth || a.name.localeCompare(b.name))
    .map(entry => entry.name);
}

function composeStraight(panesInFarToNearOrder) {
  const channels = [0, 0, 0];
  let alpha = 0;
  for (const pane of panesInFarToNearOrder) {
    const remaining = 1 - pane.opacity;
    for (let i = 0; i < 3; i += 1) channels[i] = pane.color[i] * pane.opacity + channels[i] * remaining;
    alpha = pane.opacity + alpha * remaining;
  }
  if (!alpha) return [0, 0, 0, 0];
  return [...channels.map(value => Math.round(value / alpha)), Math.round(255 * alpha)];
}

// opacityByName: { Amber:'3/4', ... } labels (or numbers).
export function recomputeRaster(sceneRecord, opacityByName) {
  const width = sceneRecord.width;
  const height = sceneRecord.height;
  const raster = [];
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const order = depthOrderNames(sceneRecord, x);
      const orderedPanes = order.map(name => {
        const pane = sceneRecord.panes.find(candidate => candidate.name === name);
        const opacity = opacityByName?.[name] ?? pane.opacity ?? 0.5;
        return { name, color: [...pane.color], opacity: opacityNumber(opacity) };
      });
      raster.push(composeStraight(orderedPanes));
    }
  }
  return raster;
}

export function amberCoefficient(sceneRecord, opacityByName, x, y) {
  if (y < 0 || y >= sceneRecord.height || x < 0 || x >= sceneRecord.width) throw new RangeError('Coordinate outside scene.');
  const order = depthOrderNames(sceneRecord, x);
  let coefficient = R(1);
  const amberIndex = order.indexOf('Amber');
  if (amberIndex === -1) throw new Error('Recorded scene has no Amber pane.');
  coefficient = R(Math.round(opacityNumber(opacityByName.Amber) * 4), 4); // exact k/4
  for (let j = amberIndex + 1; j < order.length; j += 1) {
    const label = opacityByName[order[j]] ?? '1/2';
    const own = R(Math.round(opacityNumber(label) * 4), 4);
    coefficient = rmul(coefficient, rsub(R(1), own));
  }
  return coefficient;
}

// ---------------------------------------------------------------------------
// Fingerprints (FNV-1a) bind evidence to the exact received files/record
// ---------------------------------------------------------------------------

export function fingerprintText(text) {
  let hash = 2166136261;
  for (let i = 0; i < text.length; i += 1) {
    hash = Math.imul(hash ^ text.charCodeAt(i), 16777619);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

export function fingerprintBytes(bytes) {
  let hash = 2166136261;
  for (let i = 0; i < bytes.length; i += 1) {
    hash = Math.imul(hash ^ bytes[i], 16777619);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

export const ticketFingerprint = ticket => fingerprintText(JSON.stringify(ticket));

// ---------------------------------------------------------------------------
// Display compositing over a local opaque background
// ---------------------------------------------------------------------------

export function compositeOverBackground(rgba, background) {
  const alpha = rgba[3] / 255;
  return background.map((bgChannel, channel) =>
    Math.round(rgba[channel] * alpha + bgChannel * (1 - alpha)));
}

export function readWitnessOnStation({ decoded, referenceRaster, ticket, stationId, index }) {
  const station = STATIONS[stationId];
  if (!station) throw new RangeError(`Unknown station ${stationId}`);
  const [x, y] = ticket.witnesses[index];
  const offset = (y * decoded.width + x) * 4;
  const actualRgba = [decoded.data[offset], decoded.data[offset + 1], decoded.data[offset + 2], decoded.data[offset + 3]];
  const referenceRgba = [...referenceRaster[y * ticket.scene.width + x]];
  const actualDisplay = compositeOverBackground(actualRgba, station.background);
  const referenceDisplay = compositeOverBackground(referenceRgba, station.background);
  const channelDeltas = actualDisplay.map((value, channel) => Math.abs(value - referenceDisplay[channel]));
  return {
    index,
    coordinate: [x, y],
    stationId,
    background: [...station.background],
    actualRgba,
    referenceRgba,
    actualDisplay,
    referenceDisplay,
    channelDeltas,
    deviation: Math.max(...channelDeltas),
    acceptedPoint: Math.max(...channelDeltas) <= ACCEPT_MAX_CHANNEL_DELTA,
  };
}

export function assessStation(readings) {
  const ordered = [0, 1].map(index => readings.find(read => read.index === index) ?? null);
  if (ordered.some(read => read === null)) {
    return { complete: false, accepted: false, verdict: 'Pending', readings: ordered.filter(Boolean), deviations: ordered.map(r => r?.deviation ?? null) };
  }
  const deviations = ordered.map(read => read.deviation);
  const accepted = deviations.every(delta => delta <= ACCEPT_MAX_CHANNEL_DELTA);
  return {
    complete: true,
    accepted,
    verdict: accepted ? 'Accepted' : 'Rejected',
    readings: ordered,
    deviations,
    limit: ACCEPT_MAX_CHANNEL_DELTA,
  };
}

// ---------------------------------------------------------------------------
// Package verification: real decoded PNG vs recorded scene + adoption identity
// ---------------------------------------------------------------------------

export function verifyPackage({ decoded, ticket }) {
  const checks = [];
  const add = (id, label, ok, detail = '') => checks.push({ id, label, ok: Boolean(ok), detail });

  if (!ticket || ticket.schema !== 'glass-sort.work-order/v1') {
    return { ok: false, checks: [{ id: 'schema', label: 'Work-order schema', ok: false, detail: 'Not a glass-sort work-order record.' }], adoptedRaster: null, referenceRaster: null };
  }
  add('schema', 'Work-order record schema', true, ticket.schema);
  add('dimensions', 'PNG is the recorded 8x3 camera', decoded.width === 8 && decoded.height === 3 && ticket.scene.width === 8 && ticket.scene.height === 3,
    `png=${decoded.width}x${decoded.height} scene=${ticket.scene.width}x${ticket.scene.height}`);

  const legal = ['1/4', '1/2', '3/4'];
  const op = ticket.adopted?.opacities ?? {};
  const opLegal = ['Amber', 'Teal', 'Violet'].every(name => legal.includes(op[name]));
  add('opacity-choices', 'Every adopted opacity is one of 1/4, 1/2, 3/4', opLegal, JSON.stringify(op));
  add('witnesses', 'Two integer witnesses inside the camera', Array.isArray(ticket.witnesses) && ticket.witnesses.length === 2 &&
    ticket.witnesses.every(([x, y]) => Number.isInteger(x) && Number.isInteger(y) && x >= 0 && x < 8 && y >= 0 && y < 3),
    JSON.stringify(ticket.witnesses));
  add('limits', 'Hard limits are well formed', ticket.limits &&
    /^\d+\/\d+$/.test(ticket.limits.minAmberVisible) &&
    Array.isArray(ticket.limits.alphaByteClosedRange) &&
    Number.isInteger(ticket.limits.maxRgbDiff), JSON.stringify(ticket.limits));

  const adoptedRaster = recomputeRaster(ticket.scene, op);
  const referenceRaster = recomputeRaster(ticket.scene, { Amber: '1/2', Teal: '1/2', Violet: '1/2' });

  let mismatches = 0;
  let firstMismatch = null;
  for (let i = 0; i < adoptedRaster.length; i += 1) {
    const offset = i * 4;
    const expected = adoptedRaster[i];
    const actual = [decoded.data[offset], decoded.data[offset + 1], decoded.data[offset + 2], decoded.data[offset + 3]];
    if (expected.some((value, ch) => value !== actual[ch])) {
      mismatches += 1;
      if (!firstMismatch) firstMismatch = { pixel: [i % 8, Math.floor(i / 8)], expected, actual };
    }
  }
  add('pixel-identity', 'Received PNG pixels equal recomputed adopted composite', mismatches === 0,
    mismatches ? `${mismatches}/24 pixels differ; first ${JSON.stringify(firstMismatch)}` : '24/24 RGBA pixels match');

  // Recompute the reported witness coefficients and adoption metrics.
  const witnessCoeffs = ticket.witnesses.map(([x, y]) => amberCoefficient(ticket.scene, op, x, y));
  const coeffTexts = witnessCoeffs.map(rtext);
  const recordedCoeffs = (ticket.adopted.amberWitnessCoefficients ?? []).map(entry => entry.coefficient);
  add('amber-weights', 'Recorded Amber witness coefficients recompute from depth',
    coeffTexts.length === 2 && coeffTexts.every((text, i) => text === recordedCoeffs[i]),
    `recomputed=[${coeffTexts.join(', ')}] recorded=[${recordedCoeffs.join(', ')}]`);

  const minCoef = witnessCoeffs.reduce((best, c) => (rcmp(c, best) < 0 ? c : best), witnessCoeffs[0]);
  add('min-visible', 'Adopted min visible value matches the smaller witness coefficient',
    rtext(minCoef) === ticket.adopted.minAmberVisible,
    `recomputed=${rtext(minCoef)} recorded=${ticket.adopted.minAmberVisible}`);

  const alphaBytes = adoptedRaster.map(pixel => pixel[3]);
  const alphaMin = Math.min(...alphaBytes), alphaMax = Math.max(...alphaBytes);
  add('alpha-range', 'Recorded alpha byte range matches recomputed frame',
    alphaMin === ticket.adopted.alphaBytes?.min && alphaMax === ticket.adopted.alphaBytes?.max,
    `recomputed=[${alphaMin},${alphaMax}] recorded=[${ticket.adopted.alphaBytes?.min},${ticket.adopted.alphaBytes?.max}]`);

  let maxDiff = 0;
  for (let i = 0; i < adoptedRaster.length; i += 1) {
    for (let ch = 0; ch < 3; ch += 1) maxDiff = Math.max(maxDiff, Math.abs(adoptedRaster[i][ch] - referenceRaster[i][ch]));
  }
  add('rgb-error', 'Recorded max RGB deviation vs all-half reference matches',
    maxDiff === ticket.adopted.maxRgbDiff, `recomputed=${maxDiff} recorded=${ticket.adopted.maxRgbDiff}`);

  const floor = parseFrac(ticket.limits.minAmberVisible);
  const [lo, hi] = ticket.limits.alphaByteClosedRange;
  const hardOk = rcmp(minCoef, floor) >= 0 && alphaMin >= lo && alphaMax <= hi && maxDiff <= ticket.limits.maxRgbDiff;
  add('hard-lines', 'Adoption satisfies every hard limit of the ticket', hardOk,
    `minVis ${rtext(minCoef)} >= ${ticket.limits.minAmberVisible}; alpha [${alphaMin},${alphaMax}] in [${lo},${hi}]; ΔRGB ${maxDiff} <= ${ticket.limits.maxRgbDiff}`);

  return { ok: checks.every(check => check.ok), checks, adoptedRaster, referenceRaster,
    metrics: { coeffTexts, minVisibleText: rtext(minCoef), alphaMin, alphaMax, maxRgbDiff: maxDiff } };
}

// ---------------------------------------------------------------------------
// Persistent evidence ledger: keyed by station + exact package fingerprints.
// A different station or a different imported piece never borrows old proof.
// ---------------------------------------------------------------------------

export function createLedger() {
  return { version: 1, sessions: {} };
}

export function ledgerSessionKey({ stationId, pngFingerprint, ticketFingerprint: tfp }) {
  return `${stationId}|png=${pngFingerprint}|ticket=${tfp}`;
}

export function loadLedger(storage) {
  try {
    const raw = storage?.getItem?.(LEDGER_STORAGE_KEY);
    if (!raw) return createLedger();
    const parsed = JSON.parse(raw);
    if (parsed?.version !== 1 || typeof parsed.sessions !== 'object' || parsed.sessions === null) return createLedger();
    return parsed;
  } catch {
    return createLedger();
  }
}

export function persistLedger(storage, ledger) {
  storage?.setItem?.(LEDGER_STORAGE_KEY, JSON.stringify(ledger));
}

export function getSession(ledger, key) {
  return ledger?.sessions?.[key] ?? null;
}

export function saveWitnessReading(ledger, key, entry) {
  const next = JSON.parse(JSON.stringify(ledger ?? createLedger()));
  if (!next.sessions || typeof next.sessions !== 'object') next.sessions = {};
  const session = next.sessions[key] ?? { stationId: entry.stationId, pngFingerprint: entry.pngFingerprint, ticketFingerprint: entry.ticketFingerprint, readings: {} };
  session.readings = session.readings ?? {};
  session.readings[String(entry.index)] = entry.reading;
  session.lastSavedAt = entry.savedAt ?? new Date(0).toISOString();
  next.sessions[key] = session;
  return next;
}

export function sessionReadings(session) {
  if (!session) return [];
  return [0, 1].map(index => session.readings?.[String(index)] ?? null).filter(Boolean);
}

export function buildStationReceipt({ ticket, pngFingerprint, verification, stationId, readings, verdict, pngName, ticketName }) {
  const station = STATIONS[stationId];
  return {
    schema: 'glass-sort.station-receipt/v1',
    station: { id: station.id, label: station.label, background: station.background },
    receivedPng: { name: pngName ?? null, fingerprint: pngFingerprint },
    workOrder: { name: ticketName ?? null, fingerprint: ticketFingerprint(ticket), schema: ticket.schema, stock: ticket.stock },
    identityVerified: verification?.ok ?? false,
    identityChecks: verification?.checks ?? [],
    acceptanceThreshold: ACCEPT_MAX_CHANNEL_DELTA,
    verdict: verdict.verdict,
    accepted: verdict.accepted,
    deviations: verdict.deviations,
    readings: verdict.readings.map(read => ({
      index: read.index,
      coordinate: read.coordinate,
      actualRgba: read.actualRgba,
      referenceRgba: read.referenceRgba,
      background: read.background,
      actualDisplay: read.actualDisplay,
      referenceDisplay: read.referenceDisplay,
      channelDeltas: read.channelDeltas,
      deviation: read.deviation,
      acceptedPoint: read.acceptedPoint,
    })),
    issuedAt: new Date().toISOString(),
  };
}
