// node web/tools/test-classslot.mjs [CLASS-SLOT-CAPTURE.json] : the class table and the dispatch that replaced the
// class-update callbacks.
//
// Two halves:
//
//   * the table 0x12db5f on real scene data - the archive's SCENE1 is parsed, filled and built (scenebuild.js), and the
//     slots' index/kind/fn/arg, the two class words each record reads, the object load's publication and one frame of
//     the mesh pass are checked against the values the original's code implies and, where a capture is given, against
//     re/classslot.py's memory dump.
//   * the dispatch: `slotCall` runs 0x130434 for a mesh slot and 0x13083c for an object slot, does nothing for a slot
//     with no function, and the branch's multiply reads the slot's matrix *after* the call.
import fs from 'node:fs';
import { Tp7 } from '../js/data/tp7.js';
import { parseUexp } from '../js/data/exp.js';
import { fillScene } from '../js/data/scenefill.js';
import { buildScene } from '../js/render/scenebuild.js';
import { frameMeshes, animateRecord } from '../js/render/meshanim.js';
import { objectPhase } from '../js/render/objphase.js';
import { buildClassTable, makeSlot, slotCall, slotAt, FN_MESH, FN_OBJECT } from '../js/render/classslot.js';

const ROOT = new URL('../../', import.meta.url).pathname;
const F32 = new Float32Array(1);
const U32 = new Uint32Array(F32.buffer);
const bits = (v) => { F32[0] = v; return U32[0]; };

let pass = 0, fail = 0;
const bad = [];
const ok = (name, cond, detail) => {
  if (cond) pass++;
  else { fail++; if (bad.length < 20) bad.push(`${name}${detail !== undefined ? ': ' + detail : ''}`); }
};
const same = (a, b) => a.length === b.length && Array.from(a).every((v, i) => bits(v) === bits(b[i]));

const consts = { k191058: 2, c191060: 2, c191064: 3, c191068: -2 };
const tp7 = new Tp7(new Uint8Array(fs.readFileSync(ROOT + 'TRIBES.TP7')));
const scene = buildScene(fillScene(parseUexp(tp7.open('SCENE1.EXP'))), consts, 0);
const { meshes, objects, classes } = scene;

// ---- 0x12db5f: the two slot runs, on the scene's own counts
ok('SCENE1 builds 32 meshes and 7 objects', meshes.length === 32 && objects.length === 7,
   `${meshes.length}/${objects.length}`);
ok('the table is meshes then objects', classes.length === 39, classes.length);
ok('every mesh slot is kind 0 / fn 0x130434 / its own record',
   meshes.every((m, i) => classes[i].index === i && classes[i].kind === 0 && classes[i].fn === FN_MESH &&
                          classes[i].arg === m));
ok('every object slot is kind 3 / fn 0x13083c / its own record',
   objects.every((o, i) => classes[32 + i].index === i && classes[32 + i].kind === 3 &&
                           classes[32 + i].fn === FN_OBJECT && classes[32 + i].arg === o));
{
  const fresh = buildClassTable([{ stamp: 0 }, { stamp: 0 }], [{ stamp: 0 }]);
  ok('a fresh slot matrix is 16 zeros',
     fresh.every((s) => s.matrix.length === 16 && s.matrix.every((v) => v === 0)));
}
ok('slotAt takes -1 and out-of-range classes to null',
   slotAt(classes, -1) === null && slotAt(classes, 39) === null && slotAt(classes, 32) === classes[32]);

// ---- the two class words each routine reads (0x13078b/0x1307fb and 0x130b8f/0x130b37)
ok('each mesh publishes into its own slot', meshes.every((m, i) => m.own === i), meshes.map((m) => m.own).join(','));
ok('the mesh call classes are the file u16s, and some name object slots',
   meshes.filter((m) => m.cls >= 32 && m.cls < 39).length > 0,
   meshes.map((m) => m.cls).join(','));
ok('each object publishes into its own slot (meshCount + index)', objects.every((o, i) => o.classA === 32 + i),
   objects.map((o) => o.classA).join(','));
ok('the object call classes are the file u16s', objects.map((o) => o.classB).join(',') === '-1,1,4,7,12,7,15',
   objects.map((o) => o.classB).join(','));

// ---- 0x130018: the load poses every object and publishes it
ok('the load stamped every object with its time', objects.every((o) => o.stamp === 0));
ok('the load published each pose into the object slot',
   objects.every((o, i) => same(o.work, classes[32 + i].matrix)));
ok('mesh 0 published its basis into slot 0', same(meshes[0].basis, classes[0].matrix));

// ---- the load's published pose against re/classslot.py's memory dump (slot 32 = object 0's), taken before any frame
// re-poses it: the capture's frame still had the scene clock at its start, so its slot holds the load-time matrix
const loaded32 = Array.from(classes[32].matrix);

// ---- 0x13083c really runs per frame: a mesh whose class is an object slot re-poses that object
{
  const ran = frameMeshes(meshes, 1.0, consts);
  ok('a frame animates all 32 meshes', ran === 32, ran);
  ok('the class chain posed every object at the frame time', objects.every((o) => o.stamp === 1),
     objects.map((o) => o.stamp).join(','));
  ok('the poses were published again', objects.every((o, i) => same(o.work, classes[32 + i].matrix)));
  ok('every mesh published its basis at the frame time',
     meshes.every((m, i) => same(m.basis, classes[i].matrix)));
  // the object phase is idempotent at the stamp, so a second pass at 1.0 changes nothing
  const snap = objects.map((o) => Array.from(o.u32));
  ok('a second pass at the same time is free', frameMeshes(meshes, 1.0, consts) === 0);
  ok('and leaves the poses alone', objects.every((o, i) => o.u32.every((v, k) => v === snap[i][k])));
}

// ---- slotCall: the function pointer decides what runs
{
  const mesh = { stamp: 5 };                       // a record whose stamp already holds the time: animateRecord returns
  const slot = makeSlot(0, 0, FN_MESH, mesh);      // without touching anything
  ok('a mesh slot calls 0x130434', slotCall(slot, 5) === false && slot.fn === FN_MESH);
  ok('a slot with no function does nothing', slotCall({ fn: null, arg: null, matrix: new Float32Array(16) }, 5) === false);
  ok('a null slot does nothing', slotCall(null, 5) === false);

  // an object slot runs the phase on its record: the captured shape, stamp cleared, at a time it can evaluate
  const o = objects[0];
  const before = Array.from(o.u32);
  const time = 2.5;
  const own = makeSlot(0, 3, FN_OBJECT, o);
  o.stamp = -1;
  ok('an object slot calls 0x13083c', slotCall(own, time) === true);
  ok('the object phase ran on that record', o.stamp === Math.fround(time));
  ok('and the record changed', o.u32.some((v, i) => v !== before[i]));
}

// ---- re/classslot.py's dump, when given: the published matrices at a real frame
if (process.argv[2]) {
  const cap = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
  const num = (v) => (typeof v === 'number' ? v : NaN);
  const row = cap.rows.find((r) => r.cls === 32);
  if (row) {
    // Only the translation is compared.  The capture's frame (vt 17.1) ran the phase at the scene's own clock, which
    // the port's t does not know, and the pose's 3x3 is that clock's function: the capture's slot 32 has a -0.45 deg
    // rotation while the port's t = 0 has the identity, and both have the same row 3 to the last bit.  Comparing the
    // whole matrix would therefore compare two different times, not two implementations.
    const want = row.slot_at_entry.map(num);
    ok('the class-32 slot translation matches the capture', same(loaded32.slice(12, 16), want.slice(12, 16)),
       `${loaded32.slice(12, 16).join(',')} vs ${want.slice(12, 16)}`);
  } else {
    ok('the capture holds a class-32 row', false, 'none');
  }
  ok('the capture\'s function pointers are the two builders\'',
     cap.fns.every(([f]) => f === FN_MESH || f === FN_OBJECT), JSON.stringify(cap.fns));
}

console.log(`class table + dispatch: ${pass} pass, ${fail} differ`);
for (const b of bad) console.log('  ' + b);
process.exit(fail ? 1 : 0);

// ---- helpers used above (animateRecord/objectPhase are exercised through slotCall, not directly)
void animateRecord; void objectPhase;
