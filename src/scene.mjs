export const width = 8;
export const height = 3;
export const names = Object.freeze(['Amber', 'Teal', 'Violet']);
export const stocks = Object.freeze(['Crossing', 'Reverse slope']);
const colors = [[240, 32, 32], [32, 235, 110], [50, 80, 240]];

export function openScene(stock) {
  if (!stocks.includes(stock)) throw new RangeError('Choose a known set of panes.');
  const slopes = stock === 'Crossing' ? [5, -5, 0] : [-5, 5, 0];
  const offsets = stock === 'Crossing' ? [0, 35, 11] : [35, 0, 11];
  const panes = names.map((name, i) => ({ name, color: [...colors[i]], slope: slopes[i], offset: offsets[i], opacity: 0.5 }));
  return { stock, width, height, panes };
}

export function inRaster(x, y) {
  return Number.isInteger(x) && Number.isInteger(y) && x >= 0 && x < width && y >= 0 && y < height;
}

export function projected(scene, x, y) {
  if (!inRaster(x, y)) throw new RangeError('Inspect a screen pixel within the camera.');
  return scene.panes.map(pane => ({ ...pane, depth: pane.offset + pane.slope * x }));
}

export function orderAt(scene, x, y) {
  return projected(scene, x, y).sort((first, second) => second.depth - first.depth || first.name.localeCompare(second.name)).map(pane => pane.name);
}
