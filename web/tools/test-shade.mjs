// Checks web/js/render/objshade.js against re/tailsref.py's dump of 0x15a824's per-kind tails, through the port's own
// `objectShade` (plane test first, then the material's tail):
//
//   plane test 0x15a83a: [ctx+0x6b] bit 0 clear and ((v - cam) . normal) not negative -> the object leaves at 0x15ad19,
//               so every record field and +0x8 is exactly what it was
//   kind 1      0x15ab54: +0x8 is the light sum from [ctx+0xa1], [ctx+0x99] and the chain at [0x1a1460]
//   kind 3      no tail: every record field and +0x8 untouched
//   kind 4      0x15aad4: +0x2c / +0x30 / +0x48 from the record normal, the view matrix, [0x196c78] and [0x196c7c]
//   kind 2      0x15abca: +0x44 / +0x48 from the point lights (ported from the listing)
//
// usage: node web/tools/test-shade.mjs CAPTURE.json

import fs from 'node:fs';
import { objectShade } from '../js/render/objshade.js';

const cap = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
const f32 = Math.fround;
const bits = (v) => { const b = new DataView(new ArrayBuffer(4)); b.setFloat32(0, v, true); return b.getUint32(0, true); };
const asF = (u) => { const b = new DataView(new ArrayBuffer(4)); b.setUint32(0, u >>> 0, true); return b.getFloat32(0, true); };
const matOf = (hex) => { const b = Buffer.from(hex, 'hex'); const m = new Float32Array(16); for (let i = 0; i < 16; i++) m[i] = b.readFloatLE(4 * i); return m; };

const totals = {};
let differing = 0;
const misses = [];

let skipped = 0;
for (const r of cap.rows) {
  if (!r.cam) { skipped++; continue; }        // a dump from before the camera was recorded
  const t = totals[r.kind] || (totals[r.kind] = { n: 0, early: 0, exact: 0 });
  t.n++;
  const k = r.consts;
  const obj = {
    b6b: r.b6b, kind: r.kind, camera: r.cam, normal: r.normal, lights: r.lights, stamp: r.frame,
    matrix: matOf(r.mat), at8: r.at8,
    ctx: { ca1: r.ca1, c99: r.c99, c9d: r.c9d, ca5: r.ca5, normalScale: asF(k['196c78']), normalBias: asF(k['196c7c']) },
    // the four record pointers can repeat, and the stamp at +0x48 is what makes the second visit a no-op, so the test
    // shares one state object per pointer - the same identity the original works with
    records: (() => {
      const byPtr = new Map();
      return r.recs.filter((x) => x.off >= 0x30).map((x) => {
        let st = byPtr.get(x.ptr);
        if (!st) { st = { off: x.off, ptr: x.ptr, xyz: x.xyz, normal: x.nrm, at2c: x.at2c, at30: x.at30,
                          at44: x.at44, stamp48: x.at48 }; byPtr.set(x.ptr, st); }
        return st;
      });
    })(),
  };
  const early = objectShade(obj);
  if (early) t.early++;
  // compare against what the original left
  const out = r.out;
  let ok = bits(obj.at8) === bits(out.at8);
  for (let i = 0; i < r.recs.length; i++) {
    const o = out.recs[i];
    if (o.off < 0x30) continue;                       // the loop's dead [obj+0x2c] load: never a record
    const x = obj.records.find((y) => y.off === o.off);
    if (bits(x.at2c) !== bits(o.at2c) || bits(x.at30) !== bits(o.at30) || bits(x.at44) !== bits(o.at44) ||
        (x.stamp48 >>> 0) !== (o.at48 >>> 0)) ok = false;
  }
  if (ok) t.exact++;
  else {
    differing++;
    if (misses.length < 8) misses.push([r.vt, r.obj, r.kind, early, obj.at8, out.at8]);
  }
}

if (skipped) console.log(`(${skipped} rows skipped: dump has no camera)`);
console.log('kind  objects  early-exit  exact');
for (const kind of Object.keys(totals)) {
  const t = totals[kind];
  console.log(`${String(kind).padStart(4)}  ${String(t.n).padStart(7)}  ${String(t.early).padStart(10)}  ${t.exact}/${t.n}`);
}
for (const m of misses) console.log(`  vt ${m[0]} obj ${m[1].toString(16)} kind ${m[2]} early ${m[3]}: +8 port ${m[4]} vs original ${m[5]}`);
console.log(differing ? `DIFFERS (${differing})` : 'ALL EXACT');
process.exit(differing ? 1 : 0);
