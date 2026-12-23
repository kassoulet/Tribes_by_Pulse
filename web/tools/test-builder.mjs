// Check the polygon dispatch's drawing prep (0x131b00's texture-coordinate wrap, degeneracy nudges and scale branch)
// against what the rasterisers actually received, from re/builderref.py's dump: for every polygon of the frame the
// probe records the three vertex records at 0x131b00's entry and again at the rasteriser's entry.
// usage: node web/tools/test-builder.mjs CAPTURE.json
import fs from 'fs';
import { prepAttributes, fanTriangle } from '../js/render/builder.js';

const cap = JSON.parse(fs.readFileSync(process.argv[2] || process.env.HOME + '/tmp/claude/tribes-agent/builder22.json'));
const prep = cap.recs.filter(r => r.at === 'prep');
const ras = cap.recs.filter(r => r.at === 'raster');

let n = 0, uExact = 0, vExact = 0, scaledCalls = 0;
const bad = [];
for (let i = 0; i < Math.min(prep.length, ras.length); i++) {
  const p = prep[i], r = ras[i];
  if (!p.v || !r.v) continue;
  n++;
  const order = ['a', 'd', 'b'].filter(k => p.v[k] && r.v[k]);
  const recs = order.map(k => ({ u: p.v[k].u, v: p.v[k].v }));
  const want = order.map(k => ({ u: r.v[k].u, v: r.v[k].v }));
  const ctxFlags = parseInt(p.ctxflags || '0', 16);
  const [su, sv] = p.scale || [1, 1];
  const got = prepAttributes(recs, ctxFlags, su, sv);
  if (ctxFlags & 8) scaledCalls++;
  const uOk = order.every((_, j) => got.u[j] === want[j].u);
  const vOk = order.every((_, j) => got.v[j] === want[j].v);
  if (uOk) uExact++;
  if (vOk) vExact++;
  if ((!uOk || !vOk) && bad.length < 6) bad.push({ i, raster: (r.addr >>> 0).toString(16), order, got, want });
}
console.log(`${n} polygons of the frame, ${prep.length} prep calls, ${scaledCalls} with the scale branch`);
console.log(`  u as the rasteriser saw it   ${uExact}/${n} exact`);
console.log(`  v as the rasteriser saw it   ${vExact}/${n} exact`);
for (const b of bad) console.log('  ', JSON.stringify(b));

// the fan split 0x142ddc: fan[i] is the call, fanout[i] the three pointers it left in the scratch block
const fan = cap.recs.filter(r => r.at === 'fan');
const fanout = cap.recs.filter(r => r.at === 'fanout');
let fanExact = 0, fanBad = [];
for (let i = 0; i < Math.min(fan.length, fanout.length); i++) {
  const f = fan[i], o = fanout[i];
  if (!f.arr || !o.out) continue;
  const got = fanTriangle(f.arr, f.i);
  if (got.length === o.out.length && got.every((p, k) => p === o.out[k])) fanExact++;
  else if (fanBad.length < 5) fanBad.push({ i: f.i, n: f.n, got, want: o.out });
}
const fanTotal = Math.min(fan.length, fanout.length);
console.log(`  fan split 0x142ddc           ${fanExact}/${fanTotal} exact`);
for (const b of fanBad) console.log('  ', JSON.stringify(b));

if (uExact !== n || vExact !== n || fanExact !== fanTotal) { console.log('FAILED'); process.exit(1); }
console.log('ALL EXACT');
