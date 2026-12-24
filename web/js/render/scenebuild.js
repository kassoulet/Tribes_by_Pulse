// tribesfi -- a scene built for the frame loop: the records the animation phases take, the class table they call
// through, and the load that poses the objects.
//
// The three steps are the original's, in its order:
//
//   1. the fill (0x12b900..0x12cac6, data/scenefill.js) leaves 0x358 mesh records and 0x1c0 object records; this module
//      exposes them as the named views meshanim.js (0x130434) and objphase.js (0x13083c) read, over the very same
//      bytes the fill wrote, so every store the original makes lands where the port reads it.  Each mesh also gets its
//      0x3c triangle records (`triangles`, render/objectlist.js, the 0x12c060 builder): measured against re/tailsref.py,
//      the 226 kind-3 objects of scene 1 match bit for bit in every vertex, normal and face normal.
//   2. 0x12db5f builds the class table (classslot.js `buildClassTable`), then each record's two class entries are
//      wired: the class it calls (`clsSlot`) and the slot it publishes its own matrix into (`ownSlot`).  The class
//      words are read exactly as the routines read them - `sar 0x10` of a dword - which is why a mesh's call class and
//      its publish class are two different u16s (see classslot.js).
//   3. the scene loaders call 0x130018 once per object (0x117b7f, 0x1180a4, 0x1183ea, 0x119ccb), i.e. `initObject` at
//      the load's time.  That one call runs 0x13083c, whose class branch is now live: every object's +0x1bc high word
//      is 0 (the fill stores meshCount + index in the *low* word), so the load calls 0x130434 on mesh 0 - the slot at
//      class 0 - and multiplies the pose by that mesh's basis before publishing it into the object's own slot.
//
// What is *not* modelled: the fill's pointer fields.  The arrays the fill allocates (mesh vertices/uvs/triangles/keys,
// the object key arrays) live in the port as buffers next to the record instead of at the record's pointer fields, so
// the bytes at those four-byte slots stay 0.  Nothing the two animation routines read goes through them except
// +0x210/+0x214 (the key arrays), and those are passed to the routines as `posKeys`/`keys` directly.
//
// The mesh record's animation state (+0x240 index, +0x248 index, +0x24c index, +0x250 span, +0x25c fraction, +0x264
// stamp) is not written by the fill; the port starts it at whatever those bytes hold (0 in a freshly allocated
// record) and lets the first 0x130434 call bracket from there - the same zero state the capture's first load shows
// (`re/classslot.py`'s slot matrices and `re/objphase.py`'s entries).  The one field that cannot be reproduced this
// way is a mesh's non-zero track (`+0x20c`), whose records live at a pointer; `meshRecord` throws if a scene has one
// rather than silently skipping it.

import { makeObject, initObject } from './objphase.js';
import { buildClassTable, slotAt } from './classslot.js';
import { sceneObjectLists } from './objectlist.js';
import { meshBox } from '../data/scenefill.js';

/** A Float32Array of `n`-float rows over `arr` (the key arrays are flat in the record's own layout). */
function rows(arr, n) {
  const out = [];
  for (let i = 0; i + n <= arr.length; i += n) out.push(arr.subarray(i, i + n));
  return out;
}

/** The same rows, but each one runs to the end of the array: 0x130434 slerps key i's +0x30 against key i+1's +0x20
 *  through one base pointer (anim.js slerpQuat(key, 12, key, 24)), so the row has to keep reading past its own 16
 *  floats the way the original does. */
function openRows(arr, n) {
  const out = [];
  for (let i = 0; i + n <= arr.length; i += n) out.push(arr.subarray(i));
  return out;
}

/** One 0x358 mesh record as meshanim.js takes it; `index` is its place in the mesh array (its own class is the u16
 *  at +0x354, which the fill writes as that index). */
export function meshRecord(m, index) {
  const bytes = m.bytes;
  const f32 = new Float32Array(bytes.buffer, bytes.byteOffset, 0x358 / 4);
  const u32 = new Uint32Array(bytes.buffer, bytes.byteOffset, 0x358 / 4);
  const i32 = new Int32Array(bytes.buffer, bytes.byteOffset, 0x358 / 4);
  const dv = new DataView(bytes.buffer, bytes.byteOffset, 0x358);   // +0x352 is not 4-byte aligned
  const keys = new Float32Array(m.keys2.buffer, m.keys2.byteOffset, m.keys2.length);
  const posKeys = new Float32Array(m.keys1.buffer, m.keys1.byteOffset, m.keys1.length);
  const count = u32[0x204 >> 2];
  if (count + 3 > keys.length / 16) throw new Error(`mesh ${index}: quaternion key count ${count} > array`);
  const trackCount = u32[0x20c >> 2];
  if (trackCount !== 0) {
    // +0x21c is a pointer to the 9-float track records; the fill allocates it and the port does not model it
    throw new Error(`mesh ${index}: a ${trackCount}-record track (+0x20c) is not modelled`);
  }
  const flags = u32[0x28 >> 2];
  const basis = f32.subarray(0x2e8 >> 2, (0x2e8 >> 2) + 16);
  return {
    ord: index, bytes, f32, u32, i32,
    get at0() { return f32[0]; }, set at0(v) { f32[0] = v; },
    count, keys: openRows(keys, 16),
    flags28: flags,                              // [mesh+0x28], instancing.js's 0x14c3d4 skip test
    flag4: (flags & 0x400) !== 0,                // byte +0x29, bit 2
    index: i32[0x248 >> 2],
    span: f32[0x250 >> 2],
    t0: i32[0x258 >> 2], t1: i32[0x254 >> 2], frac: f32[0x25c >> 2],
    quatA: f32.subarray(0x220 >> 2, (0x220 >> 2) + 4),
    quatB: f32.subarray(0x230 >> 2, (0x230 >> 2) + 4),
    posKeys,                                     // flat: keySearch and trackPosition index it by 13-float record
    posIndex: i32[0x24c >> 2],
    at50: f32.subarray(0x50 >> 2, (0x50 >> 2) + 24),   // the eight box corners 0x141288 transforms (instancing.js)

    at1e8: f32.subarray(0x1e8 >> 2, (0x1e8 >> 2) + 3),
    at1f4: f32.subarray(0x1f4 >> 2, (0x1f4 >> 2) + 3),
    basis,
    at268: f32.subarray(0x268 >> 2, (0x268 >> 2) + 16),
    at1a8: f32.subarray(0x1a8 >> 2, (0x1a8 >> 2) + 16),
    at2a8: f32.subarray(0x2a8 >> 2, (0x2a8 >> 2) + 16),
    at318: basis.subarray(12, 16),               // +0x318 = +0x2e8 + 0x30
    at2c: f32.subarray(0x2c >> 2, (0x2c >> 2) + 3),
    stamp: f32[0x264 >> 2],
    cls: dv.getInt16(0x356, true),               // 0x13078b: sar16 of the dword at +0x354
    own: dv.getInt16(0x354, true),               // 0x1307fb: sar16 of the dword at +0x352 = this mesh's index
    clsSlot: null, ownSlot: null,
    track: { count: trackCount, recs: [], index: i32[0x240 >> 2], flag8: (flags & 0x800) !== 0 },
    morph: null,
  };
}

/** One 0x1c0 object record as objphase.js takes it, over the fill's own bytes. */
export function objectRecord(o) {
  const obj = makeObject(o.bytes.buffer.slice(o.bytes.byteOffset, o.bytes.byteOffset + 0x1c0));
  obj.chunks = new Float32Array(o.rotKeys.buffer, o.rotKeys.byteOffset, o.rotKeys.length);
  obj.posKeys = new Float32Array(o.posKeys.buffer, o.posKeys.byteOffset, o.posKeys.length);
  return obj;
}

/** The generic scene start's depth biases by mesh name (0x117c1a..0x117c78). */
export const DEPTH_BIASES = [['GRD       ', 14000], ['GLASSES   ', -1000], ['WELL03 ', 1500], ['GROUND', 1500]];

/**
 * A whole scene: `buildScene(fillScene(parseUexp(entry)), consts, time)`.
 *
 *   meshes / objects   the records, wired to the table
 *   classes            classslot.js's table (index 0.. are the meshes, then the objects)
 *   consts             the animation constants, kept for the frame loop
 *
 * `depthBiases`: girl.exp's and creds.exp's own start functions do fewer lookups than the generic one (part2.js).
 * The object load (initObject) is the last step; pass `time` = 0 for the demo's own load, or a scene clock value for a
 * later start.  A scene with a non-zero mesh track throws from `meshRecord` - that path is not modelled.
 */
export function buildScene(fill, consts, time = 0, depthBiases = DEPTH_BIASES) {
  // 0x12ff10 (the loaders' per-mesh init): its 0x140c70 call at 0x130008 fills the cull box +0xb0 and the eight
  // corners at +0x50 from the transformed vertices.  The port had left that block zero, so every mesh's cull tested
  // the same degenerate point: all 24 kid/pet meshes passed (their point was on screen) and the 8 environment meshes
  // (sky, cliffs, ground) were rejected by whichever plane that one point was behind - the missing terrain and sky.
  for (const m of fill.meshes) meshBox(m.bytes, m.verts, m.verts.length / 6);
  const meshes = fill.meshes.map(meshRecord);
  const objects = fill.objects.map(objectRecord);
  // the 0x3c triangle records 0x15a824 walks, per mesh, derived from the fill's own triangles (objectlist.js)
  const lists = sceneObjectLists(fill);
  for (let i = 0; i < meshes.length; i++) meshes[i].triangles = lists[i];
  const classes = buildClassTable(meshes, objects);                    // 0x12db5f
  for (const m of meshes) {
    m.clsSlot = slotAt(classes, m.cls);
    m.ownSlot = slotAt(classes, m.own);
  }
  // 0x117c1a..0x117c78 (the scene start 0x117924, after the fill and the init loops): four lookups by mesh name
  // (0x1226c0, strcmp on the name at mesh+0x344, first match) add a float32 depth bias to mesh+0x00:
  // "GRD       " +14000, "GLASSES   " -1000, "WELL03 " +1500, "GROUND" +1500 (the constants sit at 0x190b0b /
  // 0x190b0f / 0x190b13 in the flat image).  Scene 4's mesh 21 GRD gets +14000, which is why its 7 ground triangles
  // sort among the sky in the object table (depth probe depth4s.json: bias 14000.0, keys 827620..830078).
  const nameOf = (m) => {
    const b = m.bytes;
    let e = 0x344;
    while (e < 0x358 && b[e] !== 0) e++;
    return String.fromCharCode(...b.subarray(0x344, e));
  };
  for (const [name, add] of depthBiases) {
    const m = meshes.find((x) => nameOf(x) === name);
    if (m) m.at0 = Math.fround(m.at0 + add);
  }
  // the scene start's 0x12ff10 per mesh: both key indexes to 1 (keys 0 and 1 share time 0, so index 0 would divide 0 by
  // 0 on a frame at time 0), the two cached quaternions, times and span taken from keys 1 and 2, stamp -1
  for (const m of meshes) {
    m.index = 1; m.posIndex = 1;
    m.quatA.set(m.keys[1].subarray(1, 5));
    m.quatB.set(m.keys[2].subarray(1, 5));
    m.t1 = Math.trunc(m.keys[2][0]); m.t0 = Math.trunc(m.keys[1][0]); m.span = m.t1 - m.t0;
    m.stamp = -1;
  }
  for (const o of objects) {
    o.classSlotA = slotAt(classes, o.classA);
    o.classSlotB = slotAt(classes, o.classB);
  }
  for (const o of objects) initObject(o, time);                        // the loaders' 0x130018
  return { meshes, objects, classes, consts, time };
}
