// tribesfi -- the affine triangle rasteriser (0x145386, and 0x1438da which is the same routine with its globals 0x19c
// lower, no mip block and the byte-texture span loop 0x144346 at the end instead of the 16-bit one 0x145eb7).
//
// A record here has no w: +0x20 x, +0x24 y (screen, float32), +0x2c u, +0x30 v (the texture coordinate), and the
// coordinate is interpolated linearly in screen space -- affine, unlike the perspective family of edge.js/rowLoop.js.
// The caller hands three records in eax/edx/ebx and a material in ecx; the material is a texel table address at +0 and
// the three coarser mip tables at +4/+8/+0xc (a zero at +4 means there are none, and 0x1438da never looks).
//
// The routine is one self-contained triangle walk, ported here as setup + rows:
//   1. three y differences, then the a->d height test that sends a flat top pair to the dx-parameterised entry
//      0x1455e0
//   2. the affine coefficients (0x1454bf..0x1455d9): the same "how far across the triangle at b's height" ratios
//      edge.js computes, with u/v in place of u/w, v/w and 1/w
//   3. the mip choice (0x1457e5..0x1458bc): the larger of the per-pixel and per-scan steps, in 16.16, picks one of
//      four texel tables, and mips 1..3 also scale u, v and all four coefficients by a fixed factor
//   4. the sort by y and the two edge configurations, shared with edge.js (0x145414..0x145587)
//   5. the row loop (0x145bf2..0x145ea8): two edge x values per scanline, the span between them, and the texture
//      coordinate at the span's left end, all converted to the walker's 40-bit form
//
// The arithmetic is plain float64, which is what the x87 produces at the control word the demo leaves set (see
// edge.js).  Two things are easy to get wrong here and were: each slope exists twice -- the *stored* float32 the row
// loop advances by, and the unrounded quotient the per-scan attribute steps are built from -- and the divisors are the
// sort's differences, not the y gaps, so a tie-broken vertex pair divides by the value the tie-break left there.

import { sortByY } from './edge.js';
import { BIAS_16 } from './span.js';

export const ROW_STRIDE = 640;        // [0x1962e0], the caller's row stride
const TINY = 0x3cb851ec;              // 0.0225: "these two vertices are on the same scanline"
const LEFT_END = 0xffe0;              // the 16.16 offset the slot-2 column conversion adds (0x145c26)
const RIGHT_END = 0xfff0;             // ... and the one slot 1 adds (0x145c1d)

export const MIP_SCALE = [1, 0.5, 0.25, 0.125];   // [0x196464], [0x196468], [0x19646c]; mip 0 is not scaled

const f32 = Math.fround;
const bits = new DataView(new ArrayBuffer(4));
const f32Bits = (v) => { bits.setFloat32(0, v, true); return bits.getUint32(0, true); };
const scratch = new Float64Array(1);
const scratchBits = new Uint32Array(scratch.buffer);

/** The low dword of a biased double: the original's own 16.16 fixed form (see span.js's `fixed`). */
export function lowDword(value) {
  scratch[0] = value;
  return scratchBits[0] >>> 0;
}

/** `mov esi,[acc]; shl esi,16` / `mov cl,[acc+2]`: one 40-bit walker coordinate out of its biased double. */
export function walkerBiased(biased) {
  const d = lowDword(biased);
  return { step: ((d & 0xffff) << 16) >>> 0, integer: (d >>> 16) & 0xff };
}

/** The same for a value that does not carry the bias yet. */
export function walker(value) {
  return walkerBiased(value + BIAS_16);
}

/** A vertex record as the walk reads it (0x20/0x24/0x2c/0x30). */
export function affineVertex(bytes, at = 0) {
  const d = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return {
    x: d.getFloat32(at + 0x20, true),
    y: d.getFloat32(at + 0x24, true),
    u: d.getFloat32(at + 0x2c, true),
    v: d.getFloat32(at + 0x30, true),
  };
}

/** The material's four table addresses and the mip flag, out of the 0x40-byte record the caller passes in ecx. */
export function affineMaterial(bytes) {
  const d = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return {
    tables: [d.getUint32(0, true), d.getUint32(4, true), d.getUint32(8, true), d.getUint32(0xc, true)],
    mips: d.getUint32(4, true) !== 0,
  };
}

/**
 * Stages 1-4 for one triangle: the coefficients, the mip level, the sort and the configuration.
 * Returns { path: 'rows', ... } or { path: 'flat' | 'edge-on' } for the two early exits.
 */
export function affineSetup(a, d, b, mat, opt = {}) {
  const mipmapped = opt.mipmapped !== false;
  const diffs = { ad: f32(a.y - d.y), ab: f32(a.y - b.y), db: f32(d.y - b.y) };
  const sorted = sortByY(a, d, b, diffs);
  // 0x1453e8: a flat top edge leaves for the dx-parameterised entry point 0x1455e0.  That path solves the same affine
  // plane with the x and y roles swapped (t = 1/(d.x-a.x), tb from b.x-a.x, X = (b.y-a.y) - (d.y-a.y)*tb), so its
  // gradients come out as du/dy in the per-x slot and du/dx in the per-y slot; its four trailing `fxch`s put them
  // back into the layout the shared mip/sort/row code reads.  The net setup is the same four gradients, computed
  // without dividing by the (near-zero) top-edge y gap.
  let t, tb, X, duPx, dvPx, duSc, dvSc;
  if (opt.storedRatios) {
    const g = storedGradients(a, d, b, (f32Bits(diffs.ad) & 0x7fffffff) < TINY);
    if (!g) return { path: 'edge-on', sorted, diffs };
    ({ duPx, dvPx, duSc, dvSc } = g);
  } else
  if ((f32Bits(diffs.ad) & 0x7fffffff) < TINY) {
    const dxAD = f32(d.x - a.x);
    if ((f32Bits(dxAD) & 0x7fffffff) === 0) return { path: 'edge-on', sorted, diffs };   // 0x1455ee: popa; ret
    t = 1 / (d.x - a.x);
    tb = (b.x - a.x) * t;
    X = (b.y - a.y) - (d.y - a.y) * tb;
    if (X === 0) return { path: 'edge-on', sorted, diffs };         // 0x1456ee: nothing to interpolate across
    const iX = 1 / X;
    const gu = (b.u - (a.u + (d.u - a.u) * tb)) * iX;               // du/dy
    const gv = (b.v - (a.v + (d.v - a.v) * tb)) * iX;               // dv/dy
    duPx = ((d.u - a.u) - (d.y - a.y) * gu) * t;                    // du/dx
    dvPx = ((d.v - a.v) - (d.y - a.y) * gv) * t;                    // dv/dx
    duSc = gu;
    dvSc = gv;
  } else {
    // 0x14540c: t = 1 / (d.y - a.y), the a->d edge's reciprocal height
    t = 1 / (d.y - a.y);
    // 0x1454bf: where vertex b sits along that edge, then "how far across the triangle is b" in x, u and v.  x is
    // (b.x-a.x) minus (d.x-a.x)*tb, the attributes are b minus (a plus (d-a)*tb) -- the original adds the a value back
    // before subtracting on the attribute side only.
    tb = (b.y - a.y) * t;
    X = (b.x - a.x) - (d.x - a.x) * tb;
    if (X === 0) return { path: 'edge-on', sorted, diffs };         // 0x1454ec: nothing to interpolate across
    const iX = 1 / X;
    duPx = (b.u - (a.u + (d.u - a.u) * tb)) * iX;
    dvPx = (b.v - (a.v + (d.v - a.v) * tb)) * iX;
    duSc = ((d.u - a.u) - (d.x - a.x) * duPx) * t;
    dvSc = ((d.v - a.v) - (d.x - a.x) * dvPx) * t;
  }

  // 0x1457e5..0x1458bc: the mip level.  Both steps are summed, biased into 16.16 and compared with 2, 4 and 8 texels
  // per pixel; a coarser level swaps the table and scales the coordinate and its steps down with it.
  const { top, mid, bottom } = sorted;
  let table = mat.tables[0], scale = 1;
  if (mipmapped && mat.mips) {
    const perPixel = lowDword(Math.abs(duPx) + Math.abs(dvPx) + BIAS_16);
    const perScan = lowDword(Math.abs(duSc) + Math.abs(dvSc) + BIAS_16);
    const step = Math.max(perPixel, perScan) >>> 0;
    const level = step <= 0x20000 ? 0 : step <= 0x40000 ? 1 : step <= 0x80000 ? 2 : 3;
    if (level > 0) { table = mat.tables[level]; scale = MIP_SCALE[level]; }
  }
  const s = (x) => (scale === 1 ? x : x * scale);                  // 0x145890..0x1458bc
  const uPx = s(duPx), vPx = s(dvPx), uSc = s(duSc), vSc = s(dvSc);
  const uTop = f32(top.u * scale), vTop = f32(top.v * scale);
  const uMid = f32(mid.u * scale), vMid = f32(mid.v * scale);

  // 0x145912..0x1459b9: the general (top -> bottom) edge and where it is at the mid vertex's height.  The divisors are
  // the sort's own differences, not the y gaps: when two vertices share a scanline the tie-break has replaced that
  // difference, and the slope is divided by whatever ended up there (see edge.js).
  const slopeTB = (top.x - bottom.x) / sorted.dTopBot;
  const xMidLine = f32(-sorted.dTopMid * slopeTB + top.x);        // 0x1963cc
  const tiny = (v) => (f32Bits(v) & 0x7fffffff) < TINY;
  const config = tiny(sorted.dTopMid) ? 1
    : tiny(sorted.dMidBot) ? 2
      : f32Bits(xMidLine) < f32Bits(mid.x) ? 2 : 1;
  const slopeTBf = f32(slopeTB);                                  // 0x196434 and 0x196424

  // The two halves of the walk carry one edge in each of two slots: the first slot is the span's right end (painted
  // from, 0x145c1d) and the second its left end (0x145c26).  Which edge is which is the configuration:
  //   config 1 (0x1459f7): right = top->bottom, left = top->mid, and the attributes ride on top->mid;
  //   config 2 (0x145aa5): right = top->mid, left = top->bottom, and they ride on top->bottom.
  // Below the mid vertex the mid->bottom edge takes one slot and the other carries on.
  const slopeTM = (mid.x - top.x) / -sorted.dTopMid;               // 0x1963ec in config 1
  const slopeMB = (bottom.x - mid.x) / -sorted.dMidBot;            // 0x1963e4 / 0x196424
  let slopeR, slopeL, duL, dvL;
  if (config === 1) {
    slopeR = slopeTB; slopeL = slopeTM;
    duL = uPx * slopeTM + uSc;                                    // 0x196404
    dvL = vPx * slopeTM + vSc;                                    // 0x196410
  } else {
    slopeR = slopeTM; slopeL = slopeTB;
    duL = uPx * slopeTB + uSc;
    dvL = vPx * slopeTB + vSc;
  }
  const duMB = config === 1 ? uPx * slopeMB + uSc : duL;         // 0x1963f0
  const dvMB = config === 1 ? vPx * slopeMB + vSc : dvL;         // 0x196408

  return {
    path: 'rows', sorted, diffs, config, table, scale,
    // the unrounded slopes the per-scan steps above were built from ...
    slopeR, slopeL,
    // ... and the float32 copies the row loop advances by (0x145cc9..0x145ce1)
    slopeRf: f32(slopeR), slopeLf: f32(slopeL), slopeMBf: f32(slopeMB),
    duPx: uPx, dvPx,
    duLf: f32(duL), dvLf: f32(dvL),      // 0x196404 / 0x196410
    duMBf: f32(duMB), dvMBf: f32(dvMB),  // 0x1963f0 / 0x196408
    uTop, vTop, uMid, vMid,
    // 0x145918..0x145948: the four per-pixel steps patched into the span loop, as 16.16 against the same bias
    steps: stepsOf(uPx, vPx),
  };
}

/** The gradients as 0x149fa6 takes them (0x149fea..0x14a26c): the same plane as affineSetup's, but the reciprocals, the
 *  ratio and the four results go through float32 stores.  `flat` swaps the roles of x and y (0x14a277). */
function storedGradients(a, d, b, flat) {
  const [p, q] = flat ? ['y', 'x'] : ['x', 'y'];
  const run = d[q] - a[q];
  if (f32(run) === 0) return null;
  const t = f32(1 / run);
  const tb = f32((b[q] - a[q]) * t);
  const X = (b[p] - a[p]) - (d[p] - a[p]) * tb;
  if (f32(X) === 0) return null;
  const iX = f32(1 / X);
  const solve = (k) => {
    const along = d[k] - a[k];
    const first = ((b[k] - a[k]) - along * tb) * iX;
    return [f32(first), f32((along - (d[p] - a[p]) * first) * t)];
  };
  const [u1, u2] = solve('u'), [v1, v2] = solve('v');
  return flat ? { duPx: u2, dvPx: v2, duSc: u1, dvSc: v1 } : { duPx: u1, dvPx: v1, duSc: u2, dvSc: v2 };
}

/** The span loop's patched immediates: `shl` of the low dword, and the integer byte above it (0x145918..0x145948). */
export function stepsOf(uPx, vPx) {
  const u = lowDword(uPx + BIAS_16), v = lowDword(vPx + BIAS_16);
  return { du: ((u & 0xffff) << 16) >>> 0, duc: (u >>> 16) & 0xff, dv: ((v & 0xffff) << 16) >>> 0, dvc: (v >>> 16) & 0xff };
}

/** Scanline of a y, and column of an edge x: the same (lo + 0xfff0) >>> 16 the perspective walk uses. */
export function lineOf(y) {
  return (lowDword(y + BIAS_16) + RIGHT_END) >>> 16;
}

/** Column of an edge x that already carries the bias (0x145c1d / 0x145c26). */
const columnOf = (biased, end) => (lowDword(biased) + end) >>> 16;

/**
 * Stage 5: walk the triangle's scanlines and give one entry per row that draws:
 *   { row, addr, left, right, width, u, v }
 * `u`/`v` are the row's starting 40-bit walker coordinates ({ step, integer }) and `width = right - left` is the
 * count the span loop runs, painting `[left, right)` from the right end leftwards.
 *
 * The running values stay in the x87's precision: the first slot's x carries the bias from 0x145bd6 on, the second
 * slot's does not (its biased copy is made per row, 0x145bf2, while the plain one is what the row's corner
 * correction subtracts at 0x145c51), and the attribute pair carries the bias like the first slot.
 */
export function affineRows(setup, rowTable, leftEnd = LEFT_END) {
  if (setup.path !== 'rows') return [];
  const { top, mid, bottom } = setup.sorted;
  const addrOf = typeof rowTable === 'function' ? rowTable : (r) => rowTable[r];
  const rowTop = lineOf(top.y), rowMid = lineOf(mid.y), rowBot = lineOf(bottom.y);
  const { duPx, dvPx } = setup;

  // 0x145b9c / 0x145ba4 load the *stored* float32 slopes, so the entry x's use those, not the unrounded ones
  const entryX = (slope, row) => slope * (row - top.y) + top.x;
  let xR = entryX(setup.slopeRf, rowTop) + BIAS_16;                // 0x1963fc
  let xL = entryX(setup.slopeLf, rowTop);                          // 0x1963f4 / st(3)
  let uB = setup.duLf * (rowTop - top.y) + setup.uTop + BIAS_16;
  let vB = setup.dvLf * (rowTop - top.y) + setup.vTop + BIAS_16;

  const rows = [];
  const emit = (row, xRight, xLeftBare, uE, vE) => {
    const right = columnOf(xRight, RIGHT_END);
    const left = columnOf(xLeftBare + BIAS_16, leftEnd);
    const width = (right - left) | 0;
    if (width <= 0 || width > 1000) return;                    // 0x145c39 jae / 0x145c45 jl: nothing to draw
    const corner = left - xLeftBare;                             // 0x145c4b: the integer column, not the edge
    rows.push({ row, addr: addrOf(row), left, right, width,
                u: walkerBiased(duPx * corner + uE), v: walkerBiased(dvPx * corner + vE) });
  };

  // 0x145bf2..0x145d12: rows top..mid-1, the first slot on the right, the second on the left
  let row = rowTop;
  for (; row < rowMid; row++) {
    emit(row, xR, xL, uB, vB);
    xR += setup.slopeRf; uB += setup.duLf; vB += setup.dvLf; xL += setup.slopeLf;
  }

  // 0x145d17..0x145ea8: rows mid..bot-1.  The mid -> bottom edge starts at the mid vertex (0x145d45 / 0x145d2c) and
  // the other slot keeps its accumulator.  Which of the two is the right end is the configuration again: in config 1
  // the top -> bottom edge carries on as the right end and the mid -> bottom edge takes the left, in config 2 it is
  // the other way round (0x145d3b writes the first slot only in config 2, so in config 1 the first slot still holds
  // the value the first half left there -- the captured columns confirm it).
  // The row counter goes on from where it is (0x145d1d reads 0x196438): in a sliver the tie-break by x can leave the top vertex a
  // line below the middle one, and then the counter is already past it.
  let xMB = setup.slopeMBf * (row - mid.y) + mid.x;
  let uMB = setup.duMBf * (row - mid.y) + setup.uMid + BIAS_16;
  let vMB = setup.dvMBf * (row - mid.y) + setup.vMid + BIAS_16;
  // The attributes ride on the left end: in config 1 that end becomes the mid -> bottom edge, so they restart from
  // the mid vertex (0x145d52..0x145d86); in config 2 it is still the top -> bottom edge and they carry on.
  // A right end carries the bias in its running value (0x145d35), a left end does not, and the sums round accordingly.
  if (setup.config === 2) { uMB = uB; vMB = vB; xMB += BIAS_16; }
  for (; row < rowBot; row++) {
    if (setup.config === 1) emit(row, xR, xMB, uMB, vMB);       // right: the continuing top -> bottom x
    else emit(row, xMB, xL, uMB, vMB);                          // right: the fresh mid -> bottom x
    xMB += setup.slopeMBf; uMB += setup.duMBf; vMB += setup.dvMBf;
    xR += setup.slopeRf; xL += setup.slopeLf;
  }
  return rows;
}
