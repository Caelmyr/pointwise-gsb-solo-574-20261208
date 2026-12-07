import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  OPACITY_LABELS, coefficientsAt, enumerateAssignments, solveTicket,
  buildTicketRecord, planFromSolution, trialPlan, renderAssignment,
  evaluateAssignment, DEFAULT_WITNESSES, DEFAULT_LIMITS, STRICT_LIMITS,
} from '../src/enhance.mjs';
import { parseFraction, cmpF, formatF } from '../src/frac.mjs';
import { openScene } from '../src/scene.mjs';
import { sample } from '../src/raster.mjs';
import { mount, operate, resolveAdoption } from '../src/desk.mjs';
import { pack, reopen } from '../src/archive.mjs';

const scene = openScene('Crossing');
const at = (raster, x, y) => sample(raster, x, y).join(',');

test('frac: exact comparisons keep 12/64 equal to 3/16 and 18/64 equal to 9/32', () => {
  assert.equal(formatF(parseFraction('12/64')), '3/16');
  assert.equal(formatF(parseFraction('18/64')), '9/32');
  assert.ok(cmpF(parseFraction('3/16'), parseFraction('9/32')) < 0);
  assert.equal(cmpF(parseFraction('9/32'), parseFraction('9/32')), 0);
  assert.throws(() => parseFraction('1/x'), /Not a fraction/);
});

test('enhance: the first Amber 3/4 trial reproduces both brief anchor pixels', () => {
  const plan = trialPlan();
  assert.deepEqual(plan.opacities, { Amber: '3/4', Teal: '1/2', Violet: '1/2' });
  const raster = renderAssignment(scene, plan.opacities);
  assert.equal(at(raster, 1, 1), '201,52,65,239');
  assert.equal(at(raster, 6, 1), '78,153,129,239');
  const w = evaluateAssignment(scene, plan.opacities, DEFAULT_WITNESSES);
  assert.deepEqual(w.witnesses.map(item => item.amberCoefficientText), ['3/4', '3/16']);
  assert.equal(w.minVisibleText, '3/16');
  assert.equal(w.maxRgbDiff, 45);
  assert.equal(w.alphaMin, 239);
  assert.equal(w.alphaMax, 239);
});

test('enhance: baseline all-half stays the immutable old reference anchors', () => {
  const raster = renderAssignment(scene, { Amber: '1/2', Teal: '1/2', Violet: '1/2' });
  assert.equal(at(raster, 1, 1), '156,75,103,223');
  assert.equal(at(raster, 6, 1), '67,162,136,223');
});

test('enhance: Amber weights follow real far-to-near depth at both witnesses', () => {
  const labels = { Amber: '3/4', Teal: '1/4', Violet: '1/2' };
  const p11 = coefficientsAt(scene, labels, 1, 1);
  const p61 = coefficientsAt(scene, labels, 6, 1);
  assert.deepEqual(p11.order, ['Teal', 'Violet', 'Amber']);
  assert.equal(p11.coefficients.Amber.n / p11.coefficients.Amber.d, 0.75);
  assert.deepEqual(p61.order, ['Amber', 'Violet', 'Teal']);
  assert.equal(formatF(p61.coefficients.Amber), '9/32'); // 3/4 * 1/2(Violet) * 3/4(Teal)
  // coefficient sum is the frame alpha fraction 29/32 -> byte 231
  assert.equal(formatF(p61.alpha), '29/32');
});

test('enhance: enumeration covers exactly 27 legal uniform assignments', () => {
  const all = enumerateAssignments(scene, DEFAULT_WITNESSES);
  assert.equal(all.length, 27);
  for (const metrics of all) {
    for (const name of ['Amber', 'Teal', 'Violet']) assert.ok(OPACITY_LABELS.includes(metrics.opacities[name]));
    assert.equal(metrics.raster.length, 24);
    assert.ok(metrics.alphaMin >= 0 && metrics.alphaMax <= 255);
  }
});

test('enhance: default ticket yields the two stated non-dominated pieces', () => {
  const solution = solveTicket(scene, { witnesses: DEFAULT_WITNESSES, limits: DEFAULT_LIMITS });
  assert.equal(solution.status, 'adopted');
  assert.equal(solution.feasible.length, 2);
  assert.deepEqual(solution.pareto.map(m => [m.maxRgbDiff, m.minVisibleText]), [[45, '3/16'], [54, '9/32']]);
  // Auto adoption keeps original colors first: smallest max RGB delta.
  assert.deepEqual(solution.adopted.opacities, { Amber: '3/4', Teal: '1/2', Violet: '1/2' });
  assert.equal(solution.adopted.maxRgbDiff, 45);
});

test('enhance: strict 9/32 + diff 54 has exactly the stated adopted piece', () => {
  const solution = solveTicket(scene, { witnesses: DEFAULT_WITNESSES, limits: STRICT_LIMITS });
  assert.equal(solution.status, 'adopted');
  assert.equal(solution.feasible.length, 1);
  const adopted = solution.adopted;
  assert.deepEqual(adopted.opacities, { Amber: '3/4', Teal: '1/4', Violet: '1/2' });
  assert.equal(adopted.minVisibleText, '9/32');
  assert.deepEqual([adopted.alphaMin, adopted.alphaMax], [231, 231]);
  assert.equal(adopted.maxRgbDiff, 54);
  assert.equal(at(adopted.raster, 1, 1), '207,46,63,231');
  assert.equal(at(adopted.raster, 6, 1), '104,108,140,231');
  const record = buildTicketRecord(scene, solution);
  assert.equal(record.schema, 'glass-sort.work-order/v1');
  assert.deepEqual(record.witnesses, [[1, 1], [6, 1]]);
  assert.deepEqual(record.limits, { minAmberVisible: '9/32', alphaByteClosedRange: [224, 245], maxRgbDiff: 54 });
  assert.equal(record.scene.panes[0].opacity, '1/2'); // original scene preserved at half
  assert.equal(record.adopted.opacities.Amber, '3/4');
});

test('enhance: tightening max RGB bound to 53 gives no solution', () => {
  const solution = solveTicket(scene, { witnesses: DEFAULT_WITNESSES, limits: { ...STRICT_LIMITS, maxRgbDiff: 53 } });
  assert.equal(solution.status, 'empty');
  assert.equal(solution.adopted, null);
  assert.equal(solution.feasible.length, 0);
});

test('enhance: bad witnesses and limits are rejected', () => {
  assert.throws(() => solveTicket(scene, { witnesses: [[1, 1], [9, 1]] }), /outside/);
  assert.throws(() => solveTicket(scene, { witnesses: [[1, 1], [6, 4]] }), /outside/);
  assert.throws(() => solveTicket(scene, { limits: { minVisible: 'not-a-fraction' } }), /Not a fraction/);
  assert.throws(() => solveTicket(scene, { limits: { alphaByteRange: [245, 224] } }), /closed/);
  assert.throws(() => renderAssignment(scene, { Amber: '0.5', Teal: '1/2', Violet: '1/2' }), /1\/4/);
});

test('enhance: Reverse slope recomputes weights from its own real depth', () => {
  const reverse = openScene('Reverse slope');
  const labels = { Amber: '3/4', Teal: '1/4', Violet: '1/2' };
  // At Reverse x=1 Amber is farthest (mirror of Crossing x=6): 9/32.
  // At Reverse x=6 Amber is nearest (mirror of Crossing x=1): 3/4.
  assert.equal(formatF(coefficientsAt(reverse, labels, 1, 1).coefficients.Amber), '9/32');
  assert.equal(formatF(coefficientsAt(reverse, labels, 6, 1).coefficients.Amber), '3/4');
  const solution = solveTicket(reverse, { witnesses: DEFAULT_WITNESSES, limits: STRICT_LIMITS });
  assert.equal(solution.status, 'adopted');
  assert.equal(solution.adopted.minVisibleText, '9/32');
});

test('desk: resolveAdoption adopts immediately and keeps state untouched when empty', () => {
  const board = mount('Crossing', 'GS-57420010');
  const adopted = resolveAdoption(board, { witnesses: DEFAULT_WITNESSES, limits: STRICT_LIMITS });
  assert.equal(adopted.adopted, true);
  assert.equal(adopted.state.rendered.id, 'GS-57420010/1-enhance');
  assert.deepEqual(adopted.state.enhancement.opacities, { Amber: '3/4', Teal: '1/4', Violet: '1/2' });
  assert.equal(adopted.state.monitor, null);
  const before = adopted.state;
  const empty = resolveAdoption(before, { witnesses: DEFAULT_WITNESSES, limits: { ...STRICT_LIMITS, maxRgbDiff: 53 } });
  assert.equal(empty.adopted, false);
  assert.equal(empty.state, before); // previous adopted piece is retained
  assert.equal(empty.state.rendered.id, 'GS-57420010/1-enhance');
});

test('desk+archive: an adopted enhancement board packs and replays exactly', () => {
  const board = operate(mount('Crossing', 'GS-57420011'), { type: 'full' });
  const solution = solveTicket(board.scene, { witnesses: DEFAULT_WITNESSES, limits: STRICT_LIMITS });
  const plan = planFromSolution(board.scene, solution);
  const adopted = operate(board, { type: 'enhance', plan });
  const packed = pack(adopted);
  assert.deepEqual(reopen(packed), adopted);
  const restored = reopen(pack(adopted));
  assert.deepEqual(restored.rendered.raster, adopted.rendered.raster);
  assert.equal(restored.enhancement.ticket.schema, 'glass-sort.work-order/v1');
});

test('desk: an enhancement command with an illegal plan never mutates state', () => {
  const board = mount('Crossing', 'GS-57420012');
  assert.throws(() => operate(board, { type: 'enhance', plan: { mode: 'bogus', opacities: { Amber: '1/2', Teal: '1/2', Violet: '1/2' } } }), /Unknown enhancement mode/);
  assert.throws(() => operate(board, { type: 'enhance', plan: { mode: 'ticket', opacities: { Amber: '1/2', Teal: '1/2', Violet: '2/3' }, ticket: {} } }), /1\/4/);
  assert.equal(board.rendered, null);
  assert.equal(board.commands.length, 0);
});
