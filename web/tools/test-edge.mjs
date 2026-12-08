// Check the port's edge-walk setup against the emulator's own state, walk by walk, from re/edgeref.py's dumps:
//   at 'divide'  the three vertex records carry the 1/w, u/w, v/w the walk wrote
//   at 'ydiff'   the first two screen-y differences reached the workspace (the probe fires before the third store)
//   at 'sorted'  the (top, mid, bottom) pointers and the three differences after the sorting network
//   at 'scan'    1/(y_d - y_a) and t = (y_b-y_a)/(y_d-y_a) are in the workspace
// usage: node web/tools/test-edge.mjs CAPTURE.json
import fs from 'fs';
import { vertex, divide, edgeDiffs, sortByY, edgeReciprocal, edgeParameter, PIW, PUW, PVW } from '../js/render/edge.js';

const cap = JSON.parse(fs.readFileSync(process.argv[2] || '/tmp/tribes-agent/edge12.json'));
const by = {};
for (const r of cap.recs) (by[r.at] ||= []).push(r);

const dv = (hex) => new DataView(Uint8Array.from(Buffer.from(hex, 'hex')).buffer);
const wsdv = (rec) => dv(rec.ws);
const wsBits = (rec, addr) => wsdv(rec).getUint32(addr - 0x1962c0, true);
function bits(v) { const b = new DataView(new ArrayBuffer(4)); b.setFloat32(0, v, true); return b.getUint32(0, true); }

let n = 0;
const bad = { iw: 0, uw: 0, vw: 0, ad: 0, ab: 0, sortPtr: 0, sortDiff: 0, inv: 0, t: 0 };
const COEF = [0x1962fc, 0x196300, 0x196304, 0x196308, 0x19630c, 0x196310];

for (let i = 0; i < by.entry.length; i++) {
  n++;
  const ent = by.entry[i], div = by.divide[i], yd = by.ydiff[i], so = by.sorted[i], sc = by.scan[i];
  const V = {}, ptr = {};
  for (const r of ['EAX', 'EDX', 'EBX']) {
    ptr[r] = ent.verts[r].p;
    V[r] = { ...vertex(Uint8Array.from(Buffer.from(ent.verts[r].hex, 'hex'))), at: ptr[r] };
  }

  // stage 1
  for (const r of ['EAX', 'EDX', 'EBX']) {
    const got = divide(V[r]), gotDV = dv(div.verts[r].hex);
    if (gotDV.getFloat32(PIW, true) !== got.iw) bad.iw++;
    if (gotDV.getFloat32(PUW, true) !== got.uw) bad.uw++;
    if (gotDV.getFloat32(PVW, true) !== got.vw) bad.vw++;
    Object.assign(V[r], got);
  }

  // stage 2
  const diffs = edgeDiffs(V.EAX, V.EDX, V.EBX);
  if (wsBits(yd, 0x1962ec) !== bits(diffs.ad)) bad.ad++;
  if (wsBits(yd, 0x1962f0) !== bits(diffs.ab)) bad.ab++;

  // stage 3
  const s = sortByY(V.EAX, V.EDX, V.EBX, diffs);
  if (so.verts.ESI.p !== ptr.EAX && so.verts.ESI.p !== ptr.EDX && so.verts.ESI.p !== ptr.EBX) bad.sortPtr++;
  if (so.verts.ESI.p !== s.top.at || so.verts.EDI.p !== s.mid.at || so.verts.EBP.p !== s.bottom.at) bad.sortPtr++;
  if (wsBits(so, 0x1962ec) !== bits(s.dTopMid) || wsBits(so, 0x1962f0) !== bits(s.dTopBot) || wsBits(so, 0x1962f4) !== bits(s.dMidBot)) bad.sortDiff++;

  // stage 4
  const rec = edgeReciprocal(V.EAX, V.EDX);
  if (wsBits(sc, 0x1962e4) !== bits(rec.inv)) bad.inv++;
  if (wsBits(sc, 0x1962f8) !== bits(edgeParameter(V.EAX, V.EBX, rec.inv))) bad.t++;
}

const ok = (x) => (x === 0 ? 'exact' : `${x}/${n} differ`);
console.log(`${n} walks of 0x14437e (capture at vt ${cap.vt.toFixed(3)})`);
console.log(`  1/w  into +0x44            ${ok(bad.iw)}`);
console.log(`  u/w  into +0x54            ${ok(bad.uw)}`);
console.log(`  v/w  into +0x58            ${ok(bad.vw)}`);
console.log(`  y_a - y_d (0x1962ec)       ${ok(bad.ad)}`);
console.log(`  y_a - y_b (0x1962f0)       ${ok(bad.ab)}`);
console.log(`  sort: esi/edi/ebp order    ${ok(bad.sortPtr)}`);
console.log(`  sort: the three diffs      ${ok(bad.sortDiff)}`);
console.log(`  1/(y_d - y_a) (0x1962e4)   ${ok(bad.inv)}`);
console.log(`  t = (y_b-y_a)/dy (0x1962f8) ${ok(bad.t)}`);
console.log(`  coefficients 0x1962fc..0x196310: NOT MODELLED -- ${COEF.length * n} values were captured`);
console.log(`  (six per walk at 'scan'), so this file checks them as soon as the block 0x1445fb/0x144860 is ported.`);
const all = Object.values(bad).reduce((a, b) => a + b, 0);
console.log(all === 0 ? 'ALL EXACT' : `${all} mismatches`);
process.exit(all === 0 ? 0 : 1);
