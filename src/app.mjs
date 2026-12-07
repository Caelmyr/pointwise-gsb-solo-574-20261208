import { encodePNG, pack, reopen, ticket } from './archive.mjs';
import { mount, operate, resolveAdoption } from './desk.mjs';
import { oldAssessment } from './monitor.mjs';
import { compare, permutations, reference, sample } from './raster.mjs';
import { orderAt, width } from './scene.mjs';
import {
  coefficientsAt, evaluateAssignment, planFromSolution, renderAssignment,
  solveTicket, trialPlan, DEFAULT_WITNESSES,
} from './enhance.mjs';
import { formatF } from './frac.mjs';

const node = key => document.getElementById(key);
const text = (key, value) => { node(key).textContent = value; };
let state = mount('Crossing');
let lastSolution = null;
const HALF_LABELS = Object.freeze({ Amber: '1/2', Teal: '1/2', Violet: '1/2' });

function download(name, saved, type) {
  const link = document.createElement('a');
  const url = URL.createObjectURL(new Blob([saved], { type }));
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1200);
}

function drawing(canvas, raster) {
  const context = canvas.getContext('2d');
  context.clearRect(0, 0, canvas.width, canvas.height);
  if (raster) context.putImageData(new ImageData(Uint8ClampedArray.from(raster.flat()), canvas.width, canvas.height), 0, 0);
}

function monitorPanel() {
  const { monitor, rendered } = state;
  const readings = monitor?.readings ?? [];
  text('verdict', monitor ? oldAssessment(readings) : 'Connect a display');
  node('connect').disabled = !rendered;
  node('capture').disabled = !monitor || readings.length >= 2;
  node('ticket').disabled = readings.length === 0;
  node('readings').replaceChildren(...readings.map(read => {
    const line = document.createElement('li');
    const pixel = read.missing ? 'covered' : `RGBA ${read.rgba.join(', ')}`;
    line.textContent = `${read.stamp} · origin (${read.origin.join(', ')}) · local (${read.local.join(', ')}) · ${pixel}`;
    return line;
  }));
}

function currentBoardLabels() {
  return state.rendered?.enhancement?.opacities ?? HALF_LABELS;
}

function currentWitnesses() {
  return state.rendered?.enhancement?.witnesses ?? DEFAULT_WITNESSES;
}

function renderWitnessTable() {
  const tbody = node('wo-witness-table').querySelector('tbody');
  const labels = currentBoardLabels();
  const witnesses = currentWitnesses();
  const boardRaster = state.rendered?.raster ?? reference(state.scene);
  const baseline = reference(state.scene);
  tbody.replaceChildren(...witnesses.map(([x, y]) => {
    const contribution = coefficientsAt(state.scene, labels, x, y);
    const rgba = sample(boardRaster, x, y);
    const ref = sample(baseline, x, y);
    const delta = Math.max(...rgba.slice(0, 3).map((value, i) => Math.abs(value - ref[i])));
    const row = document.createElement('tr');
    row.classList.add('witness-row');
    const cells = [
      `(${x}, ${y})`,
      contribution.order.join(' → '),
      `${contribution.coefficients.Amber.n}/${contribution.coefficients.Amber.d}`,
      rgba.join(', '),
      ref.join(', '),
      String(delta),
    ];
    cells.forEach((value, i) => {
      const cell = document.createElement('td');
      cell.className = 'mini';
      if (i === 2) cell.innerHTML = `<strong>${value}</strong> · ${(contribution.coefficients.Amber.n / contribution.coefficients.Amber.d).toFixed(4)}`;
      else cell.textContent = value;
      row.append(cell);
    });
    return row;
  }));
}

function renderContributions() {
  const container = node('contributions');
  const labels = currentBoardLabels();
  const witnesses = currentWitnesses();
  const witnessKeys = new Set(witnesses.map(([x, y]) => `${x},${y}`));
  const boardRaster = state.rendered?.raster ?? reference(state.scene);
  const cells = [];
  for (let y = 0; y < state.scene.height; y += 1) {
    for (let x = 0; x < state.scene.width; x += 1) {
      const contribution = coefficientsAt(state.scene, labels, x, y);
      const pixel = sample(boardRaster, x, y);
      const cell = document.createElement('div');
      cell.className = 'contrib-cell' + (witnessKeys.has(`${x},${y}`) ? ' witness' : '');
      const head = document.createElement('h4');
      const title = document.createElement('span');
      title.textContent = `(${x}, ${y})`;
      const alpha = document.createElement('span');
      alpha.textContent = `α ${formatF(contribution.alpha)} · byte ${pixel[3]}`;
      head.append(title, alpha);
      cell.append(head);
      for (const name of contribution.order) {
        const pane = state.scene.panes.find(candidate => candidate.name === name);
        const coefficient = contribution.coefficients[name];
        const row = document.createElement('div');
        row.className = 'contrib-row';
        const dot = document.createElement('i');
        dot.style.setProperty('--shade', `rgb(${pane.color.join(' ')})`);
        dot.title = `${name} original rgb(${pane.color.join(', ')})`;
        const label = document.createElement('span');
        label.textContent = `${name} · op ${labels[name]}`;
        const coef = document.createElement('span');
        coef.className = 'coef';
        coef.textContent = `c=${formatF(coefficient)}`;
        coef.title = `premultiplied rgb(${contribution.premultiplied[name].map(v => v.toFixed(3)).join(', ')})`;
        row.append(dot, label, coef);
        cell.append(row);
      }
      cells.push(cell);
    }
  }
  container.replaceChildren(...cells);
}

function renderCandidateTable(solution) {
  const tbody = node('wo-candidate-table').querySelector('tbody');
  if (!solution || solution.status === 'empty') {
    tbody.replaceChildren();
    return;
  }
  // The work-order decision view lists the Pareto-non-dominated pieces in
  // best-RGB-fidelity order; every feasible assignment is counted in the notice.
  const rows = solution.pareto.map(metrics => {
    const key = `${metrics.opacities.Amber}|${metrics.opacities.Teal}|${metrics.opacities.Violet}`;
    const row = document.createElement('tr');
    const adoptCell = document.createElement('td');
    if (key === currentCandidateKey()) {
      const badge = document.createElement('span');
      badge.className = 'badge adopted';
      badge.textContent = 'Current adopted';
      adoptCell.append(badge);
    } else {
      const adopt = document.createElement('button');
      adopt.textContent = 'Adopt';
      adopt.onclick = () => adoptCandidate(solution, metrics);
      adoptCell.append(adopt);
    }
    const values = [
      metrics.opacities.Amber, metrics.opacities.Teal, metrics.opacities.Violet,
      metrics.minVisibleText, `${metrics.alphaMin}–${metrics.alphaMax}`, String(metrics.maxRgbDiff),
    ];
    const cells = values.map(value => {
      const cell = document.createElement('td');
      cell.className = 'mini';
      cell.textContent = value;
      return cell;
    });
    const paretoCell = document.createElement('td');
    const badge = document.createElement('span');
    badge.className = 'badge front';
    badge.textContent = 'Pareto';
    paretoCell.append(badge);
    const viewCell = document.createElement('td');
    const view = document.createElement('button');
    view.textContent = 'View real image';
    view.onclick = () => previewCandidate(metrics);
    viewCell.append(view);
    row.append(adoptCell, ...cells, paretoCell, viewCell);
    return row;
  });
  tbody.replaceChildren(...rows);
}

function currentCandidateKey() {
  return state.enhancement?.opacities
    ? `${state.enhancement.opacities.Amber}|${state.enhancement.opacities.Teal}|${state.enhancement.opacities.Violet}`
    : null;
}

function previewCandidate(metrics) {
  drawing(node('alternative'), metrics.raster);
  node('alternative-caption').textContent =
    `Preview only · Amber ${metrics.opacities.Amber} / Teal ${metrics.opacities.Teal} / Violet ${metrics.opacities.Violet} · ` +
    `min Amber visible ${metrics.minVisibleText} at (${metrics.minVisibleAt.join(', ')}) · alpha ${metrics.alphaMin}–${metrics.alphaMax} · ` +
    `max RGB Δ ${metrics.maxRgbDiff} vs the all-1/2 reference. Current adoption is unchanged.`;
}

function redraw() {
  const { scene, rendered } = state;
  const expected = reference(scene);
  text('source', `${scene.stock} · ${state.id}`);
  text('render-id', rendered?.id ?? 'No rendered board');
  drawing(node('reference'), expected);
  drawing(node('actual'), rendered?.raster);
  const metrics = rendered && compare(scene, rendered.raster);
  text('comparison', metrics ? `Maximum ΔRGB ${metrics.maximum} · ${metrics.errorPixels} different pixels` : 'Draw an order or the full camera reference.');
  const x = Number(node('column').value);
  const target = sample(expected, x, 1).join(', ');
  const current = rendered ? sample(rendered.raster, x, 1).join(', ') : '—';
  const labels = currentBoardLabels();
  const opacityNote = state.rendered?.enhancement ? ` · opacities A/T/V ${labels.Amber}/${labels.Teal}/${labels.Violet}` : '';
  text('point', `(${x}, 1) far to near ${orderAt(scene, x, 1).join(' → ')} · reference ${target} · board ${current}${opacityNote}`);
  node('png').disabled = !rendered;
  node('wo-export-ticket').disabled = !state.enhancement?.ticket;
  node('wo-export-png').disabled = !state.enhancement;
  text('enhance-id', state.enhancement?.ticket
    ? `Adopted ${state.enhancement.opacities.Amber}/${state.enhancement.opacities.Teal}/${state.enhancement.opacities.Violet} · Δ ${state.enhancement.metrics?.maxRgbDiff ?? '?'} · min visible ${state.enhancement.metrics?.minAmberVisible ?? '?'}`
    : 'No ticket solved');
  node('panes').replaceChildren(...scene.panes.map(pane => {
    const item = document.createElement('li');
    const dot = document.createElement('i');
    dot.style.setProperty('--shade', `rgb(${pane.color.join(' ')})`);
    item.append(dot, pane.name);
    return item;
  }));
  renderWitnessTable();
  renderContributions();
  monitorPanel();
}

function perform(command) {
  try {
    state = operate(state, command);
    text('notice', '');
    redraw();
  } catch (error) { text('notice', error.message); }
}

function applyPlan(plan, message) {
  try {
    state = operate(state, { type: 'enhance', plan });
    text('wo-notice', message);
    redraw();
    renderCandidateTable(lastSolution);
  } catch (error) {
    text('wo-notice', error.message);
  }
}

function readFormTicket() {
  const coordinate = (xKey, yKey, fallbackX) => {
    const x = Number(node(xKey).value);
    const y = Number(node(yKey).value);
    if (!Number.isInteger(x) || !Number.isInteger(y)) throw new Error('Witness coordinates must be integers.');
    return [x, y];
  };
  return {
    witnesses: [coordinate('wo-w1x', 'wo-w1y'), coordinate('wo-w2x', 'wo-w2y')],
    limits: {
      minVisible: node('wo-minvis').value,
      alphaByteRange: [Number(node('wo-alpha-lo').value), Number(node('wo-alpha-hi').value)],
      maxRgbDiff: Number(node('wo-maxdiff').value),
    },
  };
}

function solveAndAdopt() {
  let rawTicket;
  try {
    rawTicket = readFormTicket();
  } catch (error) {
    text('wo-notice', error.message);
    return;
  }
  let result;
  try {
    result = resolveAdoption(state, rawTicket);
  } catch (error) {
    text('wo-notice', `工单参数无效：${error.message}`);
    return;
  }
  lastSolution = result.solution;
  if (!result.adopted) {
    renderCandidateTable(result.solution);
    const kept = state.enhancement
      ? `无可行设置（枚举 ${result.solution.checked} 个三档组合，0 个满足全部硬线）；保留上一张成件 ${state.rendered?.id ?? ''}（Amber ${state.enhancement.opacities.Amber} / Teal ${state.enhancement.opacities.Teal} / Violet ${state.enhancement.opacities.Violet}）。`
      : `无可行设置（枚举 ${result.solution.checked} 个三档组合，0 个满足全部硬线）；当前没有已采用成件。`;
    text('wo-notice', kept);
    return;
  }
  state = result.state;
  text('wo-notice', describeAdoption(result.solution, result.solution.adopted, true));
  redraw();
  renderCandidateTable(lastSolution);
}

function adoptCandidate(solution, metrics) {
  const plan = planFromSolution(state.scene, solution, metrics);
  applyPlan(plan, describeAdoption(solution, metrics, false));
}

function describeAdoption(solution, adopted, auto) {
  const limits = solution.ticket.limits;
  const frontCount = solution.pareto.length;
  const mode = auto ? '系统自行采用' : '手动采用候选';
  return `${mode}：Amber ${adopted.opacities.Amber} · Teal ${adopted.opacities.Teal} · Violet ${adopted.opacities.Violet}；` +
    `两见证最小 Amber 系数 ${adopted.minVisibleText}（下限 ${limits.minVisible}），alpha 字节 ${adopted.alphaMin}–${adopted.alphaMax}（闭区间 ${limits.alphaByteRange.join('–')}），` +
    `全图最大 RGB Δ ${adopted.maxRgbDiff}（硬上限 ${limits.maxRgbDiff}）。枚举 ${solution.checked} 组，可行 ${solution.feasible.length} 组，非支配 ${frontCount} 件；已立即全图重绘真实 PNG。`;
}

node('wo-trial').onclick = () => {
  const plan = trialPlan();
  const metrics = evaluateAssignment(state.scene, plan.opacities, plan.witnesses);
  const weights = metrics.witnesses.map(w => `(${w.at.join(',')})=${w.amberCoefficientText}`).join('、');
  const colors = metrics.witnesses.map(w => `(${w.at.join(',')}) [${w.rgba.join(', ')}]`).join('；');
  lastSolution = null;
  renderCandidateTable(null);
  applyPlan(plan, `第一笔新动作已真实重绘：仅 Amber=3/4，Teal/Violet 仍 1/2。Amber 实贡献系数 ${weights}；两点真实 RGBA ${colors}。`);
};

node('wo-solve').onclick = solveAndAdopt;
node('wo-export-ticket').onclick = () => {
  if (!state.enhancement?.ticket) return;
  download('glass-sort-work-order.json', JSON.stringify(state.enhancement.ticket, null, 2), 'application/json');
};
node('wo-export-png').onclick = async () => {
  if (!state.enhancement) return;
  const raster = renderAssignment(state.scene, state.enhancement.opacities);
  const record = state.enhancement.ticket;
  const tag = record ? `crossing-${record.adopted.minAmberVisible.replace('/', '-')}` : 'trial';
  download(`glass-sort-adopted-${tag}.png`, await encodePNG(raster), 'image/png');
};

const option = (value, label) => new Option(label, String(value));
node('order').append(...permutations.map((order, i) => option(i, order.join(' → '))));
node('column').append(...Array.from({ length: width }, (_, i) => option(i, i)));
node('column').onchange = redraw;
node('mount').onclick = () => { state = mount(node('stock').value); lastSolution = null; text('notice', ''); redraw(); };
node('print').onclick = () => perform({ type: 'print', order: permutations[Number(node('order').value)] });
node('full').onclick = () => perform({ type: 'full' });
node('connect').onclick = () => perform({ type: 'connect', name: node('display').value });
node('capture').onclick = () => perform({ type: 'capture' });
node('save').onclick = () => download('glass-sort-board.json', JSON.stringify(pack(state), null, 2), 'application/json');
node('ticket').onclick = () => download('display-receipt.json', JSON.stringify(ticket(state), null, 2), 'application/json');
node('png').onclick = async () => download('glass-sort.png', await encodePNG(state.rendered.raster), 'image/png');
node('open').onchange = async ({ target }) => {
  const file = target.files[0];
  target.value = '';
  if (!file) return;
  try {
    state = reopen(JSON.parse(await file.text()));
    node('stock').value = state.scene.stock;
    if (state.monitor) node('display').value = state.monitor.name;
    text('notice', `Restored ${state.id}`);
    redraw();
  } catch (error) { text('notice', error.message); }
};

// Small hook used by the local end-to-end verification scripts.
window.glassSort = Object.freeze({
  get state() { return state; },
  solveTicket,
  resolveAdoption,
  coefficientsAt,
});

redraw();
