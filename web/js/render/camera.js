// tribesfi -- the camera 0x1312d4, ported from the original's own arithmetic.
//
// One call evaluates four key tracks at a time stamp and turns them into the frame context's view:
//
//   track A  +0x88 array / +0x78 index / +0x68 count   7-float keys -> the field of view in degrees, which drives the
//                                                       two focals +0x38 = 160/tan and +0x3c = 133.3333/tan
//   track B  +0x8c array / +0x7c index / +0x6c count   the same keys -> the roll angle +0x40
//   track C  +0x80 array / +0x74 index                 13-float keys -> the camera position +0x98..+0xa0
//   track D  +0x84 array / +0x70 index                 the same keys -> the look-at target, used only to build the
//                                                       forward axis +0x128 = unit(D - C)
//
// and then composes the 16-float matrix at +0xa8 as
//
//   T · (Rz · Rx) · Mz · Rroll
//
// with T the translation by -C, Rz the horizontal turn (u, v) = unit(C - D) projected on the ground plane, Rx the
// pitch built from the axis' height (sin = axis z, cos = the ground length), Mz the fixed -90 degree turn about X
// that takes the demo's z-up world to the view's y-up frame, and Rroll the roll about the view's z.  The rotations
// are matrix.js's own routines (0x133cd8, 0x133ee4, 0x13354c, 0x1334dc, 0x133e50, 0x133b2c), so the multiplications
// accumulate in float32 exactly as the original's do.
//
// Every stage stores float32 where the original does, and the two scalars are re-wrapped as float32 at the same
// points (the key search's fraction at [esp+0x1d0], the weights at [esp+0x184..0x1c8]); the intermediate sums stay in
// double.  `node web/tools/test-camera.mjs` reports how many of the captured calls that reproduces bit for bit.
//
// The four tracks are searched by two different routines: the scalars (A and B) by 0x12f9c8, which returns a factor of
// 0 for a one-key track, and the vectors (C and D) by 0x12f90c, which has no count and always interpolates.  The
// scalars' Hermite weights are only ever evaluated at the keys themselves in the capture this was checked against
// (A and B both have a real key pair only on the calls whose fraction is above 1e-4), so they are measured at the keys;
// the vectors' weights follow the C block's own narrowed build, and `node web/tools/test-camera.mjs` reports them.

import { fptan } from './libm.js';
import { ddAdd, ddDiv, ddMul, ddSqrt, ddSub, toF32 } from './dd.js';
import * as x87 from './x87.js';
import { identity4, rotXFromSinCos, rotZFromSinCos, rotFromAngle4, embed3to4, mul3, mul4 } from './matrix.js';

/** The record's size, and the five records per scene frame (0x138 bytes apart, measured). */
export const CAM_RECORD_BYTES = 0x138;

/** [0x1910a8]: the focal block runs only when the track's fraction is above this (0x131317, `jbe` skips). */
export const FOCAL_EPS = 1e-4;

/** The constants the focal curve is built from: [0x1910bc] [0x1910c4] [0x1910cc] [0x1910d4] [0x1910dc] [0x1910e4].
 *  The angle is 15/t * 160 * 0.5 * (1/180) * 3.1415926536 - ten digits of pi, not the fpu's own constant. */
const FOV_DEG = 15;
const FOCAL_X = 160;
const HALF = 0.5;
const DEG_TO_RAD = 1 / 180;
const PI10 = 3.1415926536;
const FOCAL_Y = 133.3333333333334;

/** [0x1910b0] [0x1910b4] [0x1910b8]: the Hermite constants every track in the camera uses (2, 3, -2). */
const HC = 2, HA0 = 3, HA4 = -2;

/** The key strides: the two scalar tracks carry [time, value, tangent-in, tangent-out], the vector ones 13 floats. */
export const SCALAR_STRIDE = 7;
export const VECTOR_STRIDE = 13;

/** The fixed -90 degree turn about X the world-to-view step needs (0x1c3c40, written at 0x131a07..0x131a6d):
 *  y' = z, z' = -y.  It is a global in the original, so it is a constant here. */
const WORLD_TO_VIEW = new Float32Array([1, 0, 0, 0, 0, 0, 1, 0, 0, -1, 0, 0, 0, 0, 0, 1]);

/**
 * 0x12f90c / 0x12f9c8: the key whose time bracket contains `time`, and the fraction between the two.
 * Both entry points walk the same pair of loops (`while key[i].time > time` back, `while key[i+1].time < time`
 * forward) and both narrow the fraction to float32 before returning it; 0x12f9c8 additionally returns 0 for a
 * one-key track and clamps the index to `count` (0x12f9e0, 0x12fa42).  `keys` is the track's array, `stride` the
 * number of floats per key.
 */
export function camKeySearch(keys, stride, index, time, count) {
  let i = index | 0;
  if (count === 1) return { index: 0, factor: 0 };
  if (keys[i * stride] > time) {
    while (i > 0 && keys[i * stride] > time) i--;
  }
  while (keys[i * stride] < time && keys[(i + 1) * stride] < time) i++;
  if (i > count) i = count;
  const t0 = keys[i * stride], t1 = keys[(i + 1) * stride];
  return { index: i, factor: Math.fround((time - t0) / (t1 - t0)) };
}

/**
 * The scalar tracks' evaluation (the A block 0x131326..0x131413, the B block 0x131443..0x1314f3): the same Hermite
 * weights as the position tracks, applied to a 7-float key's value and tangents - key i+1's value with h0, key i's
 * with h1, key i's out tangent (field 3) with h2, key i+1's in tangent (field 2) with h3 - and stored as float32.
 *
 * The block works on the float32 fraction the key search left at [esp+0x1d0] and keeps t2, t3, the weights and the
 * products in the x87's 64-bit registers; only 3*t2 is narrowed early (0x131371 `fstp [esp+0x184]`, then reloaded
 * by the adds at 0x131378 and 0x131392).  The weight builds are those register ops: h0 = -2t3 + f32(3t2),
 * h1 = 1 + (2t3 - f32(3t2)), h2 = f + (t3 - 2t2), h3 = t3 - t2; the sum runs (h1*v0 + h0*v1) + h2*out0 + h3*in1.
 * In double the fov at fraction 0.043 (record 6 at t=320.54) came out one float32 ULP low and one frame pixel
 * differed (fb19, 63999/64000); with the dd register model it matches the original's 97.0640640258789.
 */
export function scalarTrackValue(keys, i, factor, stride = SCALAR_STRIDE) {
  const p0 = i * stride, p1 = (i + 1) * stride;
  const f = Math.fround(factor);
  const t2 = ddMul([f, 0], [f, 0]);
  const t3 = ddMul(t2, [f, 0]);
  const twoT2 = ddMul(t2, [HC, 0]);
  const twoT3 = ddMul(t3, [HC, 0]);
  const threeT2 = [toF32(ddMul(t2, [HA0, 0])), 0];       // 3*t2 narrowed at [esp+0x184]
  const h0 = ddAdd(ddMul(t3, [HA4, 0]), threeT2);
  const h1 = ddAdd([1, 0], ddSub(twoT3, threeT2));
  const h2 = ddAdd([f, 0], ddSub(t3, twoT2));
  const h3 = ddSub(t3, t2);
  let sum = ddAdd(ddMul([h1[0], h1[1]], [keys[p0 + 1], 0]), ddMul([h0[0], h0[1]], [keys[p1 + 1], 0]));
  sum = ddAdd(sum, ddMul([h2[0], h2[1]], [keys[p0 + 3], 0]));
  sum = ddAdd(sum, ddMul([h3[0], h3[1]], [keys[p1 + 2], 0]));
  return toF32(sum);
}

/**
 * 0x12f90c: the search the two vector tracks use.  Unlike 0x12f9c8 it takes no count, so a one-key track is
 * interpolated like any other (its pair is key 0 and the 65534 closing sentinel) - the camera's position tracks are
 * exactly that, and treating their fraction as 0 leaves the position one float32 ULP out on 11 of the 39 captured
 * calls.  The quotient stays 64-bit in st0; only its float32 copy is stored ([esp+0x188]), so the weight build below
 * multiplies the extended value by the narrowed one.
 */
export function vectorKeySearch(keys, stride, index, time) {
  let i = index | 0;
  if (keys[i * stride] > time) {
    while (i > 0 && keys[i * stride] > time) i--;
  }
  while (keys[i * stride] < time && keys[(i + 1) * stride] < time) i++;
  const t0 = keys[i * stride], t1 = keys[(i + 1) * stride];
  // 0x12f90c: fld t1 / fsub t0 / fld time / fsub t0 / fdivrp - each x87 op rounds to 64 bits
  const ext = x87.div(x87.sub([time, 0], [t0, 0]), x87.sub([t1, 0], [t0, 0]));
  return { index: i, factor: toF32(ext), ext };
}

/**
 * The C/D blocks' Hermite weights - 0x131509..0x131549 (t, t^2, t^3), 0x13155b..0x131583 (h0), 0x1315a8..0x1315b9
 * (h1), 0x1315cf..0x1315f2 (h2) and 0x13161f..0x13162d (h3).
 *
 * The original builds them from the *narrowed* powers, not from the extended ones: t^2 is stored float32 at
 * [esp+0x178] and t^3 at [esp+0x174] (both kept 64-bit in st0, stored at 0x13151d and 0x131549), and every weight
 * adds the float32 copies, so the coefficients are f32(-2*t3f + 3*t2f), f32((2*t3f - 3*t2f) + 1),
 * f32((t3f - 2*t2f) + t) and f32(t3f - t2f).  `t` itself is the 64-bit quotient and `tf` its float32 copy, and the
 * two squares are the 64-bit product of each, so t^2 = t*tf and t^3 = t^2*tf.
 *
 * Each store is an `fst`, not an `fstp`: the float32 goes to the stack slot and the 64-bit value stays in st0, so the
 * *first* component (x) multiplies by the unrounded weight while y and z reload the narrowed one.  That asymmetry is
 * visible in the capture - eleven of its 64 C evaluations differ from the correctly rounded sum in x alone, by one
 * float32 ULP - so both forms are returned.
 */
export function vectorWeights(ext, tf) {
  // 0x131509..0x13162d: every arithmetic op is an x87 instruction rounded to the 64-bit significand
  const t2 = x87.mul(ext, [tf, 0]);                    // 0x131510
  const t2f = toF32(t2);
  const t3 = x87.mul(t2, [tf, 0]);                     // 0x131524
  const t3f = toF32(t3);
  const twoT2f = x87.mul([t2f, 0], [HC, 0]);            // 0x131531..0x13153e
  const twoT3 = x87.mul(t3, [HC, 0]);                   // 0x131550 (wide 2*t3)
  const h0 = x87.add(x87.mul([t3f, 0], [HA4, 0]), x87.mul([t2f, 0], [HA0, 0]));
  const m = x87.sub(twoT3, x87.mul([t2f, 0], [HA0, 0])); // 0x1315aa 2*t3 - 3*t2f
  const h1 = x87.add([1, 0], m);
  const h2 = x87.add(x87.sub([t3f, 0], twoT2f), [tf, 0]); // 0x1315d1..0x1315e5
  const h3 = x87.sub([t3f, 0], [t2f, 0]);               // 0x131619..0x131620
  const wide = [h0, h1, h2, h3];                       // 64-bit values left in st0
  const narrow = wide.map((h) => [toF32(h), 0]);        // the f32 copies stored at 0x131583..0x13162d
  return { wide, narrow };
}

/**
 * The vector tracks' evaluation (the C block 0x131501..0x13166f, the D block 0x131684..0x1317ef): the four weights
 * applied in register order - key i+1's position (fields 1..3) with h0, key i's position with h1, key i's out tangent
 * (fields 7..9) with h2, key i+1's in tangent (fields 4..6) with h3 - summed left to right and narrowed once.
 * The x term uses the 64-bit weights (st0 was never popped at the stores), y and z the float32 ones.  The products are
 * exact and the sum is kept in double-double before the one float32 store, which is what the x87's 64-bit accumulator
 * does - anim.js's trackPosition rounds the sum in double instead, and that lands one float32 ULP away on 1 walk in 4.
 */
export function vectorTrackValue(keys, i, ext, tf) {
  const p0 = i * VECTOR_STRIDE, p1 = (i + 1) * VECTOR_STRIDE;
  const { wide, narrow } = vectorWeights(ext, tf);
  const out = [0, 0, 0];
  for (let k = 0; k < 3; k++) {
    const h = k === 0 ? wide : narrow;
    let s = x87.mul([keys[p1 + 1 + k], 0], h[0]);
    s = x87.add(s, x87.mul([keys[p0 + 1 + k], 0], h[1]));
    s = x87.add(s, x87.mul([keys[p0 + 7 + k], 0], h[2]));
    s = x87.add(s, x87.mul([keys[p1 + 4 + k], 0], h[3]));
    out[k] = toF32(s);
  }
  return out;
}

/**
 * The two focals from a field of view in degrees (0x131326..0x131413).
 * The angle is built in the original's own multiply order - 15/t, then *160, *0.5, *(1/180), *pi - as a
 * double-double, so `fptan` sees the x87's 64-bit argument rather than a rounded double; the two reciprocals are
 * then divided once each and narrowed once each, which is what the two `fstp DWORD PTR` stores do.
 */
export function focals(fov) {
  const a = ddMul(ddMul(ddMul(ddMul(ddDiv([FOV_DEG, 0], [fov, 0]), [FOCAL_X, 0]), [HALF, 0]),
                         [DEG_TO_RAD, 0]), [PI10, 0]);
  const tan = fptan(a[0], a[1]);                 // 0x1313fe, then the `fdivrp` at 0x131404 makes 1/tan
  const one = ddDiv([1, 0], tan);
  return { x: toF32(ddMul([FOCAL_X, 0], one)), y: toF32(ddMul([FOCAL_Y, 0], one)) };
}

/**
 * The matrix tail (0x1317f6..0x131a9a) for one camera: `position` and `target` are the two vector tracks' float32
 * triples in their evaluation order, `roll` the scalar track's angle.
 *
 * The three differences are exact in double (the operands are float32), but the original narrows each to float32 for
 * the length's first two terms and squares its third from the narrowed value, so the port does the same:
 * len = sqrt(X*f32(X) + Y*f32(Y) + f32(Z)*f32(Z)), the sums added in that order (0x13181d..0x131875).
 */
export function cameraMatrix(position, target, roll, out = new Float32Array(16)) {
  const dx = target[0] - position[0], dy = target[1] - position[1], dz = target[2] - position[2];
  // Every product below is of two float32 values, so it is exact in double; the sums, the square roots and the
  // quotients are the x87's (64-bit significand), so they are carried as double-double pairs and narrowed once where
  // the original stores.  In plain double the narrowing lands one float32 ULP away on the ground length - and through
  // it on u, v and the whole first column of the matrix - on 12 of the 39 captured calls.
  const xf = Math.fround(dx), yf = Math.fround(dy), zf = Math.fround(dz);
  const len2 = ddAdd(ddAdd(ddMul([dx, 0], [xf, 0]), ddMul([dy, 0], [yf, 0])), ddMul([zf, 0], [zf, 0]));
  const inv = ddDiv([1, 0], ddSqrt(len2));
  // the axis, normalized and narrowed (0x131877..0x1318f2): each component is the *float32* difference times the
  // reciprocal - 0x13187f reloads [esp+0x1b4] (the narrowed dx), not the extended one - and the reciprocal itself is
  // one division, 1/len, used for all three.
  const nx = ddMul([xf, 0], inv), ny = ddMul([yf, 0], inv), nz = ddMul([zf, 0], inv);
  const nxF = toF32(nx), nyF = toF32(ny), nzF = toF32(nz);
  // the ground-plane length of the axis, then the horizontal direction (0x1318de..0x131948)
  const ground = toF32(ddSqrt(ddAdd(ddMul([nxF, 0], nx), ddMul([nyF, 0], ny))));
  // (u, v) = the axis' ground direction: u = x/ground lands at [esp+0x19c], v = y/ground at [esp+0x198]
  // (0x131941 stores u first, so it is the one the rotZ call pushes last).
  let u = 1, v = 0;                                    // 0x131951: a vertical axis has no turn
  if (ground !== 0) {
    const r = ddDiv([1, 0], [ground, 0]);
    u = toF32(ddMul([nxF, 0], r));
    v = toF32(ddMul([nyF, 0], r));
  }
  const rx = new Float32Array(9);
  rotXFromSinCos(rx, 0, nzF, ground);                  // 0x133cd8 with (sin, cos) = (axis z, ground length)
  const rz = new Float32Array(9);
  rotZFromSinCos(rz, 0, u, v);                         // 0x133ee4 with (sin, cos) = (u, v): row 0 = (v, u, 0)
  const turn = new Float32Array(9);
  mul3(rz, 0, rx, 0, turn, 0);                         // 0x1339f4: rz . rx
  const view = new Float32Array(16);
  embed3to4(turn, 0, view, 0);                         // 0x13354c
  const trans = new Float32Array(16);
  identity4(trans);
  trans[12] = -position[0]; trans[13] = -position[1]; trans[14] = -position[2];   // (0x1319bd..0x1319ea)
  const roll4 = new Float32Array(16);
  rotFromAngle4(roll4, 0, Math.sin(-roll), Math.cos(-roll));                       // 0x133e50 with -roll
  // 0x133b2c is out = edx * eax, so the first argument of each call is the right-hand factor: T . R, then
  // (. Mz), then (. Rroll) - which is why the translation ends up in the matrix' third row, the view-space camera
  // position (a row-vector convention the projection at 0x13285e reads back).
  const a = new Float32Array(16), b = new Float32Array(16);
  mul4(trans, 0, view, 0, a, 0);                       // 0x131a73
  mul4(a, 0, WORLD_TO_VIEW, 0, b, 0);                  // 0x131a81
  mul4(b, 0, roll4, 0, out, 0);                        // 0x131a95
  return { matrix: out, axis: [nxF, nyF, nzF] };
}

/**
 * One 0x1312d4 call.  `cam` holds the four tracks as `{ keys, index, count }` (the keys are the loader's float32
 * arrays, `index` the record's cached key) and receives `focalX`, `focalY`, `rollAngle`, `position`, `axis`,
 * `matrix` and `stamp`.  The original returns immediately when the stamp already equals `time` (0x1312e7), and
 * leaves the focals and the roll alone when the track's fraction is at or below 1e-4 (0x131320, 0x13143d).
 */
export function updateCamera(cam, time, out = cam) {
  const stamp = Math.fround(time);
  if (cam.stamp === stamp) return out;
  // track A: the field of view, then the two focals
  const a = camKeySearch(cam.fov.keys, SCALAR_STRIDE, cam.fov.index, stamp, cam.fov.count);
  cam.fov.index = a.index;
  if (a.factor > FOCAL_EPS) {
    const f = focals(scalarTrackValue(cam.fov.keys, a.index, a.factor));
    out.focalX = f.x;
    out.focalY = f.y;
  }
  // track B: the roll
  const b = camKeySearch(cam.roll.keys, SCALAR_STRIDE, cam.roll.index, stamp, cam.roll.count);
  cam.roll.index = b.index;
  if (b.factor > FOCAL_EPS) out.rollAngle = scalarTrackValue(cam.roll.keys, b.index, b.factor);
  // tracks C and D: the position and the look-at point (0x12f90c, no count)
  const c = vectorKeySearch(cam.pos.keys, VECTOR_STRIDE, cam.pos.index, stamp);
  cam.pos.index = c.index;
  const position = vectorTrackValue(cam.pos.keys, c.index, c.ext, c.factor);
  const d = vectorKeySearch(cam.aim.keys, VECTOR_STRIDE, cam.aim.index, stamp);
  cam.aim.index = d.index;
  const target = vectorTrackValue(cam.aim.keys, d.index, d.ext, d.factor);
  const m = cameraMatrix(position, target, cam.rollAngle || 0, out.matrix || (out.matrix = new Float32Array(16)));
  out.position = position;
  out.axis = m.axis;
  out.stamp = stamp;
  return out;
}
