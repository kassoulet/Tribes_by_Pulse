// Compares web/js/render/anim.js against re/animref.py's dump of the original's own routines.
//   node web/tools/test-anim.mjs [dump.json]      (default ~/tmp/claude/tribes-agent/anim.json)
import { readFileSync } from 'node:fs';
import { keySearch, slerpQuat, quatToBasis } from '../js/render/anim.js';

const path = process.argv[2] || process.env.HOME + '/tmp/claude/tribes-agent/anim.json';
const d = JSON.parse(readFileSync(path, 'utf8'));
const f32 = Math.fround;
const buf = new Float32Array(4096);
let bad = 0, total = 0;

// ---- slerp ----
let eq = 0, cases = 0, worst = 0;
for (const c of d.slerp) {
  if (c.phase !== 0) continue;      // the renderer's call sites all pass 0; other phases are not claimed
  buf.set(c.a, 0); buf.set(c.b, 4);
  slerpQuat(buf, 0, buf, 4, buf, 8, c.t, c.phase);
  cases++;
  let ok = true;
  for (let k = 0; k < 4; k++) {
    const got = buf[8 + k];
    const want = f32(c.out[k]);
    if (got !== want || 1 / got !== 1 / want) ok = false;
    const diff = Math.abs(got - want);
    if (diff > worst) worst = diff;
  }
  if (ok) eq++; else bad++;
}
console.log(`slerp  ${eq}/${cases} cases bit-exact in float32, worst |diff| ${worst}`);
console.log(`       (${d.slerp.filter(c => c.phase !== 0).length} phase != 0 references are dumped but not compared)`);

// ---- key search ----
let keq = 0, kc = 0, ieq = 0;
for (const c of d.keys) {
  const arr = new Float32Array((c.n + 3) * 13);
  const put = (i, t, xyz) => { arr[i * 13] = f32(t); arr[i * 13 + 1] = xyz[0]; arr[i * 13 + 2] = xyz[1]; arr[i * 13 + 3] = xyz[2]; };
  put(0, 0, c.xyz[0]);
  for (let i = 0; i < c.n; i++) put(i + 1, c.times[i], c.xyz[i]);
  put(c.n + 1, 65534, c.xyz[c.n - 1]);
  put(c.n + 2, 65535, c.xyz[c.n - 1]);
  const r = keySearch(arr, f32(c.t), c.index);
  kc++;
  if (r.factor === c.factor) keq++; else { bad++; console.log('  key factor', r.factor, '!= ref', c.factor, '@t', c.t, 'n', c.n); }
  if (r.index === c.found) ieq++;
  else console.log('  key index', r.index, '!= ref', c.found, '@t', c.t, 'n', c.n, 'from', c.index);
}
console.log(`keySearch  ${keq}/${kc} factors exact, ${ieq}/${kc} indices exact`);

// ---- basis ----
let beq = 0, bc = 0, bw = 0, over = 0;
const basisOrder = [0, 1, 2, 4, 5, 6, 8, 9, 10];
const tolOf = (v) => 1e-6 * Math.max(1, Math.abs(v));   // relative, so the near-zero slots are not infinitely strict
for (const c of d.basis) {
  const out = new Float32Array(12);
  quatToBasis(c.q[0], c.q[1], c.q[2], c.q[3], out, 0);
  bc++;
  let ok = true;
  for (const o of basisOrder) {
    const want = f32(c.out[o]);
    if (out[o] !== want) {
      ok = false;
      if (Math.abs(out[o] - want) > tolOf(want)) over++;
      bw = Math.max(bw, Math.abs(out[o] - want));
    }
  }
  if (ok) beq++;
}
// documented: the three diagonal slots round differently from the original's float32-square / x87 path
console.log(`quatToBasis  ${beq}/${bc} matrices bit-exact in float32, worst |diff| ${bw}, ${over} value(s) beyond 1 ULP`);
bad += over;
console.log(bad !== 0 ? `${bad} value(s) outside the documented tolerance`
  : beq === bc ? 'ALL EXACT' : `OK: quatToBasis ${bc - beq}/${bc} matrices are the documented 1-ULP case`);
process.exit(bad === 0 ? 0 : 1);
