import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync, existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';

import { decodePNG } from '../src/pngdecode.mjs';
import { verifyPackage } from '../src/station.mjs';
import { reopen } from '../src/archive.mjs';

const root = resolveRoot();
const dir = join(root, 'deliverables');
const haveArtifacts = existsSync(join(dir, 'MANIFEST.json'));

function resolveRoot() {
  return resolve(dirname(fileURLToPath(import.meta.url)), '..');
}
function readJson(rel) { return JSON.parse(readFileSync(join(dir, rel), 'utf8')); }
function sha256File(rel) { return createHash('sha256').update(readFileSync(join(dir, rel))).digest('hex'); }

test('artifacts: adopted PNG is the real strict 9/32 8x3 RGBA frame', { skip: !haveArtifacts }, () => {
  const png = decodePNG(readFileSync(join(dir, 'adopted/glass-sort-adopted-crossing-9-32.png')));
  assert.equal(png.width, 8);
  assert.equal(png.height, 3);
  assert.equal(png.channels, 4);
  const px = (x, y) => {
    const o = (y * 8 + x) * 4;
    return [png.data[o], png.data[o + 1], png.data[o + 2], png.data[o + 3]];
  };
  assert.deepEqual(px(1, 1), [207, 46, 63, 231]);
  assert.deepEqual(px(6, 1), [104, 108, 140, 231]);
  const baseline = decodePNG(readFileSync(join(dir, 'reference/glass-sort-reference-crossing-all-half.png')));
  const b1 = (1 * 8 + 1) * 4;
  assert.deepEqual([...baseline.data.subarray(b1, b1 + 4)], [156, 75, 103, 223]);
  const b6 = (1 * 8 + 6) * 4;
  assert.deepEqual([...baseline.data.subarray(b6, b6 + 4)], [67, 162, 136, 223]);
  const trial = decodePNG(readFileSync(join(dir, 'experiment/glass-sort-amber-trial-a34.png')));
  const t1 = (1 * 8 + 1) * 4;
  assert.deepEqual([...trial.data.subarray(t1, t1 + 4)], [201, 52, 65, 239]);
});

test('artifacts: shipped ticket verifies against the shipped PNG via the independent station', { skip: !haveArtifacts }, () => {
  const ticket = readJson('adopted/glass-sort-work-order-crossing.json');
  assert.equal(ticket.limits.minAmberVisible, '9/32');
  assert.deepEqual(ticket.limits.alphaByteClosedRange, [224, 245]);
  assert.equal(ticket.limits.maxRgbDiff, 54);
  assert.deepEqual(ticket.adopted.opacities, { Amber: '3/4', Teal: '1/4', Violet: '1/2' });
  const decoded = decodePNG(readFileSync(join(dir, 'adopted/glass-sort-adopted-crossing-9-32.png')));
  const verification = verifyPackage({ decoded, ticket });
  assert.equal(verification.ok, true, verification.checks.filter(c => !c.ok).map(c => c.detail).join('; '));
});

test('artifacts: station receipts record red accept 44/44 and black reject 52/44', { skip: !haveArtifacts }, () => {
  const red = readJson('station/red-station-receipt.json');
  const black = readJson('station/black-station-receipt.json');
  assert.equal(red.identityVerified, true);
  assert.deepEqual(red.deviations, [44, 44]);
  assert.equal(red.verdict, 'Accepted');
  assert.deepEqual(black.deviations, [52, 44]);
  assert.equal(black.verdict, 'Rejected');
  assert.equal(red.readings[0].actualDisplay.join(','), '212,42,57');
  assert.equal(black.readings[0].actualDisplay.join(','), '188,42,57');
  const ledger = readJson('station/ledger-continuation.json');
  assert.equal(ledger.continuationVerdict, 'Accepted');
  assert.equal(ledger.isolation.blackStationHasNoEvidence, true);
});

test('artifacts: legacy archives and receipts are preserved and replayable', { skip: !haveArtifacts }, () => {
  const baselinePack = readJson('archive/glass-sort-board-baseline.json');
  const baselineState = reopen(baselinePack);
  assert.equal(baselineState.scene.stock, 'Crossing');
  assert.deepEqual(baselineState.rendered.raster[1 * 8 + 1], [156, 75, 103, 223]);
  const adoptedPack = readJson('archive/glass-sort-adopted-board.json');
  const adoptedState = reopen(adoptedPack);
  assert.equal(adoptedState.enhancement.ticket.schema, 'glass-sort.work-order/v1');
  assert.deepEqual(adoptedState.rendered.raster[1 * 8 + 1], [207, 46, 63, 231]);
  const verified = readJson('archive/display-receipt-verified.json');
  assert.equal(verified.result, 'Accepted · alpha');
  const covered = readJson('archive/display-receipt-covered-pending.json');
  assert.equal(covered.result, 'Pending');
  assert.equal(covered.readings[1].missing, true);
});

test('artifacts: MANIFEST hashes match every shipped file', { skip: !haveArtifacts }, () => {
  const manifest = readJson('MANIFEST.json');
  assert.ok(manifest.files.length >= 15);
  for (const entry of manifest.files) {
    const rel = entry.path.replace(/^deliverables\//, '');
    assert.equal(sha256File(rel), entry.sha256, `hash mismatch for ${entry.path}`);
  }
});
