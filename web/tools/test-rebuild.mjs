// node web/tools/test-rebuild.mjs CAPTURE.json : a scene *rebuilt from the archive* against the demo's golden frames.
//
// The other tests take the demo's own records from a capture.  This one takes only the archive: SCENE1.EXP is parsed,
// filled (data/scenefill.js, now including the quaternion chaining pass), wired to the class table and loaded
// (render/scenebuild.js), and then the object phase 0x13083c is run at each flip's own time, in flip order, on that
// rebuilt scene.  The golden frames (re/objphase.py FLIPS=1) supply the expected +0x168 of every object, so a
// difference is the port's, not the capture's.
//
// What it does not rebuild: the frame clock (each flip's time comes from the capture's stamp, +0xe4) and the class
// table's contents beyond what scenebuild wires.  A pose is a pure function of the time given the key index path, so
// running the flips in order exercises the same seek path the demo did.
//
// usage: node web/tools/test-rebuild.mjs CAPTURE.json
import fs from 'node:fs';
import { Tp7 } from '../js/data/tp7.js';
import { parseUexp } from '../js/data/exp.js';
import { fillScene } from '../js/data/scenefill.js';
import { buildScene } from '../js/render/scenebuild.js';
import { objectPhase } from '../js/render/objphase.js';

const ROOT = new URL('../../', import.meta.url).pathname;
const cap = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
const flips = cap.flips || [];
if (!flips.length) throw new Error('capture has no flips');

const tp7 = new Tp7(new Uint8Array(fs.readFileSync(ROOT + 'TRIBES.TP7')));
const [nm, no] = flips[0].counts;
let parsed = null;
for (const e of tp7.entries.values()) {
  if (!/\.EXP$/i.test(e.name)) continue;
  try {
    const p = parseUexp(tp7.open(e.name));
    if (p.counts.meshes === nm && p.counts.objects === no) { parsed = p; break; }
  } catch { /* not a scene */ }
}
if (!parsed) throw new Error(`no .EXP with ${nm} meshes / ${no} objects`);

const fill = fillScene(parsed);
const scene = buildScene(fill, cap.consts || {}, 0);

const F32 = new Float32Array(1);
const U32 = new Uint32Array(F32.buffer);
const bits = (v) => { F32[0] = v; return U32[0]; };
const f32of = (u) => { U32[0] = u >>> 0; return F32[0]; };

// +0x168 is the matrix the phase leaves (the class update, the composition with +0x44 and the scale pass all write it);
// +0xe8 is only closed against it for a unit-scale object, so the comparison is the frame's own working matrix.
const ulps = (a, b) => {
  U32[0] = bits(a); const ia = U32[0];
  U32[0] = bits(b); const ib = U32[0];
  const ma = (ia >>> 31) ? (~ia >>> 0) : ia;
  const mb = (ib >>> 31) ? (~ib >>> 0) : ib;
  return Math.abs(ma - mb);
};

let pass = 0, differ = 0, poses = 0;
const hist = new Map();
const bad = [];
for (const f of flips) {
  const time = f32of(f.objs[0].rec[0xe4 / 4]);
  if (time === 0) continue;                       // the phase has not run at this frame
  for (let i = 0; i < scene.objects.length; i++) {
    const o = scene.objects[i];
    objectPhase(o, time);
    const want = f.objs[i].rec.slice(0x168 / 4, 0x168 / 4 + 16).map(f32of);
    poses++;
    for (let k = 0; k < 16; k++) {
      if (bits(o.work[k]) === bits(want[k])) pass++;
      else {
        differ++;
        const u = ulps(o.work[k], want[k]);
        hist.set(u, (hist.get(u) || 0) + 1);
        if (bad.length < 12) bad.push(`vt ${f.vt} object ${i} +0x168[${k}]: want ${want[k]} got ${o.work[k]} (${u} ULP)`);
      }
    }
  }
}

console.log(`${process.argv[2].split('/').pop()}: ${flips.length} flips, ${poses} object poses from the archive`);
console.log(`\n${pass} pass, ${differ} differ`);
const buckets = [...hist].sort((a, b) => a[0] - b[0]);
if (buckets.length) console.log('ULP of the differences: ' + buckets.map(([u, n]) => `${u}:${n}`).join(' '));
for (const b of bad) console.log('  ' + b);
process.exit(differ ? 1 : 0);
