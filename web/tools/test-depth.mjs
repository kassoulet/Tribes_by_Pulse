// Check that an object's depth is the scene data the port computes (objtable.js `objectDepth`, 0x15a824) and not a
// captured number: re/depthref.py dumps, per key, the three sub-records' view-space z, the base, the bias, the scale,
// the float32 the original stores at 0x196c88 and the key the fold at 0x15ad0f passes to 0x12e07c.
//
// usage: node web/tools/test-depth.mjs CAPTURE.json

import fs from 'node:fs';
import { objectDepth, objectKey } from '../js/render/objtable.js';

const cap = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
let checked = 0, dexact = 0, kexact = 0, worst = 0;
const misses = [];

for (const r of cap.rows) {
  if (r.key === null || r.recs.some((z) => z.z === null)) continue;
  checked++;
  const z = r.recs.map((x) => x.z);
  const depth = objectDepth(r.base, z, r.bias, r.scale);
  if (Object.is(depth, r.depth)) dexact++;
  else {
    const d = Math.abs(depth - r.depth);
    if (d > worst) worst = d;
    if (misses.length < 4) misses.push([r.vt, depth, r.depth]);
  }
  if ((objectKey(depth) >>> 0) === (r.key >>> 0)) kexact++;
}
console.log(`objectDepth  ${dexact}/${checked} depths bit-exact (float32), ${kexact}/${checked} keys exact`);
console.log(`             worst |depth diff| ${worst}`);
for (const m of misses) console.log(`  vt ${m[0]}: port ${m[1]} vs original ${m[2]}`);
console.log(dexact === checked && kexact === checked && checked > 0 ? 'ALL EXACT' : (checked ? 'DIFFERS' : 'NOTHING CHECKED'));
process.exit(dexact === checked && kexact === checked && checked > 0 ? 0 : 1);
