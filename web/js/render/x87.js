// tribesfi -- x87 extended-precision arithmetic (control word 0x037f: 64-bit significand, round to nearest even).
//
// The demo's clipper, its clipped-vertex projection and the vertex transform run their sums/products/quotients with
// 64 bits of significand: each x87 instruction rounds its result to 64 bits, and only the stores to memory narrow to
// float32.  A JS double carries 53 bits and double-double (~106) carries too many: `clip.js` and `project.js` need
// the 64-bit rounding *after every operation* (a scene-1 frame differed by one texture pixel with both plain doubles
// and unrounded double-double).  A value here is an unevaluated pair [hi, lo] (hi 53 bits, lo the rest) whose exact
// sum is a 64-bit-significand value; `round64` performs the x87 rounding of one operation's result.
//
// Only the four arithmetic operations and negation are needed.  The inputs are finite normal values in this demo.

import { ddAdd, ddDiv, ddMul, ddSub, toF32 } from './dd.js';

export { toF32 };
export const from = (v) => [v, 0];

const asDouble = new Float64Array(1), asWords = new Uint32Array(asDouble.buffer);
const POW2 = Float64Array.from({ length: 0x7ff }, (_, exp) => 2 ** (exp - 1023 - 63));   // ulp of a 64-bit significand, by exponent field

/** Round the pair's exact value to the nearest 64-bit-significand value (ties to even), returned as a pair. */
export function round64(x) {
  let hi = x[0], lo = x[1];
  if (!Number.isFinite(hi)) return [hi, lo];
  // Normalize to hi + lo with |lo| <= ulp(hi)/2 (two-sum).
  let s = hi + lo;
  let bb = s - hi;
  let e = (hi - (s - bb)) + (lo - bb);
  hi = s; lo = e;
  if (hi === 0) return [0, lo];
  if (lo === 0) return [hi, 0];                              // a double has fewer than 64 bits: nothing to round
  asDouble[0] = hi;
  const exp = (asWords[1] >>> 20) & 0x7ff;
  if (exp === 0 || exp === 0x7ff) return [hi, lo];          // subnormal/inf/NaN: not reached by this demo's clips
  const step = POW2[exp];
  const r = lo / step;
  let q = Math.trunc(r);
  const frac = r - q, af = Math.abs(frac);
  if (af > 0.5) q += Math.sign(r);
  else if (af === 0.5 && (q & 1) !== 0) q += Math.sign(r);
  let lo2 = q * step;
  if (Math.abs(q) >= 2048) {
    const n = Math.trunc(q / 2048);
    const ulp = step * 2048;
    hi = hi + n * ulp;
    lo2 = (q - n * 2048) * step;
  }
  return lo2 === 0 ? [hi, 0] : [hi, lo2];
}

export const add = (x, y) => round64(ddAdd(x, y));
export const sub = (x, y) => round64(ddSub(x, y));
export const mul = (x, y) => round64(ddMul(x, y));
export const div = (x, y) => round64(ddDiv(x, y));
export const neg = (x) => [-x[0], -x[1]];

/** The double the x87 stores with `fstp QWORD` (round the 64-bit value to a double). */
export const toF64 = (x) => x[0] + x[1];
