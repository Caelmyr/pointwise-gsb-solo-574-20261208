import { encodePNG, pack, reopen, ticket } from './archive.mjs';
import { mount, operate } from './desk.mjs';
import { oldAssessment } from './monitor.mjs';
import { compare, permutations, reference, sample } from './raster.mjs';
import { orderAt, width } from './scene.mjs';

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
redraw();
