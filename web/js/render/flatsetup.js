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
// It is a literal transcription on a small x87 stack model, because the routine carries values across its two halves
// in stack slots the geometry alone would not predict (the mid half writes into `st(2)` - the slot *below* the live
// pair - in one of its two modes).  `set(i, ..)` on a slot past the depth is what the original does, not a tidy-up.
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

const scratch = new DataView(new ArrayBuffer(8));

/** The low dword of a double, as `mov eax,ds:0x196164` reads a `fstp qword` slot. */
export function lowDword(v) {
  scratch.setFloat64(0, v, true);
  return scratch.getUint32(0, true);
}

/** The low dword of a float32, for the `cmp`/`ja` the sort does on the records' x fields. */
export function f32Bits(v) {
  scratch.setFloat32(0, v, true);
  return scratch.getUint32(0, true);
}

function negF32(v) {
  scratch.setFloat32(0, v, true);
  scratch.setUint32(0, scratch.getUint32(0, true) ^ 0x80000000, true);
  return scratch.getFloat32(0, true);
}

/** An 8-byte memory slot with the access widths the routine uses (a float32 store leaves the upper half alone). */
class Slot {
  constructor() { this.dv = new DataView(new ArrayBuffer(8)); }
  setF64(v) { this.dv.setFloat64(0, v, true); }
  getF64() { return this.dv.getFloat64(0, true); }
  setF32(v) { this.dv.setFloat32(0, v, true); }
  getF32() { return this.dv.getFloat32(0, true); }
  setI32(v) { this.dv.setInt32(0, v, true); }
  getI32() { return this.dv.getInt32(0, true); }
  getU32() { return this.dv.getUint32(0, true); }
}

/** The x87 register file: eight doubles and a top pointer, with real push/pop and `st(i)` addressing. */
class X87 {
  constructor() { this.st = new Float64Array(8); this.top = 0; }
  idx(i) { return (this.top + i) & 7; }
  get(i) { return this.st[this.idx(i)]; }
  set(i, v) { this.st[this.idx(i)] = v; }
  push(v) { this.top = (this.top - 1) & 7; this.st[this.top] = v; return v; }
  pop() { const v = this.st[this.top]; this.top = (this.top + 1) & 7; return v; }
  fxch(i) { const a = this.idx(0), b = this.idx(i); const t = this.st[a]; this.st[a] = this.st[b]; this.st[b] = t; }
}

/**
 * One 0x142876 call.  `recs` are the caller's three records in register order (eax, edx, ebx) as `{x, y}` float32;
 * `opt.rowTable` maps a scanline to the byte address of its row; `opt.stride` is [0x19615c] (640), `opt.colour` the
 * 16-bit fill and `opt.bias` the 16.16 bias.
 * Returns the runs in the order they are painted: `{scan, dst, count}`, `dst` the byte address of the first pixel.
 */
export function flatRuns(recs, opt) {
  const rowTable = opt.rowTable;
  const rowOf = (s) => (typeof rowTable === 'function' ? rowTable(s) : rowTable[s]);
  const stride = opt.stride;
  const runs = [];
  const x = new X87();
  const g = {};
  for (const a of ['b12c', 'b144', 'b14c', 'b148', 'b150', 'b160', 'b140', 'b134', 'b164', 'b16c', 'b174',
                   'b124', 'b11c', 'b13c']) g[a] = new Slot();

  let A = { x: recs[0].x, y: recs[0].y };
  let D = { x: recs[1].x, y: recs[1].y };
  let B = { x: recs[2].x, y: recs[2].y };
  const swap = (p, q) => [q, p];

  // --- 0x142877..0x1428a2: (A.y - D.y), (A.y - B.y), (D.y - B.y) as float32
  x.push(A.y); x.push(D.y); x.push(A.y);
  x.fxch(2); x.set(0, x.get(0) - D.y);
  x.fxch(1); x.set(0, x.get(0) - B.y);
  x.fxch(2); x.set(0, x.get(0) - B.y);
  x.fxch(1);
  g.b12c.setF32(Math.fround(x.pop()));
  g.b144.setF32(Math.fround(x.pop()));
  g.b14c.setF32(Math.fround(x.pop()));

  // --- 0x1428a9..0x1428dc
  if (g.b12c.getI32() >= 0) {
    [A, D] = swap(A, D);
    g.b12c.setF32(negF32(g.b12c.getF32()));
    const t = g.b144.getF32(); g.b144.setF32(g.b14c.getF32()); g.b14c.setF32(t);
  }
  // --- 0x1428de..0x14291d: this one *swaps and negates* the other two (0x1428fb..0x142919 reads both, flips both,
  // stores them crossed), because swapping A and B renames the A-D and D-B differences into each other
  if (g.b144.getI32() >= 0) {
    [A, B] = swap(A, B);
    g.b144.setF32(negF32(g.b144.getF32()));
    const ad = g.b12c.getF32(), db = g.b14c.getF32();
    g.b12c.setF32(negF32(db));
    g.b14c.setF32(negF32(ad));
  }
  // --- 0x14291f..0x142952
  if (g.b14c.getI32() >= 0) {
    [D, B] = swap(D, B);
    g.b14c.setF32(negF32(g.b14c.getF32()));
    const t = g.b12c.getF32(); g.b12c.setF32(g.b144.getF32()); g.b144.setF32(t);
  }
  // --- 0x142954..0x142998: near-equal y, ordered by x (unsigned compare of the float bits)
  if ((g.b14c.getU32() & 0x7fffffff) <= SORT_EPS) {
    if (!(f32Bits(D.x) > f32Bits(B.x))) {
      [D, B] = swap(D, B);
      g.b14c.setF32(negF32(g.b14c.getF32()));
      const t = g.b12c.getF32(); g.b12c.setF32(g.b144.getF32()); g.b144.setF32(t);
    }
  }
  // --- 0x14299a..0x1429e5
  if ((g.b12c.getU32() & 0x7fffffff) <= SORT_EPS) {
    if (!(f32Bits(A.x) > f32Bits(D.x))) {
      [A, D] = swap(A, D);
      g.b12c.setF32(negF32(g.b12c.getF32()));
      const t = g.b144.getF32(); g.b144.setF32(g.b14c.getF32()); g.b14c.setF32(t);
    }
  }

  // --- 0x1429e7..0x1429ff: the mid and bottom bounds, biased
  g.b16c.setF64(D.y + opt.bias);
  g.b174.setF64(B.y + opt.bias);

  // --- 0x142a07..0x142a19: st0 = (A.x - B.x)/(A.y - B.y), st1 = -(A.y - D.y)
  x.push(g.b12c.getF32());
  x.set(0, -x.get(0));
  x.push(A.x); x.set(0, x.get(0) - B.x);
  x.set(0, x.get(0) / g.b144.getF32());

  // --- 0x142a1b..0x142a46: the bounds to scanlines, and the top one (0x196164) too
  const scanMid = scanOf(g.b16c); g.b16c.setI32(scanMid);
  const scanBot = scanOf(g.b174); g.b174.setI32(scanBot);
  const xD = D.x;                                   // eax = [edi+0x20], read before the negations

  // --- 0x142a48..0x142a6a: both y differences positive in memory
  g.b12c.setF32(negF32(g.b12c.getF32()));
  g.b14c.setF32(negF32(g.b14c.getF32()));

  // --- 0x142a6c..0x142a86: x of the A-B edge at the mid scanline, into 0x196164 (and 0x196134 as float32)
  x.set(1, x.get(1) * x.get(0));                    // fmul st(1),st
  x.fxch(1);                                        // [dx, sAB]
  x.push(A.y + opt.bias);                           // fld [esi+0x24]; fadd [0x196154]
  x.fxch(1);                                        // [dx, A.y+bias, sAB]
  x.set(0, x.get(0) + A.x);                         // fadd [esi+0x20]
  x.fxch(1);                                        // [A.y+bias, xCross, sAB]
  g.b164.setF64(x.pop());                           // fstp qword [0x196164]
  g.b134.setF32(Math.fround(x.pop()));              // fstp dword [0x196134]

  // --- 0x142a8c..0x142abe: the mode
  let mode1;
  if ((g.b12c.getU32() & 0x7fffffff) < SORT_EPS) mode1 = true;        // 0x142a9e jb 0x142abc
  else if ((g.b14c.getU32() & 0x7fffffff) < SORT_EPS) mode1 = false;  // 0x142ab2 jb 0x142b2e
  else mode1 = !(f32Bits(g.b134.getF32()) < f32Bits(xD));             // 0x142ab4 jb 0x142b2e
  g.b158 = mode1 ? 1 : 2;

  let scan = scanOf(g.b164);
  g.b164.setI32(scan);
  const xAD = (xD - A.x) / g.b12c.getF32();         // (D.x - A.x)/(D.y - A.y), both positive
  const xDB = (B.x - xD) / g.b14c.getF32();         // (B.x - D.x)/(B.y - D.y)
  if (mode1) {
    g.b148.setF32(Math.fround(xAD));                // 0x142ae4
    g.b160.setF32(Math.fround(x.get(0)));           // sAB
    g.b150.setF32(Math.fround(x.pop()));            // sAB again
    g.b140.setF32(Math.fround(xDB));                // 0x142b23
  } else {
    g.b148.setF32(Math.fround(x.pop()));            // sAB into 0x196148
    g.b160.setF32(Math.fround(xAD));                // 0x142b60
    g.b150.setF32(Math.fround(xDB));                // 0x142b9b
    g.b140.setF32(g.b148.getF32());                 // 0x142ba5: 0x196140 = 0x196148
  }
  g.b13c.setI32(rowOf(scan));                       // the row table lookup the mode block does

  // --- 0x142bd2..0x142c07: the top half's two starting x's.
  // st0 = (scan - A.y) * s160 + A.x + bias (0x196124, the run's end), st1 = the s148 edge without the bias (start)
  x.push(scan - A.y);
  const d0 = x.pop();
  const p148 = d0 * g.b148.getF32() + A.x;
  const p160 = d0 * g.b160.getF32() + A.x;
  x.push(p148);
  x.push(p160 + opt.bias);
  g.b124.setF64(x.get(0));
  void p148;

  // --- 0x142c0d..0x142cbe: rows [top, mid)
  for (;;) {
    x.push(x.get(1) + opt.bias);                    // fld st(1); fadd [0x196154]
    const s = g.b164.getI32();
    if (s >= g.b16c.getI32()) { x.pop(); break; }   // 0x142c27 jae 0x142cc3
    g.b11c.setF64(x.pop());                         // 0x142c2d fstp qword [0x19611c]
    emit(s, g.b124.getU32(), g.b11c.getU32());
    x.set(0, x.get(0) + g.b160.getF32());           // 0x142c87
    x.fxch(1);
    x.set(0, x.get(0) + g.b148.getF32());           // 0x142c8f
    x.fxch(1);
    g.b124.setF64(x.get(0));                        // 0x142c97
    g.b164.setI32(s + 1);
    g.b13c.setI32(g.b13c.getI32() + stride);
  }

  // --- 0x142cc6..0x142cfa: the mid half's first edge, from the mid vertex
  x.push(scanMid - D.y);                            // fld [ebp+0x24]; fisubr [0x196164]
  x.set(0, x.get(0) * (mode1 ? g.b140.getF32() : g.b150.getF32()));
  x.set(0, x.get(0) + xD);                          // fadd [ebp+0x20]
  if (mode1) {
    // 0x142cf1..0x142cfa: no bias here - the loop head adds it to whichever edge it copies
    x.set(2, x.get(0)); x.pop();                    // fstp st(2) - into the slot below the live pair
  } else {
    x.set(0, x.get(0) + opt.bias);                  // 0x142ce1 fadd [0x196154] (this branch does bias it)
    g.b124.setF64(x.get(0));                        // 0x142ce7 fst qword [0x196124]
    const v = x.get(0); x.set(1, v); x.pop();       // 0x142ced fstp st(1)
  }

  // --- 0x142cfc..0x142dad: rows [mid, bottom)
  for (;;) {
    x.push(x.get(1) + opt.bias);                    // 0x142cfc fld st(1); fadd [0x196154]
    const s = g.b164.getI32();
    if (s >= g.b174.getI32()) { x.pop(); break; }   // 0x142d16 jae 0x142db2
    g.b11c.setF64(x.pop());                         // 0x142d1c
    emit(s, g.b124.getU32(), g.b11c.getU32());
    x.set(0, x.get(0) + g.b150.getF32());           // 0x142d76
    x.fxch(1);
    x.set(0, x.get(0) + g.b140.getF32());           // 0x142d7e
    x.fxch(1);
    g.b124.setF64(x.get(0));                        // 0x142d86
    g.b164.setI32(s + 1);
    g.b13c.setI32(g.b13c.getI32() + stride);
  }
  return runs;

  function emit(s, endFixed, startFixed) {
    const c1 = (endFixed + ROW_OFFSET) >>> 16;
    const c2 = (startFixed + COL_OFFSET) >>> 16;
    const count = (c1 - c2) | 0;
    if (opt.trace) opt.trace.push({ s, c1, c2, count, endFixed, startFixed,
                                   end: g.b124.getF64(), start: g.b11c.getF64(),
                                   st0: x.get(0), st1: x.get(1), st2: x.get(2), mode: g.b158 });
    if (count > 0 && count <= MAX_RUN) {
      runs.push({ scan: s, dst: g.b13c.getI32() + 2 * c2, count });
    }
  }
  function scanOf(slot) { return ((slot.getU32() + ROW_OFFSET) >>> 16) | 0; }
}
