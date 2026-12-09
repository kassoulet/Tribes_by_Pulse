// tribesfi -- the span edge walk 0x14437e, the per-triangle setup that feeds the pixel loops.
//
// The caller hands it three vertex records (in eax, edx, ebx) and a material pointer (ecx).  A record, as this routine
// uses it:
//   +0x20 x    screen x, float32
//   +0x24 y    screen y, float32 -- the scanline coordinate the walk sorts and interpolates on
//   +0x28 w    perspective w
//   +0x2c u    texture u
//   +0x30 v    texture v
//   +0x44 1/w  written here
//   +0x54 u/w  written here
//   +0x58 v/w  written here
//
// The original runs the x87 at PC=53 (control word 0x127f), so every add/sub/mul/div is an exact double result: plain
// float64 arithmetic here, narrowed to float32 only where the original stores.  The one trap is the reciprocal stored
// at 0x1962e4 and multiplied afterwards: the store narrows it, and the product uses the narrowed value.
//
// Ported and checked against the emulator's own state in web/tools/test-edge.mjs (50 walks of one frame, 0 differing):
//   1. divide    the three records get 1/w, then u/w and v/w
//   2. edges     the three pairwise screen-y differences, in the original's (a,d), (a,b), (d,b) order
//   3. sort      a three-element sorting network on (top, mid, bottom) by y, keeping the differences in step
//   4. edge      the reciprocal 1/(y_d - y_a) (0x1962e4) and the edge parameter t = (y_b-y_a)/(y_d-y_a) (0x1962f8)
//
// Still unported, and the reason the frame cannot yet be generated from scratch: the per-scanline coefficient block
// (0x1445fb..0x144695 and its mirror 0x144860..0x1448f4), which writes six float32 coefficients the pixel loops read
// from 0x1962fc, 0x196300, 0x196304, 0x196308, 0x19630c and 0x196310, plus the crossing x at 0x1962e8; and the
// x tie-break the walk runs when two vertices are at the same height (0x144562..0x1445f5, mirror 0x1446f1).

import { ddSub, ddMul, ddDiv, toF32, fromF32 } from './dd.js';

export const PX = 0x20, PY = 0x24, PW = 0x28, PU = 0x2c, PV = 0x30;
export const PIW = 0x44, PUW = 0x54, PVW = 0x58;

const f = Math.fround;
const bitsBuf = new DataView(new ArrayBuffer(4));
const f32Bits = (v) => { bitsBuf.setFloat32(0, v, true); return bitsBuf.getUint32(0, true); };
const f32FromBits = (b) => { bitsBuf.setUint32(0, b >>> 0, true); return bitsBuf.getFloat32(0, true); };
const signBit = (v) => { const b = new DataView(new ArrayBuffer(4)); b.setFloat32(0, v, true); return b.getUint32(0, true) >>> 31; };
const negate = (v) => { const b = new DataView(new ArrayBuffer(4)); b.setFloat32(0, v, true); b.setUint32(0, b.getUint32(0, true) ^ 0x80000000, true); return b.getFloat32(0, true); };

/** One vertex record as the walk reads it, i.e. before the walk writes anything back. */
export function vertex(bytes, at = 0) {
  const d = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return {
    x: d.getFloat32(at + PX, true),
    y: d.getFloat32(at + PY, true),
    w: d.getFloat32(at + PW, true),
    u: d.getFloat32(at + PU, true),
    v: d.getFloat32(at + PV, true),
  };
}

/** Stage 1 (0x144393..0x1443e0, once per vertex): 1/w into +0x44, u/w into +0x54, v/w into +0x58. */
export function divide(v) {
  const iw = 1 / v.w;                     // fld [v+0x28]; fdivr 1.0 -- the exact double, narrowed by the store
  return { iw: f(iw), uw: f(v.u * iw), vw: f(v.v * iw) };   // the products use the double, not the narrowed copy
}

/** Stage 2 (0x1443e1..0x144407): y_a - y_d, y_a - y_b, y_d - y_b, at 0x1962ec / 0x1962f0 / 0x1962f4. */
export function edgeDiffs(a, d, b) {
  return { ad: f(a.y - d.y), ab: f(a.y - b.y), db: f(d.y - b.y) };
}

/**
 * Stage 3 (0x144451..0x144502): order the three vertices by y.
 *
 * The vertices live in esi/edi/ebp -- top, mid, bottom -- with the three pairwise differences beside them, and the walk
 * never compares two y values: it tests the sign bit of a difference it already has, and each of the three conditional
 * swaps negates the differences it can no longer trust and permutes the rest, which is exactly what swapping a pair of
 * vertices does to the three pairwise differences.  A negative zero counts as ordered here (`js` after `cmp ecx,0`
 * sees bit 31), so the sign is read from the bits, not from a `< 0` test.
 */
export function sortByY(a, d, b, diffs) {
  const v = [a, d, b];
  let ec = diffs.ad, f0 = diffs.ab, f4 = diffs.db;
  const swap = (i, j) => { const t = v[i]; v[i] = v[j]; v[j] = t; };
  if (!signBit(ec)) { swap(0, 1); ec = negate(ec); const t = f0; f0 = f4; f4 = t; }
  if (!signBit(f0)) { swap(0, 2); f0 = negate(f0); const t = ec; ec = negate(f4); f4 = negate(t); }
  if (!signBit(f4)) { swap(1, 2); f4 = negate(f4); const t = ec; ec = f0; f0 = t; }
  const before = { top: v[0], mid: v[1], bottom: v[2], dTopMid: ec, dTopBot: f0, dMidBot: f4 };
  // 0x144562..0x1445f5: the tie-break for two vertices on the same scanline.  When a y gap is degenerate (|d| <=
  // 0x3cb851ec = 0.0225) the two vertices it separates are ordered by *x* instead - larger first, compared as raw
  // unsigned dwords, so a negative x (sign bit set) counts as the larger one.  The bookkeeping is odd and the two
  // branches are *not* symmetric (measured against the listing, both copies of the block):
  //   mid against bottom (0x144562): the slot gets **-x of the mid vertex** (0x144582 writes -x(edi) over 0x1962f4);
  //   top against mid    (0x1445a8): the slot only gets **-its own value** (0x1445c6 reloads 0x1962ec, negates it and
  //     stores it back) - the difference is negated, not replaced by an x;
  // and in both branches the other two differences swap.  Downstream a degenerate slot is therefore not a y gap: the
  // row loop divides the x difference by it, which is where the original's huge slopes come from (vt 30:
  // (63.98 - 1.09e-5) / 1.09e-5 = -5.9e6 for the mid->bottom case, and a slope of 1/(+/-0) garbage for the top->mid
  // one, whose half then has no rows and leaves the stale global in place).  Returning the stored values keeps that
  // faithful.
  const tiny = (v) => (f32Bits(v) & 0x7fffffff) < 0x3cb851ec;
  const rawX = (v) => f32Bits(v.x) >>> 0;
  const minusX = (v) => f32FromBits(f32Bits(v.x) ^ 0x80000000);
  let tied = false;
  if (tiny(f4) && !(rawX(v[1]) > rawX(v[2]))) {          // 0x144562: mid against bottom
    f4 = minusX(v[1]);
    swap(1, 2);
    const t = ec; ec = f0; f0 = t;
    tied = true;
  }
  if (tiny(ec) && !(rawX(v[0]) > rawX(v[1]))) {          // 0x1445a8: top against mid
    ec = negate(ec);
    swap(0, 1);
    const t = f0; f0 = f4; f4 = t;
    tied = true;
  }
  return { top: v[0], mid: v[1], bottom: v[2], dTopMid: ec, dTopBot: f0, dMidBot: f4, before, tied };
}

/** Stage 4a (0x14440d..0x144502): 1/(y_d - y_a), computed before the sort from the caller's own a and d. */
export function edgeReciprocal(a, d) {
  const dy = d.y - a.y;
  return { dy: f(dy), inv: f(1 / dy) };
}

/** Stage 4b (0x144508..0x144528): t = (y_b - y_a) * (1/(y_d - y_a)) -- where vertex b sits along the a->d edge, 0..1. */
export function edgeParameter(a, b, inv) {
  return f((b.y - a.y) * inv);
}

/**
 * Stage 5 (0x144548..0x1448f4): the crossing x and the six per-pixel coefficients the rasteriser steps across a
 * scanline, all of them ratios of "how far across the triangle at vertex b's height":
 *   X  = (x_b - x_a) - (x_d - x_a) * t        the horizontal distance from the a->d edge to vertex b
 *   XU = (u/w_b - u/w_a) - (u/w_d - u/w_a) * t     and the same for u/w, v/w and 1/w
 * so the coefficients are XU/X, XV/X and XW/X -- the per-pixel change along a scanline -- and the two per-scanline
 * changes XD/dy and VD/dy, where XD = (u/w_d - u/w_a) - (x_d - x_a)*(XU/X) is what is left of the edge's own slope
 * after the scanline step is taken out.  The original computes the same quantities on the x87 stack, so every product
 * below is an exact double and every store is where the float32 narrowing happens.
 */
// The six coefficients, computed exactly as the shared tail does (0x1445fb..0x14468f and its copy for the other entry
// point, 0x144860..0x1448f4).  `acrossKey` is the screen axis the "how far across the triangle is b" ratio is taken on:
// 'x' when the edges are walked down the screen (the y is the parameter, so x is the across axis), 'y' for the
// degenerate-height path where the parameter is dx.  Returns the six values grouped by what they are.
function coefficientValues(va, vd, vb, t, inv, acrossKey) {
  const d = (q2, q1) => ddSub(fromF32(q2), fromF32(q1));       // q2 - q1, exactly (both are float32)
  const dAcross = d(vd[acrossKey], va[acrossKey]);             // the across axis' own a->d difference
  const across = (qb, qd, qa) => ddSub(d(qb, qa), ddMul(d(qd, qa), fromF32(t)));
  const X = across(vb[acrossKey], vd[acrossKey], va[acrossKey]);
  const XU = across(vb.uw, vd.uw, va.uw);
  const XV = across(vb.vw, vd.vw, va.vw);
  const XW = across(vb.iw, vd.iw, va.iw);
  const iX = toF32(ddDiv([1, 0], X));                          // 0x1962e8, narrowed like the original's store
  const perPixel = (x) => ddMul(x, fromF32(iX));               // the stored 1/X is what multiplies here
  const duPx = perPixel(XU), dvPx = perPixel(XV), dwPx = perPixel(XW);
  // the coefficients are stored narrowed, but the x87 stack keeps the *unnarrowed* product for the next multiply below
  const rest = (qd, qa, per) => ddSub(d(qd, qa), ddMul(dAcross, per));
  const perScan = (x) => toF32(ddMul(x, fromF32(inv)));
  return {
    X: toF32(X), iX,
    px: [toF32(duPx), toF32(dvPx), toF32(dwPx)],               // 0x1962fc, 0x196304, 0x19630c on the normal path
    sc: [perScan(rest(vd.uw, va.uw, duPx)),                    // 0x196300, 0x196308, 0x196310 on the normal path
         perScan(rest(vd.vw, va.vw, dvPx)),
         perScan(rest(vd.iw, va.iw, dwPx))],
  };
}

/// 0x1445fb..0x14468f: the parameter runs down the screen, so the across axis is x.
export function scanCoefficients(va, vd, vb, t, invX, invDy) {
  const v = coefficientValues(va, vd, vb, t, invDy, 'x');
  return {
    X: v.X, iX: v.iX,
    duPerPixel: v.px[0], dvPerPixel: v.px[1], dwPerPixel: v.px[2],
    duPerScan: v.sc[0], dvPerScan: v.sc[1], dwPerScan: v.sc[2],
  };
}

/// 0x144860..0x1448f4: the degenerate-height path.  The arithmetic is the same instruction sequence (the listing is a
/// byte-for-byte copy of the normal tail) but the parameter is dx and the across axis is y, and the six stores are
/// permuted: what the normal path writes as a per-pixel step lands in the per-scan slot and vice versa.
export function scanCoefficientsB(va, vd, vb, t, invDx) {
  const v = coefficientValues(va, vd, vb, t, invDx, 'y');
  return {
    X: v.X, iX: v.iX,
    duPerPixel: v.sc[0], dvPerPixel: v.sc[1], dwPerPixel: v.sc[2],
    duPerScan: v.px[0], dvPerScan: v.px[1], dwPerScan: v.px[2],
  };
}

/** All of the above in the original's order, for one triangle. */
export function edgeSetup(a, d, b) {
  const va = { ...a, ...divide(a) }, vd = { ...d, ...divide(d) }, vb = { ...b, ...divide(b) };
  const diffs = edgeDiffs(va, vd, vb);
  const sorted = sortByY(va, vd, vb, diffs);
  const dy = f(vd.y - va.y);
  // 0x14443f: a triangle whose a->d edge is horizontal (|dy| < 0x3cb851ec = 0.0225) leaves the walk at 0x144445 for
  // the second entry point 0x14469a, which parameterises by dx instead and walks the same sort/tie-break/tail.
  if ((f32Bits(dy) & 0x7fffffff) < 0x3cb851ec) {
    const dx = f(vd.x - va.x);
    // 0x1446a2..0x1446aa: a zero dx has nothing to interpolate along - the original jumps to the walk's return.
    if ((f32Bits(dx) & 0x7fffffff) === 0) {
      return { va, vd, vb, diffs, sorted, dy: dx, inv: Infinity, t: NaN, coef: null, path: 'B', noDraw: true };
    }
    const inv = f(1 / dx);
    const t = f((vb.x - va.x) * inv);                       // 0x14478d: t from the x's
    const coef = scanCoefficientsB(va, vd, vb, t, inv);
    return { va, vd, vb, diffs, sorted, dy: dx, inv, t, coef, path: 'B' };
  }
  const rec = edgeReciprocal(va, vd);
  const t = edgeParameter(va, vb, rec.inv);
  const coef = scanCoefficients(va, vd, vb, t, 0, rec.inv);
  return { va, vd, vb, diffs, sorted, dy: rec.dy, inv: rec.inv, t, coef, path: 'A' };
}
