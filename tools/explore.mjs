// Scratch exploration: enumerate 3^3 opacity assignments for Crossing witnesses.
import { composite } from '../src/blend.mjs';
import { openScene, orderAt } from '../src/scene.mjs';
import { reference, sample } from '../src/raster.mjs';

const choices = [1 / 4, 1 / 2, 3 / 4];
const frac = v => {
  // exact rational for k/4 style values via integer ops outside
  return v;
};

function coeffAt(scene, opMap, x, y, targetName) {
  const order = orderAt(scene, x, y);
  // coefficient of each pane: own opacity * product of transmittances of panes nearer (later in order)
  const coef = new Map();
  order.forEach((name, i) => {
    const own = opMap[name];
    let c = own;
    for (let j = i + 1; j < order.length; j += 1) c *= 1 - opMap[order[j]];
    coef.set(name, c);
  });
  return { order, coef };
}

function renderWith(scene, opMap) {
  const cloned = structuredClone(scene);
  for (const pane of cloned.panes) pane.opacity = opMap[pane.name];
  return reference(cloned);
}

const scene = openScene('Crossing');
const base = reference(scene); // all 1/2

const witnesses = [[1, 1], [6, 1]];
const rows = [];
for (const a of choices) for (const v of choices) for (const t of choices) {
  const opMap = { Amber: a, Teal: v, Violet: t };
  const raster = renderWith(scene, opMap);
  let maxDiff = 0;
  for (let i = 0; i < raster.length; i += 1) {
    for (let ch = 0; ch < 3; ch += 1) maxDiff = Math.max(maxDiff, Math.abs(raster[i][ch] - base[i][ch]));
  }
  const c1 = coeffAt(scene, opMap, 1, 1, 'Amber');
  const c6 = coeffAt(scene, opMap, 6, 1, 'Amber');
  const vis = Math.min(c1.coef.get('Amber'), c6.coef.get('Amber'));
  const alphas = raster.map(p => p[3]);
  rows.push({ a, v, t, maxDiff, vis, c1A: c1.coef.get('Amber'), c6A: c6.coef.get('Amber'),
    alphaMin: Math.min(...alphas), alphaMax: Math.max(...alphas),
    p11: sample(raster, 1, 1), p61: sample(raster, 6, 1) });
}

const show = r => `A=${r.a.toFixed(2)} V=${r.v.toFixed(2)} T=${r.t.toFixed(2)} dMax=${r.maxDiff} vis=${r.vis.toFixed(4)} (${r.c1A.toFixed(4)},${r.c6A.toFixed(4)}) aRange=[${r.alphaMin},${r.alphaMax}] p11=[${r.p11}] p61=[${r.p61}]`;

console.log('--- all 27 ---');
for (const r of rows) console.log(show(r));

function pareto(filter) {
  const feas = rows.filter(filter);
  const front = feas.filter(r => !feas.some(o => (o.vis >= r.vis && o.maxDiff <= r.maxDiff) && (o.vis > r.vis || o.maxDiff < r.maxDiff)));
  return { feas, front };
}

console.log('\n--- default ticket: vis>=3/16, alpha 224..245, d<=60 ---');
const d = pareto(r => r.vis >= 3 / 16 - 1e-12 && r.alphaMin >= 224 && r.alphaMax <= 245 && r.maxDiff <= 60);
console.log('feasible', d.feas.length);
for (const r of d.front) console.log('FRONT', show(r));

console.log('\n--- strict ticket: vis>=9/32, alpha 224..245, d<=54 ---');
const s = pareto(r => r.vis >= 9 / 32 - 1e-12 && r.alphaMin >= 224 && r.alphaMax <= 245 && r.maxDiff <= 54);
console.log('feasible', s.feas.length);
for (const r of s.front) console.log('FRONT', show(r));

console.log('\n--- strict53: vis>=9/32, alpha 224..245, d<=53 ---');
const s53 = rows.filter(r => r.vis >= 9 / 32 - 1e-12 && r.alphaMin >= 224 && r.alphaMax <= 245 && r.maxDiff <= 53);
console.log('feasible', s53.length);
for (const r of s53) console.log(show(r));

// Experiment 1: Amber 3/4 others 1/2
const exp = rows.find(r => r.a === 3/4 && r.v === 1/2 && r.t === 1/2);
console.log('\n--- experiment Amber=3/4 ---');
console.log(show(exp));
console.log('base p11', sample(base,1,1), 'p61', sample(base,6,1));

// Station display math for candidate strict pieces
function display(rgba, bg) {
  const a = rgba[3] / 255;
  return bg.map((b, ch) => Math.round(rgba[ch] * a + b * (1 - a)));
}
for (const r of s.feas) {
  const adoptedRaster = renderWith(scene, { Amber: r.a, Teal: r.v, Violet: r.t });
  const line = [];
  for (const bgName of [['red', [255,0,0]], ['black', [0,0,0]]]) {
    const [name, bg] = bgName;
    const devs = [1,6].map(x => {
      const ap = sample(adoptedRaster, x, 1);
      const bp = sample(base, x, 1);
      const da = display(ap, bg), db = display(bp, bg);
      return Math.max(...da.map((c,i)=>Math.abs(c-db[i])));
    });
    line.push(`${name} devs=${devs.join(',')} displays p11a=${display(sample(adoptedRaster,1,1),bg)} ref=${display(sample(base,1,1),bg)} | p61a=${display(sample(adoptedRaster,6,1),bg)} ref=${display(sample(base,6,1),bg)}`);
  }
  console.log('STATION', show(r));
  for (const l of line) console.log('   ', l);
}
