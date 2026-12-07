import { composite, rgbError } from './blend.mjs';
import { height, inRaster, names, orderAt, width } from './scene.mjs';

export const permutations = Object.freeze(names.flatMap(first => names.filter(name => name !== first).map(second => Object.freeze([first, second, names.find(name => name !== first && name !== second)]))));

export function stableOrder(order) {
  if (!Array.isArray(order) || order.length !== names.length || new Set(order).size !== names.length || order.some(name => !names.includes(name))) {
    throw new Error('Choose each pane exactly once.');
  }
  return [...order];
}

export function sample(raster, x, y) {
  if (!inRaster(x, y)) throw new RangeError('Pixel outside the camera.');
  return raster[y * width + x].slice();
}

function paint(scene, atColumn) {
  const colors = new Map();
  return Array.from({ length: width * height }, (_, index) => {
    const order = atColumn(index % width, Math.floor(index / width));
    const key = order.join('/');
    if (!colors.has(key)) colors.set(key, composite(order.map(name => scene.panes.find(pane => pane.name === name))));
    return colors.get(key).slice();
  });
}

export const reference = scene => paint(scene, (x, y) => orderAt(scene, x, y));

export function render(scene, order) {
  const actual = stableOrder(order);
  return paint(scene, () => actual);
}

export function compare(scene, raster) {
  const target = reference(scene);
  const errors = target.map((pixel, i) => rgbError(pixel, raster[i]));
  return { maximum: Math.max(...errors), errorPixels: errors.filter(Boolean).length,
    witnesses: [1, 6].map(x => ({ x, target: sample(target, x, 1), actual: sample(raster, x, 1) })) };
}
