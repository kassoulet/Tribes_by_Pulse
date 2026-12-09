// Check the ported light-record fill (web/js/data/exp.js, lightStores / lightRecords) against the original's own data.
//
// Two captures feed it, and the test takes either or both:
//   re/keyrec.py   logs every store into the 0xf4-byte array from its allocation (0x12b900) to the first walk, with
//                  (time, pc, offset, size, value)           -> `writes`
//   re/lightref.py dumps the whole array and every key array right after the fill's last store (0x12d4e3), and the
//                  records again as the walk 0x132606 reads them   -> `fills`, `walks`
//
// The port builds the same array from the scene's EXP file and replays the fill's stores in the original's order, so
// the store lists must agree store for store.  Heap addresses (the key array at +0x60, the chain pointer at +0x30) are
// compared structurally: a fresh 8-byte-aligned block of (n+3)*0x34 bytes, and the array's own next record.
//
// usage: node web/tools/test-keyrec.mjs CAPTURE.json [SCENE.EXP]     (SCENE.EXP defaults to SCENE1.EXP)

import fs from 'node:fs';
import { Tp7 } from '../js/data/tp7.js';
import { parseUexp, lightStores, LIGHT, LIGHT_KEY, KEY_OFFSETS } from '../js/data/exp.js';

const ROOT = new URL('../../', import.meta.url).pathname;
const cap = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
const name = process.argv[3] || 'SCENE1.EXP';
const tp7 = new Tp7(new Uint8Array(fs.readFileSync(ROOT + 'TRIBES.TP7')));
const u = parseUexp(tp7.open(name));

let bad = 0;
const fail = (msg) => { bad++; console.log('  ' + msg); };

console.log(`${process.argv[2]}: array ${cap.arr.toString(16)}, ${cap.count} records, vt ${cap.vt.toFixed(2)}, ` +
            `${cap.writes ? cap.writes.length + ' stores' : 'no store log'}`);
console.log(`${name}: ${u.lights.length} light lists, keys ${u.keys.map((k) => k.keys.length).join(',')}`);

// ---- 1. the stores, in the fill's order -----------------------------------------------------------------------------
const stores = lightStores(u.lights);
const want = cap.writes || [];
let checked = 0, allocs = [];
if (want.length) {
  if (u.lights.length !== cap.count) fail(`record count: port ${u.lights.length} != original ${cap.count}`);
  if (stores.length !== want.length) fail(`store count: port ${stores.length} != original ${want.length}`);
  for (let i = 0; i < Math.min(stores.length, want.length); i++) {
    const s = stores[i], [vt, pc, off, size, val] = want[i];
    checked++;
    if (s.at !== off || s.size !== size)
      { fail(`store ${i}: port +${s.at.toString(16)}/${s.size} != original +${off.toString(16)}/${size} (pc ${pc.toString(16)})`); continue; }
    if (typeof s.value === 'number') {
      if (s.value !== val) fail(`store ${i} (+${off.toString(16)}, pc ${pc.toString(16)}): port ${s.value} != original ${val}`);
    } else if (s.value.alloc !== undefined) {
      // a fresh block of the requested size: the port cannot know the address, so check the block itself
      const tag = `store ${i} (+${off.toString(16)}, pc ${pc.toString(16)})`;
      if ((val & 7) !== 0) fail(`${tag}: key array ${val.toString(16)} is not 8-byte aligned`);
      if (allocs.includes(val)) fail(`${tag}: key array ${val.toString(16)} reuses the previous block`);
      allocs.push(val);
      console.log(`  +${off.toString(16)}: ${s.value.alloc} bytes at ${val.toString(16)}`);
    } else {
      const idx = s.value.record, expect = idx < 0 ? 0 : cap.arr + idx * LIGHT;
      if (val !== expect)
        fail(`store ${i} (+${off.toString(16)}, pc ${pc.toString(16)}): chain ${val.toString(16)} != ${expect.toString(16)} (record ${idx})`);
    }
  }
  console.log(`  stores: ${checked}/${want.length} in order`);
}

// ---- 2. the finished array and key arrays, byte for byte -------------------------------------------------------------
// Only the two pointer fields are left out: +0x60 (the key array) and +0x30 (the chain), whose values are addresses.
const fb = new DataView(new ArrayBuffer(4));
function recBytes(r) {
  const b = new Uint8Array(LIGHT), dv = new DataView(b.buffer);
  b.set(r.nameBytes.subarray(0, 16), 0x04);
  dv.setFloat32(0x2c, r.value, true);
  dv.setFloat32(0x34, r.energy, true);
  r.colour.forEach((v, i) => dv.setFloat32(0x38 + 4 * i, v, true));
  dv.setUint32(0x58, r.keyCount, true);
  dv.setUint16(0xf2, r.word, true);
  return b;
}
function keyBytes(k) {
  const b = new Uint8Array(LIGHT_KEY), dv = new DataView(b.buffer);
  for (let i = 0; i < 6; i++) dv.setFloat32(KEY_OFFSETS[i], k[i], true);
  dv.setUint32(KEY_OFFSETS[6], k[6] >>> 0, true);
  return b;
}
// The bytes the fill owns.  At the fill's own end the rest of the record was still zero and is compared too; by the time
// the walk runs the animation has written the light's position (+0x14..+0x1c, the key at time 0), the chain pointer
// (+0x30, relinked every frame), +0x54 / +0x5c and a pair of per-key pointers every 0x14 bytes from +0x68 - so a walk
// dump is only compared on the fill's own fields (`walkMode`).
const FILL_OWNED = [[0x04, 0x14], [0x2c, 0x44], [0x58, 0x64], [0xf2, 0xf4]];
const owns = (i) => FILL_OWNED.some(([a, b]) => i >= a && i < b);
// Two of those fields change between the fill and the walk as well: +0x30 (the chain - at the fill record 0 points at
// record 1 and record 1 at 0, by the walk record 1 points at record 0 and record 0 at 0, so something between them
// reverses the list; who does it is not identified) and +0x5c (0 at the fill, 1 by the walk).
const FILL_STABLE = [[0x04, 0x14], [0x2c, 0x30], [0x34, 0x44], [0x58, 0x5c], [0xf2, 0xf4]];
const stable = (i) => FILL_STABLE.some(([a, b]) => i >= a && i < b);

function compareArray(label, recs, when, walkMode = false) {
  if (recs.length !== u.lights.length) { fail(`${label} at vt ${when}: ${recs.length} records != port's ${u.lights.length}`); return; }
  let bytes = 0, diff = 0;
  for (let k = 0; k < recs.length; k++) {
    const w = Uint8Array.from(Buffer.from(recs[k].hex, 'hex')), g = recBytes(u.lights[k]);
    for (let i = 0; i < LIGHT; i++) {
      if (i >= 0x30 && i < 0x34) continue;                 // the chain pointer
      if (i >= 0x60 && i < 0x64) continue;                 // the key array pointer
      if (walkMode && !stable(i)) continue;                // the animation's fields, and the chain / +0x5c
      bytes++; if (g[i] !== w[i]) diff++;
    }
    if (!recs[k].keys) { fail(`${label} at vt ${when}: record ${k}'s key array was not dumped`); continue; }
    const wk = Uint8Array.from(Buffer.from(recs[k].keys, 'hex'));
    const gk = new Uint8Array((u.lights[k].keyCount + 3) * LIGHT_KEY);
    u.lights[k].keys.forEach((key, i) => gk.set(keyBytes(key), i * LIGHT_KEY));
    if (wk.length !== gk.length) { fail(`${label} at vt ${when}: record ${k} key array ${gk.length} bytes != ${wk.length}`); continue; }
    for (let i = 0; i < wk.length; i++) { bytes++; if (wk[i] !== gk[i]) diff++; }
  }
  if (diff) fail(`${label} at vt ${when}: ${diff} of ${bytes} bytes differ`);
  else console.log(`  ${label} at vt ${when}: ${recs.length} records and their key arrays, ${bytes}/${bytes} bytes exact`);
}
for (const f of cap.fills || []) compareArray('fill', f.records, f.vt);
for (const w of cap.walks || []) compareArray('walk', w.records, w.vt, true);

// ---- 3. the chain, as the walk's head sees it ------------------------------------------------------------------------
const shows = (cap.fills || []).length + (cap.walks || []).length;
if (!want.length) console.log('  stores: no store log in this capture');
else if (!shows) console.log('  records: not dumped (neither the fill dump nor the walk was reached)');

console.log(`stores checked: ${checked}/${want.length}  differing: ${bad}`);
const ok = bad === 0 && (checked > 0 || shows > 0);
console.log(ok ? 'ALL EXACT' : (checked || shows ? 'DIFFERS' : 'NOTHING CHECKED'));
process.exit(ok ? 0 : 1);
