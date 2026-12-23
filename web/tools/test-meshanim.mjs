// Check web/js/render/meshanim.js against re/classref.py captures of 0x130434.
//
//   node web/tools/test-meshanim.mjs ~/tmp/claude/tribes-agent/m2.json
//
// Each captured row carries the record's state at entry (key array with 28 floats per key, the +0x210 position keys,
// +0x1e8/+0x1f4, the +0x2e8/+0x268/+0x1a8/+0x2a8 matrices, the stamp, the class word and its slot matrix) and, at the
// `end` stage, the state the routine left: the three slerp outputs in its frame (+0x80, +0x90, +0xa0), the two position
// slots and the four matrices.  The port is re-run from the entry state and compared bit for bit.
import fs from 'node:fs';
import { animateRecord } from '../js/render/meshanim.js';

const F32 = new Float32Array(1);
const U32 = new Uint32Array(F32.buffer);
const bits = (v) => { F32[0] = v; return U32[0]; };
const fromBits = (u) => { U32[0] = u >>> 0; return F32[0]; };

let pass = 0, fail = 0, rows = 0;
const bad = [];
const note = (m) => { if (bad.length < 16) bad.push(m); };

function cmpRows(what, want, got, tag) {
  for (let i = 0; i < want.length; i++) {
    if (bits(want[i]) === bits(got[i])) pass++;
    else { fail++; note(`${tag} ${what}[${i}]: want ${want[i]} got ${got[i]}`); }
  }
}

for (const file of process.argv.slice(2)) {
  const cap = JSON.parse(fs.readFileSync(file, 'utf8'));
  const k = cap.consts;
  for (const row of cap.rows) {
    const end = row.stages.find((s) => s.at === 'end');
    const tr = row.stages.find((s) => s.at === 'translation');
    if (!end || !tr) continue;
    const f = row.fields;
    const tag = `${file.split('/').pop()} vt ${row.vt} this ${row.this.toString(16)}`;
    if (!row.keys || row.keys.length < (f['0x204'] | 0) + 1 || !row.arr) continue;
    const basisBuf = Float32Array.from(row.mat0);        // +0x2e8, with the position slot at +0x318 inside it

    const rec = {
      flag4: (row.flag29 & 4) !== 0,
      count: f['0x204'] | 0,
      keys: row.keys.map((x) => Float32Array.from(x.f)),
      index: f['0x248'] | 0,
      span: fromBits(f['0x250']),
      t0: f['0x258'] | 0, t1: f['0x254'] | 0,
      frac: fromBits(f['0x25c']),
      quatA: Float32Array.from(row.quats[0]), quatB: Float32Array.from(row.quats[1]),
      posKeys: Float32Array.from(row.arr), posIndex: f['0x24c'] | 0,
      at1e8: Float32Array.from(row.at1e8), at1f4: Float32Array.from(row.at1f4),
      basis: basisBuf, at268: Float32Array.from(row.at268),
      at1a8: Float32Array.from(row.at1a8), at2a8: Float32Array.from(row.at2a8),
      // +0x318 is basis + 0x30: the position slot and the basis's 4th row are the same four floats
      at318: basisBuf.subarray(12, 16), at2c: new Float32Array(3),
      stamp: fromBits(f['0x264']),
      cls: (f['0x354'] | 0) >> 16,
      // The class entry the branch calls.  The capture holds the slot's matrix pre-call (`row.clsmat`) and, at the
      // `classupd` stage, post-call; the update's own effect is fed in below, so the entry has no function here
      // (`fn: null`, and slotCall then does nothing) and its matrix is the post-update one.  The publish target is a
      // separate entry: the original writes the basis into the slot named by the *other* class word (+0x352, the
      // mesh's own index), which the capture's single slot does not identify, so it starts empty and is not compared.
      clsSlot: row.clsmat ? { fn: null, arg: null,
        matrix: Float32Array.from((row.stages.find((s) => s.at === 'classupd') || {}).clsmat || end.clsmat || row.clsmat) } : null,
      ownSlot: { fn: null, arg: null, matrix: new Float32Array(16) },
      track: { count: f['0x20c'] | 0, recs: [], index: f['0x240'] | 0, flag8: (row.flag29 & 8) !== 0 },
      morph: null,
    };
    rows++;
    // The class entry's own update ([slot+0x49], 0x130434 here) runs inside the branch and also rewrites the record's
    // basis - at the `classupd` stage its 4th row is the record's position - so the port is given that state and the
    // entry itself is left out (`fn: null` above); its matrix is the post-update one.
    const cu = row.stages.find((s) => s.at === 'classupd');
    if (cu) {
      basisBuf.set(Float32Array.from(cu.mat));                    // in place: at318 must stay the same buffer
      if (cu.clsmat && rec.clsSlot) rec.clsSlot.matrix = Float32Array.from(cu.clsmat);
    }
    if (!animateRecord(rec, row.time, k)) { fail++; note(`${tag}: stamp said already done`); continue; }

    // the three slerp outputs sit in the routine's frame at +0x80 (out3), +0x90 (out2), +0xa0 (out1)
    const fr = end.frame;
    cmpRows('out1', fr.slice(0xa0 / 4, 0xa0 / 4 + 4), rec.out1, tag);
    cmpRows('out2', fr.slice(0x90 / 4, 0x90 / 4 + 4), rec.out2, tag);
    cmpRows('out3', fr.slice(0x80 / 4, 0x80 / 4 + 4), rec.out3, tag);
    // no at318 comparison: +0x318 is basis + 0x30, and the capture's `translation` stage sits before the class/at1a8
    // multiplies, so its four floats are the position - the record's row 3 at that moment - while the port's view has
    // already been overwritten by those products.  The position itself is compared through `at2c` (+0x2c) and the row
    // through `basis`, and both are exact.
    cmpRows('at2c', tr.at2c, rec.at2c, tag);
    cmpRows('basis', end.mat, rec.basis, tag);
    cmpRows('at1a8', end.at1a8, rec.at1a8, tag);
    cmpRows('at2a8', end.at2a8, rec.at2a8, tag);
    // no ownSlot comparison: the class entry's update rewrote the record's basis (see above), and the publish is the
    // basis itself copied into the slot named by +0x352 - checked where a real table exists (test-classslot.mjs)
  }
  console.log(`${file.split('/').pop()}: ${cap.rows.length} rows, consts ${JSON.stringify(cap.consts)}`);
}

for (const b of bad) console.log('  ' + b);
console.log(`\n${rows} mesh animations: ${pass} pass, ${fail} differ`);
process.exit(fail ? 1 : 0);
