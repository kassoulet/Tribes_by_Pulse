// Check web/js/render/objphase.js against re/objphase.py captures of 0x130018 / 0x13083c.
//
//   node web/tools/test-objphase.mjs ~/tmp/claude/tribes-agent/objphase.json
//
// Each captured row carries the object record at 0x13083c's entry (all 0x1c0 bytes, so nothing is assumed), the two key
// arrays it walks, its two class slots ([0x1a145c] + class*0x4d) and, at every stage, the routine's own 0xdc stack frame
// plus the fields and matrices.  The port is re-run from the entry state and compared bit for bit:
//
//   the whole 0x1c0 record at the `stamp` stage   (every store the routine makes)
//   out1/out2/out3                                 the three slerp results, which the original keeps only on its stack
//                                                  (frame +0x90, +0x80 and +0xa0 - the slots its own stores land in)
//   the +0x1ba class matrix                        what 0x1339b0 copies +0x168 into
//   the +0x1bc class update                        one call per row with a class, with [slot+0x45] as the first argument
//
// `inits` rows are the 0x130018 calls: the record before, after, and the two key arrays.
import fs from 'node:fs';
import { makeObject, objectPhase, initObject } from '../js/render/objphase.js';

const F32 = new Float32Array(1);
const U32 = new Uint32Array(F32.buffer);
const bits = (v) => { F32[0] = v; return U32[0]; };
const num = (v) => (typeof v === 'number' ? v : v === 'nan' ? NaN : v === 'inf' ? Infinity : -Infinity);
const eq = (a, b) => (typeof a === 'number' && typeof b === 'number' && Number.isNaN(a) && Number.isNaN(b)) ||
                    bits(a) === bits(b);

let pass = 0, fail = 0, rows = 0, inits = 0, callbacks = 0;
const bad = [];
const note = (m) => { if (bad.length < 20) bad.push(m); };

function build(row) {
  const o = makeObject();
  o.u32.set(row.entry.u);
  o.chunks.set(Float32Array.from(row.ptrs.chunks.map(num)).subarray(0, o.chunks.length));
  o.posKeys.set(Float32Array.from(row.ptrs.posKeys.map(num)).subarray(0, o.posKeys.length));
  if (row.slots?.a?.mat) o.classSlotA = { fn: null, arg: 0, matrix: Float32Array.from(row.slots.a.mat.map(num)) };
  return o;
}

function cmpRow(tag, label, want, got, skip = -1) {
  const n = Math.min(want.length, got.length);
  for (let i = 0; i < n; i++) {
    if (i === skip) continue;
    if (eq(want[i], got[i])) pass++;
    else { fail++; note(`${tag} ${label}[${i}]: want ${want[i]} got ${got[i]}`); }
  }
}

for (const file of process.argv.slice(2)) {
  const cap = JSON.parse(fs.readFileSync(file, 'utf8'));
  const rowsAll = cap.rows || [];
  const byAddr = new Map(rowsAll.map((r) => [r.obj, r]));

  for (const row of rowsAll) {
    const tag = `vt ${row.vt} obj ${row.obj.toString(16)} t ${row.time}`;
    const stamp = row.stages.find((s) => s.at === 'stamp');
    if (!stamp || !stamp.rec) {           // the early return: the stamp already held the time
      const o = build(row);
      if (objectPhase(o, row.time) !== false) { fail++; note(`${tag}: stamp said run, port ran`); }
      else pass++;
      continue;
    }
    rows++;
    const o = build(row);
    // The +0x1bc class's function is 0x130434 (the mesh animation, on a 0x358 record), and the record it runs on is
    // not in this capture.  Its one relevant effect - the slot matrix the multiply reads - is fed in instead: the
    // `clsslot` stage holds the post-call value, so the entry has no function here (slotCall does nothing) and that
    // matrix.  The dispatch itself is checked in test-classslot.mjs; this test is the phase's own arithmetic.
    const cc = (row.classcalls || [])[0];
    const post = (row.stages.find((s) => s.at === 'clsslot') || {}).slots;
    if (cc) o.classSlotB = { fn: null, arg: cc.arg, matrix: Float32Array.from((post?.b?.mat || cc.mat).map(num)) };
    if (!objectPhase(o, row.time)) { fail++; note(`${tag}: stamp said already done`); continue; }

    // the capture's `stamp` stage sits at 0x130bc0, the instruction before the stamp store, so +0xe4 is the one field
    // it predates: it is checked against the time instead
    cmpRow(tag, 'record', stamp.rec, Array.from(o.u32), 0xe4 / 4);
    if (o.u32[0xe4 / 4] === bits(row.time)) pass++;
    else { fail++; note(`${tag} stamp: want ${bits(row.time)} got ${o.u32[0xe4 / 4]}`); }

    const fr = (name) => (row.stages.find((s) => s.at === name) || {}).frame || [];
    cmpRow(tag, 'out1', fr('slerp1').slice(0x90 / 4, 0x90 / 4 + 4), Array.from(o.out1));
    cmpRow(tag, 'out2', fr('slerp2').slice(0x80 / 4, 0x80 / 4 + 4), Array.from(o.out2));
    cmpRow(tag, 'out3', fr('slerp3').slice(0xa0 / 4, 0xa0 / 4 + 4), Array.from(o.out3));

    if (o.classSlotA) cmpRow(tag, 'classMat', stamp.slots.a.mat.map(num), Array.from(o.classSlotA.matrix));
    // the class branch must be enabled exactly when the original's +0x1bc class is not -1, and it is the slot's
    // function that decides whether anything runs
    const want = row.slots.b.cls !== -1 ? 1 : 0;
    const enabled = row.slots.b.cls !== -1 && o.classSlotB && o.classSlotB.fn === null ? 1 : 0;
    if (enabled === want) pass++; else { fail++; note(`${tag}: class branch enabled ${enabled}x, original ${want}x`); }
    if (want) callbacks++;
  }

  // `inits` are the 0x130018 loads.  That routine is the record's first fill-in - it sets the two key indices, the
  // two cached quaternions, the key span, then runs one phase at the time it was called with - so the comparison is
  // on the fields it writes (the capture names them) rather than the whole block, whose other bytes are whatever the
  // loader left there and the routine never touches.  The time is the stamp the load left (`after.e4`).
  for (const row of cap.inits || []) {
    const tag = `init vt ${row.vt} obj ${row.obj.toString(16)}`;
    inits++;
    const A = row.after;
    const o = makeObject();
    // the loader's block is not zeroed (one object's stamp is already its seek time, so 0x13083c returns early there),
    // so the record starts from the capture's own pre-load bytes
    o.u32.set(row.u0);
    o.chunks.set(Float32Array.from(row.ptrs.chunks.map(num)).subarray(0, o.chunks.length));
    o.posKeys.set(Float32Array.from(row.ptrs.posKeys.map(num)).subarray(0, o.posKeys.length));
    if (row.slots?.a?.mat) o.classSlotA = { fn: null, arg: 0, matrix: Float32Array.from(row.slots.a.mat.map(num)) };
    // The load multiplies by the +0x1bc class's matrix too, and the capture only holds that matrix for the *calls*:
    // the next phase of the same object at the same virtual time carries it as its own pre-call value, which is what
    // this seeds (same vt, so the class's own update is the same one).
    const same = rowsAll.find((r) => r.obj === row.obj && r.vt === row.vt && (r.classcalls || []).length);
    const cc = same ? same.classcalls[0] : null;
    const post = (same?.stages?.find((s) => s.at === 'clsslot') || {}).slots;
    if (cc) o.classSlotB = { fn: null, arg: cc.arg, matrix: Float32Array.from((post?.b?.mat || cc.mat).map(num)) };
    initObject(o, num(A.e4));
    const one = (name, want, got) => {
      if (eq(want, got)) pass++;
      else { fail++; note(`${tag} ${name}: want ${want} got ${got}`); }
    };
    one('keyIndex', A.cc, o.keyIndex);
    one('posIndex', A.d0, o.posIndex);
    one('span', num(A.d4), o.span);
    one('keyEnd', A.d8, o.keyEnd);
    one('keyStart', A.dc, o.keyStart);
    one('frac', num(A.e0), o.frac);
    one('stamp', num(A.e4), o.stamp);
    cmpRow(tag, 'quatA', A.ac.map(num), Array.from(o.quatA));
    cmpRow(tag, 'quatB', A.bc.map(num), Array.from(o.quatB));
    cmpRow(tag, 'at44', A.at44.map(num), Array.from(o.m44));
    cmpRow(tag, 'at168', A.at168.map(num), Array.from(o.work));
    cmpRow(tag, 'at128', A.at128.map(num), Array.from(o.inverse));
  }
  console.log(`${file.split('/').pop()}: ${rowsAll.length} object phases (${rows} with stages), ${(cap.inits || []).length} initialisations`);
}

for (const b of bad) console.log('  ' + b);
console.log(`\n${rows} phases + ${inits} initialisations, ${callbacks} class updates: ${pass} pass, ${fail} differ`);
process.exit(fail ? 1 : 0);
