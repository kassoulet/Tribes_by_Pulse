// tribesfi -- the one x87 transcendental the port needs beyond double precision: FPTAN, for the camera's focal curve.
//
// 0x1313fe runs `fptan` on an angle the x87 has built from eight multiplies at its default control word (PC = 64 bits),
// then divides 160 and 133.3333 by the tangent and stores the two focals as float32 (0x131406..0x131413).  A JS double
// carries 53 bits, so `Math.tan(theta)` + an f32 store agrees with the demo on the 39 captured calls (measured) but the
// argument and the tangent are both rounded one step earlier than the original rounds them.
//
// This models the instruction: the angle may be handed over as a double-double pair (the x87's 64-bit significand kept
// as two doubles, see dd.js), the reduction uses a three-part pi/2, and tan is the ratio of the double-double sine and
// cosine series (about 30 correct decimal digits, far inside the 53 bits a double store keeps).  The pair goes in and a
// pair comes out; `fptanF32` narrows it the way an `fstp DWORD PTR` does.
//
// x87's FPTAN also pushes 1.0 onto the stack (the demo's `fdivrp` at 0x131404 then produces 1/tan); that push is a
// constant, so it is not modelled here -- the caller divides.
import { ddAdd, ddSub, ddMul, ddDiv, toF32 } from './dd.js';

/** pi/2 as three doubles: hi + mid + lo, each part exact enough that k * pi/2 keeps its low bits for |k| <= 1e6. */
const P2H = 1.5707963267948966;       // 0x3ff921fb54442d18
const P2M = 6.123233995736766e-17;    // the next 53 bits
const P2L = -1.4973849048591698e-33;  // the rest (negative: hi + mid overshoots pi/2)

/** 1/n! as double-double pairs, 0..40 -- the series coefficients.  Built once, by one division each. */
const INV = [[1, 0]];
for (let n = 1; n <= 40; n++) INV.push(ddDiv(INV[n - 1], [n, 0]));

const neg = (x) => [-x[0], -x[1]];
const N = 16;                          // terms: |r| <= pi/4, so the 33rd factorial term is ~3e-40

/**
 * tan(x) as a double-double pair.  `hi`/`lo` are the angle (lo defaults to 0, i.e. the angle is an exact double).
 * Returns [hi, lo] = tan(hi + lo), accurate to ~1e-31 relative, or the double `Math.tan` for arguments the reduction
 * cannot handle (|x| > 1e6, inf, nan).
 */
export function fptan(hi, lo = 0) {
  if (!Number.isFinite(hi) || Math.abs(hi) > 1e6) return [Math.tan(hi), 0];
  // k * pi/2, the quarter turn nearest to the angle
  const k = Math.round(hi / P2H);
  let r = ddSub([hi, lo], ddMul([k, 0], [P2H, P2M]));
  r = ddAdd(r, [k * -P2L, 0]);
  const q = ddMul(r, r);
  // sin(r) and cos(r), Horner in r^2 over the reciprocal factorials
  let s = INV[2 * N + 1], c = INV[2 * N];
  for (let n = N - 1; n >= 0; n--) {
    const sg = n & 1 ? -1 : 1;
    s = ddAdd(ddMul(s, q), [sg * INV[2 * n + 1][0], sg * INV[2 * n + 1][1]]);
    c = ddAdd(ddMul(c, q), [sg * INV[2 * n][0], sg * INV[2 * n][1]]);
  }
  s = ddMul(s, r);
  // an odd quarter turn is a cotangent: tan(r + pi/2) = -cos(r)/sin(r)
  const t = (k & 1) ? ddDiv(neg(c), s) : ddDiv(s, c);
  return [t[0], t[1]];
}

/** The float32 the demo's `fstp DWORD PTR` stores, from the same pair (one rounding, not two). */
export function fptanF32(hi, lo = 0) {
  return toF32(fptan(hi, lo));
}

/** The double nearest the pair's value: hi + lo already rounds once, the pair being normalised. */
export function fptanD(hi, lo = 0) {
  const t = fptan(hi, lo);
  return t[0] + t[1];
}
