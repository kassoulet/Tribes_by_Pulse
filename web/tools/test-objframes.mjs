// node web/tools/test-objframes.mjs CAPTURE.json : the object phase against the demo's own golden frames.
//
// re/objphase.py `FLIPS=1` dumps, at every flip (the frame the demo draws), the object and mesh counts, both record
// arrays' bases, the class table [0x1a145c] (index/kind/fn/arg/matrix of every slot), every 0x358 mesh record's two
// class words and basis, and every 0x1c0 object record.
//
// What can be checked from that memory is the part of the phase that is a closed relation on the frame's own bytes:
//
//   0x12db8f/0x12dbda  the class table the builder installs: slot i (mesh) is kind 0 / fn 0x130434 / arg = mesh i,
//                      slot meshes+i is kind 3 / fn 0x13083c / arg = object i
//   0x13080e           each mesh's basis is published into the slot its own word names (sar16 of +0x352)
//   0x130ba7           each object's +0x168 is published into its class slot (sar16 of +0x1ba = meshCount + index)
//   0x130b7d           +0xe8 = +0x44 * +0x168          (matrix.js mul4) - only closed for an object whose scale
//                      (+0x90..+0x98) is the identity, because 0x130b8a scales +0x168 *after* the product and the frame's
//                      memory keeps the scaled one
//   0x130bb4           +0x128 = inverse(+0xe8)         (exp.js matrixInverse)
//   +0xe4              the per-object stamp, reported: it is what says whether 0x13083c ran at this frame's time
//
// It does *not* re-derive the pose from the scene file: the fill's quaternion chaining pass (0x12d967.., 0x12f2f0)
// writes the two quaternion copies the phase's second slerp reads, and that pass is not ported yet - so rebuilding a
// scene from the archive gives zeros there and its poses cannot be compared with these frames.  Said plainly rather
// than compared against the load state only.
import fs from 'node:fs';
import { buildClassTable, FN_MESH, FN_OBJECT } from '../js/render/classslot.js';
import { mul4 } from '../js/render/matrix.js';
import { matrixInverse } from '../js/data/exp.js';

const file = process.argv[2];
if (!file) throw new Error('usage: node web/tools/test-objframes.mjs CAPTURE.json');
const cap = JSON.parse(fs.readFileSync(file, 'utf8'));
const flips = cap.flips || [];
if (!flips.length) throw new Error('capture has no flips - re-run re/objphase.py with FLIPS=1');

const F32 = new Float32Array(1);
const U32 = new Uint32Array(F32.buffer);
const bits = (v) => { F32[0] = v; return U32[0]; };
const f32of = (u) => { U32[0] = u >>> 0; return F32[0]; };
const eqBits = (a, b) => bits(a) === bits(b);

let pass = 0, fail = 0, flipsChecked = 0, objs = 0, meshes = 0, published = 0, composed = 0, inverted = 0;
const bad = [];
const note = (m) => { if (bad.length < 20) bad.push(m); };
const ok = (name, cond, detail) => { if (cond) pass++; else { fail++; note(`${name}${detail !== undefined ? ': ' + detail : ''}`); } };

/** A Float32Array view of 16 words of an object record (the probe dumps u32). */
const matOf = (rec, off) => Float32Array.from(rec.slice(off >> 2, (off >> 2) + 16).map(f32of));

const stampStats = new Map();     // how many flips each stamp value appears in

for (const f of flips) {
  const tag = `vt ${f.vt} flip ${f.flip}`;
  const [nm, no] = f.counts;

  // ---- 0x12db5f: the builder's two runs, against the table the demo is using
  const stubMeshes = Array.from({ length: nm }, () => null);
  const stubObjects = Array.from({ length: no }, () => null);
  const ours = buildClassTable(stubMeshes, stubObjects);
  ok(`${tag}: the table holds meshCount + objectCount slots`, ours.length === f.slots.length,
     `${ours.length} vs ${f.slots.length}`);
  if (ours.length !== f.slots.length) continue;
  let tabBad = 0;
  for (let i = 0; i < nm; i++) {
    const s = f.slots[i];
    if (s.index !== i || s.kind !== 0 || s.fn !== FN_MESH || s.arg !== (f.mb + i * 0x358) >>> 0) tabBad++;
  }
  for (let i = 0; i < no; i++) {
    const s = f.slots[nm + i];
    if (s.index !== i || s.kind !== 3 || s.fn !== FN_OBJECT || s.arg !== (f.ob + i * 0x1c0) >>> 0) tabBad++;
  }
  ok(`${tag}: every slot is the builder's`, tabBad === 0, `${tabBad} differ`);

  // ---- the two publish stores
  let pubBad = 0;
  for (let i = 0; i < f.mcls.length; i++) {
    const own = f.mcls[i][1] >> 16;
    if (own < 0 || own >= f.slots.length) { pubBad++; continue; }
    const want = f.mmat[i];
    if (!f.slots[own].mat.every((v, k) => eqBits(v, want[k]))) pubBad++;
  }
  published += f.mcls.length;
  ok(`${tag}: every mesh basis is in its own slot (0x13080e)`, pubBad === 0, `${pubBad} differ`);

  let objPubBad = 0;
  for (let i = 0; i < f.objs.length; i++) {
    const cls = f.objs[i].rec[0x1bc / 4] & 0xffff;      // the low word: 0x130b8f
    const slot = cls < f.slots.length ? f.slots[cls] : null;
    if (!slot) { objPubBad++; continue; }
    const want = f.objs[i].rec.slice(0x168 / 4, 0x168 / 4 + 16).map(f32of);
    if (!slot.mat.every((v, k) => eqBits(v, want[k]))) objPubBad++;
  }
  objs += f.objs.length;
  meshes += f.mcls.length;
  ok(`${tag}: every object pose is in its class slot (0x130ba7)`, objPubBad === 0, `${objPubBad} differ`);

  // ---- the phase's last two arithmetic steps, on the frame's own matrices
  let e8Bad = 0, invBad = 0, unit = 0;
  for (const o of f.objs) {
    const at44 = matOf(o.rec, 0x44);
    const at168 = matOf(o.rec, 0x168);
    const wantE8 = matOf(o.rec, 0xe8);
    const scale = [0x90, 0x94, 0x98].map((off) => o.rec[off / 4]);
    if (scale.every((u) => u === 0x3f800000)) {          // 1.0, i.e. +0x168 was not rescaled after the product
      unit++;
      const gotE8 = new Float32Array(16);
      mul4(at44, 0, at168, 0, gotE8, 0);
      if (!gotE8.every((v, k) => eqBits(v, wantE8[k]))) e8Bad++;
    }
    const want128 = matOf(o.rec, 0x128);
    const got128 = matrixInverse(wantE8);
    if (!want128.every((v, k) => eqBits(v, got128[k]))) invBad++;
  }
  composed += unit;
  inverted += f.objs.length;
  ok(`${tag}: +0xe8 = +0x44 * +0x168 (unit-scale objects)`, e8Bad === 0, `${e8Bad} of ${unit} differ`);
  ok(`${tag}: +0x128 = inverse(+0xe8)`, invBad === 0, `${invBad} differ`);

  // ---- the stamps: the frame's time per object (reported, not asserted against a value the port would have to guess)
  for (const o of f.objs) {
    const t = f32of(o.rec[0xe4 / 4]);
    const key = String(t);
    stampStats.set(key, (stampStats.get(key) || 0) + 1);
  }
  flipsChecked++;
}

const stamps = [...stampStats].sort((a, b) => b[1] - a[1]).slice(0, 6);
console.log(`${file.split('/').pop()}: ${flips.length} flips (${flips[0].vt}..${flips[flips.length - 1].vt} s), ` +
            `${meshes} mesh records, ${objs} object records`);
console.log(`  class table ${flipsChecked} flips, published meshes ${published}, object poses ${objs}, ` +
            `+0xe8 ${composed}, inverse ${inverted}`);
console.log(`  object stamps (value x objects): ${stamps.map(([t, n]) => `${t} x${n}`).join(', ')}`);
console.log(`\n${pass} pass, ${fail} differ`);
for (const b of bad) console.log('  ' + b);
process.exit(fail ? 1 : 0);
