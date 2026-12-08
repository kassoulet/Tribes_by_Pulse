// The span rasteriser's inner loops, ported from the 1997 binary.  This is the part that paints pixels: 51 % of a
// scene-1 frame's instructions run here (0x145276 37.6 %, its copies 0x145308/0x145364, and 0x145eb7 13.8 %).
//
// The original keeps two *40-bit* texture coordinates per pixel, split across a general register and an 8-bit byte:
//   u = (esi : cl)   v = (ebp or ebx : ch)
// where the register holds the low 32 bits (fraction in bits 16..31, see below) and cl/ch hold bits 32..39, i.e. the
// integer texel column and row.  Each pixel is one table lookup indexed by `cl | ch << 8`, so the texture table is
// 256 texels wide and the u coordinate is the slow-varying one *within* the index (column) and v the row.
//
// Why bits 16..31 are the fraction: the setup stores the interpolated coordinate as the double `(x + 1.5 * 2^36)`
// ([0x1962d8]).  Adding that bias puts the value's ulp at 2^-16, so the low dword of the double is exactly the 16.16
// fixed-point value plus a constant 2^31 that keeps it positive.  `mov esi,[acc]; shl esi,16` then moves the fraction
// up and `mov cl,[acc+2]` picks the integer byte.  The span restart blocks use 1.5 * 2^40 instead ([0x1963bc]), the
// same layout with the fraction in bits 24..31.
//
// The two loop shapes differ in where the per-pixel step comes from:
//   * "immediate" loops (0x145eb7): `add esi,imm32 / adc cl,imm8`, `add ebx,imm32 / adc ch,imm8`.  The immediates are
//     patched into the code for every span, so the steps are plain constants there.
//   * "texel-folded" loops (0x145276): `mov ax,[ecx*2+table]` overwrites the low half of the *step* register, so the
//     step that gets added is `(step & 0xffff0000) | texel` - the texel's 16 bits are folded into the accumulator's
//     bits 0..15 on every pixel, and `adc cl,bl` picks up the carry out of bit 31.  Bits 0..15 are dead (the fraction
//     lives in 16..31), so this dither only ever shows up as the occasional carry into the fraction.  It is reproduced
//     exactly, because it *is* what the demo ran.

export const BIAS_16 = 1.5 * 2 ** 36;      // [0x1962d8]  the per-pixel coordinate bias
export const BIAS_24 = 1.5 * 2 ** 40;      // [0x1963bc]  the bias the restart blocks use
export const SPAN_ROW = 320;               // pixels per row; the row table's stride is 640 bytes

const scratch = new Float64Array(1);
const scratchBits = new Uint32Array(scratch.buffer);

/** 16.16 fixed point of `value`, as the low dword of `value + bias` (the original's own encoding). */
export function fixed(value, bias = BIAS_16) {
  scratch[0] = value + bias;
  return scratchBits[0] >>> 0;
}

/** Integer part (texel column or row) of a packed coordinate: byte 2, i.e. `mov cl,[acc+2]`. */
export function fixedByte(packed) {
  return (packed >>> 16) & 0xff;
}

/** The texel a loop iteration paints: [ecx*2 + table] with ecx = cl | ch << 8. */
export function texel(table, acc) {
  return table[(acc.uc & 0xff) | ((acc.vc & 0xff) << 8)];
}

/** Pixel address of one loop iteration: `mov [edi + edx*2],ax`, edx running -16..-1 from the row's base pointer. */
export function spanAddress(rowBase, x, i) {
  return rowBase + 2 * (x + i);
}

/**
 * 0x145276 / 0x145308 / 0x145364, one 16-pixel block: the step's low half is overwritten by the texel.
 * `acc` is { u, uc, v, vc, du, duc, dv, dvc } - the two accumulators and their 40-bit steps.
 * Writes `out[rowBase/2 + x .. +15]` and returns the accumulator after the block (the original leaves it in
 * esi/ebp/cl/ch, which the next block continues from).
 */
export function drawBlockTexelFold(out, inst, acc, table, count = 16) {
  let { u, uc, v, vc } = acc;
  const { du, duc, dv, dvc } = acc;
  for (let i = 0; i < count; i++) {
    const px = table[(uc & 0xff) | ((vc & 0xff) << 8)];   // 0x145276 mov ax,[ecx*2+table]
    out[inst.base + inst.x + i] = px;                      // 0x145282 mov [edi+edx*2],ax
    const su = u + (((du & 0xffff0000) | px) >>> 0);        // 0x14527e add esi,eax
    u = su >>> 0;
    uc = (uc + duc + (su > 0xffffffff ? 1 : 0)) & 0xff;    // 0x145280 adc cl,bl
    const sv = v + dv;                                     // 0x145286 add ebp,ebx
    v = sv >>> 0;
    vc = (vc + dvc + (sv > 0xffffffff ? 1 : 0)) & 0xff;    // 0x145288 adc ch,bh
  }
  return { u, uc, v, vc, du, duc, dv, dvc };
}

/** 0x145eb7, one 16-pixel block: both steps are immediates patched into the loop. */
export function drawBlockImmediate(out, inst, acc, table, count = 16) {
  let { u, uc, v, vc } = acc;
  const { du, duc, dv, dvc } = acc;
  for (let i = 0; i < count; i++) {
    const px = table[(uc & 0xff) | ((vc & 0xff) << 8)];   // 0x145eb7
    out[inst.base + inst.x + i] = px;                      // 0x145ec8
    const su = u + du;                                     // 0x145ebf add esi,imm32
    u = su >>> 0;
    uc = (uc + duc + (su > 0xffffffff ? 1 : 0)) & 0xff;    // 0x145ec5 adc cl,imm8
    const sv = v + dv;                                     // 0x145ecc add ebx,imm32
    v = sv >>> 0;
    vc = (vc + dvc + (sv > 0xffffffff ? 1 : 0)) & 0xff;    // 0x145ed2 adc ch,imm8
  }
  return { u, uc, v, vc, du, duc, dv, dvc };
}
