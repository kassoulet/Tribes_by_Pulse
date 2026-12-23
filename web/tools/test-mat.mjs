// Compares web/js/render/matrix.js against re/matref.py's dump of the original's own routines.
//   node web/tools/test-mat.mjs [dump.json]      (default ~/tmp/claude/tribes-agent/mat.json)
import { readFileSync } from 'node:fs';
import { zero3, zero4, identity4, copy4, embed3to4, rotXFromSinCos, rotZFromSinCos, rotFromAngle4, mul4, mul3 }
  from '../js/render/matrix.js';

const path = process.argv[2] || process.env.HOME + '/tmp/claude/tribes-agent/mat.json';
const d = JSON.parse(readFileSync(path, 'utf8'));
const f32 = Math.fround;
let bad = 0;
const same = (a, b) => f32(a) === f32(b) && 1 / a === 1 / b;
const cmp = (name, got, want, from = 0) => {           // bit-exact over the compared slice
  let ok = 0, first = -1;
  for (let i = 0; i < want.length; i++) {
    if (same(got[from + i], want[i])) ok++;
    else if (first < 0) first = i;
  }
  const good = ok === want.length;
  if (!good) bad++;
  console.log(`${good ? 'ok  ' : 'FAIL'} ${name}: ${ok}/${want.length} exact` +
    (good ? '' : ` first diff at ${first}: got ${got[from + first]} want ${want[first]}`));
  return good;
};

for (const c of d.zero12) { const m = new Float32Array(16).fill(9); zero3(m, 0); cmp('zero3', m, c.out.slice(0, 9)); }
for (const c of d.zero16) { const m = new Float32Array(16).fill(9); zero4(m, 0); cmp('zero4', m, c.out); }
for (const c of d.identity) { const m = new Float32Array(16).fill(9); identity4(m, 0); cmp('identity4', m, c.out); }
for (const c of d.copy) { const s = Float32Array.from(c.src), m = new Float32Array(16).fill(9); copy4(s, 0, m, 0); cmp('copy4', m, c.out); }
for (const c of d.embed) {
  const s = Float32Array.from(c.src), m = new Float32Array(16).fill(9);
  embed3to4(s, 0, m, 0); cmp('embed3to4', m, c.out);
}
for (const c of d.rotx) {
  const m = new Float32Array(9).fill(9);
  rotXFromSinCos(m, 0, c.a, c.b); cmp('rotX(sin,cos)', m, c.out.slice(0, 9));
}
for (const c of d.rotz) {
  const m = new Float32Array(9).fill(9);
  rotZFromSinCos(m, 0, c.a, c.b); cmp('rotZ(sin,cos)', m, c.out.slice(0, 9));
}
let rotExact = 0;
for (const c of d.roty) {
  const m = new Float32Array(16).fill(9);
  rotFromAngle4(m, 0, Math.sin(c.a), Math.cos(c.a));   // V8's sin/cos where the original calls glibc
  if (cmp('rotFromAngle4 V8 sin/cos', m, c.out)) rotExact++;
}
console.log(`       ${rotExact}/${d.roty.length} angle rotations match bit for bit (V8 Math.sin/cos vs glibc fsin/fcos)`);

for (const c of d.mul) {
  const A = Float32Array.from(c.A), B = Float32Array.from(c.B), m = new Float32Array(16).fill(9);
  mul4(B, 0, A, 0, m, 0); cmp(`mul4 out=B*A (alias ${c.alias})`, m, c.out);
}
for (const c of d.mul3) {
  const A = Float32Array.from(c.A), B = Float32Array.from(c.B), m = new Float32Array(12).fill(9);
  mul3(B, 0, A, 0, m, 0); cmp('mul3 out=B*A', m, c.out.slice(0, 9));
}

console.log(bad ? `${bad} function case(s) NOT exact` : 'ALL EXACT');
process.exit(bad ? 1 : 0);
