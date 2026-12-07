// Exact rational arithmetic for opacity / transmittance coefficients.
// Every pane opacity is k/4, so all contribution coefficients are exact
// dyadic rationals; comparing them as floats could mis-rank equal limits
// such as 12/64 vs 3/16.

export function gcd(a, b) {
  let x = Math.abs(Math.trunc(a));
  let y = Math.abs(Math.trunc(b));
  while (y) [x, y] = [y, x % y];
  return x || 1;
}

export function frac(n, d = 1) {
  if (!Number.isInteger(n) || !Number.isInteger(d)) throw new RangeError('Rational parts must be integers.');
  if (d === 0) throw new RangeError('Denominator must not be zero.');
  if (d < 0) { n = -n; d = -d; }
  const g = gcd(n, d);
  return Object.freeze({ n: n / g, d: d / g });
}

export const ZERO = Object.freeze({ n: 0, d: 1 });
export const ONE = Object.freeze({ n: 1, d: 1 });

export function addF(a, b) { return frac(a.n * b.d + b.n * a.d, a.d * b.d); }
export function subF(a, b) { return frac(a.n * b.d - b.n * a.d, a.d * b.d); }
export function mulF(a, b) { return frac(a.n * b.n, a.d * b.d); }
export function cmpF(a, b) { return a.n * b.d - b.n * a.d; }
export function eqF(a, b) { return cmpF(a, b) === 0; }
export function minF(a, b) { return cmpF(a, b) <= 0 ? a : b; }

export function toNumber(f) { return f.n / f.d; }

// Canonical display: integers stay plain, everything else is "n/d".
export function formatF(f) { return f.d === 1 ? String(f.n) : `${f.n}/${f.d}`; }

export function parseFraction(text) {
  if (typeof text === 'number' && Number.isFinite(text)) return frac(Math.round(text * 1000000), 1000000);
  const match = /^\s*(-?\d+)\s*\/\s*(\d+)\s*$/.exec(String(text));
  if (match) return frac(Number(match[1]), Number(match[2]));
  if (/^\s*-?\d+\s*$/.test(String(text))) return frac(Number(text.trim()), 1);
  throw new RangeError(`Not a fraction: ${String(text)}`);
}
