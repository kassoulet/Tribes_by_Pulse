// tribesfi -- the flat polygon filler 0x142876: three screen-space vertices in, horizontal runs out.
//
// The flat entry 0x131f80 hands this address to the prep 0x131b00 as its rasteriser (`mov ecx,0x142876` at 0x131fe6
// and 0x132012), so it is reached through a function pointer; there is no direct `call` to it anywhere.  It reads only
// the screen fields of the three vertex records - +0x20 x, +0x24 y, both float32 - and paints 16-bit pixels itself
// through the row table at 0x1c4cf0 (indexed by scanline, dword per line) with the colour the entry put in 0x196100.
//
// The pixel writing is span.js's fillRun (already exact against the frames): a run is `count` pixels of one colour
// from a byte address, one WORD first when the address is not dword aligned and then four bytes at a time.  This
// module is the *setup* that computes those runs, which is what frame.js used to take from the capture.
//
// The routine keeps its two edges on the x87 stack: the run's end (biased) and its start (not biased).  At the mid
// vertex it replaces one of them and lets the other carry on; which one is the mode.  An earlier version of this file
// simulated the stack instruction by instruction; the two give the same runs (NOTES, Session 105).
//
// The layout of the listing:
//   0x142877..0x1428a2   three y differences (A-D, A-B, D-B), stored as float32 in 0x19612c / 0x196144 / 0x19614c
//   0x1428a9..0x142952   a three-comparison sort of (A, D, B) by y, differences kept in step (swap or negate)
//   0x142954..0x1429e5   two near-equal-y tie-breaks (|dy| <= 0.0225) that order that pair by x
//   0x1429e7..0x142a86   the scanline bounds - the low dword of (y + 1.5*2^36), (fixed + 0xfff0) >>> 16 - and the
//                        A-B slope with the x where that edge crosses the mid scanline
//   0x142a8c..0x142baf   mode 1 or 2, then the two x steps per half (a near-horizontal A-D or D-B edge forces one)
//   0x142bd2..0x142cbe   top half, rows [top, mid): the A-D edge (start) and the A-B edge (end)
//   0x142cc5..0x142db7   bottom half, rows [mid, bottom): the D-B edge and the A-B edge continued
//
// The run's start column is (fixed + 0xffe0) >>> 16 and its end (fixed + 0xfff0) >>> 16 - the two ends use different
// offsets.  A width of zero or less, or more than 1000, paints nothing: that is the only clipping in this routine, so
// a run that ends past the row still writes (the frame check found no such run in the frames captured).

export const BIAS_16 = 1.5 * 2 ** 36;   // [0x196154], confirmed by re/flatref.py
export const MAX_RUN = 1000;            // 0x3e8, the width guard
export const SORT_EPS = 0x3cb851ec;     // the float bits of 0.0225, compared as an unsigned integer
const ROW_OFFSET = 0xfff0;              // 0x142a27 / 0x142c39 / 0x142d28
const COL_OFFSET = 0xffe0;              // 0x142c42 / 0x142d31

const asDouble = new Float64Array(1), asFloat = new Float32Array(asDouble.buffer), asBits = new Uint32Array(asDouble.buffer);

/** The low dword of a double, as `mov eax,ds:0x196164` reads a `fstp qword` slot. */
export function lowDword(v) {
  asDouble[0] = v;
  return asBits[0];
}

/** The low dword of a float32, for the `cmp`/`ja` the sort does on the records' x fields. */
export function f32Bits(v) {
  asFloat[0] = v;
  return asBits[0];
}

const negF32 = (v) => -v;                                         // `xor 0x80000000` on a float32
const negative = (v) => f32Bits(v) >>> 31 !== 0;                  // `test` + `js` on the stored dword: -0 counts
const nearlyZero = (v) => (f32Bits(v) & 0x7fffffff) <= SORT_EPS;
const f32 = Math.fround;

/** A biased coordinate's low dword to its scanline. */
const scanOf = (biased) => (lowDword(biased) + ROW_OFFSET) >>> 16;

/**
 * One 0x142876 call.  `recs` are the caller's three records in register order (eax, edx, ebx) as `{x, y}` float32;
 * `opt.rowTable` maps a scanline to the byte address of its row; `opt.stride` is [0x19615c] (640) and `opt.bias` the
 * 16.16 bias.
 * Returns the runs in the order they are painted: `{scan, dst, count}`, `dst` the byte address of the first pixel.
 */
export function flatRuns(recs, opt) {
  const { rowTable, stride, bias } = opt;
  let [A, D, B] = recs, t;

  // --- 0x142877..0x1428a2: the three y differences, stored as float32
  let AD = f32(A.y - D.y), AB = f32(A.y - B.y), DB = f32(D.y - B.y);

  // --- 0x1428a9..0x142952: sort by y, the differences kept in step
  if (!negative(AD)) { t = A; A = D; D = t; AD = negF32(AD); t = AB; AB = DB; DB = t; }
  // this one *swaps and negates* the other two (0x1428fb..0x142919): swapping A and B renames the A-D and D-B
  // differences into each other
  if (!negative(AB)) { t = A; A = B; B = t; AB = negF32(AB); t = AD; AD = negF32(DB); DB = negF32(t); }
  if (!negative(DB)) { t = D; D = B; B = t; DB = negF32(DB); t = AD; AD = AB; AB = t; }
  // --- 0x142954..0x1429e5: near-equal y, ordered by x (unsigned compare of the float bits)
  // the first one loads D's x over the difference (0x142968) and stores its negative as D-B (0x14297c): the slot is no
  // y gap from then on, so the mode test below does not see a flat bottom
  if (nearlyZero(DB) && !(f32Bits(D.x) > f32Bits(B.x))) { t = D; D = B; B = t; DB = negF32(t.x); t = AD; AD = AB; AB = t; }
  if (nearlyZero(AD) && !(f32Bits(A.x) > f32Bits(D.x))) { t = A; A = D; D = t; AD = negF32(AD); t = AB; AB = DB; DB = t; }

  // --- 0x1429e7..0x142a86: the scanlines, and the A-B edge's slope and x at the mid vertex
  const scanMid = scanOf(D.y + bias), scanBot = scanOf(B.y + bias);
  let scan = scanOf(A.y + bias);
  const slopeAB = (A.x - B.x) / AB;
  const crossX = f32(-AD * slopeAB + A.x);
  AD = negF32(AD); DB = negF32(DB);                 // both positive now (0x142a48..0x142a6a)

  // --- 0x142a8c..0x142abe: the mode.  1: the A-B edge is the run's end; 2: it is the start
  let mode;
  if ((f32Bits(AD) & 0x7fffffff) < SORT_EPS) mode = 1;                 // 0x142a9e
  else if ((f32Bits(DB) & 0x7fffffff) < SORT_EPS) mode = 2;            // 0x142ab2
  else mode = f32Bits(crossX) < f32Bits(D.x) ? 2 : 1;                  // 0x142ab4
  const stepAB = f32(slopeAB), stepAD = f32((D.x - A.x) / AD), stepDB = f32((B.x - D.x) / DB);

  const runs = [];
  let row = (typeof rowTable === 'function' ? rowTable(scan) : rowTable[scan]) | 0;
  const emit = (endBiased, startBiased) => {
    const start = (lowDword(startBiased) + COL_OFFSET) >>> 16;
    const count = ((lowDword(endBiased) + ROW_OFFSET) >>> 16) - start;
    if (count > 0 && count <= MAX_RUN) runs.push({ scan, dst: row + 2 * start, count });
    scan++;
    row += stride;
  };

  // --- 0x142bd2..0x142cbe: rows [top, mid)
  const endStep = mode === 1 ? stepAB : stepAD, startStep = mode === 1 ? stepAD : stepAB;
  let start = (scan - A.y) * startStep + A.x;
  let end = (scan - A.y) * endStep + A.x + bias;
  while (scan < scanMid) {
    emit(end, start + bias);
    end += endStep; start += startStep;
  }

  // --- 0x142cc6..0x142cfa: the D-B edge takes over one of the two ends, from the mid vertex, at the scanline reached
  // (0x142cc9; past scanMid when the tie-break put a lower vertex on top)
  const fresh = (scan - D.y) * stepDB + D.x;
  if (mode === 1) start = fresh; else end = fresh + bias;

  // --- 0x142cfc..0x142dad: rows [mid, bottom)
  const endStep2 = mode === 1 ? stepAB : stepDB, startStep2 = mode === 1 ? stepDB : stepAB;
  while (scan < scanBot) {
    emit(end, start + bias);
    end += endStep2; start += startStep2;
  }
  return runs;
}
