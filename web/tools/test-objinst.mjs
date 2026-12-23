// Check web/js/render/objectinst.js - 0x13083c's composition - against re/objstack.py's capture.
//
// The capture holds, for each 0x13083c call, the record's key array plus the five call sites' argument dwords (the
// cdecl callees' `ret 0x2c` / `ret 0x14` leave them below esp) and each callee's own out buffer, and the record bytes
// after the routine.  The port is driven from the cursor state the capture shows at the first site ([rec+0xcc] and
// [rec+0xe0], as 0x130248 left them) and must reproduce:
//
//   slerp1 out (4)  slerp2 out (4)  the blend weight (1)  slerp3 out (4)  the basis (9 written slots)
//   and the basis as it lands in [rec+0x168]
//
// all bit for bit.  Cases whose key span leaves the dumped key array are skipped and counted.
//
// usage: node web/tools/test-objinst.mjs [~/tmp/claude/tribes-agent/objstack.json]
import fs from 'node:fs';
import { composeObject, keyCursor, tailPosition, tailMatrices } from '../js/render/objectinst.js';

const path = process.argv[2] || process.env.HOME + '/tmp/claude/tribes-agent/objstack.json';
if (!fs.existsSync(path)) {
  console.error(`missing ${path} - run: ~/venv/bin/python -I re/objstack.py 24 ${path} 60 4`);
  process.exit(2);
}
const { cases } = JSON.parse(fs.readFileSync(path, 'utf8'));

const f32 = (v) => Math.fround(v);
const bits = (v) => {
  const b = new DataView(new ArrayBuffer(4));
  b.setFloat32(0, v);
  return b.getUint32(0);
};
const floatsOf = (hex) => {
  const bytes = Buffer.from(hex, 'hex');
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const out = new Float32Array(bytes.length >> 2);
  for (let i = 0; i < out.length; i++) out[i] = dv.getFloat32(i * 4, true);
  return out;
};

let used = 0, skipped = 0;
let q1Ok = 0, q2Ok = 0, wOk = 0, qOk = 0, basisOk = 0, basisUlp = 0, total = 0;
const bad = [];
const ulps = (a, b) => Math.abs(a - b);
for (const c of cases) {
  if (!c.out || c.calls.length < 5) continue;
  const tag = (t) => c.calls.find((x) => x.at === t);
  const s1 = tag('slerp1'), s2 = tag('slerp2'), s3 = tag('slerp3'), s4 = tag('basis');
  // `out` is only dumped when the pushed pointer looks like one; a case missing it cannot be checked
  if (!s1 || !s2 || !s3 || !s4 || !s1.out || !s2.out || !s3.out || !s4.out || s1.cc === undefined) { skipped++; continue; }
  if (!c.keys || !c.track) { skipped++; continue; }     // the record's key arrays did not look like arrays
  const keys = floatsOf(c.keys);
  if ((s1.cc + 1) * 16 + 16 > keys.length) { skipped++; continue; }
  used++;
  total++;
  const got = composeObject(keys, s1.cc, s1.e0);
  const cmp = (name, g, w, i = 0) => {
    if (bits(g) === bits(w)) return true;
    if (bad.length < 12) bad.push(`vt ${c.vt} rec ${c.rec.toString(16)} ${name}[${i}]: got ${g} want ${w}`);
    return false;
  };
  let ok = true;
  for (let k = 0; k < 4; k++) ok = cmp('q1', got.q1[k], s1.out[k], k) && ok;
  if (ok) q1Ok++;
  ok = true;
  for (let k = 0; k < 4; k++) ok = cmp('q2', got.q2[k], s2.out[k], k) && ok;
  if (ok) q2Ok++;
  if (cmp('weight', got.weight, s3.weight)) wOk++;
  ok = true;
  for (let k = 0; k < 4; k++) ok = cmp('blend', got.quat[k], s3.out[k], k) && ok;
  if (ok) qOk++;
  // The basis: every written slot must match, except that slot 8 (-2*(x*z - w*y)) is one float32 ulp off in some
  // cases - the x87 rounds the product difference to 64 bits before 53, a double rounds it once (the same gap
  // anim.js's quatToBasis documents for its diagonal slots).  [rec+0x168] is not compared: 0x13083c's own tail then
  // multiplies it (0x133b2c at 0x130b7d / 0x130b8a) and finally overwrites it with the class matrix (0x1339b0 at
  // 0x130ba7).
  ok = true;
  for (const k of [0, 1, 2, 4, 5, 6, 8, 9, 10]) {
    if (got.basis[k] === s4.out[k]) continue;          // `===` also treats -0 and 0 as equal
    const d = ulps(bits(got.basis[k]), bits(s4.out[k]));
    if (d === 0) continue;
    if (d === 1 && k === 8) { basisUlp++; continue; }
    ok = false;
    if (bad.length < 12) bad.push(`vt ${c.vt} rec ${c.rec.toString(16)} basis[${k}]: got ${got.basis[k]} want ${s4.out[k]}`);
  }
  if (ok) basisOk++;
}

// ---- the cursor 0x130248, from the same capture (in/out index, t and span) ----
let curOk = 0, curTot = 0, curWarp = 0, spanOk = 0;
for (const c of cases) {
  for (const e of c.cursor || []) {
    if (!e.out) continue;
    curTot++;
    if (e.flag & 4) { curWarp++; continue; }        // the warp 0x140c42 is not ported; no captured call sets it
    if (!c.keys) continue;                          // the rotation key array did not look like an array
    const state = { index: e.cc, count: 0, d4: e.d4, d8: e.d8, dc: e.dc };
    // count comes from the dumped key array: (n + 2) records of 0x40 bytes
    state.count = (c.keys.length / 2 / 0x40) - 2;
    const keys = floatsOf(c.keys);
    const got = keyCursor(state, keys, e.time);
    let ok = got.index === e.out.cc && bits(got.t) === bits(e.out.e0);
    if (!ok && bad.length < 12) bad.push(`cursor rec ${e.rec.toString(16)}: index ${got.index}/${e.out.cc} t ${got.t}/${e.out.e0}`);
    if (ok) curOk++;
    if (state.d4 === e.out.d4 && state.d8 === e.out.d8 && state.dc === e.out.dc) spanOk++;
  }
}

console.log(`0x13083c composition       ${used} calls with all five sites (${skipped} skipped: key span outside the dump)`);
console.log(`  slerp1 / slerp2          ${q1Ok}/${total}  ${q2Ok}/${total} bit-exact`);
console.log(`  blend weight             ${wOk}/${total} bit-exact`);
console.log(`  blended quaternion       ${qOk}/${total} bit-exact`);
console.log(`  0x134aa0 basis           ${basisOk}/${total} calls, 9 written slots (${basisUlp} slot values 1 ulp off)`);
console.log('  [rec+0x168] itself is not compared here: the tail\'s two products and the inverse are checked below');
console.log(`0x130248 key cursor        ${curOk}/${curTot} calls: index and t bit-exact, span (d4/d8/dc) ${spanOk}/${curTot}${curWarp ? `, ${curWarp} with the unported warp` : ''}`);
// ---- the tail: the position (all records) and the matrices (class and class-free) ----
// A record with a class runs [slot+0x49]([slot+0x45], time) at 0x130b53 and then 0x133b2c at 0x130b65 reads the slot
// *after* that call returns.  The capture dumps the slot matrix on both sides, so the port takes the post-call one;
// the class update itself is not re-run here (its function pointer is 0x130434 on every captured record, the mesh
// animation, which slotCall already dispatches to).  The slot matrix is rewritten by the update in a few records, so
// the post-call value matters and is used.
let posTot = 0, posOk = 0;
let matTot = 0, mat168 = 0, matE8 = 0, mat128 = 0;
let clsTot = 0, cls168 = 0, clsE8 = 0, cls128 = 0, clsRewrite = 0, clsPreOk = 0;
for (const c of cases) {
  const kp = c.keypair, w = c.weights, st = c.stored;
  if (!c.out || !kp || !w || !st) continue;
  const ks = c.calls.find((x) => x.at === 'keysearch');
  if (!ks) continue;
  const keys = Float32Array.from(kp.records);
  const k0t = keys[0], k1t = keys[13];
  const t = k1t === k0t ? 0 : (ks.float0 - k0t) / (k1t - k0t);
  const got = tailPosition(keys, 0, t);
  posTot++;
  if (bits(got[0]) === bits(st[0]) && bits(got[1]) === bits(st[1]) && bits(got[2]) === bits(st[2])) posOk++;
  else if (bad.length < 12) bad.push(`tail vt ${c.vt}: got ${[...got]} want ${st.slice(0, 3)}`);
  if (!c.tail || !c.tail.prod || !c.tail.inv) continue;
  if (c.classCall && !(c.cls && c.cls.matrixAfter)) continue;  // the class call's slot was not dumped
  const rin = floatsOf(c.in);
  const basis = new Float32Array(16);
  for (let i = 0; i < 12; i++) basis[i] = c.calls.find((x) => x.at === 'basis').out[i];
  const rec = { m168: basis, position: got, m44: rin.slice(0x44 >> 2, (0x44 >> 2) + 16),
                s90: rin[0x90 >> 2], s94: rin[0x94 >> 2], s98: rin[0x98 >> 2], classIndex: 32 };
  const withClass = !!(c.cls && c.cls.matrixAfter);
  if (withClass) {
    // the working matrix 0x130b53's product sees: the 3x4 basis, the position row and the closing 1
    for (let k = 0; k < 3; k++) basis[12 + k] = got[k];
    basis[15] = 1;
    rec.classMatrix = Float32Array.from(c.cls.matrixAfter);
    clsTot++;
    if (c.cls.matrix.some((v, i) => bits(v) !== bits(c.cls.matrixAfter[i]))) clsRewrite++;
    if ([...Array(16).keys()].every((i) => bits(c.cls.m168[i]) === bits(basis[i]))) clsPreOk++;
    else if (bad.length < 12) bad.push(`vt ${c.vt} class-working matrix: got ${[...basis]} want ${c.cls.m168}`);
  } else matTot++;
  const m = tailMatrices(rec);
  const cmpAll = (a, b) => [...Array(16).keys()].every((i) => bits(a[i]) === bits(b[i]));
  const inc = (free, cls) => { if (withClass) cls(); else free(); };
  if (cmpAll(m.m168, c.tail.prod.m168)) inc(() => mat168++, () => cls168++);
  else if (bad.length < 12) bad.push(`tail vt ${c.vt} m168: got ${[...m.m168]} want ${c.tail.prod.m168}`);
  if (cmpAll(m.e8, c.tail.prod.e8)) inc(() => matE8++, () => clsE8++);
  else if (bad.length < 12) bad.push(`tail vt ${c.vt} e8: got ${[...m.e8]} want ${c.tail.prod.e8}`);
  if (cmpAll(m.m128, c.tail.inv.m128)) inc(() => mat128++, () => cls128++);
  else if (bad.length < 12) bad.push(`tail vt ${c.vt} m128: got ${[...m.m128]} want ${c.tail.inv.m128}`);
}
console.log(`0x13083c tail              position ${posOk}/${posTot} records bit-exact`);
console.log(`  no class call            +0x168 ${mat168}/${matTot}, +0xe8 ${matE8}/${matTot}, +0x128 ${mat128}/${matTot}`);
console.log(`  class call (0x130b65)    +0x168 ${cls168}/${clsTot}, +0xe8 ${clsE8}/${clsTot}, +0x128 ${cls128}/${clsTot} ` +
  `(slot matrix rewritten by the update in ${clsRewrite}/${clsTot}; the working matrix at the call matched ${clsPreOk}/${clsTot})`);
if (bad.length) console.log(bad.slice(0, 12).join('\n'));
process.exit(bad.length ? 1 : 0);
