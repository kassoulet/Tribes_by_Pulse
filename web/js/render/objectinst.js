// tribesfi -- the per-object instancing composition, from 0x13083c's key cursors to the object's orientation basis.
//
// The object record ([0x1a1460]'s 0x1c0-byte records) holds [rec+0x9c] key records of 0x40 bytes at [rec+0xa8].  A key
// is 16 floats: the key time at +0x00, one quaternion at +0x04..+0x10 and a second at +0x30..+0x3c.  The cursor is
// [rec+0xcc] (the key index) and [rec+0xe0] (the factor inside that key's span); 0x130248 updates both, and this module
// takes them as given.
//
// 0x13083c then does, in this order (0x13083c..0x130973, the part that composes the orientation):
//
//   0x1308b4   slerp(key[i].qA,   key[i+1].qA,   out1, t, 0)                    11 args, ret 0x2c
//   0x1308f7   slerp(key[i].qB,   key[i+1].qB,   out2, t, 0)
//   0x1308fc   w = f32(t * (2 * (1 - t)))                  fld1 / fsub / fmul [0x19106c] (= 2.0) / fmulp / fstp
//   0x13096e   slerp(out1, out2, out3, w, 0)               the two blended quaternions, weighted by w
//   0x130994   0x134aa0(out3.x, out3.y, out3.z, out3.w, rec+0x168)    quaternion -> 3x4 basis
//
// The arguments are exactly what the stack carries at those five sites: re/objstack.py dumps them (the cdecl callees
// `ret 0x2c` / `ret 0x14`, so the dwords are still below esp one instruction after each call) together with each
// call's own out buffer.  60 calls captured over four frames, 40 of them with all five sites and the record's bytes
// after the routine; web/tools/test-objinst.mjs reproduces q1, q2, w, out3 and the basis bit for bit in those cases.
//
// The cursor 0x130248 (below) turns a scene time into that (index, t) pair; it is ported for the path the demo takes.
//
// Not ported here, and why: 0x130248's `[rec+0x1b9]` bit-4 warp at 0x130266 (0x140c42, an fprem loop - the captured
//   calls all have the flag clear, 45 of 45); the position track evaluation at 0x1309b3..0x130ae1 that fills
//   [rec+0x198..0x1a4] and calls 0x12f90c/0x1334dc; the matrix stores at +0xe8 / +0x128 (0x130b6a..0x130bc6, which go
//   through 0x1334dc and 0x133b2c) and the class-method call at 0x130b53.
import { slerpQuat, quatToBasis, keySearch } from './anim.js';
import { mul4 } from './matrix.js';
import { matrixInverse } from '../data/exp.js';

/** A key record: 0x40 bytes = 16 floats (time, quaternion A at +0x04, quaternion B at +0x30). */
export const KEY_STRIDE = 16;
/** Float offsets inside a key of the two quaternions. */
export const QUAT_A = 1;
export const QUAT_B = 12;

/**
 * The third slerp's weight (0x1308fc..0x130919): `fld1`, `fld [rec+0xe0]`, swap, `fsub` (1 - t), multiply by the
 * double 2.0 at 0x19106c, `fmulp` (t * that), then a float32 store into the call's stack slot.
 */
export function blendWeight(t) {
  return Math.fround(t * (2 * (1 - t)));
}

/**
 * The composition.  `keys` is a Float32Array over the record's key array (0x40-byte stride), `index` the cursor
 * [rec+0xcc] and `t` the factor [rec+0xe0].  Returns the three quaternions, the weight and the 3x4 basis, the last
 * exactly as 0x134aa0 leaves it in [rec+0x168] (9 of the 12 slots; the fourth column is not written).
 */
export function composeObject(keys, index, t) {
  const a = index * KEY_STRIDE;
  const b = a + KEY_STRIDE;
  const q1 = new Float32Array(4);
  const q2 = new Float32Array(4);
  const quat = new Float32Array(4);
  slerpQuat(keys, a + QUAT_A, keys, b + QUAT_A, q1, 0, t, 0);      // 0x1308b4
  slerpQuat(keys, a + QUAT_B, keys, b + QUAT_B, q2, 0, t, 0);      // 0x1308f7
  const weight = blendWeight(t);                                    // 0x1308fc
  slerpQuat(q1, 0, q2, 0, quat, 0, weight, 0);                      // 0x13096e
  const basis = new Float32Array(12);
  quatToBasis(quat[0], quat[1], quat[2], quat[3], basis, 0);        // 0x130994
  return { q1, q2, weight, quat, basis };
}

/**
 * 0x130248(time, rec), `ret 0x8`: the key cursor.  `state` mirrors the record's fields - `{ index, count, d4, d8, dc }`
 * for [rec+0xcc], [rec+0x9c], [rec+0xd4], [rec+0xd8], [rec+0xdc] - and is updated in place; `keys` is the same key
 * array `composeObject` takes.
 *
 *   0x130285   only when [rec+0x9c] > 1:  while (key[i].time > time) i--;   while (key[i+1].time < time) i++;
 *   0x1302c8   when the index changed: copy key[i]+0x04 (the next key's qA) into +0xac and key[i]+0x44 into +0xbc with
 *              0x134ce4, set [rec+0xcc] = i, and rebuild the span:
 *                [rec+0xd8] = trunc(key[i+1].time), [rec+0xdc] = trunc(key[i].time),
 *                [rec+0xd4] = f32(d8 - dc)                        (0x11338e is frndint with the control word set to
 *                                                                  0x1f3f: 64-bit precision, round toward zero)
 *   0x13038a   always: [rec+0xe0] = f32((time - [rec+0xdc]) / [rec+0xd4])
 *
 * The two comparisons are `jbe` / `jae` on the x87 flags, i.e. `> time` / `< time`, so a time exactly on a key belongs
 * to that key.  Returns `{ index, t }` plus the two copied quaternions (`quatA` = key[i]+0x04, `quatB` = key[i]+0x44),
 * which only the matrix stages read.
 */
export function keyCursor(state, keys, time) {
  let index = state.index | 0;
  const count = state.count | 0;
  if (count > 1) {
    while (keys[index * KEY_STRIDE] > time) index--;                    // 0x130293..0x1302a9
    while (keys[(index + 1) * KEY_STRIDE] < time) index++;              // 0x1302b8..0x1302c6
  }
  let quatA = null, quatB = null;
  if (index !== state.index) {                                          // 0x1302c8: `cmp edx,[ecx+0xcc]`
    quatA = new Float32Array(4);
    quatB = new Float32Array(4);
    for (let k = 0; k < 4; k++) quatA[k] = keys[index * KEY_STRIDE + 4 + k];        // key[i]+0x04
    for (let k = 0; k < 4; k++) quatB[k] = keys[index * KEY_STRIDE + 0x44 + k];     // key[i]+0x44 = key[i+1]+0x04
    state.index = index;
    state.d8 = Math.trunc(keys[(index + 1) * KEY_STRIDE]);              // 0x13034d..0x13035c
    state.dc = Math.trunc(keys[index * KEY_STRIDE]);                    // 0x130362..0x130370
    state.d4 = Math.fround(state.d8 - state.dc);                        // 0x130384
  }
  state.t = Math.fround((time - state.dc) / state.d4);                  // 0x13038a..0x13039a
  return { index: state.index, t: state.t, quatA, quatB };
}

// ---- the tail (0x1309b3..0x130bc6) ----

/** The constants the position ladder is built from: 0x191074 = 2.0f, 0x191078 = 3.0f, 0x19107c = -2.0f. */
export const TAIL_C = 2, TAIL_A0 = 3, TAIL_A4 = -2;

/**
 * The four Hermite coefficients, as the original stores them at [esp+0xcc..0xd8] (float32):
 *   key i's position      1 + c t^3 - a0 t^2
 *   key i+1's position    a0 t^2 + a4 t^3
 *   key i's out tangent   t + t^3 - c t^2
 *   key i+1's in tangent  t^3 - t^2
 */
export function tailWeights(t) {
  const t2 = Math.fround(t * t), t3 = Math.fround(t2 * t);
  return [Math.fround(1 + TAIL_C * t3 - TAIL_A0 * t2), Math.fround(TAIL_A0 * t2 + TAIL_A4 * t3),
          Math.fround(t + t3 - TAIL_C * t2), Math.fround(t3 - t2)];
}

/**
 * The position itself (0x130a4c..0x130adb): the three coordinates are evaluated one after another from the same four
 * coefficients and the same four fields, in this order - key i's position (+0x04), key i+1's position (+0x34), key i's
 * out tangent (+0x1c), key i+1's in tangent (+0x10) - each sum narrowed to float32 at the store.  `keys` is the track
 * array, `i` the search's index, `t` its factor; the coefficients are float32 and the sums run in double, which is
 * what the original's x87 does at its 53-bit precision.  The four loads were logged with their effective addresses
 * (re/objstack.py): [eax+0x4], [esi+0x10], [esi+0x8], [eax+0x20].  Verified 45/45 captured calls, bit-exact.
 */
export function tailPosition(keys, i, t) {
  const w = tailWeights(t);
  const p0 = i * 13, p1 = (i + 1) * 13;
  const out = new Float32Array(3);
  for (let c = 0; c < 3; c++) {
    out[c] = Math.fround(((keys[p1 + 1 + c] * w[1] + keys[p0 + 1 + c] * w[0]) +
                          keys[p0 + 7 + c] * w[2]) + keys[p1 + 4 + c] * w[3]);
  }
  return out;
}

/**
 * The matrices: [rec+0x168] is a row-major 4x4 whose last row is the position the position block stores into
 * [rec+0x198..0x1a4] - the two overlap, the store at 0x130a73 *is* the matrix's translation.
 *   0x130b31  if [rec+0x1bc] >> 16 != -1: [slot+0x49]([slot+0x45], time) at 0x130b53, then
 *               0x130b65  [rec+0x168] = [rec+0x168] * [slot+5]        (the slot's matrix as the call left it)
 *   0x130b0e  0x1334dc(esp+0x40) then [rec+0x90] / [rec+0x94] / [rec+0x98] on the diagonal: the object's scale.
 *   0x130b8a  [rec+0x168] = scale * [rec+0x168]      (0x133b2c: out = B * A)
 *   0x130b7d  [rec+0xe8]  = [rec+0x44] * [rec+0x168]   - of the matrix *before* the scale product; the two calls
 *             are adjacent, 0x130b7d first, so e8 never sees the scale
 *   0x130bb4  [rec+0x128] = inverse([rec+0xe8])      (0x13416c)
 *   0x130ba7  0x1339b0 copies [rec+0x168] into the class table at [0x1a145c] + ([rec+0x1ba] >> 16) * 0x4d + 5; the
 *             record is not written back (measured: +0x168 is unchanged across that call).
 * The class call is not part of this function: the caller runs slotCall first (the function pointer is 0x130434, the
 * mesh animation, on every captured record) and passes the slot matrix it left in `rec.classMatrix`.  Measured
 * (re/objstack.py, 38 class records): `+0x168 * slotMat` reproduces the store at 0x130b6a bit-exactly 38/38, and the
 * whole chain below then matches 38/38 as well.  Without a class matrix the product is skipped, which is what the 7
 * class-free records do.  Verified bit-exact: +0x168, +0xe8 and +0x128, all 16 floats, on every captured record that
 * reaches the tail (45/45: 7 class-free, 38 class).
 */
export function tailMatrices(rec) {
  const basis = rec.m168;
  for (let k = 0; k < 3; k++) basis[12 + k] = rec.position[k];          // 0x130a73 writes the last row
  basis[15] = 1;
  if (rec.classMatrix) mul4(basis, 0, rec.classMatrix, 0, basis, 0);     // 0x130b65
  const scale = new Float32Array(16);
  scale[0] = rec.s90; scale[5] = rec.s94; scale[10] = rec.s98; scale[15] = 1;   // 0x130ae1..0x130b2d
  const m168 = new Float32Array(16);
  mul4(scale, 0, basis, 0, m168, 0);                                     // 0x130b8a
  const e8 = new Float32Array(16);
  mul4(rec.m44, 0, basis, 0, e8, 0);                                     // 0x130b7d, *before* the scale product
  return { m168, e8, m128: Float32Array.from(matrixInverse(e8)),
           classOffset: rec.classIndex >= 0 ? rec.classIndex * 0x4d + 5 : -1 };   // 0x130ba7
}

/**
 * The stamp test at 0x13084a: `fld [rec+0xe4]`, `fcomp [esp+0xf8]` (the pushed argument) and `je 0x130bc6`, so a record
 * whose stamp equals this frame's argument is left untouched.  The stamp is a float ([rec+0xe4] starts at -1.0f).
 */
export function stampMatches(stamp, arg) {
  return stamp === arg;
}
