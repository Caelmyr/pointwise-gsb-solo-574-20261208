import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  STAGE, buildStageModel, compositeOver, evaluateOrder, selectAdoption,
  sampleDraft, cropStrip, windowRead, WINDOWS, fnv1aHex,
} from '../src/stage.mjs';
import { reference } from '../src/raster.mjs';
import { openScene, width } from '../src/scene.mjs';
import { encodeRGBAPNG } from '../src/archive.mjs';
import { inflateSync } from 'node:zlib';

// The real Crossing full-reference board, row y=1, columns 0..5.
const board = reference(openScene('Crossing'));
const crop = cropStrip(board);
const expectedCrop = [
  [156, 75, 103, 223], // x=0
  [156, 75, 103, 223], // x=1
  [156, 75, 103, 223], // x=2
  [102, 88, 162, 223], // x=3
  [72, 117, 173, 223], // x=4
  [67, 162, 136, 223], // x=5
];

test('stage: crop is exactly the real board y=1 x=0..5 and copies bytes', () => {
  assert.deepEqual(crop, expectedCrop);
  crop[0][0] = 0;
  assert.equal(cropStrip(board)[0][0], 156);
  assert.throws(() => cropStrip(Array(24).fill([0, 0, 0, 0]).map((_, i) => [0, 0, 0, 0]), 8, 5), /crop row/);
});

test('stage: L=-1 boxes cover half cells at both outer edges', () => {
  const draft = sampleDraft(expectedCrop, 'minus1');
  assert.equal(draft.left, -1);
  assert.deepEqual(draft.boxes.map(b => b.start), [-1, 1, 3, 5]);
  assert.deepEqual(draft.boxes.map(b => b.end), [1, 3, 5, 7]);
  assert.deepEqual(draft.boxes[0].covers, [{ x: 0, area: 1 }]);
  assert.deepEqual(draft.boxes[3].covers, [{ x: 5, area: 1 }]);
  assert.deepEqual(draft.boxes[1].covers, [{ x: 1, area: 1 }, { x: 2, area: 1 }]);
});

test('stage: L=0 boxes align to pairs and the last box has zero crop coverage', () => {
  const draft = sampleDraft(expectedCrop, 'zero');
  assert.equal(draft.left, 0);
  assert.deepEqual(draft.boxes.map(b => [b.start, b.end]), [[0, 2], [2, 4], [4, 6], [6, 8]]);
  assert.deepEqual(draft.boxes[3].covers, []);
});

test('stage: L=-1 first cell keeps solid colour instead of blackening the transparent half', () => {
  const draft = sampleDraft(expectedCrop, 'minus1');
  // Exact pre-write values: alpha 223/2 = 111.5, straight RGB untouched.
  assert.deepEqual(draft.boxes[0].exact, [156, 75, 103, 111.5]);
  // Only the 8-bit write rounds: 111.5 -> 112 (Math.round half up).
  assert.deepEqual(draft.pixels[0], [156, 75, 103, 112]);
  assert.deepEqual(draft.pixels[3], [67, 162, 136, 112]);
  assert.deepEqual(draft.pixels[1], [156, 75, 103, 223]);
});

test('stage: L=-1 interior box averages adjacent cells with one final rounding', () => {
  const draft = sampleDraft(expectedCrop, 'minus1');
  assert.deepEqual(draft.boxes[2].exact, [87, 102.5, 167.5, 223]);
  assert.deepEqual(draft.pixels[2], [87, 103, 168, 223]);
});

test('stage: L=0 compact draft writes the pair averages and an all-zero uncovered texel', () => {
  const draft = sampleDraft(expectedCrop, 'zero');
  assert.deepEqual(draft.pixels[0], [156, 75, 103, 223]);
  assert.deepEqual(draft.boxes[1].exact, [129, 81.5, 132.5, 223]);
  assert.deepEqual(draft.pixels[1], [129, 82, 133, 223]);
  assert.deepEqual(draft.boxes[2].exact, [69.5, 139.5, 154.5, 223]);
  assert.deepEqual(draft.pixels[2], [70, 140, 155, 223]);
  assert.deepEqual(draft.pixels[3], [0, 0, 0, 0]);
});

test('stage: metrics express the texel-count / symmetry trade-off', () => {
  const model = buildStageModel(board);
  assert.deepEqual(model.byKey.minus1.metrics, { nonzero: 4, endDiff: 0 });
  assert.deepEqual(model.byKey.zero.metrics, { nonzero: 3, endDiff: 223 });
});

test('stage: baseline order N<=4 D<=223 adopts the symmetric L=-1 draft', () => {
  const model = buildStageModel(board);
  const decision = selectAdoption(model, STAGE.defaultOrder);
  assert.equal(decision.adopted.key, 'minus1');
  assert.ok(evaluateOrder(model.byKey.minus1, STAGE.defaultOrder).ok);
  assert.ok(evaluateOrder(model.byKey.zero, STAGE.defaultOrder).ok);
});

test('stage: tightening N<=3 forces the compact L=0 draft (image really changes)', () => {
  const model = buildStageModel(board);
  const first = selectAdoption(model, { maxTexels: 4, maxEndDiff: 223 }).adopted.key;
  const tight = selectAdoption(model, { maxTexels: 3, maxEndDiff: 223 });
  assert.equal(first, 'minus1');
  assert.equal(tight.adopted.key, 'zero');
  assert.notDeepEqual(model.byKey[first].pixels, tight.adopted.pixels);
});

test('stage: tightening D=0 forces the symmetric L=-1 draft (image really changes)', () => {
  const model = buildStageModel(board);
  const compact = selectAdoption(model, { maxTexels: 3, maxEndDiff: 223 }).adopted.key;
  const fade = selectAdoption(model, { maxTexels: 4, maxEndDiff: 0 });
  assert.equal(compact, 'zero');
  assert.equal(fade.adopted.key, 'minus1');
  assert.notDeepEqual(model.byKey[compact].pixels, fade.adopted.pixels);
});

test('stage: both limits tightened have no compliant draft and block export', () => {
  const model = buildStageModel(board);
  const decision = selectAdoption(model, { maxTexels: 3, maxEndDiff: 0 });
  assert.equal(decision.adopted, null);
  assert.deepEqual(decision.evaluations.map(e => e.check.ok), [false, false]);
});

test('stage: composite over both live backgrounds matches the integer 8-bit rule', () => {
  const minus1 = sampleDraft(expectedCrop, 'minus1');
  const zero = sampleDraft(expectedCrop, 'zero');
  assert.deepEqual(compositeOver(minus1.pixels[0], [20, 40, 80]), [80, 55, 90]);
  assert.deepEqual(compositeOver(minus1.pixels[0], [240, 80, 20]), [203, 78, 56]);
  assert.deepEqual(compositeOver(zero.pixels[0], [20, 40, 80]), [139, 71, 100]);
  assert.deepEqual(compositeOver(zero.pixels[0], [240, 80, 20]), [167, 76, 93]);
  // Fully transparent texel shows exactly the background.
  assert.deepEqual(compositeOver(zero.pixels[3], [20, 40, 80]), [20, 40, 80]);
  // Offset window of the compact ticket reads output column 1.
  const offset = windowRead(zero, 'offset', [20, 40, 80]);
  assert.equal(offset.column, 1);
  assert.deepEqual(offset.rgba, [129, 82, 133, 223]);
  assert.deepEqual(offset.rgb, [115, 77, 126]);
  const standard = windowRead(minus1, 'standard', [240, 80, 20]);
  assert.equal(standard.column, 0);
  assert.deepEqual(standard.rgb, [203, 78, 56]);
  assert.equal(standard.match, true);
  // Covered window never yields data.
  const covered = windowRead(minus1, 'covered', [20, 40, 80]);
  assert.equal(covered.missing, true);
  assert.equal(covered.rgba, null);
  assert.equal(WINDOWS.length, 3);
});

test('stage: exported 4x1 PNG decodes to the exact delivered RGBA bytes', async () => {
  const draft = sampleDraft(expectedCrop, 'minus1');
  const bytes = Buffer.from(await encodeRGBAPNG(draft.pixels, 4, 1));
  assert.equal(bytes.readUInt32BE(16), 4);
  assert.equal(bytes.readUInt32BE(20), 1);
  const length = bytes.readUInt32BE(33);
  assert.equal(bytes.toString('ascii', 37, 41), 'IDAT');
  const data = inflateSync(bytes.subarray(41, 41 + length));
  // One filter byte followed by 4 scanlines? No: height 1 -> filter + 4*4 bytes.
  assert.equal(data.length, 1 + 4 * 4);
  assert.deepEqual([...data.subarray(1, 5)], [156, 75, 103, 112]);
  assert.deepEqual([...data.subarray(5, 9)], [156, 75, 103, 223]);
  assert.deepEqual([...data.subarray(9, 13)], [87, 103, 168, 223]);
  assert.deepEqual([...data.subarray(13, 17)], [67, 162, 136, 112]);
  assert.equal(fnv1aHex(bytes).length, 8);
});

test('stage: zero-layout exported PNG carries the all-zero fourth texel', async () => {
  const draft = sampleDraft(expectedCrop, 'zero');
  const bytes = Buffer.from(await encodeRGBAPNG(draft.pixels, 4, 1));
  const length = bytes.readUInt32BE(33);
  const data = inflateSync(bytes.subarray(41, 41 + length));
  assert.deepEqual([...data.subarray(13, 17)], [0, 0, 0, 0]);
});
