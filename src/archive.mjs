import { mount, operate } from './desk.mjs';
import { oldAssessment } from './monitor.mjs';
import { height, width } from './scene.mjs';

function checksum(text) {
  let current = 2166136261;
  for (let i = 0; i < text.length; i += 1) current = Math.imul(current ^ text.charCodeAt(i), 16777619);
  return (current >>> 0).toString(16).padStart(8, '0');
}

export const pack = state => ({ version: 1, state, check: checksum(JSON.stringify(state)) });

export function reopen(value) {
  if (value?.version !== 1 || !value.state || !Array.isArray(value.state.commands) || value.check !== checksum(JSON.stringify(value.state))) throw new Error('The board file does not pass its integrity check.');
  const state = value.state.commands.reduce(operate, mount(value.state.scene.stock, value.state.id));
  if (JSON.stringify(state) !== JSON.stringify(value.state)) throw new Error('Actual pixels or readings do not match the board history.');
  return state;
}

export function ticket(state) {
  if (!state.monitor?.readings.length) throw new Error('Read an actual display window first.');
  return { source: state.rendered.id, display: state.monitor.name, serial: state.monitor.serial,
    readings: state.monitor.readings, result: oldAssessment(state.monitor.readings) };
}

const u32 = value => [value >>> 24, (value >>> 16) & 255, (value >>> 8) & 255, value & 255];
function crc(bytes) {
  let remainder = -1;
  for (const byte of bytes) {
    remainder ^= byte;
    for (let bit = 0; bit < 8; bit += 1) remainder = (remainder >>> 1) ^ ((remainder & 1) ? 0xEDB88320 : 0);
  }
  return (remainder ^ -1) >>> 0;
}

function chunk(tag, data) {
  const name = Array.from(tag, key => key.charCodeAt(0));
  return [...u32(data.length), ...name, ...data, ...u32(crc([...name, ...data]))];
}

export async function encodePNG(raster) {
  if (raster.length !== width * height || raster.some(pixel => pixel.length !== 4 || pixel.some(byte => !Number.isInteger(byte) || byte < 0 || byte > 255))) throw new Error('Use a complete RGBA camera frame.');
  const scanlines = [];
  for (let row = 0; row < height; row += 1) scanlines.push(0, ...raster.slice(row * width, (row + 1) * width).flat());
  const compressed = await new Response(new Blob([Uint8Array.from(scanlines)]).stream().pipeThrough(new CompressionStream('deflate'))).arrayBuffer();
  return Uint8Array.from([137,80,78,71,13,10,26,10,
    ...chunk('IHDR', [...u32(width), ...u32(height), 8, 6, 0, 0, 0]),
    ...chunk('IDAT', Array.from(new Uint8Array(compressed))), ...chunk('IEND', [])]);
}
