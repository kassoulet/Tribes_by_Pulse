// tribesfi -- double-double arithmetic, for the x87's 64-bit significand.
//
// The demo runs the x87 at its default control word (0x037f, precision control = 64 bits): sums, products and quotients
// keep 64 bits of significand and are rounded to float32 only where the code stores.  A JS double has 53 bits, which is
// enough for the *inputs* (they are float32) but not for a quotient: 1/X computed in a double and then narrowed rounds
// twice, and one walk in ten lands one ulp away from the original.  Each value here is an unevaluated sum hi + lo with
// hi carrying 53 bits and lo the next 53, i.e. ~106 bits, more than the x87 keeps; `toF32` rounds the pair to the
// nearest float32 in one step, which is what the x87 store does.
//
// Only what the edge walk needs: add, subtract, multiply by a float32, reciprocate, and the final narrowing.

/** a + b as an unevaluated pair (Knuth's two-sum). */
export function twoSum(a, b) {
  const s = a + b, bb = s - a;
  return [s, (a - (s - bb)) + (b - bb)];
}

/** a * b as an unevaluated pair (Dekker's two-product; exact because no underflow occurs here). */
export function twoProd(a, b) {
  const p = a * b;
  const c = 134217729 * a, ah = c - (c - a), al = a - ah;
  const d = 134217729 * b, bh = d - (d - b), bl = b - bh;
  return [p, ((ah * bh - p) + ah * bl + al * bh) + al * bl];
}

export const ddAdd = (x, y) => {
  const s = twoSum(x[0], y[0]);
  return twoSum(s[0], x[1] + y[1] + s[1]);
};
export const ddSub = (x, y) => ddAdd(x, [-y[0], -y[1]]);
export const ddMul = (x, y) => {
  const p = twoProd(x[0], y[0]);
  return twoSum(p[0], p[1] + x[0] * y[1] + x[1] * y[0]);
};
/** x / y by a Newton step on 1/y, accurate to a few ulps of the pair -- far inside the 64 bits that matter. */
export function ddDiv(x, y) {
  const q1 = x[0] / y[0];
  const p = ddMul([q1, 0], y);
  const r = ddSub(x, p);
  const q2 = r[0] / y[0];
  return twoSum(q1, q2);
}

/** sqrt(x) as a pair: a double sqrt followed by one Newton step in double-double (x/s and (s + x/s)/2), which is
 *  accurate to a few ulps of the pair - far inside the 64 bits the x87 keeps. */
export function ddSqrt(x) {
  const s = Math.sqrt(x[0]);
  if (!(s > 0) || !Number.isFinite(s)) return [s, 0];
  return ddMul(ddAdd([s, 0], ddDiv(x, [s, 0])), [0.5, 0]);
}

const f32 = Math.fround;
const asFloat = new Float32Array(1), asBits = new Uint32Array(asFloat.buffer);   // one float32, two views
const ulpDir = (v, up) => {
  asFloat[0] = v;
  asBits[0] += up === v > 0 ? 1 : -1;                     // a larger pattern is a value further from zero
  return asFloat[0];
};

/**
 * The float32 nearest to the pair, rounded once (the x87 store).  `hi` alone would be a double rounding: when the exact
 * value sits just above or below an f32 boundary, narrowing hi first can land on the wrong side.
 */
export function toF32(x) {
  const q = f32(x[0]);
  const r = (x[0] - q) + x[1];                 // what is left of the value beyond the candidate, in double
  if (r === 0) return q;
  const up = r > 0;
  const n = ulpDir(q, up);
  const gap = Math.abs(n - q), dist = Math.abs(r);
  if (dist > gap / 2) return n;
  if (dist < gap / 2) return q;
  // exactly halfway: round to even
  asFloat[0] = q;
  return (asBits[0] & 1) === 0 ? q : n;
}

export const fromF32 = (v) => [v, 0];
