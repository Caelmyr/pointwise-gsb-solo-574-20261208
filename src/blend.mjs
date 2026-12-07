export function composite(panes) {
  const channels = [0, 0, 0];
  let alpha = 0;
  for (const { color, opacity } of panes) {
    const remaining = 1 - opacity;
    for (let i = 0; i < channels.length; i += 1) {
      channels[i] = color[i] * opacity + channels[i] * remaining;
    }
    alpha = opacity + alpha * remaining;
  }
  return alpha ? [...channels.map(value => Math.round(value / alpha)), Math.round(255 * alpha)] : [0, 0, 0, 0];
}

export function rgbError(before, after) {
  return Math.max(...before.slice(0, 3).map((value, i) => Math.abs(value - after[i])));
}
