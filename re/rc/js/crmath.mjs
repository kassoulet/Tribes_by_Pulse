// Correctly rounded sin/cos/atan2 (BigInt fixed point).  The guest ran under Unicorn/QEMU, whose x87 fsin/fcos/fpatan call the host glibc double functions
// (almost always the correctly rounded value); V8's fdlibm Math.sin/atan2 differ in the last bit about 1.5% of the time, and the slerp's acos is ill-conditioned.
const P = 100n, ONE = 1n << P;
const dv = new DataView(new ArrayBuffer(8));
const toFix = x => { dv.setFloat64(0, x); const h = dv.getUint32(0), l = dv.getUint32(4), e = (h >>> 20) & 0x7ff;
  let m = (BigInt(h & 0xfffff) << 32n) | BigInt(l); if (e) m |= 1n << 52n; const sh = BigInt((e || 1) - 1075) + P;
  const v = sh >= 0n ? m << sh : m >> -sh; return (h >>> 31) ? -v : v; };
const bl = n => n.toString(2).length;
const toDbl = n => { if (n === 0n) return 0; const s = n < 0n; if (s) n = -n; let L = bl(n), ex = L - 53;   // value = n / 2^P, keep 53 bits
  if (L - Number(P) < -1000) return s ? -0 : 0;
  let q = ex > 0 ? n >> BigInt(ex) : n << BigInt(-ex); if (ex > 0) { const r = n & ((1n << BigInt(ex)) - 1n), half = 1n << BigInt(ex - 1); if (r > half || (r === half && (q & 1n))) q++; }
  const v = Number(q) * Math.pow(2, ex - Number(P)); return s ? -v : v; };
const mul = (a, b) => (a * b) >> P, div = (a, b) => (a << P) / b;
const isqrt = n => { if (n < 2n) return n; let x = 1n << BigInt((bl(n) + 1) >> 1); for (;;) { const y = (x + n / x) >> 1n; if (y >= x) return x; x = y; } };
const sqrtF = a => isqrt(a << P);
// pi to 260 bits (Machin: 16 atan(1/5) - 4 atan(1/239)) at precision P+40
const atanInv = (k, Q) => { const kk = BigInt(k), k2 = kk * kk; let t = (1n << Q) / kk, s = t, n = 1n, sg = 1n; while (t) { t /= k2; n += 2n; sg = -sg; s += sg * (t / n); } return s; };
const Q = P + 40n, PIq = 16n * atanInv(5, Q) - 4n * atanInv(239, Q), PI = PIq >> 40n;
const taylorSin = x => { let t = x, s = x; const x2 = mul(x, x); for (let n = 2n; t !== 0n; n += 2n) { t = -mul(t, x2) / (n * (n + 1n)); s += t; } return s; };
const taylorCos = x => { let t = ONE, s = ONE; const x2 = mul(x, x); for (let n = 1n; t !== 0n; n += 2n) { t = -mul(t, x2) / (n * (n + 1n)); s += t; } return s; };
const sincos = x => { if (globalThis.CRDBG && (globalThis.CRN = (globalThis.CRN | 0) + 1) % 100000 === 0) console.error('crmath sincos calls', globalThis.CRN);
  // returns [sin,cos] fixed for double x (|x| < 2^60)
  const f = toFix(x), halfPi = PIq >> 1n;
  // nearest integer quadrant
  const r2 = (f << 1n) * ONE / PI, q = (r2 + (r2 >= 0n ? ONE / 2n : -ONE / 2n)) / ONE;
  // reduce with higher precision pi (Q bits) so large q keeps accuracy
  const fq = f * (1n << 40n) - q * halfPi; const r = fq >> 40n;
  const s = taylorSin(r), c = taylorCos(r); const m = ((q % 4n) + 4n) % 4n;
  return m === 0n ? [s, c] : m === 1n ? [c, -s] : m === 2n ? [-s, -c] : [-c, s]; };
export const sin = x => { if (!isFinite(x) || Math.abs(x) < 1e-8 || Math.abs(x) > 1e15) return Math.sin(x); return toDbl(sincos(x)[0]); };
export const cos = x => { if (!isFinite(x) || Math.abs(x) > 1e15) return Math.cos(x); return toDbl(sincos(x)[1]); };
const atanFix = t => { // t >= 0 fixed; returns atan(t)
  let inv = false; if (t > ONE) { t = div(ONE, t); inv = true; }
  let k = 0; for (; k < 6; k++) t = div(t, ONE + sqrtF(ONE + mul(t, t)));   // atan(t) = 2 atan(t / (1 + sqrt(1+t^2)))
  let s = t, p = t; const t2 = mul(t, t); for (let n = 3n; p !== 0n; n += 2n) { p = -mul(p, t2); s += p / n; }
  s <<= BigInt(k); return inv ? (PI >> 1n) - s : s; };
export const atan2 = (y, x) => { if (!isFinite(x) || !isFinite(y) || x === 0 || y === 0 || Math.abs(y / x) < 1e-30 || Math.abs(y / x) > 1e30) return Math.atan2(y, x);
  let a = atanFix(div(toFix(Math.abs(y)), toFix(Math.abs(x))));   // uses exact quotient, rounded at 2^-P
  if (x < 0) a = PI - a; return toDbl(y < 0 ? -a : a); };

export const tan = x => { if (!isFinite(x) || Math.abs(x) < 1e-8 || Math.abs(x) > 1e15) return Math.tan(x); const [s, c] = sincos(x); return c === 0n ? Math.tan(x) : toDbl(div(s, c)); };
