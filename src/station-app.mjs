import {
  STATIONS, ACCEPT_MAX_CHANNEL_DELTA, LEDGER_STORAGE_KEY,
  createLedger, loadLedger, persistLedger, saveWitnessReading, getSession, sessionReadings,
  ledgerSessionKey, fingerprintBytes, ticketFingerprint,
  verifyPackage, readWitnessOnStation, assessStation, buildStationReceipt,
} from './station.mjs';
import { decodePNGBytes } from './pngdecode-web.mjs';

const $ = id => document.getElementById(id);

const state = {
  pngBytes: null,
  pngName: null,
  decoded: null,
  pngFingerprint: null,
  ticket: null,
  ticketName: null,
  ticketFingerprint: null,
  verification: null,
  ledger: loadLedger(localStorage),
  // Latest imported file slots; refreshes are serialized so back-to-back
  // setInputFiles calls can never pair a stale PNG with a new record.
  pngFile: null,
  ticketFile: null,
  refreshChain: Promise.resolve(),
};

const SAMPLE_PNG = 'deliverables/adopted/glass-sort-adopted-crossing-9-32.png';
const SAMPLE_TICKET = 'deliverables/adopted/glass-sort-work-order-crossing.json';

function notice(message, bad = false) {
  const node = $('import-notice');
  node.textContent = message;
  node.style.color = bad ? '#ff9c9c' : '';
}

async function decodePngBytes(bytes) {
  // Exact byte decoder (no canvas premultiplication round-trip).
  return decodePNGBytes(bytes);
}

async function readFileBytes(file) {
  return new Uint8Array(await file.arrayBuffer());
}

function renderIdentityChecks() {
  const list = $('identity-checks');
  list.replaceChildren();
  const checks = state.verification?.checks ?? [];
  for (const check of checks) {
    const item = document.createElement('li');
    item.className = check.ok ? 'ok' : 'bad';
    item.textContent = `${check.ok ? '✓' : '✗'} ${check.label}${check.detail ? ` — ${check.detail}` : ''}`;
    list.append(item);
  }
  $('pkg-status').textContent = state.verification
    ? (state.verification.ok ? 'Package verified · 身份核对通过' : 'Package mismatch · 核对未通过')
    : 'No package loaded';
  $('station-overall').textContent = state.verification?.ok
    ? `Verified ${state.decoded.width}×${state.decoded.height} · ticket ${state.ticket.schema}`
    : 'Import PNG + record first';
}

function currentKey(stationId) {
  return ledgerSessionKey({
    stationId,
    pngFingerprint: state.pngFingerprint,
    ticketFingerprint: state.ticketFingerprint,
  });
}

function swatch(rgb) {
  const span = document.createElement('span');
  span.className = 'station-swatch';
  span.style.background = `rgb(${rgb.join(', ')})`;
  span.title = `rgb(${rgb.join(', ')})`;
  return span;
}

function renderReadLine(read) {
  const wrap = document.createElement('div');
  wrap.className = 'read-line';
  if (!read) {
    wrap.textContent = '— not read yet —';
    return wrap;
  }
  const line = document.createElement('div');
  const head = document.createElement('strong');
  head.textContent = `Witness ${read.index + 1} @ (${read.coordinate.join(', ')}) · Δmax ${read.deviation} ${read.acceptedPoint ? '≤45 ✓' : '>45 ✗'}`;
  line.append(head);
  const actual = document.createElement('div');
  actual.append(swatch(read.actualDisplay), document.createTextNode(
    `received PNG RGBA [${read.actualRgba.join(', ')}] → display RGB [${read.actualDisplay.join(', ')}]`));
  const reference = document.createElement('div');
  reference.append(swatch(read.referenceDisplay), document.createTextNode(
    `old reference RGBA [${read.referenceRgba.join(', ')}] → display RGB [${read.referenceDisplay.join(', ')}]`));
  const deltas = document.createElement('div');
  deltas.style.color = read.acceptedPoint ? 'var(--accent)' : '#ff9c9c';
  deltas.textContent = `per-channel display deltas [${read.channelDeltas.join(', ')}]`;
  wrap.append(line, actual, reference, deltas);
  return wrap;
}

function renderStationCard(stationId) {
  const station = STATIONS[stationId];
  const key = currentKey(stationId);
  const session = getSession(state.ledger, key);
  const stored = sessionReadings(session);
  const verdict = assessStation(stored);

  const card = document.createElement('article');
  card.className = `station-card ${stationId}`;
  card.dataset.station = stationId;

  const head = document.createElement('div');
  head.className = 'section-head';
  const title = document.createElement('h3');
  title.append(swatch(station.background), document.createTextNode(station.label));
  const verdictOut = document.createElement('output');
  verdictOut.className = `verdict ${verdict.complete ? (verdict.accepted ? 'accept' : 'reject') : 'pending'}`;
  verdictOut.textContent = verdict.verdict;
  head.append(title, verdictOut);
  card.append(head);

  const keyLine = document.createElement('p');
  keyLine.className = 'status';
  keyLine.style.fontSize = '.78rem';
  keyLine.textContent = `evidence key ${key}`;
  card.append(keyLine);

  const readingsBox = document.createElement('div');
  readingsBox.className = 'readings-box';
  for (let index = 0; index < 2; index += 1) {
    const coordinate = state.ticket?.witnesses?.[index] ?? [index === 0 ? 1 : 6, 1];
    const row = document.createElement('div');
    row.className = 'read-row';
    const button = document.createElement('button');
    button.type = 'button';
    button.dataset.read = String(index);
    button.textContent = `Read witness ${index + 1} · (${coordinate.join(', ')})`;
    const hasPrevious = index === 0 || stored.some(read => read.index === 0);
    button.disabled = !state.verification?.ok || (index === 1 && !stored.some(read => read.index === 0));
    button.onclick = () => readPoint(stationId, index);
    row.append(button);
    const existing = stored.find(read => read.index === index);
    if (existing) row.append(renderReadLine(existing));
    readingsBox.append(row);
  }
  card.append(readingsBox);

  const actions = document.createElement('div');
  actions.className = 'actions';
  const exportBtn = document.createElement('button');
  exportBtn.type = 'button';
  exportBtn.textContent = 'Export station receipt';
  exportBtn.disabled = stored.length === 0;
  exportBtn.onclick = () => exportReceipt(stationId, stored, verdict);
  actions.append(exportBtn);
  card.append(actions);

  return card;
}

function renderCards() {
  const grid = $('station-cards');
  grid.replaceChildren(...Object.keys(STATIONS).map(renderStationCard));
  renderReceipts();
}

function renderReceipts() {
  const box = $('receipts');
  box.replaceChildren();
  if (!state.ticket) return;
  for (const stationId of Object.keys(STATIONS)) {
    const session = getSession(state.ledger, currentKey(stationId));
    const stored = sessionReadings(session);
    if (stored.length === 0) continue;
    const verdict = assessStation(stored);
    const line = document.createElement('p');
    line.className = 'read-line';
    line.textContent = `${STATIONS[stationId].label}: ${verdict.verdict} · deviations [${verdict.deviations.map(d => d ?? 'pending').join(', ')}] · key ${currentKey(stationId)}`;
    box.append(line);
  }
}

async function readPoint(stationId, index) {
  if (!state.verification?.ok || !state.decoded || !state.ticket) {
    notice('Verify the imported PNG and record before reading.', true);
    return;
  }
  try {
    const reading = readWitnessOnStation({
      decoded: state.decoded,
      referenceRaster: state.verification.referenceRaster,
      ticket: state.ticket,
      stationId,
      index,
    });
    const key = currentKey(stationId);
    state.ledger = saveWitnessReading(state.ledger, key, {
      stationId,
      pngFingerprint: state.pngFingerprint,
      ticketFingerprint: state.ticketFingerprint,
      index,
      reading: { ...reading, savedAt: new Date().toISOString() },
    });
    persistLedger(localStorage, state.ledger);
    renderCards();
    const verdict = assessStation(sessionReadings(getSession(state.ledger, key)));
    notice(`${STATIONS[stationId].label} witness ${index + 1}: display Δmax ${reading.deviation} (threshold ${ACCEPT_MAX_CHANNEL_DELTA}); station ${verdict.verdict}. Evidence saved locally.`);
  } catch (error) {
    notice(`Read failed: ${error.message}`, true);
  }
}

function exportReceipt(stationId, stored, verdict) {
  const receipt = buildStationReceipt({
    ticket: state.ticket,
    pngFingerprint: state.pngFingerprint,
    verification: state.verification,
    stationId,
    readings: stored,
    verdict,
    pngName: state.pngName,
    ticketName: state.ticketName,
  });
  const blob = new Blob([JSON.stringify(receipt, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `station-receipt-${stationId}.json`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1200);
}

async function loadPackage(pngBytes, pngName, ticket, ticketName) {
  state.pngBytes = pngBytes;
  state.pngName = pngName;
  state.decoded = await decodePngBytes(pngBytes);
  state.pngFingerprint = fingerprintBytes(pngBytes);
  state.ticket = ticket;
  state.ticketName = ticketName;
  state.ticketFingerprint = ticketFingerprint(ticket);
  state.verification = verifyPackage({ decoded: state.decoded, ticket });
  renderIdentityChecks();
  renderCards();
  if (state.verification.ok) {
    notice(`Loaded ${pngName} (${state.decoded.width}×${state.decoded.height}) + ${ticketName}; identity and hard limits verified. Existing ledger evidence for this exact package/station is restored.`);
  } else {
    notice('Package verification failed — readings are locked until the received PNG matches the record.', true);
  }
}

async function decodeOnlyPng(bytes, name) {
  state.pngBytes = bytes;
  state.pngName = name;
  state.decoded = await decodePngBytes(bytes);
  state.pngFingerprint = fingerprintBytes(bytes);
  notice(`PNG ${name} decoded (${state.decoded.width}×${state.decoded.height}); now import the work-order JSON.`);
}

async function ingestOnlyTicket(ticket, name) {
  state.ticket = ticket;
  state.ticketName = name;
  state.ticketFingerprint = ticketFingerprint(ticket);
  notice(`Record ${name} loaded; now import the actual PNG.`);
}

// Serialize package refreshes so rapid file selections pair the newest slots.
function refreshPackage() {
  state.refreshChain = state.refreshChain
    .then(doRefresh)
    .catch(error => notice(`Package load failed: ${error.message}`, true));
  return state.refreshChain;
}

async function doRefresh() {
  if (state.pngFile && state.ticketFile) {
    await loadPackage(state.pngFile.bytes, state.pngFile.name, state.ticketFile.ticket, state.ticketFile.name);
  } else if (state.pngFile) {
    await decodeOnlyPng(state.pngFile.bytes, state.pngFile.name);
  } else if (state.ticketFile) {
    await ingestOnlyTicket(state.ticketFile.ticket, state.ticketFile.name);
  }
}

$('png-input').addEventListener('change', async ({ target }) => {
  const file = target.files[0];
  target.value = '';
  if (!file) return;
  try {
    state.pngFile = { bytes: await readFileBytes(file), name: file.name };
    await refreshPackage();
  } catch (error) { notice(`PNG import failed: ${error.message}`, true); }
});

$('ticket-input').addEventListener('change', async ({ target }) => {
  const file = target.files[0];
  target.value = '';
  if (!file) return;
  try {
    state.ticketFile = { ticket: JSON.parse(await file.text()), name: file.name };
    await refreshPackage();
  } catch (error) { notice(`Record import failed: ${error.message}`, true); }
});

$('load-sample').addEventListener('click', async () => {
  try {
    const [pngResponse, ticketResponse] = await Promise.all([
      fetch(SAMPLE_PNG), fetch(SAMPLE_TICKET),
    ]);
    if (!pngResponse.ok || !ticketResponse.ok) throw new Error('sample files are not served (use the file inputs, or run python3 -m http.server 8000 from /workspace).');
    state.pngFile = { bytes: new Uint8Array(await pngResponse.arrayBuffer()), name: SAMPLE_PNG.split('/').pop() };
    state.ticketFile = { ticket: await ticketResponse.json(), name: SAMPLE_TICKET.split('/').pop() };
    await refreshPackage();
  } catch (error) { notice(error.message, true); }
});

$('clear-ledger').addEventListener('click', () => {
  state.ledger = createLedger();
  persistLedger(localStorage, state.ledger);
  renderCards();
  notice('All station evidence in this browser was cleared.');
});

// Expose a tiny hook for end-to-end checks.
window.glassStation = Object.freeze({
  get state() { return state; },
  LEDGER_STORAGE_KEY,
});
