import assert from 'node:assert/strict';
import { test } from 'node:test';
import { encodePNG } from '../src/archive.mjs';
import { decodePNG } from '../src/pngdecode.mjs';
import { openScene } from '../src/scene.mjs';
import {
  STATIONS, ACCEPT_MAX_CHANNEL_DELTA, LEDGER_STORAGE_KEY,
  compositeOverBackground, readWitnessOnStation, assessStation, verifyPackage,
  recomputeRaster, amberCoefficient,
  createLedger, loadLedger, persistLedger, saveWitnessReading, getSession,
  sessionReadings, ledgerSessionKey, fingerprintBytes, ticketFingerprint,
} from '../src/station.mjs';
import { solveTicket, buildTicketRecord, renderAssignment, DEFAULT_WITNESSES, STRICT_LIMITS } from '../src/enhance.mjs';
import { coefficientsAt } from '../src/enhance.mjs';

const scene = openScene('Crossing');
const strictSolution = solveTicket(scene, { witnesses: DEFAULT_WITNESSES, limits: STRICT_LIMITS });
const adopted = strictSolution.adopted;
const ticket = buildTicketRecord(scene, strictSolution);
const strictRaster = adopted.raster;

const memStorage = () => {
  const map = new Map();
  return { getItem: key => (map.has(key) ? map.get(key) : null), setItem: (key, value) => map.set(key, value) };
};

test('station: byte-alpha linear overlay with rounding matches the brief displays', () => {
  assert.deepEqual(compositeOverBackground([207, 46, 63, 231], [255, 0, 0]), [212, 42, 57]);
  assert.deepEqual(compositeOverBackground([207, 46, 63, 231], [0, 0, 0]), [188, 42, 57]);
  assert.deepEqual(compositeOverBackground([156, 75, 103, 223], [255, 0, 0]), [168, 66, 90]);
  assert.deepEqual(compositeOverBackground([156, 75, 103, 223], [0, 0, 0]), [136, 66, 90]);
  assert.deepEqual(compositeOverBackground([104, 108, 140, 231], [255, 0, 0]), [118, 98, 127]);
  assert.deepEqual(compositeOverBackground([67, 162, 136, 223], [255, 0, 0]), [91, 142, 119]);
});

test('station: red accepts 44/44 and black rejects 52/44 for the strict 9/32 piece', async () => {
  const png = await encodePNG(strictRaster);
  const decoded = decodePNG(png);
  const verification = verifyPackage({ decoded, ticket });
  assert.equal(verification.ok, true, verification.checks.filter(c => !c.ok).map(c => c.detail).join('; '));
  const expected = { red: [44, 44], black: [52, 44] };
  for (const stationId of ['red', 'black']) {
    const readings = [0, 1].map(index => readWitnessOnStation({
      decoded, referenceRaster: verification.referenceRaster, ticket, stationId, index,
    }));
    const verdict = assessStation(readings);
    assert.deepEqual(verdict.deviations, expected[stationId]);
    assert.equal(verdict.complete, true);
    assert.equal(verdict.accepted, stationId === 'red');
    assert.equal(verdict.verdict, stationId === 'red' ? 'Accepted' : 'Rejected');
    for (const read of readings) assert.ok(read.deviation <= 255);
  }
  assert.equal(ACCEPT_MAX_CHANNEL_DELTA, 45);
});

test('station: tampered received PNG fails pixel identity even with a valid record', async () => {
  const png = Buffer.from(await encodePNG(strictRaster));
  // Flip one decoded pixel's blue byte in the IDAT is not trivial; instead feed
  // a decoded buffer with one pixel altered to verify the checker compares bytes.
  const decoded = decodePNG(png);
  decoded.data[(1 * 8 + 1) * 4 + 2] ^= 0xff; // pixel (1,1) blue
  const result = verifyPackage({ decoded, ticket });
  assert.equal(result.ok, false);
  const identity = result.checks.find(check => check.id === 'pixel-identity');
  assert.equal(identity.ok, false);
  assert.match(identity.detail, /1\/24 pixels differ/);
});

test('station: partial readings stay Pending and the second point gates acceptance', () => {
  const partial = assessStation([{ index: 0, deviation: 44 }]);
  assert.equal(partial.complete, false);
  assert.equal(partial.verdict, 'Pending');
  const onlyBadFirst = assessStation([{ index: 0, deviation: 52 }, { index: 1, deviation: 44 }]);
  assert.equal(onlyBadFirst.accepted, false);
});

test('station ledger: first point saved, reopen restores it, second point completes', () => {
  const storage = memStorage();
  const pngFp = fingerprintBytes(new Uint8Array([1, 2, 3]));
  const tfp = ticketFingerprint(ticket);
  const key = ledgerSessionKey({ stationId: 'red', pngFingerprint: pngFp, ticketFingerprint: tfp });
  let ledger = createLedger();
  ledger = saveWitnessReading(ledger, key, {
    stationId: 'red', pngFingerprint: pngFp, ticketFingerprint: tfp, index: 0,
    reading: { index: 0, coordinate: [1, 1], deviation: 44 },
  });
  persistLedger(storage, ledger);

  const reopened = loadLedger(storage);
  const session = getSession(reopened, key);
  assert.equal(sessionReadings(session).length, 1);
  assert.equal(sessionReadings(session)[0].deviation, 44);

  const continued = saveWitnessReading(reopened, key, {
    stationId: 'red', pngFingerprint: pngFp, ticketFingerprint: tfp, index: 1,
    reading: { index: 1, coordinate: [6, 1], deviation: 44 },
  });
  const verdict = assessStation(sessionReadings(getSession(continued, key)));
  assert.equal(verdict.verdict, 'Accepted');
  assert.deepEqual(verdict.deviations, [44, 44]);
});

test('station ledger: switching station or piece never borrows old evidence', () => {
  const ledger = createLedger();
  const fpA = 'aaaaaaaa';
  const tfp = 'bbbbbbbb';
  const redKey = ledgerSessionKey({ stationId: 'red', pngFingerprint: fpA, ticketFingerprint: tfp });
  const saved = saveWitnessReading(ledger, redKey, {
    stationId: 'red', pngFingerprint: fpA, ticketFingerprint: tfp, index: 0,
    reading: { index: 0, deviation: 44 },
  });
  const blackKey = ledgerSessionKey({ stationId: 'black', pngFingerprint: fpA, ticketFingerprint: tfp });
  const otherPieceKey = ledgerSessionKey({ stationId: 'red', pngFingerprint: 'cccccccc', ticketFingerprint: tfp });
  const otherTicketKey = ledgerSessionKey({ stationId: 'red', pngFingerprint: fpA, ticketFingerprint: 'dddddddd' });
  for (const key of [blackKey, otherPieceKey, otherTicketKey]) assert.equal(getSession(saved, key), null);
  assert.notEqual(redKey, blackKey);
});

test('station ledger: corrupt storage falls back to an empty ledger', () => {
  const storage = { getItem: () => '{not json', setItem() {} };
  assert.deepEqual(loadLedger(storage), { version: 1, sessions: {} });
  assert.equal(LEDGER_STORAGE_KEY, 'glass-sort.station-ledger.v1');
});

test('cross-check: independent station renderer matches the desk engine for all 27 settings on both stocks', () => {
  for (const stock of ['Crossing', 'Reverse slope']) {
    const stockScene = openScene(stock);
    const record = { width: stockScene.width, height: stockScene.height, panes: stockScene.panes };
    for (const a of ['1/4', '1/2', '3/4']) for (const teal of ['1/4', '1/2', '3/4']) for (const violet of ['1/4', '1/2', '3/4']) {
      const labels = { Amber: a, Teal: teal, Violet: violet };
      const deskRaster = renderAssignment(stockScene, labels);
      const stationRaster = recomputeRaster(record, labels);
      assert.deepEqual(stationRaster, deskRaster, `${stock} ${JSON.stringify(labels)}`);
      for (const [x, y] of DEFAULT_WITNESSES) {
        const deskCoef = coefficientsAt(stockScene, labels, x, y).coefficients.Amber;
        const stationCoef = amberCoefficient(record, labels, x, y);
        assert.equal(stationCoef.n / stationCoef.d, deskCoef.n / deskCoef.d, `${stock} ${labels} @(${x},${y})`);
      }
    }
  }
});
