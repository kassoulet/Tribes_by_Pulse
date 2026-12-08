// tribesfi -- paint a whole 320x200 frame with the span pixel loops in span.js, one inner-loop iteration at a time.
//
// This is the composition step the per-iteration check (web/tools/test-span.mjs) does not cover: the span bodies write
// the same framebuffer from many spans, so the *final* image depends on the order of the writes (later spans cover
// earlier ones) and on every block address landing where the original put it.  Feeding the sequence the original
// actually executed and comparing all 64000 pixels against the frame the flip copied out is therefore a whole-frame
// check of the pixel loops; what it does not check is where each block's starting state comes from - that is the edge
// walk (0x14437e..0x144a10 and friends), still unported, so the block states here come from the capture.
//
// Every block is one execution of one of the four hot loops (0x145276 / 0x145364 / 0x145eb7), i.e. one pixel:
//   pixel   = table[u_byte | v_byte << 8]                      (span.js texel)
//   address = edi + edx * 2  bytes into the drawing buffer      (span.js spanAddress)

import { texel, spanAddress } from './span.js';

const hexByte = (s, i) => parseInt(s.slice(2 * i, 2 * i + 2), 16);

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
    acc.du = (hexByte(b.imm, 0) | (hexByte(b.imm, 1) << 8) | (hexByte(b.imm, 2) << 16) | (hexByte(b.imm, 3) << 24)) >>> 0;
    acc.duc = hexByte(b.imm, 4);
    acc.dv = (hexByte(b.imm, 5) | (hexByte(b.imm, 6) << 8) | (hexByte(b.imm, 7) << 16) | (hexByte(b.imm, 8) << 24)) >>> 0;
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

/**
 * Paint `out` (a Uint16Array of the 320x200 drawing buffer, or a view of a larger one) from a sequence of blocks.
 * `spanOf(i)` gives the table for block i (the span it belongs to owns one 256x256 texel table); `base` is the
 * framebuffer address the buffer starts at, so the original's absolute addresses can be mapped onto `out`.
 * Returns the number of pixels painted.
 */
export function paintFrame(out, blocks, tableForBlock, base) {
  let painted = 0;
  for (let i = 0; i < blocks.length; i++) {
    const b = blocks[i];
    const table = tableForBlock(b);
    const px = texel(table, blockState(b));
    const a = spanAddress(b.edi, b.edx | 0, 0) - base;   // bytes from the buffer start
    out[a >> 1] = px;
    painted++;
  }
  return painted;
}
