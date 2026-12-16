// Check the ported particle update (particles.js: updateParticle, spawnParticles, nextTableFloat, lcgNext) against
// the emulator's record-before/record-after dumps (re/partupd.py).
//
// Each call: rebuild the record from the captured `before` state (fields + vertices), run updateParticle with the
// captured time and RNG index/seed, and compare the world vectors (+0x28..+0x48), lastTime (+0x90), count (+0x88),
// every vertex (7 float32) and the RNG state after with the captured `after` state.  The forced capture patches the
// `ParticlesOn` switch [0x194300] and the emission rate after its first call so that 0x116674 really appends vertices;
// the spawn's `flag` from the capture tells the test which calls enable it.
//
// usage: node web/tools/test-partupd.mjs CAPTURE.json [CAPTURE2.json ...]

import fs from 'node:fs';
import { updateParticle } from '../js/render/particles.js';

const f32 = Math.fround;
const scratch = new DataView(new ArrayBuffer(4));
const bits = (v) => { scratch.setFloat32(0, v, true); return scratch.getUint32(0, true); };

function buildRecord(c) {
  const head = Buffer.from(c.before.head, 'hex');
  const dv = new DataView(head.buffer, head.byteOffset, head.byteLength);
  const fl = (o) => dv.getFloat32(o, true);
  const count = dv.getInt32(0x88, true);
  const vb = Buffer.from(c.before.verts, 'hex');
  const vdv = new DataView(vb.buffer, vb.byteOffset, vb.byteLength);
  const verts = [];
  for (let i = 0; i < count; i++) {
    const o = i * 0x1c;
    verts.push({
      x: vdv.getFloat32(o, true), y: vdv.getFloat32(o + 4, true), z: vdv.getFloat32(o + 8, true),
      vx: vdv.getFloat32(o + 0xc, true), vy: vdv.getFloat32(o + 0x10, true), vz: vdv.getFloat32(o + 0x14, true),
      life: vdv.getFloat32(o + 0x18, true),
    });
  }
  const rec = {
    bias: fl(0), localPos: [fl(4), fl(8), fl(0xc)], localA: [fl(0x10), fl(0x14), fl(0x18)],
    localB: [fl(0x1c), fl(0x20), fl(0x24)],
    pos: [fl(0x28), fl(0x2c), fl(0x30)], dirA: [fl(0x34), fl(0x38), fl(0x3c)],
    dirB: [fl(0x40), fl(0x44), fl(0x48)],
    transform: null, anchor: null,
    rateBase: fl(0x54), rateRandom: fl(0x58), lifeBase: fl(0x5c), lifeRandom: fl(0x60),
    velBase: [fl(0x64), fl(0x68), fl(0x6c)], velRandom: [fl(0x70), fl(0x74), fl(0x78)],
    accel: [fl(0x7c), fl(0x80), fl(0x84)],
    count, verts, lastTime: fl(0x90),
  };
  if (c.ptr4c) {
    const pb = Buffer.from(c.ptr4c, 'hex');
    const m = new Float32Array(16);
    for (let i = 0; i < 16; i++) m[i] = pb.readFloatLE(0x2e8 + 4 * i);
    rec.transform = { matrix: m };
  }
  if (c.ptr50) {
    const pb = Buffer.from(c.ptr50, 'hex');
    rec.anchor = { pos: [pb.readFloatLE(0x14), pb.readFloatLE(0x18), pb.readFloatLE(0x1c)] };
  }
  return rec;
}

let bad = 0, checked = 0, vertsChecked = 0, spawnVertices = 0;
for (const path of process.argv.slice(2)) {
  const cap = JSON.parse(fs.readFileSync(path, 'utf8'));
  const spawns = cap.spawns || [];
  for (let ci = 0; ci < cap.calls.length; ci++) {
    const c = cap.calls[ci];
    const rec = buildRecord(c);
    const rng = { index: c.rng >>> 0, seed: c.seed >>> 0 };
    const enabled = spawns[ci] ? spawns[ci].flag !== 0 : false;
    updateParticle(rec, c.time, rng, { particlesOn: enabled });
    checked++;

    const ah = Buffer.from(c.after.head, 'hex');
    const adv = new DataView(ah.buffer, ah.byteOffset, ah.byteLength);
    const fail = (msg) => { bad++; if (bad <= 20) console.log(`  ${path} call ${ci} (vt ${c.vt}): ${msg}`); };

    for (const [name, off] of [['pos', 0x28], ['dirA', 0x34], ['dirB', 0x40]]) {
      const vals = rec[name];
      for (let k = 0; k < 3; k++) if (bits(vals[k]) !== adv.getUint32(off + 4 * k, true)) {
        fail(`${name}[${k}] port ${vals[k]} ref ${adv.getFloat32(off + 4 * k, true)}`);
      }
    }
    if (bits(rec.lastTime) !== adv.getUint32(0x90, true)) fail(`lastTime port ${rec.lastTime} ref ${adv.getFloat32(0x90, true)}`);
    const refCount = adv.getInt32(0x88, true);
    if (rec.count !== refCount) fail(`count port ${rec.count} ref ${refCount}`);
    if (rng.index !== c.rng_after) fail(`rng index port ${rng.index} ref ${c.rng_after}`);
    if ((rng.seed >>> 0) !== (c.seed_after >>> 0)) fail(`rng seed port ${rng.seed >>> 0} ref ${c.seed_after}`);

    const av = Buffer.from(c.after.verts, 'hex');
    const avd = new DataView(av.buffer, av.byteOffset, av.byteLength);
    const keys = ['x', 'y', 'z', 'vx', 'vy', 'vz', 'life'];
    for (let i = 0; i < refCount; i++) {
      const p = rec.verts[i], o = i * 0x1c;
      if (!p) { fail(`vertex ${i} missing`); break; }
      for (let k = 0; k < 7; k++) {
        vertsChecked++;
        const rv = avd.getFloat32(o + 4 * k, true);
        if (bits(p[keys[k]]) !== avd.getUint32(o + 4 * k, true)) {
          fail(`v${i}.${keys[k]} port ${p[keys[k]]} ref ${rv}`);
          break;
        }
      }
    }
    if (enabled && spawns[ci] && c.spawn) spawnVertices += Math.max(0, refCount - c.before.count);
  }
  console.log(`${path}: ${cap.calls.length} calls, ${spawns.length} spawn calls logged`);
}
console.log(`calls checked: ${checked}, vertex floats checked: ${vertsChecked}, spawned vertices: ${spawnVertices}, differing: ${bad}`);
console.log(bad === 0 && checked > 0 ? 'ALL EXACT' : 'DIFFERS');
process.exit(bad === 0 && checked > 0 ? 0 : 1);
