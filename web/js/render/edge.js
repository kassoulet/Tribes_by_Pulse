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

export const PX = 0x20, PY = 0x24, PW = 0x28, PU = 0x2c, PV = 0x30;
export const PIW = 0x44, PUW = 0x54, PVW = 0x58;

const f = Math.fround;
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
  return { top: v[0], mid: v[1], bottom: v[2], dTopMid: ec, dTopBot: f0, dMidBot: f4 };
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

/** All of the above in the original's order, for one triangle. */
export function edgeSetup(a, d, b) {
  const va = { ...a, ...divide(a) }, vd = { ...d, ...divide(d) }, vb = { ...b, ...divide(b) };
  const diffs = edgeDiffs(va, vd, vb);
  const sorted = sortByY(va, vd, vb, diffs);
  const rec = edgeReciprocal(va, vd);
  const t = edgeParameter(va, vb, rec.inv);
  return { va, vd, vb, diffs, sorted, dy: rec.dy, inv: rec.inv, t };
}
