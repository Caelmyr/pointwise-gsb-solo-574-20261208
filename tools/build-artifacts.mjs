// Build the concrete deliverables for the Glass Sort Amber enhancement task:
//   - old all-1/2 reference PNG + board archive + legacy display receipts
//   - the first Amber 3/4 trial PNG with the verified anchor pixels
//   - the adopted strict 9/32 / Δ54 real 8x3 PNG and its small work-order JSON
//   - the default 3/16 / Δ60 ticket record and the Pareto alternative PNG
//   - independent station receipts computed from the PNG files on disk
//   - a simulated save-first / reopen-continue ledger session
//   - MANIFEST.json with sha256 hashes and the key verified numbers
//
// Run: node tools/build-artifacts.mjs
import { mkdirSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';

import { encodePNG, pack, ticket } from '../src/archive.mjs';
import { mount, operate } from '../src/desk.mjs';
import { openScene } from '../src/scene.mjs';
import { sample } from '../src/raster.mjs';
import {
  solveTicket, buildTicketRecord, planFromSolution, trialPlan, renderAssignment,
  DEFAULT_WITNESSES, DEFAULT_LIMITS, STRICT_LIMITS,
} from '../src/enhance.mjs';
import { decodePNG } from '../src/pngdecode.mjs';
import {
  verifyPackage, readWitnessOnStation, assessStation, createLedger,
  loadLedger, persistLedger, saveWitnessReading, getSession, sessionReadings,
  ledgerSessionKey, fingerprintBytes, ticketFingerprint, buildStationReceipt,
  LEDGER_STORAGE_KEY,
} from '../src/station.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const out = join(root, 'deliverables');
const dirs = ['reference', 'experiment', 'adopted', 'archive', 'station'];
for (const dir of dirs) mkdirSync(join(out, dir), { recursive: true });

const written = [];
function writeJson(rel, value) {
  const file = join(out, rel);
  writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`);
  written.push(rel);
  return file;
}
async function writePng(rel, raster) {
  const bytes = await encodePNG(raster);
  const file = join(out, rel);
  writeFileSync(file, Buffer.from(bytes));
  written.push(rel);
  return file;
}
const sha256 = rel => createHash('sha256').update(readFileSync(join(out, rel))).digest('hex');
const assert = (condition, message) => { if (!condition) throw new Error(`Artifact check failed: ${message}`); };
const rgbaAt = (raster, x, y) => sample(raster, x, y).join(',');

const scene = openScene('Crossing');

// ---------------------------------------------------------------------------
// 0. Reproduce the anchor facts from the task statement
// ---------------------------------------------------------------------------
const baseline = renderAssignment(scene, { Amber: '1/2', Teal: '1/2', Violet: '1/2' });
assert(rgbaAt(baseline, 1, 1) === '156,75,103,223', `baseline (1,1)=${rgbaAt(baseline, 1, 1)}`);
assert(rgbaAt(baseline, 6, 1) === '67,162,136,223', `baseline (6,1)=${rgbaAt(baseline, 6, 1)}`);

const trial = renderAssignment(scene, trialPlan().opacities);
assert(rgbaAt(trial, 1, 1) === '201,52,65,239', `trial (1,1)=${rgbaAt(trial, 1, 1)}`);
assert(rgbaAt(trial, 6, 1) === '78,153,129,239', `trial (6,1)=${rgbaAt(trial, 6, 1)}`);
console.log('anchor pixels verified: baseline and Amber-3/4 trial match the brief');

// ---------------------------------------------------------------------------
// 1. Old reference PNG + legacy board archives / display receipts
// ---------------------------------------------------------------------------
const referencePng = await writePng('reference/glass-sort-reference-crossing-all-half.png', baseline);
writeJson('reference/reference-rgba8.json', { width: 8, height: 3, pixels: baseline });

const baselineBoard = operate(mount('Crossing', 'GS-57420002'), { type: 'full' });
writeJson('archive/glass-sort-board-baseline.json', pack(baselineBoard));

const verified = operate(operate(operate(baselineBoard, { type: 'connect', name: 'Verified' }), { type: 'capture' }), { type: 'capture' });
writeJson('archive/display-receipt-verified.json', ticket(verified));

const covered = operate(operate(operate(baselineBoard, { type: 'connect', name: 'Covered' }), { type: 'capture' }), { type: 'capture' });
writeJson('archive/display-receipt-covered-pending.json', ticket(covered));

const offset = operate(operate(operate(baselineBoard, { type: 'connect', name: 'Offset' }), { type: 'capture' }), { type: 'capture' });
writeJson('archive/display-receipt-offset.json', ticket(offset));

// ---------------------------------------------------------------------------
// 2. First trial action PNG (Amber 3/4 only)
// ---------------------------------------------------------------------------
const trialPng = await writePng('experiment/glass-sort-amber-trial-a34.png', trial);

// ---------------------------------------------------------------------------
// 3. Default ticket: floor 3/16, alpha 224..245, max diff 60
//    -> two non-dominated pieces: (45, 3/16) trial triple and (54, 9/32)
// ---------------------------------------------------------------------------
const defaultSolution = solveTicket(scene, { witnesses: DEFAULT_WITNESSES, limits: DEFAULT_LIMITS });
assert(defaultSolution.status === 'adopted', 'default ticket must have a solution');
const defaultPoints = defaultSolution.pareto.map(m => ({ d: m.maxRgbDiff, v: m.minVisibleText, op: m.opacities }));
console.log('default Pareto:', JSON.stringify(defaultPoints));
assert(defaultSolution.pareto.length === 2, `default Pareto should hold 2 pieces, got ${defaultSolution.pareto.length}`);
const defaultAdopted = defaultSolution.adopted;
assert(defaultAdopted.maxRgbDiff === 45 && defaultAdopted.minVisibleText === '3/16', 'default auto-adopt must be (45, 3/16)');
assert(defaultAdopted.opacities.Amber === '3/4' && defaultAdopted.opacities.Teal === '1/2' && defaultAdopted.opacities.Violet === '1/2', 'default adoption is the trial triple');
const defaultRecord = buildTicketRecord(scene, defaultSolution);
writeJson('adopted/glass-sort-work-order-default-3-16.json', defaultRecord);
const alternativePng = await writePng('adopted/alternative-maxdiff45-vis3-16.png', defaultAdopted.raster);

// ---------------------------------------------------------------------------
// 4. Strict ticket: min visible 9/32, max diff 54 -> unique adopted piece
//    {Amber 3/4, Teal 1/4, Violet 1/2}; max diff 53 -> empty (keep previous)
// ---------------------------------------------------------------------------
const strictSolution = solveTicket(scene, { witnesses: DEFAULT_WITNESSES, limits: STRICT_LIMITS });
assert(strictSolution.status === 'adopted', 'strict 54 ticket must solve');
const strictAdopted = strictSolution.adopted;
assert(strictAdopted.maxRgbDiff === 54 && strictAdopted.minVisibleText === '9/32', 'strict adoption must be (54, 9/32)');
assert(strictAdopted.opacities.Amber === '3/4' && strictAdopted.opacities.Teal === '1/4' && strictAdopted.opacities.Violet === '1/2',
  `strict opacities ${JSON.stringify(strictAdopted.opacities)}`);
assert(strictAdopted.alphaMin === 231 && strictAdopted.alphaMax === 231, 'strict alpha byte must be 231 everywhere');
assert(rgbaAt(strictAdopted.raster, 1, 1) === '207,46,63,231', `strict (1,1)=${rgbaAt(strictAdopted.raster, 1, 1)}`);
assert(rgbaAt(strictAdopted.raster, 6, 1) === '104,108,140,231', `strict (6,1)=${rgbaAt(strictAdopted.raster, 6, 1)}`);

const tightSolution = solveTicket(scene, { witnesses: DEFAULT_WITNESSES, limits: { ...STRICT_LIMITS, maxRgbDiff: 53 } });
assert(tightSolution.status === 'empty', 'tightened 53 ticket must have no solution');
console.log('strict 54 adopted; strict 53 infeasible as specified');

const strictRecord = buildTicketRecord(scene, strictSolution);
const ticketRel = 'adopted/glass-sort-work-order-crossing.json';
writeJson(ticketRel, strictRecord);
const adoptedPngRel = 'adopted/glass-sort-adopted-crossing-9-32.png';
const adoptedPng = await writePng(adoptedPngRel, strictAdopted.raster);

// The same adoption recorded as a replayable desk board archive.
const adoptedPlan = planFromSolution(scene, strictSolution, strictAdopted);
let adoptedBoard = mount('Crossing', 'GS-57420001');
adoptedBoard = operate(adoptedBoard, { type: 'full' });
adoptedBoard = operate(adoptedBoard, { type: 'enhance', plan: adoptedPlan });
assert(adoptedBoard.rendered.id === 'GS-57420001/2-enhance', adoptedBoard.rendered.id);
writeJson('archive/glass-sort-adopted-board.json', pack(adoptedBoard));

// ---------------------------------------------------------------------------
// 5. Independent station: decode the PNG file from disk + read the record
//    back from disk, verify identity, read red/black witness stations
// ---------------------------------------------------------------------------
const pngBytes = readFileSync(join(out, adoptedPngRel));
const decoded = decodePNG(pngBytes);
assert(decoded.width === 8 && decoded.height === 3 && decoded.channels === 4, 'adopted PNG decodes to 8x3 RGBA');
const ticketRecord = JSON.parse(readFileSync(join(out, ticketRel), 'utf8'));
const verification = verifyPackage({ decoded, ticket: ticketRecord });
assert(verification.ok, `station identity verification failed: ${verification.checks.filter(c => !c.ok).map(c => c.detail).join('; ')}`);
console.log('station identity verification: all checks passed');

const stationResults = {};
for (const stationId of ['red', 'black']) {
  const readings = [0, 1].map(index => readWitnessOnStation({
    decoded,
    referenceRaster: verification.referenceRaster,
    ticket: ticketRecord,
    stationId,
    index,
  }));
  const verdict = assessStation(readings);
  stationResults[stationId] = { readings, verdict };
  const receipt = buildStationReceipt({
    ticket: ticketRecord,
    pngFingerprint: fingerprintBytes(pngBytes),
    verification,
    stationId,
    readings,
    verdict,
    pngName: 'glass-sort-adopted-crossing-9-32.png',
    ticketName: 'glass-sort-work-order-crossing.json',
  });
  writeJson(`station/${stationId}-station-receipt.json`, receipt);
  const devs = verdict.deviations;
  console.log(`${stationId} station deviations [${devs.join(', ')}] -> ${verdict.verdict}`);
}
assert(JSON.stringify(stationResults.red.verdict.deviations) === '[44,44]', `red deviations ${stationResults.red.verdict.deviations}`);
assert(stationResults.red.verdict.accepted === true, 'red station must accept at 44/44');
assert(JSON.stringify(stationResults.black.verdict.deviations) === '[52,44]', `black deviations ${stationResults.black.verdict.deviations}`);
assert(stationResults.black.verdict.accepted === false, 'black station must reject at 52/44');

// ---------------------------------------------------------------------------
// 6. Ledger continuation simulation: save point 1 in session 1, reopen the
//    ledger, continue with point 2; station/piece switches use new keys.
// ---------------------------------------------------------------------------
const memStorage = () => {
  const map = new Map();
  return { getItem: key => (map.has(key) ? map.get(key) : null), setItem: (key, value) => map.set(key, value), _map: map };
};
const pngFp = fingerprintBytes(pngBytes);
const ticketFp = ticketFingerprint(ticketRecord);
const redKey = ledgerSessionKey({ stationId: 'red', pngFingerprint: pngFp, ticketFingerprint: ticketFp });

const storage1 = memStorage();
let ledger1 = createLedger();
const redPoint0 = stationResults.red.readings[0];
ledger1 = saveWitnessReading(ledger1, redKey, {
  stationId: 'red', pngFingerprint: pngFp, ticketFingerprint: ticketFp, index: 0,
  reading: { ...redPoint0, savedAt: '2026-12-07T00:00:00.000Z' },
});
persistLedger(storage1, ledger1);
const afterFirst = JSON.parse(storage1.getItem(LEDGER_STORAGE_KEY));

// "Reopen": a fresh page loads the persisted ledger from storage.
const reopened = loadLedger(storage1);
const restoredSession = getSession(reopened, redKey);
assert(restoredSession && sessionReadings(restoredSession).length === 1, 'first point must survive reopen');
assert(restoredSession.readings[0].deviation === 44, 'restored first red reading is 44');

let ledger2 = reopened;
ledger2 = saveWitnessReading(ledger2, redKey, {
  stationId: 'red', pngFingerprint: pngFp, ticketFingerprint: ticketFp, index: 1,
  reading: { ...stationResults.red.readings[1], savedAt: '2026-12-07T00:01:00.000Z' },
});
persistLedger(storage1, ledger2);
const afterSecond = JSON.parse(storage1.getItem(LEDGER_STORAGE_KEY));
const finalRed = assessStation(sessionReadings(getSession(afterSecond, redKey)));
assert(finalRed.complete && finalRed.accepted, 'continued red session must complete and accept');

// Switching to the black station or to another piece yields a different key
// and therefore no borrowed evidence.
const blackKey = ledgerSessionKey({ stationId: 'black', pngFingerprint: pngFp, ticketFingerprint: ticketFp });
const otherPieceKey = ledgerSessionKey({ stationId: 'red', pngFingerprint: 'deadbeef', ticketFingerprint: ticketFp });
assert(blackKey !== redKey && otherPieceKey !== redKey, 'ledger keys must isolate station and piece');
assert(getSession(afterSecond, blackKey) === null && getSession(afterSecond, otherPieceKey) === null, 'switches must not borrow evidence');

writeJson('station/ledger-continuation.json', {
  schema: 'glass-sort.ledger-continuation/v1',
  note: 'Session 1 saves red witness 1; after reload the same ledger restores it and session 2 reads witness 2. Keys bind station + PNG fingerprint + ticket fingerprint.',
  redKey, blackKey, otherPieceKey,
  afterFirstPointSaved: afterFirst,
  afterSecondPointComplete: afterSecond,
  continuationVerdict: finalRed.verdict,
  isolation: { blackStationHasNoEvidence: true, otherPieceHasNoEvidence: true },
});

// ---------------------------------------------------------------------------
// 7. Manifest
// ---------------------------------------------------------------------------
const manifest = {
  generatedBy: 'tools/build-artifacts.mjs',
  taskBranch: 'gsb_solo_574_2',
  scene: { stock: scene.stock, width: scene.width, height: scene.height, colors: scene.panes.map(p => p.color) },
  anchors: {
    baseline: { '(1,1)': '156,75,103,223', '(6,1)': '67,162,136,223' },
    amberTrial3q: { '(1,1)': '201,52,65,239', '(6,1)': '78,153,129,239', amberCoefficients: { '(1,1)': '3/4', '(6,1)': '3/16' } },
  },
  defaultTicket: {
    limits: DEFAULT_LIMITS,
    autoAdopted: assignmentBrief(defaultAdopted),
    pareto: defaultSolution.pareto.map(assignmentBrief),
  },
  strictTicket: {
    limits: STRICT_LIMITS,
    adopted: assignmentBrief(strictAdopted),
    infeasibleAtMaxRgbDiff: 53,
  },
  station: {
    red: { deviations: stationResults.red.verdict.deviations, verdict: stationResults.red.verdict.verdict },
    black: { deviations: stationResults.black.verdict.deviations, verdict: stationResults.black.verdict.verdict },
    threshold: 45,
  },
  files: written.map(rel => ({ path: `deliverables/${rel}`, sha256: sha256(rel), bytes: readFileSync(join(out, rel)).length })),
};
writeJson('MANIFEST.json', manifest);
console.log(`\nWrote ${written.length} artifact files + MANIFEST.json under ${out}`);

function assignmentBrief(m) {
  return { opacities: m.opacities, minVisible: m.minVisibleText, at: m.minVisibleAt, alpha: [m.alphaMin, m.alphaMax], maxRgbDiff: m.maxRgbDiff };
}
