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
  const { du, duc, dv, dvc } = acc;
  // each 40-bit coordinate as its high 24 bits (texel and fraction) and its low 16 (where the texels pile up)
  let uh = (acc.uc << 16) | (acc.u >>> 16), ul = acc.u & 0xffff, vh = (acc.vc << 16) | (acc.v >>> 16), vl = acc.v & 0xffff;
  const duh = (duc << 16) | (du >>> 16), dvh = (dvc << 16) | (dv >>> 16), dvl = dv & 0xffff;
  let at = inst.base + inst.x;
  for (let i = 0; i < count; i++) {
    const px = table[((uh >>> 16) & 0xff) | ((vh >>> 8) & 0xff00)];   // 0x145276 mov ax,[ecx*2+table]
    out[at++] = px;                                        // 0x145282 mov [edi+edx*2],ax
    ul += px;                                              // 0x14527e add esi,eax
    uh = (uh + duh + (ul >>> 16)) | 0;                     // 0x145280 adc cl,bl
    ul &= 0xffff;
    vl += dvl;                                             // 0x145286 add ebp,ebx
    vh = (vh + dvh + (vl >>> 16)) | 0;                     // 0x145288 adc ch,bh
    vl &= 0xffff;
  }
  return { u: ((uh << 16) | ul) >>> 0, uc: (uh >>> 16) & 0xff, v: ((vh << 16) | vl) >>> 0, vc: (vh >>> 16) & 0xff, du, duc, dv, dvc };
}

/**
 * One row of an affine triangle (0x145eb7 for 16-bit texels, 0x144346 for bytes through a palette), `count` pixels from `at`: what
 * drawBlockImmediate and drawAffineByteSpan below draw, for the coordinates affine.js hands over.  Those have their low 16 bits clear
 * (`shl esi,16`), so 24 bits per coordinate, texel and fraction, are the whole of it.  `u`, `v`: { step, integer }.
 */
export function drawAffineRow(out, at, count, u, v, step, texels, palette) {
  let uh = (u.integer << 16) | (u.step >>> 16), vh = (v.integer << 16) | (v.step >>> 16);
  const du = (step.duc << 16) | (step.du >>> 16), dv = (step.dvc << 16) | (step.dv >>> 16), end = at + count;
  if (palette) {
    for (; at < end; at++) {
      out[at] = palette[texels[((uh >>> 16) & 0xff) | ((vh >>> 8) & 0xff00)]];
      uh = (uh + du) | 0; vh = (vh + dv) | 0;
    }
  } else {
    for (; at < end; at++) {
      out[at] = texels[((uh >>> 16) & 0xff) | ((vh >>> 8) & 0xff00)];
      uh = (uh + du) | 0; vh = (vh + dv) | 0;
    }
  }
}

/**
 * 0x142c5d / 0x142d4c, one horizontal run of a single colour: the scanline fill of the flat span variant 0x142876.
 *
 * `inst.px` is the run's first pixel (index into `out`, i.e. `(edi - buffer start) / 2`) and `inst.align2` is bit 1 of
 * its absolute byte address.  The original fills one word first when the address is not dword aligned (`test ebx,edi`
 * with ebx = 2), then dword stores of the colour twice over (`mov [edi],eax`, eax = ax duplicated), then one last word
 * if the count was odd.  The pixels are the same contiguous run either way; the alignment is kept because it is what
 * made these stores 4 bytes wide in the capture.
 */
export function fillRun(out, inst, count, colour) {
  let px = inst.px;
  if (inst.align2) {                        // 0x142c65 test ebx,edi / 0x142c69 mov [edi],ax
    out[px++] = colour;
    if (--count === 0) return;
  }
  let words = count >> 1;                   // 0x142c71 shr ecx,1
  const tail = count & 1;                   // 0x142c75 sbb esi,esi
  while (words-- > 0) {                     // 0x142c79 mov [edi],eax / 0x142c7d dec ecx
    out[px++] = colour;
    out[px++] = colour;
  }
  if (tail) out[px] = colour;               // 0x142c84 mov [edi],ax
}

/**
 * 0x144346..0x14436d, the byte-texture span loop that the 0x1438da variant patches per span.  It is the same 40-bit
 * texture walk as drawBlockImmediate (esi:cl = u, ebx:ch = v, steps patched into the code), but the texel is a byte
 * read from a 256x256 map and mapped through a 256-entry palette of dwords:
 *   al  = [ecx + texBase]      texel = texture[cl | ch << 8]
 *   ebp = [eax*4 + palBase]    pixel = palette[texel] & 0xffff
 * edx starts negative (`st.x0`) and counts up to 0, so the run covers pixels `inst.px + x0` .. `inst.px - 1` - the
 * backwards case of the polygon filler, which is why the span is drawn right to left.
 */
export function drawAffineByteSpan(out, inst, st, tex, pal) {
  let { u, uc, v, vc } = st;
  const { du, duc, dv, dvc } = st;
  let n = 0;
  for (let x = st.x0; x !== 0; x++) {
    const px = pal[tex[(uc & 0xff) | ((vc & 0xff) << 8)]] & 0xffff;   // 0x144346 mov al / 0x14435e mov ebp
    out[inst.px + x] = px;                                          // 0x144365 mov [edi+edx*2],bp
    const su = u + du;                       // 0x14434c add esi,imm32
    u = su >>> 0;
    uc = (uc + duc + (su > 0xffffffff ? 1 : 0)) & 0xff;             // 0x144352 adc cl,imm8
    const sv = v + dv;                       // 0x144355 add ebx,imm32
    v = sv >>> 0;
    vc = (vc + dvc + (sv > 0xffffffff ? 1 : 0)) & 0xff;             // 0x14435b adc ch,imm8
    n++;
  }
  return n;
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
