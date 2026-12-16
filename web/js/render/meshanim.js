// tribesfi -- the mesh animation 0x130434, the whole routine: the key search, the three quaternion slerps, the position
// track and the matrix composition it leaves in the record.
//
// 0x130434 runs once per mesh per frame (0x1196d4: `for each of [0x1a1470] meshes: 0x130434(mesh, [0x1a1488])`), and
// does the same work for the record its +0x4c points at when an object phase calls it.  In order:
//
//   0x130442   if [this+0x264] == time: return                       (the stamp: one evaluation per frame)
//   0x130460   0x1300f8(this, time)                                  classanim.js classSeek: index, span, t0/t1, frac,
//                                                                    and the two cached key quaternions
//   0x1304ac   0x12f180(key[i]+0x04, key[i]+0x44, out1, frac, 0)      anim.js slerpQuat
//   0x1304ef   0x12f180(key[i]+0x30, key[i]+0x60, out2, frac, 0)
//   0x1304f4   t3 = frac * ((1 - frac) * [0x191058])                  (the double constant the code multiplies by)
//   0x130560   0x12f180(out1, out2, out3, t3, 0)
//   0x13058c   0x134aa0(out3, this+0x2e8)                            anim.js quatToBasis
//   0x13059a   0x12fa88(this, time) -> the track scalar              classanim.js trackSearch
//   0x1305b8   0x12fbb8(this, scalar) when it is non-zero            morph.js morphMesh (the two meshes come from the
//                                                                    caller: the track's tags select them)
//   0x1305d2   0x12f90c([this+0x210], index=[this+0x24c], time)       anim.js keySearch over 13-float records
//   0x1305d7   the four Hermite weights and the position, the same four terms as anim.js trackPosition, from the
//              constants [0x191060] (c), [0x191064] (a0) and [0x191068] (a4)
//   0x130696   the position into +0x318/+0x31c/+0x320 with +0x324 = 1, and the same three into +0x2c/+0x30/+0x34
//   0x130707   0x1334dc(frame) identity, row 3 = -[this+0x1e8..+0x1f0]; 0x1334dc(frame+0x40) identity with the
//              diagonal [this+0x1f4], [+0x1f8], [+0x1fc]; 0x133b2c(frame = frame * scale)
//   0x130785   when [this+0x354] >> 16 is not -1: the class's own update ([slot+0x49], a function pointer, so a
//              callback here), then 0x133b2c(basis = basis * classMatrix)
//   0x1307d4   0x133b2c([this+0x268] = frame * basis), 0x133b2c(basis = (frame+0x40) * basis),
//              0x133b2c([this+0x268] = [this+0x1a8] * [this+0x268])   (0x133b2c's ebx is the output, so each
//              call reads the two pointers in eax and edx and writes the one in ebx)
//   0x13080e   0x1339b0(classMatrix = basis)
//   0x130819   0x13416c([this+0x2a8] = inverse of [this+0x268])      exp.js matrixInverse
//   0x130820   [this+0x264] = time
//
// The record is the same 0x358 block re/morphref.py captures, so this module takes it as an object of typed arrays with
// the original's offsets in the field names' comments.  Every store in the original is a float32 (`fstp DWORD`), which
// the Float32Array views give for free; the matrix products accumulate in float32 (matrix.js mul4), the position in
// x87 64-bit registers (anim.js trackPosition: key factor, c*t^2, t^3, the four weights, x using the 64-bit weights
// and y/z the float32 copies stored on the stack, as 0x1305d7..0x130707 does).
//
// Measured against re/classref.py captures in web/tools/test-meshanim.mjs.

import { classSeek, trackSearch } from './classanim.js';
import { keySearch, trackPosition, slerpQuat, quatToBasis } from './anim.js';
import { identity4, mul4, copy4 } from './matrix.js';
import { matrixInverse } from '../data/exp.js';
import { morphMesh } from './morph.js';
import { slotCall } from './classslot.js';

/** the constants the routine multiplies by: the double at 0x191058 and the three floats at 0x191060/0x191064/0x191068.
 *  The demo's own values (re/classref.py dumps them with the captures): 2, 2, 3, -2, i.e. the same Hermite basis the
 *  object phase uses from 0x191074.  They are the defaults here because the class call from the object phase
 *  (`slotCall(o.classSlotB, time)`, 0x130b53) has no way to pass them - in the original they are just globals - and a
 *  zero `k191058` makes the third slerp a copy of the first, which is what a rebuilt scene showed before they were
 *  filled in. */
export const CONSTS = { k191058: 2, c191060: 2, c191064: 3, c191068: -2 };

/**
 * 0x130434 for one record.  `rec`:
 *
 *   keys, count, index, flag4, span, t0, t1, frac, quatA, quatB   the class's key array (+0x214, 0x40 stride,
 *                                                                `count` = +0x204) - classanim.js's block
 *   posKeys, posIndex                                             the 13-float position keys (+0x210) and their index
 *                                                                (+0x24c)
 *   at1e8 (3), at1f4 (3)                                          the translation and the scale triple
 *   basis (+0x2e8), at268 (+0x268), at1a8, at2a8                  4x4 float32 views
 *   at318 (4), at2c (3)                                           the two position slots; +0x318 is basis + 0x30, i.e.
 *                                                                the basis's 4th row (one record, one buffer), so the
 *                                                                class multiply below rewrites the position with its
 *                                                                product - a caller models it as basis.subarray(12, 16)
 *   stamp (+0x264), cls (+0x354 >> 16)                            the per-frame stamp and the class the branch calls
 *   clsSlot, ownSlot                                              the two class-table entries (classslot.js): the one
 *                                                                whose fn is called and matrix multiplied (cls), and the
 *                                                                one this routine publishes its basis into (the u16 at
 *                                                                +0x354, i.e. the mesh's own index).  Both are wired by
 *                                                                the scene build (scenebuild.js); a matrix-only check
 *                                                                leaves the slot's fn null.
 *   track, morph                                                  the 9-float track and the two meshes' vertex arrays
 *
 * Returns false when the stamp already holds `time`, otherwise true; `rec.out1/out2/out3` are left for the test.
 */
/**
 * 0x11946c..0x11948d: the driver's per-mesh pass - `for (edx = 0; edx < [0x1a1470]; edx++) 0x130434([0x1a1444] +
 * edx*0x358, [0x1a1488])`.  The routine's own stamp test (0x130442) makes a second call with the same time free, which
 * is why the pass can run unconditionally.  `k` is the routine's constant block (CONSTS above, which the scene data
 * fills); a caller that leaves it out gets CONSTS's value, so passing it through here is what keeps one frame's
 * constants from silently being zero.  Returns how many records actually ran.
 */
export function frameMeshes(meshes, time, k = CONSTS) {
  let updated = 0;
  for (const m of meshes) if (animateRecord(m, time, k)) updated++;
  return updated;
}

export function animateRecord(rec, time, k = CONSTS) {
  if (Math.fround(rec.stamp) === Math.fround(time)) return false;         // 0x130442 (fcomp + je)

  const frac = classSeek(rec, time);                                     // 0x1300f8
  const key = rec.keys[rec.index];
  const out1 = new Float32Array(4), out2 = new Float32Array(4), out3 = new Float32Array(4);

  slerpQuat(key, 1, key, 0x11, out1, 0, frac, 0);                        // 0x1304ac: +0x04.. and +0x44..
  slerpQuat(key, 12, key, 24, out2, 0, frac, 0);                         // 0x1304ef: +0x30.. and +0x60..
  const t3 = Math.fround(frac * ((1 - frac) * k.k191058));               // 0x1304f4..0x130506, stored as float32
  slerpQuat(out1, 0, out2, 0, out3, 0, t3, 0);                           // 0x130560
  quatToBasis(out3[0], out3[1], out3[2], out3[3], rec.basis, 0);         // 0x13058c

  const scalar = trackSearch(rec.track, time);                           // 0x13059a
  if (scalar !== 0 && rec.morph) {                                       // 0x1305ad: the sign bit cleared is the test
    const { dst, dstOff, a, b, count } = rec.morph;
    morphMesh(dst, dstOff, a, b, count, scalar, rec.at1e8);              // 0x1305b8
  }

  const search = keySearch(rec.posKeys, time, rec.posIndex);             // 0x1305d2
  rec.posIndex = search.index;                                          // 0x1305e5
  const [x, y, z] = trackPosition(rec.posKeys, search.index, time,      // 0x1305d7..0x130707
                                  k.c191060, k.c191064, k.c191068);
  rec.at318[0] = x; rec.at318[1] = y; rec.at318[2] = z; rec.at318[3] = 1;  // 0x130696, 0x1306ce, 0x13071f, 0x13070e
  rec.at2c[0] = x; rec.at2c[1] = y; rec.at2c[2] = z;                       // 0x13070b, 0x13071c, 0x130725
  rec.basis[15] = 1;      // the same store at 0x13070e: +0x324 is the basis's last element (+0x2e8 + 0x3c), and it is
                          // what carries the class matrix's row-3 translation into the products below

  // 0x130707: identity(esp); row 3 = -[this+0x1e8..]; identity(esp+0x40) with the scale on the diagonal; then
  // 0x133b2c(eax = esp+0x40, ebx = esp, edx = esp) -> esp = esp * (esp+0x40)
  const m1 = new Float32Array(16), m2 = new Float32Array(16);
  identity4(m1, 0);
  m1[12] = -rec.at1e8[0]; m1[13] = -rec.at1e8[1]; m1[14] = -rec.at1e8[2];
  identity4(m2, 0);
  m2[0] = rec.at1f4[0]; m2[5] = rec.at1f4[1]; m2[10] = rec.at1f4[2];      // 0x13075a, 0x13076a, 0x130778
  mul4(m1, 0, m2, 0, m1, 0);

  if (rec.cls !== -1 && rec.clsSlot) {                                   // 0x130785
    slotCall(rec.clsSlot, time, k);                                      // 0x1307a7 [slot+0x49]([slot+0x45], time)
    mul4(rec.basis, 0, rec.clsSlot.matrix, 0, rec.basis, 0);             // 0x1307bd: basis = basis * slot matrix
  }
  mul4(m1, 0, rec.basis, 0, rec.at268, 0);                               // 0x1307d4: at268 = esp * basis
  mul4(m2, 0, rec.basis, 0, rec.basis, 0);                               // 0x1307e1: basis = (esp+0x40) * basis
  mul4(rec.at1a8, 0, rec.at268, 0, rec.at268, 0);                        // 0x1307f0: at268 = at1a8 * at268
  // 0x13080e: this routine's own slot gets its basis.  The class is sar16(u32 at +0x352) = the u16 at +0x354, the
  // mesh's index - a *different* word from the call's class (the u16 at +0x356), which is why the two slots are
  // separate fields and not one.
  if (rec.ownSlot) copy4(rec.basis, 0, rec.ownSlot.matrix, 0);
  rec.at2a8.set(matrixInverse(rec.at268));                               // 0x130819
  rec.stamp = time;                                                     // 0x130820

  rec.out1 = out1; rec.out2 = out2; rec.out3 = out3;
  return true;
}
