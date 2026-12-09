// Check the ported position track (anim.js `trackPosition`, 0x130fd0) against the original.
//
// re/objref.py now hooks 0x130fd0 itself (argument at [esp+4]; the earlier probe read the wrong stack slot) and dumps,
// per call: the record, the time argument, the key index, the two 13-float key records, the three constants and the
// position the routine stores.  This replays each call.
//
// usage: node web/tools/test-animpos.mjs CAPTURE.json

import fs from 'node:fs';
import { trackPosition, trackWeights } from '../js/render/anim.js';

const cap = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
const f32 = Math.fround;
let checked = 0, exact = 0, diffs = 0, worst = 0, skipped = 0;
const perField = [0, 0, 0];
let wchecked = 0, wexact = 0, wworst = 0, wworstUlp = 0;
const perWeight = [0, 0, 0, 0];
const ulpBuf = new DataView(new ArrayBuffer(4));
function ulpAt(v) {
  ulpBuf.setFloat32(0, v, true);
  const b = ulpBuf.getUint32(0, true);
  ulpBuf.setUint32(0, (b + 1) >>> 0, true);
  return Math.abs(ulpBuf.getFloat32(0, true) - v);
}

for (const a of cap.anims) {
  if (!a.keys || !a.after) { skipped++; continue; }
  const [k0, k1] = a.keys;
  const [c, a0, a4] = [a.consts[2], a.consts[3], a.consts[4]];
  const keys = new Float32Array(26);
  keys.set(k0, 0); keys.set(k1, 13);
  const got = trackPosition(keys, 0, a.time, c, a0, a4);
  // the four coefficients themselves (0x13109f): the only part of the evaluation a static key pair still tests, since
  // every captured track has identical keys in all 13 fields (so the position is p0 whatever the weights are)
  if (a.weights) {
    const h = trackWeights(keys, 0, a.time, c, a0, a4).weights;
    wchecked++;
    let wok = true;
    for (let k = 0; k < 4; k++) {
      if (h[k] !== a.weights[k]) {
        wok = false; perWeight[k]++;
        const d = Math.abs(h[k] - a.weights[k]);
        if (d > wworst) wworst = d;
        const u = d / ulpAt(a.weights[k]);
        if (u > wworstUlp) wworstUlp = u;
      }
    }
    if (wok) wexact++;
  }
  checked++;
  let ok = true;
  for (let k = 0; k < 3; k++) {
    const want = f32(a.after[k]);
    if (got[k] !== want || 1 / got[k] !== 1 / want) {
      ok = false; diffs++; perField[k]++;
      const d = Math.abs(got[k] - want);
      if (d > worst) worst = d;
    }
  }
  if (ok) exact++;
}
console.log(`trackPosition  ${exact}/${checked} calls bit-exact in float32 (${skipped} not dumped)`);
console.log(`               fields differing: x ${perField[0]}, y ${perField[1]}, z ${perField[2]}; worst |diff| ${worst}`);
// A weight that differs is always h0 and always one float32 ULP: the original's factor is a 64-bit x87 quotient, the
// port's a double, and these h0 values sit on an f32 rounding tie.  The claim is "within one ULP", not "exact".
console.log(`coefficients   ${wexact}/${wchecked} calls exact in float32 (h0,h1,h2,h3); ` +
            `differing: ${perWeight.join('/')}; worst |diff| ${wworst} (${wworstUlp.toFixed(2)} f32 ULP)`);
const all = exact === checked && checked > 0 && wchecked > 0 && wworstUlp <= 1;
console.log(all ? 'WITHIN CLAIM (positions exact in float32, coefficients within one ULP)'
                : (checked ? 'DIFFERS' : 'NOTHING CHECKED'));
process.exit(all ? 0 : 1);
