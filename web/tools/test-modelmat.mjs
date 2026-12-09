// tribesfi -- modelmat.js against the forced-class capture of the object phase's model block.
//
// No scene object in the production has a class: re/modelref.py counted 732 phases over vt 15..40 and every one had
// [obj+0xf0] >> 16 == -1, so the block 0x131157..0x131224 never runs.  `re/modelref.py SECS OUT FROM_VT MAX CLASS`
// rewrites that class word at 0x131137 (the dword's low half is left alone) and the block then runs on the frame's own
// objects: the class's update [slot+0x49] (0x130434 for every one of the 11 slots) and the 3x4 at [slot+0x45]+0x2e8.
// The dump holds the position before the block, the one the block stored (+0x14..+0x1c), and the matrix after the
// update, so the transform can be checked on its own.
//
// usage: node web/tools/test-modelmat.mjs CAPTURE.json

import fs from 'node:fs';
import { modelTransform } from '../js/render/modelmat.js';

const cap = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
const rows = cap.rows.filter((r) => r.mat1 && r.pos1 && r.a0_1);
const f32 = Math.fround;
const buf = new DataView(new ArrayBuffer(4));
const ulpOf = (v) => {
  buf.setFloat32(0, v, true);
  const b = buf.getUint32(0, true);
  buf.setUint32(0, (b + 1) >>> 0, true);
  return Math.abs(buf.getFloat32(0, true) - v) || 5.9e-39;
};
const bits = (v) => { buf.setFloat32(0, v, true); return buf.getUint32(0, true); };

let exact = 0, worst = 0, noMatrix = 0;
const vfuncs = new Map();
for (const r of rows) {
  vfuncs.set(r.vfunc, (vfuncs.get(r.vfunc) || 0) + 1);
  if (!cap.table || !cap.table.length) noMatrix++;
  const got = modelTransform(r.a0_1, r.mat1);
  let ok = true;
  for (let k = 0; k < 3; k++) {
    const want = f32(r.pos1[k]);
    if (got[k] !== want) {
      ok = false;
      const u = Math.abs(got[k] - want) / ulpOf(want);
      if (u > worst) worst = u;
    }
  }
  if (ok) exact++;
}

console.log(`forced class ${cap.forced}: ${rows.length} phases reached the block, ${exact} positions bit-exact in ` +
            `float32${worst ? `, worst ${worst.toFixed(2)} f32 ULP` : ''}`);
console.log(`  class update targets: ${[...vfuncs].map(([a, n]) => `0x${(a >>> 0).toString(16)} x${n}`).join(', ') || 'none'}`);
const ok = rows.length > 0 && exact === rows.length;
console.log(ok ? 'ALL EXACT' : (rows.length ? 'DIFFERS' : 'NOTHING CHECKED'));
process.exit(ok ? 0 : 1);
