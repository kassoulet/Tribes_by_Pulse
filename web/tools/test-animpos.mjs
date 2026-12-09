// Check the ported position track (anim.js `trackPosition`, 0x130fd0) against the original.
//
// re/objref.py hooks 0x130fd0 (argument at [esp+4]), the key pair keySearch actually settled on (0x131009, index in
// 0x1c3c98), the four coefficients 0x130fd0 stores at 0x13109f and the position it writes.  Two kinds of capture:
//
//   plain       the demo's own calls.  Every object position track in the production is a static pose, so these check
//               the routine end to end but not the weighting (a static pair gives p0 for any weights).
//   perturbed   `re/objref.py SECS OUT FROM_VT 40`: the probe overwrites both key records before the routine reads them
//               (positions, both tangents, and the next key's time so the factor lands at 1/2).  These are the calls
//               that exercise the four Hermite terms with O(1) weights; they must come out bit-exact.
//
// usage: node web/tools/test-animpos.mjs CAPTURE.json

import fs from 'node:fs';
import { trackPosition, trackWeights } from '../js/render/anim.js';

const cap = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
const f32 = Math.fround;
const buf = new DataView(new ArrayBuffer(4));
const bits = (v) => { buf.setFloat32(0, v, true); return buf.getUint32(0, true); };
function ulpOf(v) {
  buf.setFloat32(0, v, true);
  const b = buf.getUint32(0, true);
  buf.setUint32(0, (b + 1) >>> 0, true);
  return Math.abs(buf.getFloat32(0, true) - v) || 5.9e-39;
}

const st = {
  plain: { n: 0, posExact: 0, posWorstUlp: 0, wN: 0, wExact: 0, wWorstUlp: 0, perWeight: [0, 0, 0, 0] },
  forced: { n: 0, posExact: 0, posWorstUlp: 0, wN: 0, wExact: 0, wWorstUlp: 0, perWeight: [0, 0, 0, 0] },
};
let skipped = 0;

for (const a of cap.anims) {
  if (!a.keys || !a.after || a.contaminated) { skipped++; continue; }
  const [k0, k1] = a.keys;
  const [c, a0, a4] = [a.consts[2], a.consts[3], a.consts[4]];
  const keys = new Float32Array(26);
  keys.set(k0, 0); keys.set(k1, 13);
  const s = a.perturbed ? st.forced : st.plain;
  s.n++;
  const got = trackPosition(keys, 0, a.time, c, a0, a4);
  let ok = true;
  for (let k = 0; k < 3; k++) {
    const want = f32(a.after[k]);
    if (got[k] !== want) {
      ok = false;
      const u = Math.abs(got[k] - want) / ulpOf(want);
      if (u > s.posWorstUlp) s.posWorstUlp = u;
    }
  }
  if (ok) s.posExact++;
  if (a.weights) {
    const h = trackWeights(keys, 0, a.time, c, a0, a4).weights;
    s.wN++;
    let wok = true;
    for (let k = 0; k < 4; k++) {
      if (h[k] !== a.weights[k]) {
        wok = false;
        s.perWeight[k]++;
        const u = Math.abs(h[k] - a.weights[k]) / ulpOf(a.weights[k]);
        if (u > s.wWorstUlp) s.wWorstUlp = u;
      }
    }
    if (wok) s.wExact++;
  }
}

const lines = [];
for (const [name, s] of [['plain', st.plain], ['forced', st.forced]]) {
  if (!s.n) continue;
  lines.push(`${name.padEnd(7)} trackPosition ${s.posExact}/${s.n} positions bit-exact (float32), worst ${s.posWorstUlp.toFixed(2)} f32 ULP`);
  if (s.wN) lines.push(`${' '.repeat(7)} coefficients   ${s.wExact}/${s.wN} calls exact in float32 (h0,h1,h2,h3); ` +
                       `differing: ${s.perWeight.join('/')}; worst ${s.wWorstUlp.toFixed(2)} f32 ULP`);
}
for (const l of lines) console.log(l);
if (skipped) console.log(`(${skipped} calls not dumped)`);
// The claim: every forced call is bit-exact (it is what exercises the four terms), and nothing anywhere is more than
// one float32 ULP out for the position or two for a coefficient (the factor is a 64-bit x87 quotient, the port's a
// double).  A plain capture must be entirely exact - the production only ever has static poses.
const ok = (st.forced.n === 0 || st.forced.posExact === st.forced.n) &&
           (st.plain.n === 0 || st.plain.posExact === st.plain.n) &&
           st.plain.posWorstUlp <= 1 && st.forced.posWorstUlp <= 1 &&
           st.forced.wWorstUlp <= 2 && st.plain.wWorstUlp <= 2;
console.log(ok ? 'WITHIN CLAIM' : (st.plain.n + st.forced.n ? 'DIFFERS' : 'NOTHING CHECKED'));
process.exit(ok ? 0 : 1);
