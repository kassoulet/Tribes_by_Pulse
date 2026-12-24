// tribesfi -- the object stage as a builder: a frame's object list in, the 0x1c2c30 node table out.
//
// 0x15a824 is the routine the object stage 0x14c3d0 runs once per frame (call site 0x14c5b0) before the walk.  It walks
// a list of 0x3c-byte object records - [obj] the material, [obj+0x30/+0x34/+0x38] the three vertex records, +0x8 the
// light sum, +0x14..+0x1c the object's normal, +0x20 the frame stamp, +0x48 a per-record stamp - and for each one, in
// this order:
//
//   0x15a832   [material+0x6b] bit 0: when it is set the object skips the plane test, otherwise 0x15a83a evaluates
//              ((vertex[0x30] - camera) . normal) and a float32 with the sign bit clear sends the object home at
//              0x15ad19, i.e. no vertex pass, no tail, no depth, no node.
//   0x15a894   the vertex pass over the same three records (project.js `vertexStage`): view-space x/y/w, the screen
//              position, 1/w and the frustum flags, and the AND of the three flag words.  A non-zero AND drops the
//              object at 0x15ad2c, before the tail and the depth (0x15aa9c).
//   0x15aa9a   the material's tail (objshade.js `objectTail`), chosen by [material+0x6c] & 0xf.
//   0x15ace9   the depth: an accumulator started at [0x196c74] adds each record's +0x28 in the loop's order (0x38,
//              0x34, 0x30), then adds the caller's bias [0x196c8c] (set to [ecx] + [0x1a1498] at 0x14c59d) and
//              multiplies by [0x1a149c]; the store to 0x196c88 is float32.
//   0x15acfb   the key: the depth's bits folded to a monotone unsigned (not for negatives, or 0x80000000 otherwise),
//              then shifted right 12 (objtable.js `objectKey`).
//   0x15ad14   insertObjectNode(key, obj): the node goes into bucket key & 0x3ff, its +0x4 is key >> 10, and the arena
//              advances 16 bytes (objtable.js).
//
// So the builder is `buildObjectNodes(objects, frame)`: it clears the 0x400 heads at `frame.arena` and inserts one node
// per object that survives all four tests, exactly as the frame's own table would hold.  What it does not derive is the
// object list itself - the world position, the three records with their world xyz and normals, and the material - the
// caller passes it in.  The records themselves are not a mystery: re/tri3c.py's write hook (Session 66) shows the 0x3c
// triangle records are built once at load by the fill's triangle builder 0x12c060..0x12c1b3 (material pointer at +0,
// index at +0x10, the three vertex pointers at +0x30..+0x38, the uv pointers at +0x24..+0x2c) and the normal pass
// 0x13fa6a..0x13fb7c (+0x14..+0x1c), which data/scenefill.js and normals.js already model.  What is still unported is
// the per-frame selection and ordering that hands them to 0x15a824 - the object phase 0x130018 / 0x13083c.
//
// The check (web/tools/test-scene.mjs, oracle re/tailsref.py) feeds the list the original read at 0x15a82d and compares
// the resulting bucket table node for node with the original's, plus every object's key.

import { projectVertex, V } from './project.js';
import { planeSkip, objectTail, recordAt30 } from './objshade.js';
import { clearObjectTable, insertObjectNode, objectDepth, objectKey } from './objtable.js';

/**
 * The per-object tests of 0x15a824, up to and including the insert.  `obj` is one 0x3c record:
 *
 *   ptr       the record's address (the insert's payload, i.e. what the walk reads back as its context)
 *   b6b       [material+0x6b]
 *   kind      [material+0x6c], the byte the tail switch reads (& 0xf)
 *   normal    +0x14..+0x1c
 *   config    the material fields and constants the tails read: c99, c9d, ca1, ca5, normalScale ([0x196c78]),
 *             normalBias ([0x196c7c])
 *   records   [0x38, 0x34, 0x30] with { off, xyz, normal, at2c, at30, at44, stamp48 }
 *
 * `frame` carries the per-frame inputs: matrix (0x1c61b0, 16 floats), view (project.js VIEW_320x200 shape), camera
 * (0x1c61f0..+8), lights, stamp (0x1a13ec), arena (0x1c3c34) and depth { base, bias, scale } ([0x196c74], [0x196c8c],
 * [0x1a149c]).  Returns true when the object was inserted.
 * `frame.vertexOf(record)`, when given, returns the record's projected vertex shared by every triangle that names it (the
 * original's per-frame stamp skip); without it each record is projected into `scratch`.
 */
export function addObjectNode(sink, obj, frame, scratch) {
  // 0x15a832..0x15a876: the plane test, on the record at +0x30
  if (planeSkip(obj.b6b, recordAt30(obj).xyz, obj.normal, frame.camera)) return false;

  // 0x15a894..0x15aa97: the vertex pass.  `projectVertex` skips a record already stamped with this frame's id, and the
  // stamp is shared by every object that points at the record, so the scratch copy carries 0 (never a stamp) and the
  // pass always runs: the w it recomputes is the same value the first object's pass stored.
  let flags = -1;
  const w = [0, 0, 0];
  for (let k = 0; k < 3; k++) {
    const rec = obj.records[k];
    const vertex = frame.vertexOf ? frame.vertexOf(rec) : projectAlone(rec, frame, scratch);
    flags &= vertex.ints[V.flags];
    w[k] = vertex[V.w];
  }
  if (flags !== 0) return false;                                  // 0x15aa9c

  // 0x15aa9a..0x15ace9: the material's tail
  objectTail(obj);

  // 0x15ace9..0x15ad14: the depth, its key, the insert.  `w` is in the loop's order (0x38, 0x34, 0x30); `objectDepth`
  // adds the last one first, which is the order the original's accumulator takes them in.
  const depth = objectDepth(frame.depth.base, [w[2], w[1], w[0]], frame.depth.bias, frame.depth.scale);
  const key = objectKey(depth);
  insertObjectNode(sink, key, obj.ptr);
  if (sink.inserted) sink.inserted.push({ key, payload: obj.ptr });
  return true;
}

/** One record through the vertex pass in the scratch copy. */
function projectAlone(rec, frame, scratch) {
  if (!scratch.ints) scratch.ints = new Int32Array(scratch.buffer);
  scratch.fill(0);
  scratch[V.x] = rec.xyz[0]; scratch[V.y] = rec.xyz[1]; scratch[V.z] = rec.xyz[2];
  projectVertex(scratch, 0, frame.matrix, frame.view, frame.stamp | 0);
  return scratch;
}

/**
 * 0x15a824 over a whole frame: clear the table at `frame.arena`, then insert one node per object that survives.
 * The returned sink is objtable.js's: { heads, arena, next, frameMax, frameMin }.
 */
export function buildObjectNodes(objects, frame) {
  const sink = clearObjectTable(frame.arena);
  // the builder's own record of what it inserted (key, payload, in frame order); not part of the original's memory
  sink.inserted = [];
  const scratch = new Float32Array(24);
  for (const obj of objects) addObjectNode(sink, obj, frame, scratch);
  return sink;
}
