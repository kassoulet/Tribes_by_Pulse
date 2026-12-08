// tribesfi -- the span edge walk's scanline loop (0x14491a..0x1451a5): the part that turns one triangle into rows.
//
// edge.js has already sorted the three vertices by y and computed the six coefficients the pixel loops step with.
// What comes next is this module: for every scanline of the triangle it works out the two edge columns, the
// perspective attributes at the span's start, and hands the row to the pixel loops.
//
// Three of the original's coordinate conventions meet here, and all three have to be reproduced exactly:
//
//   * scanline numbers.  A y becomes a row by adding 1.5 * 2^36 (BIAS_16, [0x1962d8]) and keeping the low dword of
//     the double: that dword *is* the 16.16 fixed value of y, so (lo + 0xfff0) >>> 16 rounds to the scanline the
//     vertex sits on (0x144930..0x14494e does it for the mid and bottom vertices, 0x144d03/0x144fb4 for an edge's
//     x).  The same trick on an edge x gives the column the span starts at.
//   * the attributes.  u/w, v/w and 1/w are *planar* in screen space: along an edge they change by
//     (per-pixel step * dx/dy + per-scan step) per scanline -- that is what the coefficient block's per-scan
//     values measure (0x144a4d..0x144a7f).  The pixel loops then divide u/w by 1/w at the start of a block.
//   * the texel walker.  A texel coordinate is 40 bits across cl:esi (u) and ch:ebp (v): a 16.16 fraction in
//     bits 16..31 of the register and the integer texel in the byte above it, read out of the biased double
//     (`mov esi,[0x19633c]; shl esi,16; mov cl,[0x19633e]`).  span.js walks it; this module only computes where
//     each block starts and how fast it moves.
//
// Per-pixel step vs per-block step: the row loop computes, at the span's start, the texel coordinate U = u/w and
// the coordinate U16 sixteen pixels along, and adds (U16 - U) *per pixel*.  Encoded against 1.5 * 2^40 ([0x1963bc],
// BIAS_24) and shifted left 16 by the loops, that value is exactly (U16 - U) / 16 in the walker's units: 16 pixels
// of the span's slope, one pixel of step.  So the driver's step is the 16-pixel difference divided by 16 by the
// encoding itself -- there is no divide by 16 in the code.

import { edgeSetup } from './edge.js';
import { BIAS_16, drawBlockTexelFold } from './span.js';

export const BIAS_24 = 1.5 * 2 ** 40;      // [0x1963bc], the block step's bias
export const BLOCK_PIXELS = 16;            // [0x1963c0], the step scale (du16 = duPerPixel * 16)
export const ROW_STRIDE = 640;             // [0x1962e0] (set from the caller's eax at 0x144378)
export const FIXED_OFFSET = 0xfff0;        // the "-1 scanline, round up" the row/column conversion adds

const scratch = new Float64Array(1);
const scratchBits = new Uint32Array(scratch.buffer);
const f32 = Math.fround;
const f32View = new DataView(new ArrayBuffer(4));

/** The float32 bit pattern of a value, as the original's `mov`/`and`/`cmp` sees it (0x1962ec is a DWORD float). */
const bitsOf = (v) => { f32View.setFloat32(0, v, true); return f32View.getUint32(0, true); };

/** The low dword of `value + bias`: the 16.16 fixed form the original stores and shifts (0x144930). */
export function lowDword(value, bias = BIAS_16) {
  scratch[0] = value + bias;
  return scratchBits[0] >>> 0;
}

/** The low dword of a double that already carries its bias -- what the walk reads out of 0x196334/0x19632c. */
export function lowBits(value) {
  scratch[0] = value;
  return scratchBits[0] >>> 0;
}

/** Scanline of a y coordinate, or column of an edge x: (lo + 0xfff0) >>> 16 (0x144948..0x14494e). */
export function lineOf(value) {
  return (lowDword(value) + FIXED_OFFSET) >>> 16;
}

/** The column an edge x already carried biased sits on (same conversion, no second bias). */
export function columnOf(biased) {
  return (lowBits(biased) + FIXED_OFFSET) >>> 16;
}

/**
 * One texel walker state out of a doubled coordinate: `esi` carries the 16.16 fraction and `cl` the integer texel
 * (`shl` drops the bytes the byte load supplies separately).  Both come from the *same* low dword.
 */
export function walkerOf(value) {
  const d = lowDword(value);
  return { step: ((d & 0xffff) << 16) >>> 0, integer: (d >>> 16) & 0xff };
}

/**
 * The step a block is painted with: (U16 - U) and (V16 - V) encoded against BIAS_24 (0x144dfb..0x144e15), split the
 * way the pixel loops read them at 0x144e1c..0x144e33: eax carries the u step, and ebx packs the v step's fraction
 * above the *u* step's integer byte (bl) and the v step's integer byte (bh), because the loop does `add esi,eax` /
 * `adc cl,bl` for u and `add ebp,ebx` / `adc ch,bh` for v.
 */
function stepOf(uStep, vStep) {
  const d = lowDword(uStep, BIAS_24), e = lowDword(vStep, BIAS_24);
  const eax = (d << 16) >>> 0;
  const ebx = (((e << 16) >>> 0) | ((d >>> 16) & 0xff) | (((e >>> 16) & 0xff) << 8)) >>> 0;
  return {
    du: eax & 0xffff0000,             // what `add esi,eax` adds with the texel folded into the low half
    duc: ebx & 0xff,                  // bl: how much the u texel column advances (`adc cl,bl`)
    dv: ebx >>> 0,                    // `add ebp,ebx`
    dvc: (ebx >>> 8) & 0xff,          // bh: the v texel row (`adc ch,bh`)
  };
}

/**
 * Per-scan slope of one edge: the x step and the attribute steps it implies.
 *
 * Both the slope itself and the three attribute steps are *stored as float32* (0x196380/84 and 0x196388/8c/90 are
 * DWORD stores) and the row loop reads them back with float32 operands (`fadd DWORD PTR`), so the narrowed values
 * are what the scanlines advance by -- which is why they are narrowed here rather than only at the store.
 */
function edgeSlope(dx, coef) {
  return {
    dx: f32(dx),
    du: f32(coef.duPerPixel * dx + coef.duPerScan),
    dv: f32(coef.dvPerPixel * dx + coef.dvPerScan),
    dw: f32(coef.dwPerPixel * dx + coef.dwPerScan),
  };
}

const ZERO_SLOPE = { dx: 0, du: 0, dv: 0, dw: 0 };

/**
 * Walk a triangle's scanlines, one entry per row that actually draws:
 *   { row, addr, right, left, width, u, v, w }
 * `addr` is the row's byte address in the drawing buffer (rowTable[row] in the original, [0x1963a8]), `right` is
 * the column edi points at (0x144ce7) and `left` the far end of the span (0x1963ac), so `width = left - right <= 0`
 * is the count the pixel loop walks from [edi + width*2] back to edi (0x144e39 / 0x144e91).
 *
 * `rowTable` is the original's per-scanline address table (0x1c4cf0); pass a function row -> address instead if the
 * drawing buffer moves.  `setup` is edge.js's edgeSetup() result.
 */
export function walkRows(setup, rowTable) {
  const { sorted, coef, va, vd, vb } = setup;
  const top = sorted.top, mid = sorted.mid, bot = sorted.bottom;
  const addrOf = typeof rowTable === 'function' ? rowTable : (r) => rowTable[r];

  // 0x1448fa..0x144914: the two later vertices' scanlines, each from its own biased double
  const rowMid = lineOf(mid.y);
  const rowBot = lineOf(bot.y);

  // 0x14491a..0x14492a: the general edge's slope, (x_top - x_bot) / (y_top - y_bot)
  const slopeAD = (top.x - bot.x) / sorted.dTopBot;
  // 0x1449b9..0x1449d3: where that edge is at the mid vertex's own y, kept as float32 in 0x19637c
  const xMidLine = f32(slopeAD * -sorted.dTopMid + top.x);

  // 0x1449d9..0x144a0b: which of the two edge configurations this triangle is walked with.  The tests compare the
  // sign-stripped bit patterns as unsigned integers, so they are magnitude tests on the float32s.
  const dTopMid = -sorted.dTopMid;            // 0x1962ec after 0x14496f, positive: the top pair's y gap
  const dMidBot = -sorted.dMidBot;            // 0x1962f4 after 0x144969, positive: the bottom pair's y gap
  const tiny = (v) => (bitsOf(v) & 0x7fffffff) < 0x3cb851ec;
  const config = tiny(dTopMid) ? 1
    : tiny(dMidBot) ? 2
      : bitsOf(xMidLine) < bitsOf(mid.x) ? 2 : 1;

  // 0x196380 / 0x196384 are the two edges the first half walks; the attributes always ride on the second one.
  // 0x196394 / 0x196398.. are the same two for the second half (below the mid vertex).
  let slopeA = ZERO_SLOPE, slopeB = ZERO_SLOPE;
  let slopeA2 = ZERO_SLOPE, slopeB2 = ZERO_SLOPE;
  if (config === 1) {
    // 0x144a11..0x144a7f: the general edge is the first one; the second is top->mid, which nearly coincide
    slopeA = edgeSlope(slopeAD, coef);                       // 0x196380 (and 0x196394 below)
    slopeA2 = slopeA;
    if (((bitsOf(dTopMid) << 1) >>> 0) !== 0) {
      const slopeTM = (mid.x - top.x) / dTopMid;             // 0x196384
      slopeB = edgeSlope(slopeTM, coef);
    }
    if (((bitsOf(dMidBot) << 1) >>> 0) !== 0) {
      const slopeMB = (bot.x - mid.x) / dMidBot;             // 0x196398: mid->bottom, with the attributes
      slopeB2 = edgeSlope(slopeMB, coef);
    }
  } else {
    // 0x144b15..0x144b65: the general edge is the second one and carries the attributes
    slopeB = edgeSlope(slopeAD, coef);                       // 0x196384
    if (((bitsOf(dTopMid) << 1) >>> 0) !== 0) {
      const slopeTM = (bot.x === bot.x ? (mid.x - top.x) / dTopMid : 0);   // 0x196380
      slopeA = edgeSlope(slopeTM, coef);
    }
    slopeB2 = slopeB;                                        // 0x196398: a copy of the general edge
    if (((bitsOf(dMidBot) << 1) >>> 0) !== 0) {
      const slopeMB = (bot.x - mid.x) / dMidBot;             // 0x196394
      slopeA2 = { ...edgeSlope(slopeMB, coef), du: 0, dv: 0, dw: 0 };  // the first slot carries no attributes
    }
  }

  const rows = [];
  const emit = (row, right, left, u, v, w) => {
    rows.push({ row, addr: addrOf(row), right, left, width: (left - right) | 0, u, v, w });
  };

  // 0x144c4d..0x144ca3: the first row's two x values and attributes, from the top vertex
  const r0 = lineOf(top.y);
  const first = r0 - top.y;                    // fisubr: scanline - y_top
  let xA = slopeA.dx * first + top.x + BIAS_16;   // carried biased from here on, like 0x144c9d
  let xB = slopeB.dx * first + top.x;
  let u = slopeB.du * first + top.uw;
  let v = slopeB.dv * first + top.vw;
  let w = slopeB.dw * first + top.iw;

  const advance = (sa, sb) => {
    xA += sa.dx; u += sb.du; v += sb.dv; w += sb.dw; xB += sb.dx;
  };

  // 0x144ca9..0x144ec0: rows top..mid.  xA is the right end the span is painted from (edi), xB where it stops.
  let row = r0;
  while (row < rowMid) {
    const right = columnOf(xA);                                // 0x144ccf..0x144cdb
    const left = lineOf(xB);
    const width = (left - right) | 0;
    if ((width | 0) >= 0 || width < -1000) {                  // 0x144cf1 jae / 0x144cf7 jl: nothing to draw
      advance(slopeA, slopeB);
      row++;
      continue;
    }
    // 0x144d03: from the exact edge to the integer column it starts on
    const corner = left - xB;
    const u0 = u + coef.duPerPixel * corner;
    const v0 = v + coef.dvPerPixel * corner;
    const w0 = w + coef.dwPerPixel * corner;
    emit(row, right, left, u0, v0, w0);
    advance(slopeA, slopeB);
    row++;
  }

  // 0x144eec..0x145198: rows mid..bot.  The vertices switch roles at the mid vertex: one edge becomes mid->bottom
  // and the other carries on.  Which of the two slots holds which depends on the configuration -- that is what the
  // 0x1962dc test at 0x144ef8 picks:
  //   config 2 -> the mid->bottom edge replaces the first slot, the attributes carry on in the second;
  //   config 1 -> the attributes restart from the mid vertex on the second slot, the first slot carries on.
  const fromMid = row - mid.y;                 // fisubr: scanline - y_mid
  if (config === 1) {
    xB = slopeB2.dx * fromMid + mid.x;
    u = slopeB2.du * fromMid + mid.uw;
    v = slopeB2.dv * fromMid + mid.vw;
    w = slopeB2.dw * fromMid + mid.iw;
  } else {
    xA = slopeA2.dx * fromMid + mid.x + BIAS_16;
  }
  while (row < rowBot) {
    const right = columnOf(xA);
    const left = lineOf(xB);
    const width = (left - right) | 0;
    if ((width | 0) >= 0 || width < -1000) {
      advance(slopeA2, slopeB2);
      row++;
      continue;
    }
    const corner = left - xB;
    const u0 = u + coef.duPerPixel * corner;
    const v0 = v + coef.dvPerPixel * corner;
    const w0 = w + coef.dwPerPixel * corner;
    emit(row, right, left, u0, v0, w0);
    advance(slopeA2, slopeB2);
    row++;
  }
  return rows;
}

/**
 * Paint one row: `count` pixels from column `left` in `row`, the way 0x145364 (a span of at most 16 pixels) and
 * 0x1451b7..0x14533e (a longer one) do.
 *
 * A long span is 16-pixel blocks: each one takes the perspective coordinate at its start and sixteen pixels along,
 * divides both by their own 1/w, and paints the block with (that difference) as its per-pixel step.  The block
 * driver *re-derives* its accumulator from the coordinate it computed for the block start (0x1451b7 and 0x1452a3
 * both reload `[0x19633c]`/`[0x196344]`, the encodings the previous block stored there), so the blocks do not hand a
 * running accumulator to each other: a span is exact only block by block.
 */
export function paintRow(out, row, coef, table) {
  const { addr, left, width } = row;
  let rem = -width;
  if (rem <= 0) return;
  const stepU = f32(coef.duPerPixel * BLOCK_PIXELS);
  const stepV = f32(coef.dvPerPixel * BLOCK_PIXELS);
  const stepW = f32(coef.dwPerPixel * BLOCK_PIXELS);

  let u = row.u, v = row.v, w = row.w;       // the block's start, in 1/w-scaled attribute space
  let x = left;
  let acc = null;
  for (;;) {
    const u16 = u + stepU, v16 = v + stepV, w16 = w + stepW;
    const U0 = u * (1 / w), V0 = v * (1 / w);
    const U16 = u16 * (1 / w16), V16 = v16 * (1 / w16);
    const step = stepOf(U16 - U0, V16 - V0);
    if (rem > BLOCK_PIXELS) {
      const a = walkerOf(U0), b = walkerOf(V0);
      acc = drawBlockTexelFold(out, { base: (addr >> 1) + x, x: 0 },
        { u: a.step, uc: a.integer, v: b.step, vc: b.integer, ...step }, table, BLOCK_PIXELS);
      x += BLOCK_PIXELS;
      rem -= BLOCK_PIXELS;
      u = u16; v = v16; w = w16;
      continue;
    }
    // The last block re-derives its accumulator from its own start too (0x1452a3..0x1452bb reloads
    // [0x19633c]/[0x196344] before 0x1452db overwrites them with the step), so it only differs from a full block by
    // its length.
    const a = walkerOf(U0), b = walkerOf(V0);
    acc = { u: a.step, uc: a.integer, v: b.step, vc: b.integer, ...step };
    drawBlockTexelFold(out, { base: (addr >> 1) + x, x: 0 }, acc, table, rem);
    return;
  }
}

/** Paint a walked triangle: every row of walkRows(), in the order the original painted them (top to bottom). */
export function paintRows(out, rows, coef, table) {
  for (const r of rows) paintRow(out, r, coef, table);
  return rows.reduce((n, r) => n - r.width, 0);
}

/** walkRows() + paintRows() for one triangle, the way the caller at 0x14437e hands it over. */
export function drawTriangle(out, a, d, b, rowTable, table) {
  const setup = edgeSetup(a, d, b);
  if (!setup.coef) return { setup, rows: [], painted: 0 };   // 0x1451af: nothing to interpolate along
  const rows = walkRows(setup, rowTable);
  return { setup, rows, painted: paintRows(out, rows, setup.coef, table) };
}
