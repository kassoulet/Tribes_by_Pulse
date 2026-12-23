// node web/tools/test-fptan.mjs [REF.json] : the extended-precision FPTAN against glibc and against the demo's focals.
//
// re/fptanref.py writes glibc's double tan() for 5000 arguments (the whole period, the camera's own range, and the
// cotangent branch near an odd quarter turn) plus the camera's 39 captured field-of-view values with the two focals the
// original stored from them.  This checks three things:
//
//   1. fptan's double (hi + lo) against glibc tan() - they should agree everywhere, glibc's tan being correctly rounded
//      to within half an ulp; `Math.tan` is V8's fdlibm and is listed for contrast,
//   2. the float32 both paths produce, which is what the demo's `fstp DWORD PTR [ecx+0x38]` keeps,
//   3. the camera's focal curve: 160/tan and 133.3333/tan from the captured key values, bit-for-bit against the focals
//      the original left in the record, with the angle in double and (the x87's own case) in double-double.
//
// usage: node web/tools/test-fptan.mjs [REF.json]      (default ~/tmp/claude/tribes-agent/fptan-ref.json)
import fs from 'node:fs';
import { fptan, fptanD, fptanF32 } from '../js/render/libm.js';
import { ddDiv, ddMul, toF32 } from '../js/render/dd.js';

const REF = process.argv[2] || process.env.HOME + '/tmp/claude/tribes-agent/fptan-ref.json';
const ref = JSON.parse(fs.readFileSync(REF, 'utf8'));

const f32 = Math.fround;
const bits = (v) => { const b = new DataView(new ArrayBuffer(4)); b.setFloat32(0, v, true); return b.getUint32(0, true); };

// 1 + 2: glibc's double tan and the float32 of it, against fptan and Math.tan
let dOk = 0, dMath = 0, uOk = 0, uMath = 0, worst = 0;
const dOff = [];
for (const { x, tan } of ref.rand) {
  const d = fptanD(x);
  if (d === tan) dOk++; else if (dOff.length < 5) dOff.push([x, d, tan]);
  if (Math.tan(x) === tan) dMath++;
  worst = Math.max(worst, Math.abs(d - tan) / Math.max(Math.abs(tan), 1e-300));
  if (bits(fptanF32(x)) === bits(f32(tan))) uOk++;
  if (bits(f32(Math.tan(x))) === bits(f32(tan))) uMath++;
}
const N = ref.rand.length;
console.log(`double   fptan   ${dOk}/${N} agree with glibc tan, worst rel ${worst.toExponential(2)}`);
console.log(`double   Math.tan ${dMath}/${N} agree with glibc tan`);

// the standard the series is judged by: tan correctly rounded to a double, from a 70-digit Decimal in re/fptanref.py
let cOk = 0, cMath = 0;
const crt = ref.crt || [];
for (const { x, tan } of crt) {
  if (fptanD(x) === tan) cOk++;
  if (Math.tan(x) === tan) cMath++;
}
if (crt.length) {
  console.log(`double   fptan   ${cOk}/${crt.length} correctly rounded`);
  console.log(`double   Math.tan ${cMath}/${crt.length} correctly rounded`);
}
console.log(`float32  fptan   ${uOk}/${N} bit-exact with glibc's tan narrowed`);
console.log(`float32  Math.tan ${uMath}/${N} bit-exact with glibc's tan narrowed`);
for (const [x, d, t] of dOff) console.log(`  differs: x ${x} fptan ${d} glibc ${t}`);

// 3: the camera's focal curve, with the demo's own constants (0x1910bc = 15, 0x1910c4 = 160, 0x1910cc = 0.5,
//    0x1910d4 = 1/180, 0x1910dc = 3.1415926536 (ten digits, not Math.PI), 0x1910e4 = 133.3333333333334)
const C15 = 15, C160 = 160, CHALF = 0.5, C180 = 1 / 180, CPI = 3.1415926536, CFH = 133.3333333333334;
const thetaD = (t) => ((C15 / t) * C160 * CHALF) * (C180 * CPI);
const thetaDD = (t) => {
  let a = ddDiv([C15, 0], [t, 0]);
  a = ddMul(a, [C160, 0]);
  a = ddMul(a, [CHALF, 0]);
  a = ddMul(a, ddDiv([1, 0], [180, 0]));
  return ddMul(a, [3.1415926536, 0]);          // the double the demo multiplies by, as a pair
};
let mF38 = 0, mF3c = 0, eF38 = 0, eF3c = 0, n = 0, worstCam = 0;
const camOff = [];
for (const c of ref.cam) {
  n++;
  const th = thetaD(c.t);
  const a = f32(C160 / Math.tan(th)), b = f32(CFH / Math.tan(th));
  if (a === c.f38) mF38++;
  if (b === c.f3c) mF3c++;
  const thx = thetaDD(c.t);
  const ta = fptan(thx[0], thx[1]);
  const e1 = toF32(ddDiv([C160, 0], ta)), e2 = toF32(ddDiv([CFH, 0], ta));
  if (e1 === c.f38) eF38++;
  if (e2 === c.f3c) eF3c++;
  worstCam = Math.max(worstCam, Math.abs(e1 - c.f38) / c.f38, Math.abs(e2 - c.f3c) / c.f3c);
  if ((e1 !== c.f38 || e2 !== c.f3c) && camOff.length < 5) camOff.push([c.t, e1, c.f38, e2, c.f3c]);
}
console.log(`camera   Math.tan on a double angle: +0x38 ${mF38}/${n}, +0x3c ${mF3c}/${n} bit-exact`);
console.log(`camera   fptan on a double-double angle: +0x38 ${eF38}/${n}, +0x3c ${eF3c}/${n} bit-exact, ` +
  `worst rel ${worstCam.toExponential(2)}`);
for (const o of camOff) console.log(`  differs: t ${o[0]} got ${o[1]}/${o[3]} want ${o[2]}/${o[4]}`);

const bad = [];
if (crt.length && cOk !== crt.length) bad.push(`fptan is not correctly rounded everywhere (${cOk}/${crt.length})`);
if (uOk < uMath) bad.push('fptan is worse than Math.tan on the float32 comparison');
if (eF38 !== n || eF3c !== n) bad.push(`the camera focals are not all bit-exact (${eF38}/${n}, ${eF3c}/${n})`);
if (bad.length) { for (const b of bad) console.log('FAIL:', b); process.exit(1); }
console.log('ok');
