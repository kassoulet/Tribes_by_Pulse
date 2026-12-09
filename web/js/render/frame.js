// tribesfi -- paint a whole 320x200 frame with the span pixel loops in span.js, one writer at a time.
//
// The perspective family and the flat filler are painted from their three vertex records (rowLoop.js and
// flatsetup.js); the byte-texture span and the second perspective walk still come from the capture's starting states.
//
// This is the composition step the per-iteration check (web/tools/test-span.mjs) does not cover: the span bodies write
// the same framebuffer from many spans, so the *final* image depends on the order of the writes (later spans cover
// earlier ones) and on every block address landing where the original put it.  Feeding the sequence the original
// actually executed and comparing all 64000 pixels against the frame the flip copied out is therefore a whole-frame
// check of the pixel writing; what it does not check is where each block's starting state comes from - that is the
// edge walk (0x14437e..0x144a10 and friends), still unported, so the block and run states here come from the capture.
//
// Four kinds of writer paint pixels, and they interleave, so `paintFrame` takes one ordered event list:
//   triRow  one scanline of one span of the perspective family (entry 0x14437e): the row the walk 0x14491a..0x1451a5
//            computed from the triangle's three vertex records, painted by rowLoop.js's paintRow.  One event per row
//            (rather than one per triangle) so that the run fills and byte-texture spans the frame draws between a
//            triangle's rows keep their place; each row is placed where its own first pixel was written.
//   block   one execution of one of the four hot loops (0x145276 / 0x145364 / 0x145eb7), i.e. one pixel:
//             pixel   = table[u_byte | v_byte << 8]                    (span.js texel)
//             address = edi + edx * 2  bytes into the drawing buffer   (span.js spanAddress)
//   flat    one horizontal run of one colour, the span variant 0x142876's scanline fill  (span.js fillRun).
//           When `ctx.flatRunsOf` is given, the run's geometry is computed from the call's three vertex records
//           (flatsetup.js) instead of taken from the capture; the event then stands for the whole 0x142876 call, so
//           the caller keeps only the first run of each `sid`.
//   affine8 the byte-texture span loop 0x144346 that the variant 0x1438da patches per span (span.js drawAffineByteSpan)
//
// `at` on each capture event is the number of framebuffer writes the original had already made when that writer
// started, so sorting by it replays the original's order exactly.

import { texel, spanAddress, fillRun, drawAffineByteSpan, drawBlockImmediate } from './span.js';
import { paintRow } from './rowLoop.js';

const hexByte = (s, i) => parseInt(s.slice(2 * i, 2 * i + 2), 16);

const hexU32 = (s, i) =>
  (hexByte(s, i) | (hexByte(s, i + 1) << 8) | (hexByte(s, i + 2) << 16) | (hexByte(s, i + 3) << 24)) >>> 0;

/** The 40-bit accumulators and their steps, as the block's registers carry them (loops A and B differ in which
 *  register holds v, and the immediate loop keeps its steps in the patched code rather than in a register pair). */
export function blockState(b) {
  const immediate = b.loop === 0x145eb7;
  const acc = {
    u: b.esi >>> 0, uc: b.ecx & 0xff,
    v: (immediate ? b.ebx : b.ebp) >>> 0, vc: (b.ecx >>> 8) & 0xff,
    du: 0, duc: 0, dv: 0, dvc: 0,
  };
  if (immediate) {
    // 0x145ec1..0x145ed4: add esi,imm32 / adc cl,imm8 / add ebx,imm32 / adc ch,imm8
    acc.du = hexU32(b.imm, 0);
    acc.duc = hexByte(b.imm, 4);
    acc.dv = hexU32(b.imm, 5);
    acc.dvc = hexByte(b.imm, 9);
  } else {
    // add esi,eax / adc cl,bl  and  add ebp,ebx / adc ch,bh - the low half of eax is the texel, folded in by the loop
    acc.du = b.eax & 0xffff0000;
    acc.duc = b.ebx & 0xff;
    acc.dv = b.ebx >>> 0;
    acc.dvc = (b.ebx >>> 8) & 0xff;
  }
  return acc;
}

/** The same accumulator for a byte-texture run: u = esi:cl, v = ebx:ch, steps from the four patched immediates
 *  0x14434e / 0x144354 / 0x144357 / 0x14435d, starting x from `x0`.
 *  The captured `step` bytes are those four immediates in code order, 10 bytes long: du (0x14434e, 4),
 *  duc (0x144354, 1), dv (0x144357, 4), dvc (0x14435d, 1) - i.e. offsets 0, 4, 5, 9.  Reading them one byte
 *  further along (0/8/9/13) only showed up once a span was longer than one pixel, because a one-pixel span never
 *  uses a step: that is why the post-credit frame differed on 5068 pixels and the earlier frames did not. */
export function affineState(r) {
  return {
    u: r.u >>> 0, uc: r.ecx & 0xff,
    v: r.ebx >>> 0, vc: (r.ecx >>> 8) & 0xff,
    du: hexU32(r.step, 0), duc: hexByte(r.step, 4),
    dv: hexU32(r.step, 5), dvc: hexByte(r.step, 9),
    x0: r.x0 | 0,                     // edx as a dword: negative, counting up to 0
  };
}

/**
 * One ordered writer list out of the capture's blocks, runs and the rows of the spans painted from their vertices.
 * A row replaces the block events of the pixels it paints, and takes the place of the first of them.
 */
export function mergeEvents(blocks, runs, rows = [], affRows = []) {
  const ev = [];
  for (const b of blocks) ev.push({ at: b.at, kind: 'block', b });
  for (const r of runs) ev.push({ at: r.at, kind: r.kind, r });
  for (const r of rows) ev.push({ at: r.at, kind: 'triRow', row: r.row, coef: r.coef, table: r.table });
  for (const r of affRows) ev.push({ at: r.at, kind: r.byteTex ? 'affine8Row' : 'affRow', row: r, table: r.table });
  ev.sort((x, y) => x.at - y.at);
  return ev;
}

/**
 * Paint `out` (a Uint16Array of the 320x200 drawing buffer, or a view of a larger one) from an event list.
 * `ctx.tableForBlock(b)` gives the texel table of the block's span; `ctx.tex` / `ctx.pal` map a run's captured
 * address (as a hex string) to its Uint8Array / Uint32Array; `ctx.base` is the framebuffer address the buffer starts
 * at, so the original's absolute addresses can be mapped onto `out`.
 * Returns the number of pixels painted.
 */
export function paintFrame(out, events, ctx) {
  let painted = 0;
  for (const ev of events) {
    if (ev.kind === 'triRow') {
      paintRow(out, ev.row, ev.coef, ev.table);
      painted += -ev.row.width;
    } else if (ev.kind === 'block') {
      const b = ev.b;
      const px = texel(ctx.tableForBlock(b), blockState(b));
      const a = spanAddress(b.edi, b.edx | 0, 0) - ctx.base;   // bytes from the buffer start
      out[a >> 1] = px;
      painted++;
    } else if (ev.kind === 'flat') {
      const r = ev.r;
      const derived = ctx.flatRunsOf ? ctx.flatRunsOf(r) : null;
      if (derived) {
        for (const run of derived) {
          fillRun(out, { px: (run.dst - ctx.base) >> 1, align2: (run.dst & 2) !== 0 }, run.count, r.colour);
          painted += run.count;
        }
      } else {
        fillRun(out, { px: (r.dst - ctx.base) >> 1, align2: (r.dst & 2) !== 0 }, r.count, r.colour);
        painted += r.count;
      }
    } else if (ev.kind === 'affRow') {
      // 0x145eb7 over a whole scanline, from the row's derived 40-bit accumulators (affine.js affineRows)
      const r = ev.row;
      painted += r.width; drawBlockImmediate(out, { base: (r.addr >> 1) + r.left, x: 0 },
                                    { u: r.u.step, uc: r.u.integer, v: r.v.step, vc: r.v.integer,
                                      du: r.du, duc: r.duc, dv: r.dv, dvc: r.dvc }, ev.table, r.width);
    } else if (ev.kind === 'affine8Row') {
      // 0x144346 over a whole scanline, from the same derived accumulators through the byte-texture texel lookup
      const r = ev.row;
      painted += drawAffineByteSpan(out, { px: ((r.addr >> 1) + r.left + r.width) },
                                    { u: r.u.step, uc: r.u.integer, v: r.v.step, vc: r.v.integer,
                                      du: r.du, duc: r.duc, dv: r.dv, dvc: r.dvc, x0: -r.width },
                                    ctx.tex[r.tex.toString(16)], ctx.pal[r.pal.toString(16)]);
    } else if (ev.kind === 'affine8') {
      const r = ev.r;
      painted += drawAffineByteSpan(out, { px: (r.edi - ctx.base) >> 1 },
                                    affineState(r), ctx.tex[r.tex.toString(16)], ctx.pal[r.pal.toString(16)]);
    } else {
      throw new Error(`unknown writer kind ${ev.kind}`);
    }
  }
  return painted;
}
