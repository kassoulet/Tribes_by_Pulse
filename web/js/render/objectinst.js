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
// Not ported here, and why: 0x130248 (the cursor update - the binary key search at 0x130285..0x1302c6 with its
//   `[rec+0x1b9]` bit-4 warp at 0x130266, which writes [rec+0xcc] and [rec+0xe0]); the position track evaluation at
//   0x1309b3..0x130ae1 that fills [rec+0x198..0x1a4] and calls 0x12f90c/0x1334dc; the matrix stores at +0xe8 / +0x128
//   (0x130b6a..0x130bc6, which go through 0x1334dc and 0x133b2c) and the class-method call at 0x130b53.
import { slerpQuat, quatToBasis } from './anim.js';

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
 * The stamp test at 0x13084a: `fld [rec+0xe4]`, `fcomp [esp+0xf8]` (the pushed argument) and `je 0x130bc6`, so a record
 * whose stamp equals this frame's argument is left untouched.  The stamp is a float ([rec+0xe4] starts at -1.0f).
 */
export function stampMatches(stamp, arg) {
  return stamp === arg;
}
