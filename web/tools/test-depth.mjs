// Check that an object's depth is built from the scene geometry the port has, not from a captured number:
// re/depthref.py dumps, per insertion, the three sub-records' world xyz, their own +0x28 / +0x3c / +0x40 as the original
// left them, the view matrix 0x1c61b0, the base/bias/scale and the depth and key the original produced.
//
// Two checks:
//   1. projectVertex (project.js, 0x15a8ac..0x15a9f1) on the dumped world xyz reproduces each sub-record's +0x28 and
//      flags - the input objectDepth needs, rebuilt rather than read.
//   2. objectDepth (objtable.js, 0x15a824's accumulator) on those w values reproduces the depth and the key.
//
// usage: node web/tools/test-depth.mjs CAPTURE.json

import fs from 'node:fs';
import { objectDepth, objectKey } from '../js/render/objtable.js';
import { projectVertex, V, VERTEX_FLOATS, VIEW_320x200 } from '../js/render/project.js';

const cap = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
const f32 = Math.fround;
let checked = 0, dexact = 0, kexact = 0, worst = 0, wTot = 0, wExact = 0, fTot = 0, fExact = 0;
let visible = 0;
const misses = [], wMisses = [], fMisses = [];

for (const r of cap.rows) {
  if (r.key === null || r.recs.some((x) => x.z === null || x.xyz === null)) continue;
  checked++;

  // 1. rebuild each sub-record's +0x28 (and flags) from its world xyz through the view matrix
  const mb = Buffer.from(r.mat, 'hex');
  const mat = new Float32Array(16);
  for (let i = 0; i < 16; i++) mat[i] = mb.readFloatLE(4 * i);
  const ws = [], flags = [];
  for (const rec of r.recs) {
    const tmp = new Float32Array(VERTEX_FLOATS);
    tmp[V.x] = rec.xyz[0]; tmp[V.y] = rec.xyz[1]; tmp[V.z] = rec.xyz[2];
    projectVertex(tmp, 0, mat, VIEW_320x200, 0x7fffffff);
    ws.push(tmp[V.w]);
    const fi = new Int32Array(tmp.buffer)[V.flags] >>> 0;
    flags.push(fi);
    wTot++;
    if (bits(tmp[V.w]) === bits(rec.z)) wExact++;
    else if (wMisses.length < 4) wMisses.push([r.vt, rec.rec, tmp[V.w], rec.z]);
    fTot++;
    if (fi === (rec.flags >>> 0)) fExact++;
    else if (fMisses.length < 4) fMisses.push([r.vt, rec.rec, flags[flags.length - 1], rec.flags]);
  }
  // the original only reaches the depth store when the three flag words AND to zero (0x15aa9c)
  if (flags.reduce((a, b) => a & b, -1) === 0) visible++;

  // 2. the depth from those w values
  const depth = objectDepth(r.base, ws, r.bias, r.scale);
  if (Object.is(depth, r.depth)) dexact++;
  else {
    const d = Math.abs(depth - r.depth);
    if (d > worst) worst = d;
    if (misses.length < 4) misses.push([r.vt, depth, r.depth]);
  }
  if ((objectKey(depth) >>> 0) === (r.key >>> 0)) kexact++;
}

function bits(v) {
  const b = new DataView(new ArrayBuffer(4));
  b.setFloat32(0, v, true);
  return b.getUint32(0, true);
}

console.log(`view w  ${wExact}/${wTot} sub-record +0x28 rebuilt bit-exact from world xyz and the matrix`);
console.log(`flags   ${fExact}/${fTot} +0x3c reproduced`);
console.log(`objectDepth  ${dexact}/${checked} depths bit-exact (float32), ${kexact}/${checked} keys exact`);
console.log(`             ${visible}/${checked} objects have their three flag words ANDing to 0, the original's insert test`);
console.log(`             worst |depth diff| ${worst}`);
for (const m of wMisses) console.log(`  w vt ${m[0]} rec ${m[1].toString(16)}: port ${m[2]} vs original ${m[3]}`);
for (const m of fMisses) console.log(`  flags vt ${m[0]} rec ${m[1].toString(16)}: port 0x${m[2].toString(16)} vs original 0x${m[3].toString(16)}`);
for (const m of misses) console.log(`  depth vt ${m[0]}: port ${m[1]} vs original ${m[2]}`);
const ok = wExact === wTot && fExact === fTot && dexact === checked && kexact === checked && checked > 0;
console.log(ok ? 'ALL EXACT' : (checked ? 'DIFFERS' : 'NOTHING CHECKED'));
process.exit(ok ? 0 : 1);
