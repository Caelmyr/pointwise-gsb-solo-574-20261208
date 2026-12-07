import { encodePNG, encodeRGBAPNG, pack, reopen, ticket } from './archive.mjs';
import { mount, operate } from './desk.mjs';
import { oldAssessment } from './monitor.mjs';
import { compare, permutations, reference, sample } from './raster.mjs';
import { orderAt, width } from './scene.mjs';
import {
  STAGE, WINDOWS, buildStageModel, compositeOver, evaluateOrder, fnv1aHex,
  formatExact, selectAdoption, windowRead,
} from './stage.mjs';

const node = key => document.getElementById(key);
const text = (key, value) => { node(key).textContent = value; };
let state = mount('Crossing');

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
  text('point', `(${x}, 1) far to near ${orderAt(scene, x, 1).join(' → ')} · reference ${target} · board ${current}`);
  node('png').disabled = !rendered;
  node('panes').replaceChildren(...scene.panes.map(pane => {
    const item = document.createElement('li');
    const dot = document.createElement('i');
    dot.style.setProperty('--shade', `rgb(${pane.color.join(' ')})`);
    item.append(dot, pane.name);
    return item;
  }));
  monitorPanel();
  renderStage();
}

function perform(command) {
  try {
    state = operate(state, command);
    text('notice', '');
    redraw();
  } catch (error) { text('notice', error.message); }
}

const option = (value, label) => new Option(label, String(value));
node('order').append(...permutations.map((order, i) => option(i, order.join(' → '))));
node('column').append(...Array.from({ length: width }, (_, i) => option(i, i)));
node('column').onchange = redraw;
node('mount').onclick = () => { state = mount(node('stock').value); text('notice', ''); redraw(); };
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

/* ------------------------------------------------------------------ */
/* Stage texture workshop: real-board crop -> coverage 4x1 PNG map     */
/* ------------------------------------------------------------------ */

const stage = {
  boardId: null,
  model: null,
  order: { ...STAGE.defaultOrder },
  bg: [...STAGE.backgrounds[0]],
  adoptedKey: null,
  evidence: null,
  seq: 0,
  history: [],
  lastChange: null,
  lastExport: null,
};

function ensureStageModel() {
  const id = state.rendered?.id ?? null;
  if (id !== stage.boardId) {
    stage.boardId = id;
    stage.model = state.rendered ? buildStageModel(state.rendered.raster) : null;
    stage.adoptedKey = null;
    stage.evidence = null;
    stage.history = [];
    stage.lastChange = null;
    stage.lastExport = null;
    if (stage.model) {
      // A freshly rendered real board opens the work order at the current
      // limits; the system immediately adopts a compliant draft (at the
      // baseline N<=4/D<=223 order this is the symmetric L=-1 draft).
      const decision = selectAdoption(stage.model, stage.order);
      stage.adoptedKey = decision.adopted ? decision.adopted.key : null;
    }
  }
  return stage.model;
}

function readOrderInputs() {
  const rawN = Number(node('order-n').value);
  const rawD = Number(node('order-d').value);
  return {
    maxTexels: Number.isInteger(rawN) ? Math.min(STAGE.boxCount, Math.max(1, rawN)) : stage.order.maxTexels,
    maxEndDiff: Number.isInteger(rawD) ? Math.min(255, Math.max(0, rawD)) : stage.order.maxEndDiff,
  };
}

function setOrderInputs(order) {
  node('order-n').value = order.maxTexels;
  node('order-d').value = order.maxEndDiff;
}

function coverageSVG(crop, draft) {
  const U = 9;
  const ox = 7;
  const oy = 12;
  const X = wx => ox + (wx - draft.left) * U;
  const W = STAGE.boxCount * STAGE.boxWidth * U + ox * 2;
  const H = 34;
  let svg = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Coverage diagram for left start ${draft.left}">`;
  crop.forEach((pixel, x) => {
    const sx = X(x);
    svg += `<rect x="${sx}" y="${oy}" width="${U}" height="${U}" fill="rgb(${pixel[0]},${pixel[1]},${pixel[2]})" fill-opacity="${(pixel[3] / 255).toFixed(3)}" stroke="#0c1418" stroke-width="0.6"></rect>`;
    svg += `<text x="${sx + U / 2}" y="${oy - 3.5}" font-size="6.5" fill="#9fb4b8" text-anchor="middle">${x}</text>`;
  });
  draft.boxes.forEach((box, j) => {
    const bx = X(box.start);
    const bw = STAGE.boxWidth * U;
    const cover = box.covers.length ? box.covers.map(c => `x${c.x} area ${c.area}`).join(', ') : 'no coverage';
    svg += `<title>B${j} box [${box.start}, ${box.end}) covers ${cover}</title>`;
    svg += `<rect x="${bx + 0.6}" y="${oy - 1.6}" width="${bw - 1.2}" height="${U + 3.2}" rx="1.6" fill="none" stroke="#e6c88e" stroke-width="1.1"></rect>`;
    svg += `<text x="${bx + bw / 2}" y="${oy + U + 10.5}" font-size="8" font-weight="600" fill="#e6c88e" text-anchor="middle">B${j}</text>`;
  });
  return `${svg}</svg>`;
}

function renderStageSource() {
  const out = node('stage-source');
  if (!stage.model) {
    out.textContent = 'No rendered board · mount Crossing + Draw full reference';
    return;
  }
  out.textContent = `${state.rendered.id} · crop y=1 x=0…5 from the real board`;
}

function syncTicketButtons() {
  const o = stage.order;
  const pressed = name => {
    const map = {
      baseline: o.maxTexels === 4 && o.maxEndDiff === 223,
      n3: o.maxTexels === 3 && o.maxEndDiff === 223,
      d0: o.maxTexels === 4 && o.maxEndDiff === 0,
      both: o.maxTexels === 3 && o.maxEndDiff === 0,
    };
    node(`ticket-${name}`).setAttribute('aria-pressed', String(Boolean(map[name])));
  };
  ['baseline', 'n3', 'd0', 'both'].forEach(pressed);
}

function renderStageAdoption() {
  const p = node('stage-adoption');
  const model = stage.model;
  if (!model) {
    p.textContent = 'No rendered board: click “Mount panes” (Crossing) then “Draw full reference”.';
    p.dataset.tone = 'info';
    return;
  }
  const decision = selectAdoption(model, stage.order);
  const orderText = `order N≤${stage.order.maxTexels}, D≤${stage.order.maxEndDiff}`;
  const exportNote = stage.lastExport ? ` · last export ${stage.lastExport.name} (${stage.lastExport.hash})` : '';
  if (stage.adoptedKey) {
    const draft = model.byKey[stage.adoptedKey];
    const change = stage.lastChange
      ? ` · adoption really swapped the map: ${stage.lastChange.from} → ${stage.lastChange.to}`
      : '';
    p.textContent = `${orderText}: system adopted “${draft.key}” (left world column ${draft.left}) — N=${draft.metrics.nonzero} nonzero texels, D=${draft.metrics.endDiff}. Policy: ${decision.policy}.${change}${exportNote}`;
    p.dataset.tone = 'ok';
  } else if (decision.adopted) {
    p.textContent = `${orderText}: a compliant draft exists (${decision.adopted.key}: N=${decision.adopted.metrics.nonzero}, D=${decision.adopted.metrics.endDiff}); press “Adopt compliant draft” or a work-order ticket.`;
    p.dataset.tone = 'info';
  } else {
    const detail = decision.evaluations
      .map(({ draft, check }) => `${draft.key} N=${draft.metrics.nonzero}${check.texelsOk ? '' : `>${stage.order.maxTexels}`}, D=${draft.metrics.endDiff}${check.fadeOk ? '' : `>${stage.order.maxEndDiff}`}`)
      .join('; ');
    p.textContent = `${orderText}: no compliant draft (${detail}) — 当前单不能导出 · this work order cannot export a 4×1 map.`;
    p.dataset.tone = 'bad';
  }
}

function renderStageDrafts() {
  const wrap = node('stage-drafts');
  const model = stage.model;
  if (!model) {
    wrap.innerHTML = '<p class="status">The two sampling layouts (left start −1 or 0) appear here once the real board is rendered.</p>';
    return;
  }
  wrap.innerHTML = model.drafts.map(draft => {
    const check = evaluateOrder(draft, stage.order);
    const adopted = stage.adoptedKey === draft.key;
    const rows = draft.boxes.map((box, j) => {
      const coverText = box.covers.length
        ? box.covers.map(cover => `x${cover.x}·area ${cover.area}`).join(' + ')
        : 'no coverage';
      const pixel = draft.pixels[j];
      const exact = box.exact.map(formatExact).join(', ');
      const fill = pixel[3] === 0
        ? 'transparent'
        : `rgba(${pixel[0]},${pixel[1]},${pixel[2]},${(pixel[3] / 255).toFixed(4)})`;
      return `<li class="cell-row" data-cell="${j}">
        <span class="cell-swatch"><i style="background:${fill}"></i></span>
        <div class="cell-main">
          <div class="cell-top">
            <span class="cell-meta"><b>T${j}</b> · box [${box.start}, ${box.end}) · coverage ${coverText}</span>
            <span class="cell-rgba">RGBA(${pixel.join(', ')})</span>
          </div>
          <div class="cell-exact">exact value before the 8-bit write: ${exact}</div>
        </div>
      </li>`;
    }).join('');
    const title = draft.key === 'minus1' ? 'Draft L = −1 · symmetric transparent edges' : 'Draft L = 0 · compact edge-aligned strip';
    return `<article class="draft-card" data-draft="${draft.key}" data-adopted="${adopted}">
      <div class="draft-head">
        <h4>${title}</h4>
        <span class="draft-key">left ${draft.left} · boxes 2 cells · 4 texels</span>
      </div>
      <div class="metric-chips">
        <span class="chip ${check.texelsOk ? 'ok' : 'bad'}">N=${draft.metrics.nonzero} nonzero alpha texels (cap ${stage.order.maxTexels})</span>
        <span class="chip ${check.fadeOk ? 'ok' : 'bad'}">D=|αT0−αT3|=${draft.metrics.endDiff} (cap ${stage.order.maxEndDiff})</span>
        <span class="chip ${check.ok ? 'ok' : 'bad'}">${check.ok ? 'compliant with this order' : 'fails this order'}</span>
      </div>
      <div class="cov-diagram">${coverageSVG(model.crop, draft)}</div>
      <ul class="cell-grid">${rows}</ul>
      <div class="draft-actions">
        <button type="button" data-stage-adopt="${draft.key}" ${check.ok ? '' : 'disabled'}>${adopted ? 'Adopted ✓' : 'Adopt this draft'}</button>
        <button type="button" data-stage-export="${draft.key}">Export this 4×1 PNG</button>
      </div>
    </article>`;
  }).join('');
}

function renderStageCanvases() {
  const thumb = node('stage-thumb');
  const tctx = thumb.getContext('2d');
  tctx.clearRect(0, 0, thumb.width, thumb.height);
  const draft = stage.model?.byKey[stage.adoptedKey] ?? null;
  if (draft) {
    tctx.putImageData(new ImageData(Uint8ClampedArray.from(draft.pixels.flat()), STAGE.boxCount, STAGE.boxHeight), 0, 0);
  }
  const screen = node('stage-screen');
  const sctx = screen.getContext('2d');
  const [br, bgChannel, bb] = stage.bg;
  sctx.fillStyle = `rgb(${br},${bgChannel},${bb})`;
  sctx.fillRect(0, 0, screen.width, screen.height);
  if (draft) {
    // The performance screen reads the texture compressed over the chosen
    // background using the delivered 8-bit RGBA; write those exact read RGB
    // values into a 4x1 buffer and enlarge it with nearest neighbour.
    const composited = draft.pixels.map(pixel => [...compositeOver(pixel, stage.bg), 255]);
    const probe = document.createElement('canvas');
    probe.width = STAGE.boxCount;
    probe.height = STAGE.boxHeight;
    probe.getContext('2d').putImageData(new ImageData(Uint8ClampedArray.from(composited.flat()), STAGE.boxCount, STAGE.boxHeight), 0, 0);
    sctx.imageSmoothingEnabled = false;
    sctx.drawImage(probe, 0, 0, screen.width, screen.height);
  }
  node('stage-bg-name').textContent = `(${stage.bg.join(', ')})`;
  node('bg-blue').setAttribute('aria-pressed', String(stage.bg.join(',') === STAGE.backgrounds[0].join(',')));
  node('bg-orange').setAttribute('aria-pressed', String(stage.bg.join(',') === STAGE.backgrounds[1].join(',')));
  node('stage-thumb-caption').textContent = draft
    ? `Real thumbnail of adopted ${draft.key} (left=${draft.left}) · nearest-neighbour enlargement of the actual 4×1 map · checker = transparency`
    : 'Real thumbnail of the adopted 4×1 PNG · checker = transparency';
  node('stage-export').disabled = !draft;
  node('stage').dataset.adopted = stage.adoptedKey ?? '';
  node('stage').dataset.bg = stage.bg.join(',');
}

function renderStageReadings() {
  const ol = node('stage-readings');
  const evidence = stage.evidence;
  ol.replaceChildren(...WINDOWS.map(win => {
    const li = document.createElement('li');
    li.dataset.window = win.key;
    const read = evidence?.reads?.find(item => item.window.key === win.key);
    if (!read) {
      li.innerHTML = `<div class="win-line"><span class="win-name">${win.label} <span class="zh">${win.zh}</span></span><span class="win-col">${win.captures ? `stipulated output column ${win.column}` : 'no data'}</span><span class="badge pending">Not read</span></div>`;
      return li;
    }
    if (read.missing) {
      li.innerHTML = `<div class="win-line"><span class="win-name">${win.label} <span class="zh">${win.zh}</span></span><span class="win-col">covered · capture unavailable</span><span class="badge pending">Pending · no data</span></div>
        <div class="win-values">遮窗拿不到数据 · RGBA — · composited RGB — · evidence stays pending</div>`;
      return li;
    }
    const badge = win.key === 'standard'
      ? (read.match ? '<span class="badge match">MATCH · column-0 same-background control</span>' : '<span class="badge reject">MISMATCH · retreat</span>')
      : '<span class="badge">witness read</span>';
    const control = read.control ? ` · agreed column-0 control RGB(${read.control.join(', ')})` : '';
    li.innerHTML = `<div class="win-line"><span class="win-name">${win.label} <span class="zh">${win.zh}</span></span><span class="win-col">actually captures output column ${read.column}</span>${badge}</div>
      <div class="win-values">delivered PNG RGBA(${read.rgba.join(', ')}) → composite over (${evidence.bg.join(', ')}) · live read RGB(${read.rgb.join(', ')})${control}</div>`;
    return li;
  }));
  const verdict = node('stage-verdict');
  if (!evidence) {
    verdict.textContent = 'Adopt a draft and choose a background, then read the windows. Changing draft or background requires new evidence.';
    verdict.dataset.tone = '';
    return;
  }
  const standard = evidence.reads.find(read => read.window.key === 'standard');
  const offset = evidence.reads.find(read => read.window.key === 'offset');
  const covered = evidence.reads.find(read => read.window.key === 'covered');
  if (standard && !standard.match) {
    verdict.textContent = `Rejected: standard window live RGB(${standard.rgb.join(', ')}) does not match the agreed column-0 control RGB(${standard.control.join(', ')}) over (${evidence.bg.join(', ')}); the order should retreat, not export acceptance.`;
    verdict.dataset.tone = 'bad';
    return;
  }
  verdict.textContent = `New evidence #${evidence.seq} for ${evidence.adoptedKey} (PNG ${evidence.pngHash}) over background (${evidence.bg.join(', ')}): standard window col0 RGB(${standard.rgb.join(', ')}) matches the same-background column-0 control; offset window really reads col1 RGB(${offset.rgb.join(', ')}); covered window returns no data and stays pending. This check uses the delivered 8-bit RGBA composite, not the old board alpha gate.`;
  verdict.dataset.tone = covered?.missing ? 'ok' : 'bad';
}

function renderStage() {
  ensureStageModel();
  renderStageSource();
  syncTicketButtons();
  renderStageAdoption();
  renderStageDrafts();
  renderStageCanvases();
  renderStageReadings();
}

function applyStageOrder(order) {
  const model = ensureStageModel();
  if (!model) {
    node('stage-adoption').textContent = 'Render the real board (Mount Crossing → Draw full reference) before adopting a stage draft.';
    node('stage-adoption').dataset.tone = 'bad';
    return null;
  }
  stage.order = { maxTexels: order.maxTexels, maxEndDiff: order.maxEndDiff };
  setOrderInputs(stage.order);
  const decision = selectAdoption(model, stage.order);
  const previous = stage.adoptedKey;
  stage.adoptedKey = decision.adopted ? decision.adopted.key : null;
  stage.evidence = null;
  stage.lastChange = previous && stage.adoptedKey && previous !== stage.adoptedKey
    ? { from: previous, to: stage.adoptedKey }
    : null;
  if (stage.adoptedKey && previous && previous !== stage.adoptedKey) {
    stage.history.push({ seq: stage.history.length + 1, from: previous, to: stage.adoptedKey, order: { ...stage.order } });
  }
  renderStage();
  return decision;
}

async function exportStageDraft(key) {
  const draft = stage.model?.byKey[key];
  if (!draft) {
    node('stage-adoption').textContent = 'Adopt a stage draft before exporting its PNG.';
    node('stage-adoption').dataset.tone = 'bad';
    return null;
  }
  const bytes = await encodeRGBAPNG(draft.pixels, STAGE.boxCount, STAGE.boxHeight);
  const hash = fnv1aHex(bytes);
  const name = `glass-sort-stage-${key}-4x1-N${draft.metrics.nonzero}-D${draft.metrics.endDiff}.png`;
  download(name, bytes, 'image/png');
  stage.lastExport = { key, name, hash, bytes: Array.from(bytes), at: new Date().toISOString() };
  renderStage();
  return { name, hash, bytes };
}

async function readStageWindows() {
  const model = ensureStageModel();
  const draft = model?.byKey[stage.adoptedKey];
  if (!draft) {
    node('stage-verdict').textContent = 'Adopt a compliant stage draft before reading the windows.';
    node('stage-verdict').dataset.tone = 'bad';
    return null;
  }
  const bytes = await encodeRGBAPNG(draft.pixels, STAGE.boxCount, STAGE.boxHeight);
  const pngHash = fnv1aHex(bytes);
  // Exercise a real browser decode of the delivered PNG (validity/dimensions);
  // the numeric reads below use the delivered 8-bit RGBA payload that the PNG
  // stores losslessly, and the external verifier decodes the download itself.
  const bitmap = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
  const decoded = document.createElement('canvas');
  decoded.width = STAGE.boxCount;
  decoded.height = STAGE.boxHeight;
  const dctx = decoded.getContext('2d');
  dctx.drawImage(bitmap, 0, 0);
  const decodedFlat = Array.from(dctx.getImageData(0, 0, STAGE.boxCount, STAGE.boxHeight).data);
  const browserDecodedPixels = [0, 1, 2, 3].map(j => decodedFlat.slice(j * 4, j * 4 + 4));
  if (bitmap.close) bitmap.close();
  const reads = WINDOWS.map(win => windowRead(draft, win.key, stage.bg, draft.pixels));
  stage.seq += 1;
  stage.evidence = {
    seq: stage.seq,
    boardId: stage.boardId,
    adoptedKey: draft.key,
    bg: [...stage.bg],
    pngHash,
    pngBytes: Array.from(bytes),
    pngDecodedSize: [bitmap.width ?? STAGE.boxCount, bitmap.height ?? STAGE.boxHeight],
    browserDecodedPixels,
    reads,
    at: new Date().toISOString(),
  };
  renderStageReadings();
  renderStageAdoption();
  return stage.evidence;
}

node('stage-adopt').onclick = () => applyStageOrder(readOrderInputs());
node('stage-export').onclick = () => exportStageDraft(stage.adoptedKey);
node('stage-read').onclick = () => { readStageWindows().catch(error => {
  node('stage-verdict').textContent = `Window read failed: ${error.message}`;
  node('stage-verdict').dataset.tone = 'bad';
}); };
node('ticket-baseline').onclick = () => applyStageOrder({ maxTexels: 4, maxEndDiff: 223 });
node('ticket-n3').onclick = () => applyStageOrder({ maxTexels: 3, maxEndDiff: 223 });
node('ticket-d0').onclick = () => applyStageOrder({ maxTexels: 4, maxEndDiff: 0 });
node('ticket-both').onclick = () => applyStageOrder({ maxTexels: 3, maxEndDiff: 0 });
node('bg-blue').onclick = () => { stage.bg = [...STAGE.backgrounds[0]]; stage.evidence = null; renderStage(); };
node('bg-orange').onclick = () => { stage.bg = [...STAGE.backgrounds[1]]; stage.evidence = null; renderStage(); };
node('order-n').addEventListener('change', () => { stage.order = readOrderInputs(); renderStage(); });
node('order-d').addEventListener('change', () => { stage.order = readOrderInputs(); renderStage(); });
node('stage-drafts').addEventListener('click', event => {
  const adoptButton = event.target.closest('[data-stage-adopt]');
  const exportButton = event.target.closest('[data-stage-export]');
  if (adoptButton) {
    const key = adoptButton.dataset.stageAdopt;
    const draft = stage.model?.byKey[key];
    if (!draft) return;
    const check = evaluateOrder(draft, stage.order);
    if (!check.ok) {
      node('stage-adoption').textContent = `Draft ${key} fails the current order N≤${stage.order.maxTexels}, D≤${stage.order.maxEndDiff}; choose a matching ticket or limits.`;
      node('stage-adoption').dataset.tone = 'bad';
      return;
    }
    const previous = stage.adoptedKey;
    stage.adoptedKey = key;
    stage.evidence = null;
    stage.lastChange = previous && previous !== key ? { from: previous, to: key } : null;
    if (previous && previous !== key) stage.history.push({ seq: stage.history.length + 1, from: previous, to: key, order: { ...stage.order } });
    renderStage();
  } else if (exportButton) {
    exportStageDraft(exportButton.dataset.stageExport).catch(error => {
      node('stage-adoption').textContent = error.message;
      node('stage-adoption').dataset.tone = 'bad';
    });
  }
});

// Inspection handle for automated verification of the real page state.
window.GlassSortStage = {
  snapshot() {
    return {
      boardId: stage.boardId,
      order: { ...stage.order },
      bg: [...stage.bg],
      adoptedKey: stage.adoptedKey,
      history: structuredClone(stage.history),
      lastChange: stage.lastChange ? { ...stage.lastChange } : null,
      lastExport: stage.lastExport ? { key: stage.lastExport.key, name: stage.lastExport.name, hash: stage.lastExport.hash } : null,
      decision: stage.model ? selectAdoption(stage.model, stage.order).adopted?.key ?? null : null,
      drafts: stage.model ? stage.model.drafts.map(draft => ({
        key: draft.key, left: draft.left, pixels: draft.pixels, metrics: draft.metrics,
        boxes: draft.boxes.map(box => ({ start: box.start, end: box.end, covers: box.covers, exact: box.exact, pixel: box.pixel })),
      })) : null,
      evidence: stage.evidence ? {
        seq: stage.evidence.seq, boardId: stage.evidence.boardId, adoptedKey: stage.evidence.adoptedKey,
        bg: stage.evidence.bg, pngHash: stage.evidence.pngHash, pngDecodedSize: stage.evidence.pngDecodedSize,
        browserDecodedPixels: stage.evidence.browserDecodedPixels,
        reads: stage.evidence.reads.map(read => ({
          window: read.window.key, column: read.column, rgba: read.rgba, rgb: read.rgb,
          control: read.control, missing: read.missing, match: read.match,
        })),
        at: stage.evidence.at,
      } : null,
    };
  },
  applyTicket(name) {
    const tickets = {
      baseline: { maxTexels: 4, maxEndDiff: 223 },
      n3: { maxTexels: 3, maxEndDiff: 223 },
      d0: { maxTexels: 4, maxEndDiff: 0 },
      both: { maxTexels: 3, maxEndDiff: 0 },
    };
    return applyStageOrder(tickets[name]);
  },
  async readWindows() { return readStageWindows(); },
  async exportAdopted() { return exportStageDraft(stage.adoptedKey); },
};

redraw();
