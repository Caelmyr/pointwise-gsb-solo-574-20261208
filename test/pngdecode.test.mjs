import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync, existsSync } from 'node:fs';

import { encodePNG } from '../src/archive.mjs';
import { decodePNG as decodeNode } from '../src/pngdecode.mjs';
import { decodePNGBytes } from '../src/pngdecode-web.mjs';
import { openScene } from '../src/scene.mjs';
import { solveTicket, STRICT_LIMITS, DEFAULT_WITNESSES } from '../src/enhance.mjs';

test('pngdecode-web: exact decoder matches the Node decoder on a generated frame', async () => {
  const scene = openScene('Crossing');
  const solution = solveTicket(scene, { witnesses: DEFAULT_WITNESSES, limits: STRICT_LIMITS });
  const png = await encodePNG(solution.adopted.raster);
  const web = await decodePNGBytes(png);
  const node = decodeNode(Buffer.from(png));
  assert.equal(web.width, 8);
  assert.equal(web.height, 3);
  assert.equal(web.channels, 4);
  assert.deepEqual([...web.data], [...node.data]);
  assert.deepEqual([...web.data.subarray(36, 40)], [207, 46, 63, 231]); // pixel (1,1)
});

test('pngdecode-web: decodes the shipped adopted artifact byte-exactly', async () => {
  const path = new URL('../deliverables/adopted/glass-sort-adopted-crossing-9-32.png', import.meta.url);
  if (!existsSync(path)) return;
  const bytes = new Uint8Array(readFileSync(path));
  const web = await decodePNGBytes(bytes);
  const node = decodeNode(bytes);
  assert.deepEqual([...web.data], [...node.data]);
  const at = (x, y) => [...web.data.subarray((y * 8 + x) * 4, (y * 8 + x) * 4 + 4)];
  assert.deepEqual(at(1, 1), [207, 46, 63, 231]);
  assert.deepEqual(at(6, 1), [104, 108, 140, 231]);
});

test('pngdecode-web: rejects non-PNG input', async () => {
  await assert.rejects(() => decodePNGBytes(new Uint8Array([1, 2, 3, 4])), /Not a PNG/);
});
