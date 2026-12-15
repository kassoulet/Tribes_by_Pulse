// jpeg.js - baseline JPEG decoder (SOF0, 8-bit, 1 or 3 components).
//
// Tribes stores its textures as ordinary baseline JPEG files inside the TP7 archive and decodes them with the IJG
// libjpeg linked into the executable (its error strings are in the binary and the loader builds a jpeg_decompress_struct
// with version 61, i.e. libjpeg 6a).  This module reproduces that decoder's *output*, not merely "a" JPEG output: the
// same integer IDCT (j_idct_islow), the same "fancy" chroma upsampling (jdsample.c, including its +1/+2 and +7/+8
// rounding), the same canonical Huffman walk (jdhuff.c) and the same fixed-point YCbCr->RGB tables (jdcolor.c).
//
// Every texture the demo ships is 8-bit baseline with three components, either 4:4:4 (all sampling factors 1x1) or
// 4:2:0 (luma 2x2, chroma 1x1), so only those two upsampling cases are needed.
//
// The demo's 16-bit texture loader 0x11d522 sets libjpeg's fast IDCT (JDCT_IFAST, jidctfst.c, AA&N with 8-bit
// constants and the scaled quantization table of jddctmgr.c) and turns fancy upsampling off (the box filter of
// jdsample.c: each chroma sample is copied 2x horizontally, and for 4:2:0 2x vertically).  Pass `fast: true` to get
// that decode; the default (ISLOW + fancy) is libjpeg's own default and what the reference tools use.
//
// decodeJpeg(bytes, { fast }) -> { width, height, rgb }  with rgb = width*height*3 bytes (R,G,B order)

const ZIGZAG = new Uint8Array([
  0, 1, 8, 16, 9, 2, 3, 10, 17, 24, 32, 25, 18, 11, 4, 5,
  12, 19, 26, 33, 40, 48, 41, 34, 27, 20, 13, 6, 7, 14, 21, 28,
  35, 42, 49, 56, 57, 50, 43, 36, 29, 22, 15, 23, 30, 37, 44, 51,
  58, 59, 52, 45, 38, 31, 39, 46, 53, 60, 61, 54, 47, 55, 62, 63,
]);

// jdct.h constants
const CONST_BITS = 13, PASS1_BITS = 2;
const FIX_0_298631336 = 2446, FIX_0_390180644 = 3196, FIX_0_541196100 = 4433;
const FIX_0_765366865 = 6270, FIX_0_899976223 = 7373, FIX_1_175875602 = 9633;
const FIX_1_501321110 = 12299, FIX_1_847759065 = 15137, FIX_1_961570560 = 16069;
const FIX_2_053119869 = 16819, FIX_2_562915447 = 20995, FIX_3_072711026 = 25172;

const descale = (x, n) => (x + (1 << (n - 1))) >> n;

// j_idct_islow, with the level shift + range limit of the second pass folded in.  coef is in natural (row-major)
// order, quant likewise; out is a flat 64-byte block.
function idctBlock(coef, quant, out) {
  const ws = new Int32Array(64);

  for (let c = 0; c < 8; c++) {
    if (coef[c + 8] === 0 && coef[c + 16] === 0 && coef[c + 24] === 0 && coef[c + 32] === 0 &&
        coef[c + 40] === 0 && coef[c + 48] === 0 && coef[c + 56] === 0) {
      const dc = (coef[c] * quant[c]) << PASS1_BITS;
      for (let r = 0; r < 8; r++) ws[c + r * 8] = dc;
      continue;
    }
    let z2 = coef[c + 16] * quant[c + 16], z3 = coef[c + 48] * quant[c + 48];
    let z1 = (z2 + z3) * FIX_0_541196100;
    const tmp2 = z1 + z3 * -FIX_1_847759065;
    const tmp3 = z1 + z2 * FIX_0_765366865;
    z2 = coef[c] * quant[c]; z3 = coef[c + 32] * quant[c + 32];
    const tmp0 = (z2 + z3) << CONST_BITS, tmp1 = (z2 - z3) << CONST_BITS;
    const tmp10 = tmp0 + tmp3, tmp13 = tmp0 - tmp3;
    const tmp11 = tmp1 + tmp2, tmp12 = tmp1 - tmp2;

    let e0 = coef[c + 56] * quant[c + 56], e1 = coef[c + 40] * quant[c + 40];
    let e2 = coef[c + 24] * quant[c + 24], e3 = coef[c + 8] * quant[c + 8];
    z1 = e0 + e3; let z2b = e1 + e2; let z3b = e0 + e2;
    const z4 = e1 + e3, z5 = (z3b + z4) * FIX_1_175875602;
    e0 *= FIX_0_298631336; e1 *= FIX_2_053119869; e2 *= FIX_3_072711026; e3 *= FIX_1_501321110;
    z1 *= -FIX_0_899976223; z2b *= -FIX_2_562915447;
    z3b = z3b * -FIX_1_961570560 + z5; const z4b = z4 * -FIX_0_390180644 + z5;
    e0 += z1 + z3b; e1 += z2b + z4b; e2 += z2b + z3b; e3 += z1 + z4b;

    ws[c] = descale(tmp10 + e3, CONST_BITS - PASS1_BITS);
    ws[c + 56] = descale(tmp10 - e3, CONST_BITS - PASS1_BITS);
    ws[c + 8] = descale(tmp11 + e2, CONST_BITS - PASS1_BITS);
    ws[c + 48] = descale(tmp11 - e2, CONST_BITS - PASS1_BITS);
    ws[c + 16] = descale(tmp12 + e1, CONST_BITS - PASS1_BITS);
    ws[c + 40] = descale(tmp12 - e1, CONST_BITS - PASS1_BITS);
    ws[c + 24] = descale(tmp13 + e0, CONST_BITS - PASS1_BITS);
    ws[c + 32] = descale(tmp13 - e0, CONST_BITS - PASS1_BITS);
  }

  const shift = CONST_BITS + PASS1_BITS + 3;
  for (let r = 0; r < 8; r++) {
    const b = r * 8;
    if (ws[b + 1] === 0 && ws[b + 2] === 0 && ws[b + 3] === 0 && ws[b + 4] === 0 &&
        ws[b + 5] === 0 && ws[b + 6] === 0 && ws[b + 7] === 0) {
      let dc = descale(ws[b], PASS1_BITS + 3) + 128;
      dc = dc < 0 ? 0 : dc > 255 ? 255 : dc;
      for (let c = 0; c < 8; c++) out[b + c] = dc;
      continue;
    }
    let z2 = ws[b + 2], z3 = ws[b + 6];
    let z1 = (z2 + z3) * FIX_0_541196100;
    const tmp2 = z1 + z3 * -FIX_1_847759065;
    const tmp3 = z1 + z2 * FIX_0_765366865;
    const tmp0 = (ws[b] + ws[b + 4]) << CONST_BITS;
    const tmp1 = (ws[b] - ws[b + 4]) << CONST_BITS;
    const tmp10 = tmp0 + tmp3, tmp13 = tmp0 - tmp3;
    const tmp11 = tmp1 + tmp2, tmp12 = tmp1 - tmp2;
    let e0 = ws[b + 7], e1 = ws[b + 5], e2 = ws[b + 3], e3 = ws[b + 1];
    z1 = e0 + e3; let z2b = e1 + e2; let z3b = e0 + e2;
    const z4 = e1 + e3, z5 = (z3b + z4) * FIX_1_175875602;
    e0 *= FIX_0_298631336; e1 *= FIX_2_053119869; e2 *= FIX_3_072711026; e3 *= FIX_1_501321110;
    z1 *= -FIX_0_899976223; z2b *= -FIX_2_562915447;
    z3b = z3b * -FIX_1_961570560 + z5; const z4b = z4 * -FIX_0_390180644 + z5;
    e0 += z1 + z3b; e1 += z2b + z4b; e2 += z2b + z3b; e3 += z1 + z4b;
    // IJG's output order: the sums alternate between the low and high halves of the block
    const vals = [
      descale(tmp10 + e3, shift), descale(tmp10 - e3, shift),
      descale(tmp11 + e2, shift), descale(tmp11 - e2, shift),
      descale(tmp12 + e1, shift), descale(tmp12 - e1, shift),
      descale(tmp13 + e0, shift), descale(tmp13 - e0, shift),
    ];
    for (let k = 0; k < 8; k++) {
      const v = vals[k] + 128;
      out[b + (k & 1 ? 7 - (k >> 1) : k >> 1)] = v < 0 ? 0 : v > 255 ? 255 : v;
    }
  }
}

// ---- jidctfst.c: the fast (IFAST) IDCT, with jddctmgr.c's scaled multiplier table ----
// CONST_BITS = 8, PASS1_BITS = 2; DESCALE/IDESCALE use plain arithmetic shifts (USE_ACCURATE_ROUNDING is not defined).
const IF_1_082392200 = 277, IF_1_414213562 = 362, IF_1_847759065 = 473, IF_2_613125930 = 669;
const AANSCALES = new Int32Array([
  16384, 22725, 21407, 19266, 16384, 12873,  8867,  4520,
  22725, 31521, 29692, 26722, 22725, 17855, 12299,  6270,
  21407, 29692, 27969, 25172, 21407, 16819, 11585,  5906,
  19266, 26722, 25172, 22654, 19266, 15137, 10426,  5315,
  16384, 22725, 21407, 19266, 16384, 12873,  8867,  4520,
  12873, 17855, 16819, 15137, 12873, 10114,  6967,  3552,
   8867, 12299, 11585, 10426,  8867,  6967,  4799,  2446,
   4520,  6270,  5906,  5315,  4520,  3552,  2446,  1247,
]);

// jddctmgr.c case JDCT_IFAST: ifmtbl[i] = DESCALE(quantval[i] * aanscales[i], 14 - 2)
export function ifastTable(quant) {
  const out = new Int32Array(64);
  for (let i = 0; i < 64; i++) out[i] = ((quant[i] * AANSCALES[i]) + (1 << 11)) >> 12;
  return out;
}

// The post-IDCT range-limit table of jdmaster.c (prepare_range_limit_table), indexed by value & 1023.
function rangeLimit(v) {
  const i = v & 1023;
  return i < 128 ? 128 + i : i < 512 ? 255 : i < 896 ? 0 : i - 896;
}

// jpeg_idct_ifast over one 8x8 block: coef in natural order, mult = ifastTable(quant), out a flat 64-byte block.
function idctFastBlock(coef, mult, out) {
  const ws = new Int32Array(64);
  const mul = (v, k) => (v * k) >> 8;

  for (let c = 0; c < 8; c++) {
    if ((coef[c + 8] | coef[c + 16] | coef[c + 24] | coef[c + 32] | coef[c + 40] | coef[c + 48] | coef[c + 56]) === 0) {
      const dc = coef[c] * mult[c];
      for (let r = 0; r < 8; r++) ws[c + r * 8] = dc;
      continue;
    }
    let tmp0 = coef[c] * mult[c], tmp1 = coef[c + 16] * mult[c + 16];
    let tmp2 = coef[c + 32] * mult[c + 32], tmp3 = coef[c + 48] * mult[c + 48];
    const t10 = tmp0 + tmp2, t11 = tmp0 - tmp2;
    const t13 = tmp1 + tmp3;
    const t12 = mul(tmp1 - tmp3, IF_1_414213562) - t13;
    tmp0 = t10 + t13; tmp3 = t10 - t13; tmp1 = t11 + t12; tmp2 = t11 - t12;
    let tmp4 = coef[c + 8] * mult[c + 8], tmp5 = coef[c + 24] * mult[c + 24];
    let tmp6 = coef[c + 40] * mult[c + 40], tmp7 = coef[c + 56] * mult[c + 56];
    const z13 = tmp6 + tmp5, z10 = tmp6 - tmp5, z11 = tmp4 + tmp7, z12 = tmp4 - tmp7;
    tmp7 = z11 + z13;
    const o11 = mul(z11 - z13, IF_1_414213562);
    const z5 = mul(z10 + z12, IF_1_847759065);
    const o10 = mul(z12, IF_1_082392200) - z5;
    const o12 = mul(z10, -IF_2_613125930) + z5;
    tmp6 = o12 - tmp7; tmp5 = o11 - tmp6; tmp4 = o10 + tmp5;
    ws[c] = tmp0 + tmp7; ws[c + 56] = tmp0 - tmp7;
    ws[c + 8] = tmp1 + tmp6; ws[c + 48] = tmp1 - tmp6;
    ws[c + 16] = tmp2 + tmp5; ws[c + 40] = tmp2 - tmp5;
    ws[c + 32] = tmp3 + tmp4; ws[c + 24] = tmp3 - tmp4;
  }

  for (let r = 0; r < 8; r++) {
    const b = r * 8;
    if ((ws[b + 1] | ws[b + 2] | ws[b + 3] | ws[b + 4] | ws[b + 5] | ws[b + 6] | ws[b + 7]) === 0) {
      const dc = rangeLimit(ws[b] >> 5);
      for (let c = 0; c < 8; c++) out[b + c] = dc;
      continue;
    }
    const t10 = ws[b] + ws[b + 4], t11 = ws[b] - ws[b + 4];
    const t13 = ws[b + 2] + ws[b + 6];
    const t12 = mul(ws[b + 2] - ws[b + 6], IF_1_414213562) - t13;
    const t0 = t10 + t13, t3 = t10 - t13, t1 = t11 + t12, t2 = t11 - t12;
    const z13 = ws[b + 5] + ws[b + 3], z10 = ws[b + 5] - ws[b + 3];
    const z11 = ws[b + 1] + ws[b + 7], z12 = ws[b + 1] - ws[b + 7];
    const t7 = z11 + z13;
    const o11 = mul(z11 - z13, IF_1_414213562);
    const z5 = mul(z10 + z12, IF_1_847759065);
    const o10 = mul(z12, IF_1_082392200) - z5;
    const o12 = mul(z10, -IF_2_613125930) + z5;
    const t6 = o12 - t7, t5 = o11 - t6, t4 = o10 + t5;
    out[b] = rangeLimit((t0 + t7) >> 5);
    out[b + 7] = rangeLimit((t0 - t7) >> 5);
    out[b + 1] = rangeLimit((t1 + t6) >> 5);
    out[b + 6] = rangeLimit((t1 - t6) >> 5);
    out[b + 2] = rangeLimit((t2 + t5) >> 5);
    out[b + 5] = rangeLimit((t2 - t5) >> 5);
    out[b + 4] = rangeLimit((t3 + t4) >> 5);
    out[b + 3] = rangeLimit((t3 - t4) >> 5);
  }
}

// ---- entropy-coded segment reader (jdhuff.c bit input) ----
class BitReader {
  constructor(data, pos) { this.d = data; this.p = pos; this.buf = 0; this.n = 0; this.eof = false; }
  fill() {
    while (this.n <= 24) {
      let byte = 0;
      if (!this.eof) {
        if (this.p >= this.d.length) this.eof = true;
        else {
          byte = this.d[this.p];
          if (byte === 0xff) {
            const nxt = this.p + 1 < this.d.length ? this.d[this.p + 1] : 0;
            if (nxt === 0x00) this.p += 2;
            else { this.eof = true; byte = 0; }       // a marker ends the segment
          } else this.p++;
        }
      }
      this.buf = ((this.buf << 8) | byte) >>> 0;
      this.n += 8;
    }
  }
  bit() { if (this.n === 0) this.fill(); this.n--; return (this.buf >>> this.n) & 1; }
  bits(n) { let v = 0; while (n-- > 0) v = (v << 1) | this.bit(); return v; }
  extend(n) {                                          // IJG receive_extend
    if (n === 0) return 0;
    const v = this.bits(n);
    return v < (1 << (n - 1)) ? v - (1 << n) + 1 : v;
  }
  restart() {                                          // byte-align, then skip to and over RSTn
    this.buf = 0; this.n = 0; this.eof = false;
    while (this.p + 1 < this.d.length &&
           !(this.d[this.p] === 0xff && this.d[this.p + 1] >= 0xd0 && this.d[this.p + 1] <= 0xd7)) this.p++;
    this.p += 2;
  }
}

// canonical Huffman tables built exactly like jdhuff.c (valptr/mincode/maxcode)
function buildHuff(bits, vals) {
  const mincode = new Int32Array(17), maxcode = new Int32Array(18), valptr = new Int32Array(17);
  let code = 0, k = 0;
  for (let l = 1; l <= 16; l++) {
    valptr[l] = k;
    mincode[l] = code;
    code += bits[l];
    k += bits[l];
    maxcode[l] = code - 1;
    code <<= 1;
  }
  maxcode[17] = 0x7fffffff;
  return { vals, mincode, maxcode, valptr };
}

function decodeHuff(br, h) {
  let code = br.bit(), l = 1;
  while (code > h.maxcode[l]) { code = (code << 1) | br.bit(); l++; }
  return h.vals[h.valptr[l] + code - h.mincode[l]];
}

// ---- chroma upsampling (jdsample.c, "fancy"), exactly libjpeg's integer filters ----
// h2v1: one row of width w -> two rows' worth of width 2w
function upsampleH2V1(plane, stride, w, h) {
  const out = new Uint8Array(2 * w * h);
  for (let y = 0; y < h; y++) {
    const s = y * stride, o = y * 2 * w;
    out[o] = plane[s];
    out[o + 1] = (plane[s] * 3 + plane[s + 1] + 2) >> 2;
    for (let x = 1; x < w - 1; x++) {
      const v = plane[s + x] * 3;
      out[o + 2 * x] = (v + plane[s + x - 1] + 1) >> 2;
      out[o + 2 * x + 1] = (v + plane[s + x + 1] + 2) >> 2;
    }
    if (w > 1) {
      out[o + 2 * w - 2] = (plane[s + w - 1] * 3 + plane[s + w - 2] + 1) >> 2;
      out[o + 2 * w - 1] = plane[s + w - 1];
    }
  }
  return out;
}
// h2v2: each row of width w becomes two rows of width 2w; vertical blend is 3:1 with the row above (even output row)
// or below (odd output row), horizontally the same 3:1 with +8 for the left neighbour and +7 for the right one.
function upsampleH2V2(plane, stride, w, h) {
  const out = new Uint8Array(4 * w * h);
  const sums = new Int32Array(w);
  for (let y = 0; y < h; y++) {
    const above = y > 0 ? y - 1 : 0, below = y + 1 < h ? y + 1 : h - 1;
    for (let pass = 0; pass < 2; pass++) {
      const other = pass === 0 ? above : below;
      for (let x = 0; x < w; x++) sums[x] = plane[y * stride + x] * 3 + plane[other * stride + x];
      const o = (y * 2 + pass) * 2 * w;
      if (w === 1) { out[o] = out[o + 1] = (sums[0] * 4 + 8) >> 4; continue; }
      out[o] = (sums[0] * 4 + 8) >> 4;
      out[o + 1] = (sums[0] * 3 + sums[1] + 7) >> 4;
      for (let x = 1; x < w - 1; x++) {
        out[o + 2 * x] = (sums[x] * 3 + sums[x - 1] + 8) >> 4;
        out[o + 2 * x + 1] = (sums[x] * 3 + sums[x + 1] + 7) >> 4;
      }
      out[o + 2 * w - 2] = (sums[w - 1] * 3 + sums[w - 2] + 8) >> 4;
      out[o + 2 * w - 1] = (sums[w - 1] * 4 + 7) >> 4;
    }
  }
  return out;
}
// The same two cases with do_fancy_upsampling = FALSE (jdsample.c h2v1_upsample / h2v2_upsample): each chroma
// sample is copied to its 2x2 (or 2x1) block, no neighbour blending.
function upsampleH2V1Simple(plane, stride, w, h) {
  const out = new Uint8Array(2 * w * h);
  for (let y = 0; y < h; y++) {
    const s = y * stride, o = y * 2 * w;
    for (let x = 0; x < w; x++) { const v = plane[s + x]; out[o + 2 * x] = v; out[o + 2 * x + 1] = v; }
  }
  return out;
}
function upsampleH2V2Simple(plane, stride, w, h) {
  const out = new Uint8Array(4 * w * h);
  for (let y = 0; y < h; y++) {
    const s = y * stride;
    for (let pass = 0; pass < 2; pass++) {
      const o = (y * 2 + pass) * 2 * w;
      for (let x = 0; x < w; x++) { const v = plane[s + x]; out[o + 2 * x] = v; out[o + 2 * x + 1] = v; }
    }
  }
  return out;
}

// ---- YCbCr -> RGB tables (jdcolor.c) ----
const SCALEBITS = 16, ONE_HALF = 1 << (SCALEBITS - 1);
const FIX = (x) => Math.round(x * (1 << SCALEBITS));
const Cr_r_tab = new Int32Array(256), Cb_b_tab = new Int32Array(256);
const Cr_g_tab = new Int32Array(256), Cb_g_tab = new Int32Array(256);
for (let i = 0; i < 256; i++) {
  const x = i - 128;
  Cr_r_tab[i] = (FIX(1.40200) * x + ONE_HALF) >> SCALEBITS;
  Cb_b_tab[i] = (FIX(1.77200) * x + ONE_HALF) >> SCALEBITS;
  Cr_g_tab[i] = -FIX(0.71414) * x;
  Cb_g_tab[i] = -FIX(0.34414) * x + ONE_HALF;
}

function parseMarkers(data) {
  const quant = [], dc = [], ac = [];
  let frame = null, restartInterval = 0, adobeTransform = -1, sos = -1, sosSeg = 0;
  let i = 2;
  while (i + 1 < data.length) {
    if (data[i] !== 0xff) { i++; continue; }
    while (i < data.length && data[i] === 0xff) i++;
    const marker = data[i++];
    if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue;
    if (marker === 0xd9) break;
    const len = (data[i] << 8) | data[i + 1];
    const seg = i + 2, end = i + len;
    if (marker === 0xdb) {
      for (let p = seg; p < end;) {
        const pq = data[p] >> 4, tq = data[p] & 15; p++;
        const tbl = new Uint16Array(64);
        for (let k = 0; k < 64; k++) {
          tbl[ZIGZAG[k]] = pq ? (data[p] << 8) | data[p + 1] : data[p];
          p += pq ? 2 : 1;
        }
        quant[tq] = tbl;
      }
    } else if (marker === 0xc4) {
      for (let p = seg; p < end;) {
        const tc = data[p] >> 4, th = data[p] & 15; p++;
        const bits = new Uint8Array(17);
        let count = 0;
        for (let l = 1; l <= 16; l++) { bits[l] = data[p++]; count += bits[l]; }
        const vals = new Uint8Array(count);
        for (let k = 0; k < count; k++) vals[k] = data[p++];
        (tc === 0 ? dc : ac)[th] = buildHuff(bits, vals);
      }
    } else if (marker === 0xc0 || marker === 0xc1) {
      const height = (data[seg + 1] << 8) | data[seg + 2];
      const width = (data[seg + 3] << 8) | data[seg + 4];
      const nc = data[seg + 5];
      const comps = [];
      for (let c = 0; c < nc; c++) {
        const o = seg + 6 + c * 3;
        comps.push({ id: data[o], h: data[o + 1] >> 4, v: data[o + 1] & 15, tq: data[o + 2], td: 0, ta: 0 });
      }
      frame = { width, height, comps };
    } else if (marker === 0xc2 || marker === 0xc3 || marker === 0xc5 || marker === 0xc6 ||
               marker === 0xc7 || marker === 0xc9 || marker === 0xca || marker === 0xcb ||
               marker === 0xcd || marker === 0xce || marker === 0xcf) {
      throw new Error('JPEG process 0x' + marker.toString(16) + ' not supported (the demo ships none)');
    } else if (marker === 0xdd) {
      restartInterval = (data[seg] << 8) | data[seg + 1];
    } else if (marker === 0xee && seg + 12 <= end) {
      adobeTransform = data[seg + 11];
    } else if (marker === 0xda) {
      sos = i + len; sosSeg = seg;
      break;
    }
    i = end;
  }
  return { quant, dc, ac, frame, restartInterval, adobeTransform, sos, sosSeg };
}

export function decodeJpeg(data, { fast = false } = {}) {
  const j = parseMarkers(data);
  const idct = fast ? idctFastBlock : idctBlock;
  const fastMult = fast ? j.quant.map((q) => q && ifastTable(q)) : null;
  const f = j.frame;
  if (!f || j.sos < 0) throw new Error('not a baseline JPEG');
  const width = f.width, height = f.height;
  const nc = f.comps.length;

  // SOS lists components by id and carries their Huffman table selectors
  const ns = data[j.sosSeg];
  for (let k = 0; k < ns; k++) {
    const o = j.sosSeg + 1 + k * 2;
    const id = data[o], sel = data[o + 1];
    const c = f.comps.find((cc) => cc.id === id);
    if (c) { c.td = sel >> 4; c.ta = sel & 15; }
  }

  const maxH = Math.max(...f.comps.map((c) => c.h));
  const maxV = Math.max(...f.comps.map((c) => c.v));
  for (const c of f.comps) {
    c.dw = Math.ceil(width * c.h / maxH);          // downsampled_width / downsampled_height, as libjpeg names them
    c.dh = Math.ceil(height * c.v / maxV);
    c.bw = Math.ceil(c.dw / 8); c.bh = Math.ceil(c.dh / 8);
    c.stride = c.bw * 8; c.rows = c.bh * 8;
    c.plane = new Uint8Array(c.stride * c.rows);
    c.pred = 0;
  }
  const mcusX = Math.ceil(width / (maxH * 8)), mcusY = Math.ceil(height / (maxV * 8));

  const br = new BitReader(data, j.sos);
  const coef = new Int16Array(64), block = new Uint8Array(64);
  let mcu = 0;
  for (let my = 0; my < mcusY; my++) {
    for (let mx = 0; mx < mcusX; mx++) {
      if (j.restartInterval > 0 && mcu > 0 && mcu % j.restartInterval === 0) {
        br.restart();
        for (const c of f.comps) c.pred = 0;
      }
      mcu++;
      for (const c of f.comps) {
        const qt = j.quant[c.tq];
        for (let by = 0; by < c.v; by++) {
          for (let bx = 0; bx < c.h; bx++) {
            coef.fill(0);
            c.pred += br.extend(decodeHuff(br, j.dc[c.td]));
            coef[0] = c.pred;
            let k = 1;
            while (k < 64) {
              const rs = decodeHuff(br, j.ac[c.ta]);
              const s = rs & 15, r = rs >> 4;
              if (s === 0) { if (r !== 15) break; k += 16; }
              else {
                k += r;
                if (k > 63) break;
                coef[ZIGZAG[k]] = br.extend(s);
                k++;
              }
            }
            if (fast) idct(coef, fastMult[c.tq], block); else idctBlock(coef, qt, block);
            const px = (mx * c.h + bx) * 8, py = (my * c.v + by) * 8;
            for (let y = 0; y < 8; y++) {
              const dst = (py + y) * c.stride + px;
              for (let x = 0; x < 8; x++) c.plane[dst + x] = block[y * 8 + x];
            }
          }
        }
      }
    }
  }

  // upsampling: full-resolution components pass through, chroma gets libjpeg's fancy filter
  const up = f.comps.map((c) => {
    if (c.h === maxH && c.v === maxV) return { data: c.plane, stride: c.stride };
    if (c.h * 2 === maxH && c.v === maxV) {
      return { data: (fast ? upsampleH2V1Simple : upsampleH2V1)(c.plane, c.stride, c.dw, c.dh), stride: c.dw * 2 };
    }
    if (c.h * 2 === maxH && c.v * 2 === maxV) {
      return { data: (fast ? upsampleH2V2Simple : upsampleH2V2)(c.plane, c.stride, c.dw, c.dh), stride: c.dw * 2 };
    }
    throw new Error('unsupported sampling factors ' + c.h + 'x' + c.v);
  });

  const rgb = new Uint8Array(width * height * 3);
  const direct = nc === 3 && j.adobeTransform === 0;   // Adobe APP14 transform 0 = components are RGB already
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const o = (y * width + x) * 3;
      if (nc === 1) {
        const v = up[0].data[y * up[0].stride + x];
        rgb[o] = rgb[o + 1] = rgb[o + 2] = v;
      } else if (direct) {
        rgb[o] = up[0].data[y * up[0].stride + x];
        rgb[o + 1] = up[1].data[y * up[1].stride + x];
        rgb[o + 2] = up[2].data[y * up[2].stride + x];
      } else {
        const yy = up[0].data[y * up[0].stride + x];
        const cb = up[1].data[y * up[1].stride + x];
        const cr = up[2].data[y * up[2].stride + x];
        const r = yy + Cr_r_tab[cr];
        const g = yy + ((Cb_g_tab[cb] + Cr_g_tab[cr]) >> SCALEBITS);
        const b = yy + Cb_b_tab[cb];
        rgb[o] = r < 0 ? 0 : r > 255 ? 255 : r;
        rgb[o + 1] = g < 0 ? 0 : g > 255 ? 255 : g;
        rgb[o + 2] = b < 0 ? 0 : b > 255 ? 255 : b;
      }
    }
  }
  return { width, height, rgb };
}
