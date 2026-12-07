import { sample } from './raster.mjs';

export const docks = Object.freeze({
  Verified: { serial: 'VR-61', origin: [1, -1], drift: 0 },
  Offset: { serial: 'OF-26', origin: [-2, 1], drift: -1 },
  Covered: { serial: 'CV-74', origin: [0, -2], drift: null },
});

export function connect(rendered, name) {
  if (!rendered || !Object.hasOwn(docks, name)) throw new Error('Use a rendered board and a known display.');
  return { name, serial: docks[name].serial, source: rendered.id, readings: [] };
}

export function capture(rendered, monitor) {
  if (!rendered || !monitor || monitor.source !== rendered.id) throw new Error('Load the actual board at the display first.');
  const index = monitor.readings.length;
  if (index > 1) throw new Error('Both display windows have been tried.');
  const { origin, drift } = docks[monitor.name];
  const x = index === 0 ? 1 : 4;
  const masked = index === 1 && drift === null;
  const local = [x - origin[0], 1 - origin[1]];
  const rgba = masked ? null : sample(rendered.raster, x + (index ? drift : 0), 1);
  return { stamp: `${monitor.serial}/${index + 1}`, origin: [...origin], local, missing: masked, rgba };
}

export function oldAssessment(readings) {
  if (readings.length !== 2 || readings.some(read => read.missing)) return 'Pending';
  return readings.every(read => read.rgba[3] === 223) ? 'Accepted · alpha' : 'Rejected · alpha';
}
