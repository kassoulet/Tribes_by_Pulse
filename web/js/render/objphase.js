// tribesfi -- the object phase: 0x130018, an object's initialisation, and 0x13083c, its pose evaluation.
//
// 0x130018 runs once per object when a scene is built (the loaders call it: 0x117b7f, 0x1180a4, 0x1183ea, 0x119ccb).
// 0x13083c runs from it, and from the second class slot ([obj+0x1bc]) of every object that belongs to a class - so on
// the production scene it is both the initial pose and the per-frame one.
//
//   0x130028  +0xcc = 1, +0xd0 = 1, +0xe4 = -1.0                (key index, position index, stamp)
//   0x13003d  +0xac = the four floats at [obj+0xa8]+0x44          (key 1's quaternion)
//   0x130064  +0xbc = [obj+0xa8]+0x84                            (key 2's quaternion)
//   0x130092  +0xd8 = trunc([obj+0xa8]+0x40), +0xdc = trunc([obj+0xa8]), +0xd4 = the difference as a float
//   0x1300d7  0x1334dc(+0x44): the orientation is reset to the identity
//   0x1300e9  0x13083c(obj, 0)
//
// 0x13083c, in order (frame 0xdc; the address of each call was read off the callee's own argument stack, see
// re/objphase.py's `calls` dump):
//
//   0x13084a  if [obj+0xe4] == time: return
//   0x130861  0x130248(obj, time)            seekQuat below: the quaternion key search, which caches key i's and key
//                                            i+1's quaternions in +0xac/+0xbc and the key times in +0xd8/+0xdc
//   0x1308b4  0x12f180(chunk[i]+0x04, chunk[i]+0x44, out1, frac)      slerp of the key pair's first quaternion
//   0x1308f7  0x12f180(chunk[i]+0x30, chunk[i]+0x60, out2, frac)      and of the second
//   0x13096e  0x12f180(out2, out1, out3, t3)                          t3 = frac*((1-frac)*2), [0x19106c]
//   0x130994  0x134aa0(out3[0..3], +0x168)                            (w,x,y,z) -> the 4x4 at +0x168
//   0x1309ae  0x12f90c(time, +0xd0, +0xa4)                            the 13-float key search; +0xd0 = its index
//   0x130a61  the Hermite block: +0x198/+0x19c/+0x1a0 = the position, +0x1a4 = 1 (that is row 3 of the +0x168 4x4)
//   0x130ae1  0x1334dc(esp), row 3 = -[+0x84..+0x8c]                  built and then never read: no multiply in the
//                                                                     routine takes esp (measured - 0x130b7d takes
//                                                                     +0x168, 0x130b8a takes esp+0x40)
//   0x130b06  0x1334dc(esp+0x40), diagonal = [+0x90], [+0x94], [+0x98] the scale matrix
//   0x130b31  if [obj+0x1bc] >> 16 != -1: [slot+0x49]([slot+0x45], time)   the object's class update
//   0x130b65  0x133b2c(+0x168 = +0x168 * slotMatrix)                   (the class's matrix is post-update: the call
//                                                                     above rewrites it, 0x1307bd/0x13080e)
//   0x130b7d  0x133b2c(+0xe8 = +0x44 * +0x168)
//   0x130b8a  0x133b2c(+0x168 = (esp+0x40) * +0x168)
//             0x133b2c's operands are edx (left) and eax (right) - its loop multiplies [edx+0x10k] by [eax+4k] into
//             ebx - and that order matters for the translations, which is how it was measured (re/matref.py notes the
//             same mapping; the capture's class product only matches +0x168 * slotMatrix).
//   0x130ba7  0x1339b0(+0x168 -> [0x1a145c] + ([obj+0x1ba] >> 16)*0x4d + 5)   unconditional, no -1 test
//   0x130bb4  0x13416c(+0x128 = inverse(+0xe8))
//   0x130bc0  +0xe4 = time
//
// 0x130248, the quaternion key search (0x40-byte records: time at +0x00, and +0x40 is the next key's time):
//
//   if [obj+0x1b9] & 4: time = fmod(time, key[i].time)     (0x140c42, x87 fprem - the looping animation case)
//   if [obj+0x9c] > 1: while (key[i].time > time) i--;  while (key[i+1].time < time) i++;
//   if (i != [obj+0xcc]):  +0xac = key[i]+0x04, +0xbc = key[i+1]+0x04, +0xcc = i,
//                          +0xd8 = trunc(key[i+1].time), +0xdc = trunc(key[i].time), +0xd4 = +0xd8 - +0xdc
//   +0xe0 = (time - +0xdc) / +0xd4
//
// The record is the 0x1c0-byte object block ([0x1a1448] + index*0x1c0), so this module keeps one ArrayBuffer with the
// original's offsets and names the fields after them.  Every store in the original is a float32; the matrices go
// through matrix.js's mul4 (float32 accumulation) and the position through anim.js's trackPosition, both already
// measured against the original.
//
// Measured against re/objphase.py captures in web/tools/test-objphase.mjs: the capture's rows are the load-time calls,
// six of them re-run at chosen times (TIMES=1.3,...), and the class branch is live in the capture - [obj+0x1bc] is a
// real class on most objects, and the calls it makes are themselves 0x13083c on the class's own object (that is what
// re/classslot.py saw as the 14 entries with fn = 0x13083c).

import { slerpQuat, keySearch, trackPosition, quatToBasis } from './anim.js';
import { identity4, mul4, copy4 } from './matrix.js';
import { matrixInverse } from '../data/exp.js';
import { animateRecord } from './meshanim.js';

export const OBJECT_SIZE = 0x1c0;

/** [0x191074], [0x191078], [0x19107c]: the Hermite weights' three constants, the same 2, 3, -2 the mesh animation
 *  0x130434 uses from [0x191060..0x191068]. */
export const HERMITE = { c: 2, a0: 3, a4: -2 };

/** 0x19106c: the double the third slerp's fraction is scaled by. */
export const T3_SCALE = 2;

const F = (o) => o.f32;
const U = (o) => o.u32;

/**
 * An object record: an ArrayBuffer with the original's 0x1c0 layout, named views, and the two key arrays as separate
 * buffers the caller fills ([obj+0xa4] and [obj+0xa8] in the original).
 *
 *   quats / quatA / quatB     the cached quaternion pair (+0xac, +0xbc)
 *   classArg / classUpdate    [slot+0x45] and [slot+0x49] for the +0x1bc class (null when the object has none)
 *   classSlotMat              that class's matrix, ([0x1a145c] + class*0x4d + 5), read *after* the callback
 *   classMatrix               the +0x1ba class's matrix, which 0x1339b0 copies +0x168 into
 *   out1 / out2 / out3        the three slerp results, left on the record for the test
 */
export function makeObject(buffer = new ArrayBuffer(OBJECT_SIZE)) {
  const f32 = new Float32Array(buffer);
  const u32 = new Uint32Array(buffer);
  const i32 = new Int32Array(buffer);
  const o = {
    buffer, f32, u32, i32,
    m44: f32.subarray(0x44 / 4, 0x44 / 4 + 16),        // +0x44  the input orientation
    at84: f32.subarray(0x84 / 4, 0x84 / 4 + 3),        // +0x84  the translation the dead matrix negates
    scale: f32.subarray(0x90 / 4, 0x90 / 4 + 3),       // +0x90  the scale triple
    quatA: f32.subarray(0xac / 4, 0xac / 4 + 4),       // +0xac  key i's quaternion
    quatB: f32.subarray(0xbc / 4, 0xbc / 4 + 4),       // +0xbc  key i+1's
    pose: f32.subarray(0xe8 / 4, 0xe8 / 4 + 16),       // +0xe8  the pose
    inverse: f32.subarray(0x128 / 4, 0x128 / 4 + 16),  // +0x128 its inverse
    work: f32.subarray(0x168 / 4, 0x168 / 4 + 16),     // +0x168 the working matrix, position in row 3
    chunks: new Float32Array(16 * 8),                  // [obj+0xa8]: 0x40-byte quaternion keys (16 floats each)
    posKeys: new Float32Array(13 * 24),                // [obj+0xa4]: 13-float position keys
    classUpdate: null, classArg: 0, classSlotMat: null, classMatrix: null,
    out1: null, out2: null, out3: null,
  };
  const field = (get, set) => ({ get, set, enumerable: true });
  Object.defineProperties(o, {
    count: field(() => u32[0x9c >> 2], (v) => { u32[0x9c >> 2] = v; }),
    keyIndex: field(() => i32[0xcc >> 2], (v) => { i32[0xcc >> 2] = v; }),
    posIndex: field(() => i32[0xd0 >> 2], (v) => { i32[0xd0 >> 2] = v; }),
    span: field(() => f32[0xd4 >> 2], (v) => { f32[0xd4 >> 2] = v; }),
    keyEnd: field(() => i32[0xd8 >> 2], (v) => { i32[0xd8 >> 2] = v; }),
    keyStart: field(() => i32[0xdc >> 2], (v) => { i32[0xdc >> 2] = v; }),
    frac: field(() => f32[0xe0 >> 2], (v) => { f32[0xe0 >> 2] = v; }),
    stamp: field(() => f32[0xe4 >> 2], (v) => { f32[0xe4 >> 2] = v; }),
    /** +0x1ba and +0x1bc are the two halves of the same dword (0x1ba's read at 0x130b8f is the low word, 0x1bc's
     *  at 0x130b31 the high word), so both live in u32[0x1bc/4]. */
    classA: field(() => (u32[0x1bc >> 2] << 16) >> 16, (v) => { u32[0x1bc >> 2] = (u32[0x1bc >> 2] & 0xffff0000) | (v & 0xffff); }),
    classB: field(() => (u32[0x1bc >> 2] >> 16) << 16 >> 16, (v) => { u32[0x1bc >> 2] = (u32[0x1bc >> 2] & 0xffff) | ((v & 0xffff) << 16); }),
    /** [obj+0x1b9] & 4, the byte the key search tests for the looping animation. */
    loops: field(() => (u32[0x1b8 >> 2] & 0x400) !== 0, () => {}),
  });
  return o;
}

/**
 * 0x130248: the quaternion key search for `time`.  Leaves the key index, the two cached quaternions and the key times
 * on the record; the fraction in +0xe0 is what the three slerps below use.
 */
export function seekQuat(o, time) {
  const k = o.chunks;                          // 16 floats per key: +0x00 time, +0x04 and +0x30 quaternions
  let i = o.keyIndex;
  if (o.loops) time = time % k[i * 16];        // 0x130275: fmod against the current key's time
  if (o.count > 1) {                           // 0x130285
    while (k[i * 16] > time) i--;              // 0x130293..0x1302a9
    while (k[(i + 1) * 16] < time) i++;        // 0x1302ab..0x1302c6
  }
  if (i !== o.keyIndex) {                      // 0x1302c8
    o.quatA.set(k.subarray(i * 16 + 1, i * 16 + 5));         // [key+0x04]
    o.quatB.set(k.subarray(i * 16 + 17, i * 16 + 21));       // [key+0x44]
    o.keyIndex = i;                                         // 0x130347
    o.keyEnd = Math.trunc(k[(i + 1) * 16]);                 // 0x13034d..0x13035c
    o.keyStart = Math.trunc(k[i * 16]);                     // 0x130362..0x130370
    o.span = Math.fround(o.keyEnd - o.keyStart);            // 0x13037c..0x130384
  }
  o.frac = Math.fround((time - o.keyStart) / o.span);       // 0x13038a..0x13039a
  return time;
}

/**
 * 0x13083c: the pose evaluation for `time`.  Returns false when the stamp already holds it, like the original.
 * `classUpdate(arg, time)` is [slot+0x49] for the object's +0x1bc class - 0x13083c itself on the production scene, so
 * `objectTick` below is the usual wiring; it runs before the pose is composed, exactly where the original calls it.
 */
export function objectPhase(o, time) {
  if (o.stamp === Math.fround(time)) return false;           // 0x13084a

  seekQuat(o, time);                                        // 0x130861
  const k = o.chunks, i = o.keyIndex;
  const out1 = new Float32Array(4), out2 = new Float32Array(4), out3 = new Float32Array(4);
  slerpQuat(k, i * 16 + 1, k, i * 16 + 17, out1, 0, o.frac, 0);   // 0x1308b4: +0x04 and +0x44
  slerpQuat(k, i * 16 + 12, k, i * 16 + 24, out2, 0, o.frac, 0);  // 0x1308f7: +0x30 and +0x60
  const t3 = Math.fround(o.frac * ((1 - o.frac) * T3_SCALE));     // 0x1308fc..0x130919
  slerpQuat(out2, 0, out1, 0, out3, 0, t3, 0);                    // 0x13096e

  identity4(o.work, 0);                                     // 0x134aa0 does this before the nine stores
  quatToBasis(out3[0], out3[1], out3[2], out3[3], o.work, 0);     // 0x130994

  const search = keySearch(o.posKeys, time, o.posIndex);    // 0x1309ae
  o.posIndex = search.index;                                // 0x1309c1 ([0x1c3c98] -> +0xd0)
  const [x, y, z] = trackPosition(o.posKeys, search.index, time,   // 0x1309b3..0x130adb
                                  HERMITE.c, HERMITE.a0, HERMITE.a4);
  o.work[12] = x; o.work[13] = y; o.work[14] = z; o.work[15] = 1;  // 0x130a73, 0x130ab1, 0x130adb, 0x130acd

  const scaleM = new Float32Array(16);                      // 0x130b06..0x130b2d
  identity4(scaleM, 0);
  scaleM[0] = o.scale[0]; scaleM[5] = o.scale[1]; scaleM[10] = o.scale[2];

  if (o.classB !== -1) {                                    // 0x130b31
    if (o.classUpdate) o.classUpdate(o.classArg, time);      // 0x130b53 [slot+0x49]([slot+0x45], time)
    // 0x130b65's ebx is edi, and edi still holds the third slerp's out pointer (+0x168) - not +0xe8, which is only
    // loaded at 0x130b6a.  So the class's matrix multiplies the working matrix, and the class update has already
    // rewritten that matrix (0x1307bd, 0x13080e), so `classSlotMat` is read after the callback returns.
    if (o.classSlotMat) mul4(o.work, 0, o.classSlotMat, 0, o.work, 0);
  }
  mul4(o.m44, 0, o.work, 0, o.pose, 0);                     // 0x130b7d: +0xe8 = +0x44 * +0x168
  mul4(scaleM, 0, o.work, 0, o.work, 0);                    // 0x130b8a: +0x168 = (esp+0x40) * +0x168
  if (o.classMatrix) copy4(o.work, 0, o.classMatrix, 0);    // 0x130ba7: 0x1339b0, no class test
  o.inverse.set(matrixInverse(o.pose));                     // 0x130bb4
  o.stamp = time;                                           // 0x130bc0

  o.out1 = out1; o.out2 = out2; o.out3 = out3;
  return true;
}

/**
 * 0x130018: the object's initialisation.  Index 1 is hard-coded (0x130059 writes 1 to [0x1c3cc4] and the two copies read
 * [obj+0xa8]+0x44 and +0x84 without an index), the orientation is reset to the identity and the pose is evaluated at
 * time 0.
 */
export function initObject(o, time = 0) {
  o.keyIndex = 1;                                           // 0x130028
  o.posIndex = 1;                                           // 0x13002f
  o.stamp = -1;                                             // 0x130036
  o.quatA.set(o.chunks.subarray(17, 21));                   // 0x13003d: the four floats at [obj+0xa8]+0x44
  o.quatB.set(o.chunks.subarray(33, 37));                   // 0x130064: [obj+0xa8]+0x84
  const end = Math.trunc(o.chunks[2 * 16]);                 // 0x13009d..0x1300a9: +0x40 of key 1
  const start = Math.trunc(o.chunks[1 * 16]);               // 0x1300b5..0x1300bd
  o.keyEnd = end; o.keyStart = start;                       // 0x1300af, 0x1300c3
  o.span = Math.fround(end - start);                        // 0x1300cf..0x1300da
  identity4(o.m44, 0);                                      // 0x1300d7
  return objectPhase(o, time);                              // 0x1300e9
}

/**
 * [slot+0x49] in the object direction: a mesh's class slot can hold 0x13083c, so this drops straight into meshanim.js's
 * `rec.classUpdate(rec, time)` - the record the original pushes at 0x1307a0 is the one the phase is about.
 */
export function objectTick(o, time) {
  return objectPhase(o, time);
}

/**
 * And in the other direction: an object's +0x1bc class function is 0x130434 on the class's own 0x358 mesh record
 * (meshanim.js), which is what `o.classUpdate` gets set to; after it runs, that record's `basis` is the matrix 0x130b65
 * multiplies the working matrix by, i.e. `o.classSlotMat = rec.basis`.
 */
export const meshClass = (consts) => (rec, time) => animateRecord(rec, time, consts);
