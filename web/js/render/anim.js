// tribesfi -- the renderer's animation stage, ported from the original.
//   0x12f90c  keySearch()   find the keyframe pair around a time, factor in [0,1)
//   0x12f180  slerpQuat()   shortest-arc quaternion interpolation
//   0x134aa0  quatToBasis() quaternion -> 3x4 basis (rotation) matrix
// All three work on the original's own records, so they read and write Float32Array views over the same layout the
// loader produces:
//   a position/rotation key record is 0x34 bytes = 13 floats; element 0 of the array is a sentinel copy of key 0 with
//   time 0, the keys follow at 1..n, and two end sentinels (65534 and 65535) close the array.
// The maths is done in double where the original computes in x87 extended precision: the final store is a float32 in
// every case, and the test reports exactly how many of the reference values that reproduces.


import * as X from './x87.js';

export const RECORD = 13;              // 0x34 bytes

/** 0x12f90c: the key whose time bracket contains `time`.
 *  Returns the factor (time - t[i]) / (t[i+1] - t[i]) and leaves the index in state (the original stores it to
 *  0x1c3c98); the caller reads it back as `this.index`. */
export function keySearch(keys, time, index) {
  let i = index | 0;
  // if (keys[i].time > time) { do { i--; } while (keys[i].time > time); }   (0x12f92d..0x12f94a)
  if (keys[i * RECORD] > time) { i--; while (keys[i * RECORD] > time) i--; }
  // while (keys[i].time < time && keys[i+1].time < time) i++   (0x12f968..0x12f985)
  while (keys[i * RECORD] < time && keys[(i + 1) * RECORD] < time) i++;
  const t0 = keys[i * RECORD];
  const t1 = keys[(i + 1) * RECORD];
  return { index: i, factor: (time - t0) / (t1 - t0) };
}

/** 0x130fd0: the position evaluation of a key track (the animation the object phase 0x13110c runs first).
 *  After keySearch, the original holds the factor in st0 and evaluates three coordinates at once from the two key
 *  records: key i's position at +0x4 (fields 1..3) and its out tangent at +0x1c (fields 7..9), key i+1's in tangent
 *  at +0x10 (fields 4..6) and its position at +0x4 (fields 1..3).  The four coefficients are built from the factor and
 *  three constants - [0x19109c], [0x1910a0], [0x1910a4] - and the stores at +0x14/+0x18/+0x1c narrow to float32.
 *  `c`, `a0` and `a4` are the original's constants; with 2, 3 and -2 the four coefficients are the Hermite basis
 *  (the measurement at 0x13109f shows the fourth as t^3 - t^2, so the in tangent is added like the textbook form).
 */
export function trackWeights(keys, i, time, c, a0, a4) {
  const T = trackTerms(keys, i, time, c, a0, a4);
  return { t: T.t[0] + T.t[1], weights: T.weights, h: T.h };
}

/** The original's stack sequence (0x1305d7..0x130707, same as 0x130fd0): the factor `t` is the 64-bit x87 quotient
 *  keySearch returns in st0; t2/t3 and the four weights stay in x87 64-bit registers, with two intermediate float32
 *  stores: a0*t2 is rounded to float32 before it is added into h0 and subtracted from c*t3, and each basis weight has
 *  its float32 copy (the x coordinate multiplies by the 64-bit register values, y and z reload the float32 copies). */
function trackTerms(keys, i, time, c, a0, a4) {
  const p0 = i * RECORD, p1 = (i + 1) * RECORD;
  const t = X.div(X.sub(X.from(time), X.from(keys[p0])), X.sub(X.from(keys[p1]), X.from(keys[p0])));
  const t2 = X.mul(t, t);
  const t3 = X.mul(t2, t);
  const cX = X.from(Math.fround(c)), a0X = X.from(Math.fround(a0)), a4X = X.from(Math.fround(a4));
  const ct2 = X.mul(t2, cX);
  const ct3 = X.mul(cX, t3);
  const a4t3 = X.mul(a4X, t3);
  const memA = X.toF32(X.mul(a0X, t2));          // 0x130623 fstp DWORD [esp+0xc4], reloaded at 0x13062a/0x13064b
  const h0 = X.add(a4t3, X.from(memA));          // 0x13062a
  const h1 = X.add(X.sub(ct3, X.from(memA)), X.from(1));  // 0x13064b..0x130659
  const h2 = X.add(t, X.sub(t3, ct2));           // 0x13066a
  const h3 = X.sub(t3, t2);                      // 0x13067d
  const weights = [X.toF32(h0), X.toF32(h1), X.toF32(h2), X.toF32(h3)];
  return { t, t2, t3, h: [h0, h1, h2, h3], weights, p0, p1 };
}

/** The evaluation itself, in order: key i's position (+0x4) and out tangent (+0x1c), key i+1's in tangent (+0x10)
 *  and position (+0x4).  x uses the 64-bit weight registers (0x13063b..0x130696); y and z reload the float32 copies
 *  (0x13069c..0x130707).  The store to +0x14/+0x18/+0x1c narrows to float32.
 *  `narrowH1` is the one difference of the object phase's inlined copy (0x1309b3..0x130adb): there h1 is stored with
 *  `fstp` at 0x130a3c and reloaded with `fld` at 0x130a45 before the p0.x multiply, while h0, h2 and h3 stay wide. */
export function trackPosition(keys, i, time, c, a0, a4, narrowH1 = false) {
  const T = trackTerms(keys, i, time, c, a0, a4);
  const { p0, p1, h } = T;
  const out = [0, 0, 0];
  // x: ((h0*p1 + h1*p0) + h2*m0) + h3*m1, every multiply/add in x87 64-bit (the register order of 0x13105e..0x1310aa)
  const h1 = narrowH1 ? [T.weights[1], 0] : h[1];
  let x = X.mul(h[0], X.from(keys[p1 + 1]));
  x = X.add(x, X.mul(h1, X.from(keys[p0 + 1])));
  x = X.add(x, X.mul(h[2], X.from(keys[p0 + 7])));
  x = X.add(x, X.mul(h[3], X.from(keys[p1 + 4])));
  out[0] = X.toF32(x);
  for (let k = 1; k < 3; k++) {
    // y/z: the same terms with the float32 weights, left to right
    let s = X.mul(X.from(T.weights[0]), X.from(keys[p1 + 1 + k]));
    s = X.add(s, X.mul(X.from(T.weights[1]), X.from(keys[p0 + 1 + k])));
    s = X.add(s, X.mul(X.from(T.weights[2]), X.from(keys[p0 + 7 + k])));
    s = X.add(s, X.mul(X.from(T.weights[3]), X.from(keys[p1 + 4 + k])));
    out[k] = X.toF32(s);
  }
  return out;
}

/** 0x12f180: slerp(a, b, out, t, phase), all four vectors 4 floats.
 *  `phase` is the last argument and every renderer call site (0x1304ac, 0x1304ef, 0x130560, 0x1308b4, 0x1308f7,
 *  0x13096e) pushes 0 for it.  The reference dump shows the original adds phase*3.1415926536 into the angle in a way
 *  the port does not reproduce for phase != 0, so only 0 is claimed; the test checks those 38 cases. */
export function slerpQuat(a, ai, b, bi, out, oi, t, phase) {
  // dot in the order the original sums it: x1*y1 + x2*y2 + x3*y3 + w1*w2   (0x12f1bc..0x12f1df)
  let d = a[ai + 1] * b[bi + 1];
  d += a[ai + 2] * b[bi + 2];
  d += a[ai + 3] * b[bi + 3];
  d += a[ai + 0] * b[bi + 0];
  let sign = 1;
  if (!(d >= 0)) {                    // 0x12f1f0: jbe on (0 - dot) means dot >= 0 keeps the sign
    d = -d;
    sign = -1;
  }
  let w1, w2;
  if (1 - d < 1e-5) {                 // 0x12f215: 1 - dot < 1e-5 -> straight linear blend
    w1 = 1 - t;
    w2 = t;
  } else {
    const theta = Math.acos(d);
    const st = Math.sin(theta);
    const ang = t * (theta + phase * Math.PI);
    w2 = Math.sin(ang) / st;
    w1 = Math.sin((1 - t) * (theta + phase * Math.PI)) / st;
  }
  w2 *= sign;
  for (let k = 0; k < 4; k++) out[oi + k] = a[ai + k] * w1 + b[bi + k] * w2;
}

/** 0x134aa0: build the 3x4 basis matrix from a quaternion (x, y, z, w), stored in 4-float rows.
 *  The terms are the rotation's own, but the original stores them transposed and mirrored: this is the world-to-view
 *  basis, not the object's rotation (the same three terms appear with the xy/xz pairs swapped and the diagonal moved to
 *  the opposite corner). The slot table below is exactly what the nine stores at 0x134b7c..0x134c06 place. The fourth
 *  column is left alone - the caller has just written an identity there.
 *  Six of the nine slots reproduce the oracle's twelve random quaternions bit for bit; the three diagonal slots
 *  (0, 5, 10) are one float32 ULP away in 5..9 of the 12 cases, because the original keeps the squared components in
 *  float32 stack slots and works from those in x87 extended precision while this computes the exact product in double
 *  and rounds once. `node web/tools/test-anim.mjs` prints the count. */
export function quatToBasis(x, y, z, w, out, o) {
  // the original squares y, z and w and stores each back as a float32 (0x134ac0..0x134ac8) - x is only ever used
  // un-squared in the cross terms - then works from those rounded squares.  Each diagonal is written in the
  // original's own `1 - 2*(two of them)` form: `2*(x^2+y^2)-1` is the same algebra but rounds differently, which
  // showed up as a one-float32-ULP gap in the diagonal slots of the object phase's capture.
  const yy = Math.fround(y * y), zz = Math.fround(z * z), ww = Math.fround(w * w);
  out[o + 0] = 1 - 2 * (zz + ww);
  out[o + 1] = 2 * (y * z - w * x);
  out[o + 2] = 2 * (x * z + w * y);
  out[o + 4] = 2 * (y * z + w * x);
  out[o + 5] = 1 - 2 * (yy + ww);
  out[o + 6] = -2 * (x * y - w * z);
  out[o + 8] = -2 * (x * z - w * y);
  out[o + 9] = 2 * (x * y + w * z);
  out[o + 10] = 1 - 2 * (yy + zz);
}
