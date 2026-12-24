// tribesfi -- 0x140270, the flat material's 0x200-byte shade table, and the two routines it is built from: 0x11a8fc
// (integer power by squaring) and 0x115242 (float colour -> 16-bit RGB565 word).
//
// 0x140270 is cdecl with 12 arguments and returns `ret 0x30`; eax holds the destination.
//
//   arg0 / arg1   c95 / c99, the key range as floats.  The flat path writes 16.0 and 224.0 into the material itself
//                 (0x12e929 / 0x12e933) and pushes those two fields (0x12e9b7 / 0x12e9ae)
//   arg2..arg4    the base colour, arg5..arg7 the per-key add colour, arg8..arg10 the ramp multiplier - the
//                 material's nine floats at +0x70..+0x90 (base +0x70/+0x74/+0x78, add +0x7c/+0x80/+0x84, multiplier
//                 +0x88/+0x8c/+0x90).  When the material's +0x2c pointer is set the add colours come from [ptr+0x38]
//                 instead (0x12e947..0x12e96b): a light's colour, set by exp.js applyMeshLighting (scene8.exp).
//   arg11         an **integer** exponent: the call site pushes `mov al,[ebp+0x94]` (0x12e96e), and 0x11a8fc shifts
//                 it, `shr eax,1`, so it is a count, not a float.
//
// The routine is two loops over i = 0..255:
//
//   t = f32((i - c95) / c99)  if i >= c95, else 0                       (0x14028d..0x1402c7)
//   ramp[i] = f32(powInt(t, n))                                        (0x1402ce..0x1402f8)
//
//   r = f32(mulR * ramp[i] + f32(addR * t + baseR))                    (0x1403cd..0x140473)
//   g = f32(mulG * ramp[i] + f32(addG * t + baseG))                    (0x14045f..0x14047a)
//   b = f32(mulB * ramp[i] + f32(addB * t + baseB))                    (0x140434..0x140481)
//   out[i] = pack(r, g, b)                                             (0x140488..0x14049b)
//
// The base/add/multiplier products are summed in that order with each partial kept as a float32 (the `fstp DWORD`
// stores at 0x14043f / 0x140451 / 0x140481 and the reloads just below), which is why the float32 narrowing in
// `shadeTable` is not cosmetic: at 1/32 of a shade step it decides the packed word.
//
// Measurements (re/rampdeep.py): nine argument sets, every entry's ramp value and its three float32 colours read out
// of the original's own frame at the pack call (0x14048f), plus the 256 words it stored - 2304 words and 2304 ramp
// values reproduced bit for bit.  The colours themselves are 6761/6912 bit-exact, 147 one float32 ulp out and 4 two
// ulps: the x87 rounds every result to 64 bits before the 53-bit control word, JavaScript rounds the exact result
// once, and the two disagree when the exact sum lands near a midpoint.  The packed words absorb it completely, and
// 0x12e40e run on a synthetic flat material reproduces all 256 words (re/synthtex.py).  The sets include colours pushed past 1.0 (which saturate), an exponent of 0, and a
// ramp that reaches Infinity at t = 256, which packs to 0.  Negative values, Infinity and NaN all take the same
// route: the magic-double low dword is huge (or zero for Inf/NaN) and the unsigned compare clamps it to the field
// maximum (or leaves 0), so a NaN colour is not an error here but a black entry.

/** 0x194750: 3*2**46.  Adding it puts the exponent at 2**47, where one ulp is 1/32, and the low dword of the sum then
 *  holds round(v*32) as an integer (for v in [0,1)); a negative or huge v leaves a value above the clamp. */
export const MAGIC_5BIT = 211106232532992;
/** 0x194754: 3*2**45, one ulp = 1/64 - the 6-bit field. */
export const MAGIC_6BIT = 105553116266496;

const dv = new DataView(new ArrayBuffer(8));
/** The low dword of a double's bit pattern (0x115242 reads exactly these words back with `mov eax,ds:...`). */
function lowDword(v) {
  dv.setFloat64(0, v, true);        // little-endian, so bytes 0..3 are the low word the original reads
  return dv.getUint32(0, true);
}

/**
 * 0x115242: (st0, st1, st2) = (r, g, b) -> RGB565 word.  The three magic-double adds step r and b by 1/32 and g by
 * 1/64; the `fstp` order lands r in [0x194734], g in [0x19473c] and b in [0x194744], each compared unsigned against
 * 0x1f / 0x3f / 0x1f and clamped to it, then `(r << 11) | (g << 5) | b`.  So red is 5 bits, green 6 and blue 5 -
 * green, not blue, is the odd one out, which is also the layout `paletteTable` builds.
 */
export function packShade(r, g, b) {
  let ir = lowDword(r + MAGIC_5BIT);
  let ig = lowDword(g + MAGIC_6BIT);
  let ib = lowDword(b + MAGIC_5BIT);
  if (ir > 0x1f) ir = 0x1f;
  if (ig > 0x3f) ig = 0x3f;
  if (ib > 0x1f) ib = 0x1f;
  return (ir << 11) | (ig << 5) | ib;
}

/**
 * 0x11a8fc: x**n for an integer n, by squaring (0x11a8fc..0x11a912).  The caller enters with x in st0; the routine
 * loads 1.0 and swaps, then repeats { if bit: acc *= x; x *= x; shift; } while the shift left a non-zero count, and
 * returns acc * x - one square more than the textbook loop, so the result is x**n shifted by the dropped top bit.
 * Every operation is a double (the demo runs with FPCW 0x127f, PC53) and every store is a float32 or nothing, so
 * plain JavaScript doubles reproduce it; `t` is the loop variable's f32.
 */
export function powInt(x, n) {
  let base = x;
  let acc = 1;
  let e = n >>> 0;
  let bit = e & 1;
  e >>>= 1;
  for (;;) {
    if (bit) acc *= base;                 // 0x11a908, taken when the shifted-out bit was 1
    base *= base;                         // 0x11a90a
    bit = e & 1;
    e >>>= 1;
    if (e === 0) break;                   // 0x11a90e: the top bit leaves without an acc multiply
  }
  return acc * base;                      // 0x11a910
}

/** The ramp loop of 0x140270 (0x14028d..0x1402f8) on its own: 256 float32 factors. */
export function rampArray(c95, c99, n, out = new Float32Array(256)) {
  for (let i = 0; i < 256; i++) {
    const t = i >= c95 ? Math.fround((i - c95) / c99) : 0;
    out[i] = Math.fround(powInt(t, n));
  }
  return out;
}

/**
 * 0x140270: the whole table.  `base`, `add` and `mul` are [r, g, b].  `colours`, if given, receives the 3*256 float32
 * colours the pack saw (used by web/tools/test-ramp.mjs to check the intermediates, not just the words).
 */
export function shadeTable(out, c95, c99, base, add, mul, n, colours = null) {
  const ramp = rampArray(c95, c99, n);
  for (let i = 0; i < 256; i++) {
    const t = i >= c95 ? Math.fround((i - c95) / c99) : 0;
    const f = ramp[i];
    const rgb = [0, 0, 0];
    for (let k = 0; k < 3; k++) {
      const b0 = Math.fround(add[k] * t + base[k]);   // 0x140422..0x140451: the product stays in double, the store is float32
      rgb[k] = Math.fround(mul[k] * f + b0);          // 0x140458..0x140481
    }
    out[i] = packShade(rgb[0], rgb[1], rgb[2]);
    if (colours) {
      colours[i * 3] = rgb[0];
      colours[i * 3 + 1] = rgb[1];
      colours[i * 3 + 2] = rgb[2];
    }
  }
  return out;
}

const TEXEL_SCALE = 1 / 63;                             // [0x192780]: the palette bytes are 6-bit (0..63)

/**
 * 0x13fde0: the lit-texture table, 256 rows (light level) of 256 words (palette index).  Per channel
 *   word[level][i] = pack(add*texel_i * t(level) + base*texel_i + mul * ramp(level)),   ramp = t^n as in shadeTable.
 * `palette` is the texture's 256 colours as 8-bit file values; the loader keeps them shifted down to 6 bits.
 */
export function litTextureTable(palette, c95, c99, base, add, mul, n) {
  const f = Math.fround;
  const out = new Uint16Array(0x10000);
  const ramp = rampArray(c95, c99, n);
  for (let i = 0; i < 256; i++) {
    const texel = [0, 1, 2].map((k) => f((palette[3 * i + k] >> 2) * TEXEL_SCALE));
    const lit = texel.map((v, k) => f(add[k] * v)), dark = texel.map((v, k) => f(base[k] * v));
    for (let level = 0; level < 256; level++) {
      const t = level >= c95 ? f((level - c95) / c99) : 0;
      const c = (k) => (lit[k] * t + dark[k]) + mul[k] * ramp[level];
      out[level * 256 + i] = packShade(c(0), c(1), c(2));
    }
  }
  return out;
}
