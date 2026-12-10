// tribesfi -- the class table [0x1a145c]: the routine that builds it (0x12db5f, the tail of the scene fill) and the
// call every class branch makes through it.
//
// The table is an array of 0x4d-byte slots, one per class.  A slot, as the builders write it and the two class branches
// read it:
//
//   +0x00  u32   the record's index in its own array (mesh index, object index, ...)
//   +0x04  byte  the kind (0 mesh, 3 object, 1 scene, 2 the fourth loop)
//   +0x05  float[16]  the class's 4x4 matrix
//   +0x45  u32   the first argument the slot's function gets (a record address)
//   +0x49  u32   the function pointer
//
// 0x12db5f allocates the table (0x1136cc with eax = 0x13400 bytes) and then fills four runs of slots.  The first two
// are the ones a class branch can reach in this demo, and both are ported:
//
//   0x12db8f  for i in [0, [0x1a1470] meshes):  kind 0, fn 0x130434, arg = mesh i (0x1a1444 + i*0x358), index i
//   0x12dbda  for i in [0, [0x1a1474] objects): kind 3, fn 0x13083c, arg = object i (0x1a1448 + i*0x1c0), index i
//
//   (0x12dc44: scene records, kind 1, fn 0x1312d4; 0x12dcb9: the [0x1a147c] records, kind 2, fn 0x130fd0.  Not ported:
//   no class branch in this demo resolves to those two functions, and the fill port does not build the records they
//   take.  They are read off the listing, not measured.)
//
// Note the offset of each function: the slot's fn at +0x49 and its arg at +0x45, i.e. the arg is 4 bytes *before* the
// fn - the table is not a struct of two aligned pointers.  The stores at 0x12dbb0 / 0x12dc1e write exactly there.
//
// The class branches (0x130785 in the mesh animation, 0x130b31 in the object phase) do:
//
//   cls = sar16([record + clsWord])            (which of the two words differs per record type, see below)
//   if cls != -1:
//       fn = [[0x1a145c] + cls*0x4d + 0x49];  arg = [[0x1a145c] + cls*0x4d + 0x45]
//       fn(arg, time)                          <- this module's slotCall
//       record's matrix = record's matrix * slot.matrix      (post-call, so the callback may have rewritten it)
//
// and then, outside the -1 test, each routine publishes its own matrix into a slot of its own (0x13080e in 0x130434,
// 0x130ba7 in 0x13083c).  The publish class is read from a *different* word than the call class, which is easy to get
// wrong:
//
//   mesh    call:    sar16(u32 at +0x354) = the u16 at +0x356 (the file's u16, 0x12bd47)
//           publish: sar16(u32 at +0x352) = the u16 at +0x354 (the mesh's own index, 0x12bc05)
//   object  call:    sar16(u32 at +0x1bc) = its high word
//           publish: sar16(u32 at +0x1ba) = its low word (meshCount + index, the fill's 0x12c5e4)
//
// So a mesh calls the class named in its file and publishes into its own slot; every object in every scene calls class
// 0 (the high word of the fill's word is 0) - i.e. animateRecord(mesh 0) - and publishes into its own slot.  Both were
// measured: re/classslot.py's 40 forced entries resolve to those two functions, and re/objphase.py's captures show the
// object's +0x1bc high word = 0 with the slot's fn 0x130434 on the object phase's own rows.
//
// The slot matrices start as the fresh allocation leaves them (the capture's forced-class slot 0 shows 16 zeros at the
// load), and the publishing store is what fills them: slot 0 is written by mesh 0 before mesh 1 can multiply by it, in
// the same pass (0x11946c runs the meshes in index order).

import { animateRecord } from './meshanim.js';
import { objectPhase } from './objphase.js';

export const SLOT_SIZE = 0x4d;
export const SLOT_INDEX = 0x00;
export const SLOT_KIND = 0x04;
export const SLOT_MATRIX = 0x05;
export const SLOT_ARG = 0x45;
export const SLOT_FN = 0x49;

/** the two functions this demo's class branches can reach */
export const FN_MESH = 0x130434;        // animateRecord on a 0x358 mesh record
export const FN_OBJECT = 0x13083c;      // objectPhase on a 0x1c0 object record
/** the two the read-but-unported runs install (0x12dc96, 0x12dd09) */
export const FN_SCENE = 0x1312d4;
export const FN_TRACK = 0x130fd0;

/** One slot: `matrix` is the slot's own 16 floats (not an alias of any record), `arg` the record the fn gets. */
export function makeSlot(index, kind, fn, arg) {
  return { index, kind, fn, arg, matrix: new Float32Array(16) };
}

/**
 * 0x12db8f / 0x12dbda: the two slot runs a class branch can use.  `meshes` are the port's mesh records (0x130434's
 * shape) and `objects` the object records (0x13083c's), in the arrays' own order; the returned table's indices are the
 * class numbers the records store.
 */
export function buildClassTable(meshes, objects) {
  const table = [];
  for (let i = 0; i < meshes.length; i++) table.push(makeSlot(i, 0, FN_MESH, meshes[i]));       // 0x12db8f
  for (let i = 0; i < objects.length; i++) table.push(makeSlot(i, 3, FN_OBJECT, objects[i]));    // 0x12dbda
  return table;
}

/**
 * The call at 0x1307a7 / 0x130b53 / 0x13116f: `[slot+0x49]([slot+0x45], time)`.  The function pointer is the original's
 * own, so the dispatch is on its value rather than on a caller-supplied callback.  Returns false for a slot with no
 * function (the scene/track runs, and slots a caller builds for a matrix-only check) and for a call the target's stamp
 * already covered.
 */
export function slotCall(slot, time, consts) {
  if (!slot) return false;
  if (slot.fn === FN_MESH) return animateRecord(slot.arg, time, consts);
  if (slot.fn === FN_OBJECT) return objectPhase(slot.arg, time);
  return false;
}

/** The slot a class number selects, or null for -1 and for numbers the table does not hold. */
export function slotAt(table, cls) {
  if (!table || cls === -1 || cls < 0 || cls >= table.length) return null;
  return table[cls];
}
