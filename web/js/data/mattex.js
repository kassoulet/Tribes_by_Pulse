// tribesfi -- 0x12e40e, the material texture binding: for each of the [0x1a1480] 0xb9-byte materials at [0x1a1450] it
// resolves the material's first texture name to the two bases the span loops read - [material+0x00], the texel table the
// rasteriser samples, and [material+0x10], the palette table - plus the size/scale fields the tails use.
//
// What the routine does, in the order it does it (0x12e40e..0x12ec7b, one 0xb9-byte record per iteration):
//
//   0x12e451   name0 = mat+0x44 (three 13-byte names at +0x44 / +0x51 / +0x5e; strlen, <= 2 means empty)
//   0x12e469   the type byte [mat+0x6c] picks the family: < 1 or > 4 -> 0x12e720 (no texture), 1..2 -> 0x12e485,
//              3..4 -> 0x12e614
//   0x12e614   type 3/4: 0x116148(name0, 2) - the palette builder - and [mat+0x10] = its +0xc; then the size fields
//   0x12e672   [mat+0xa9] = width, [mat+0xad] = height, [mat+0xb1] = width * [0x19101c], [mat+0xb5] = height * that
//              double, which is 1/256 (measured from the loaded program: 0x3f70000000000000)
//   0x12e684   a 256x256 texture is used in place: [mat+0] = [tex+4].  Any other size goes through 0x1163f0 (the 8-bit
//              pool packer) and sets bit 8 of [mat+0x6b]
//   0x12e69f   [mat+0x6b] bit 4 builds three box-filtered mip levels (0x116364 pool + 0x12e2a0)
//   0x12e720   the second name (mat+0x5e) and 0x12ebe5 the third (mat+0x51): both empty in every scene of this demo
//   0x12e8ec   type 1 with an empty name0: no texture at all - [mat+0] = 0, a 0x200-byte table at [mat+0x14] (filled by
//              0x140270 from the material's own floats), [mat+0x95] = 16, [mat+0x99] = 224, [mat+0xa5] = 254,
//              [mat+0xa9] = [mat+0xad] = 0
//
// The records the names resolve to are 0x115de4's texture cache.  A 'j' (JPEG) entry is decoded to 24-bit RGB, converted
// row by row to 16-bit by 0x136728 (`rgb555` below) and stored with +0x10 = 2 (16-bit), +0x8 = 0.  A 'p' (PNG) entry keeps
// its 0x300-byte palette at +0x8 and its 8-bit indices at +4, +0x10 = 1.  `TextureCache` builds the same shape from the
// port's own decoders (data/jpeg.js, data/png.js), which web/tools/test-tex.mjs checks against libjpeg/libpng.
//
// The palette builder (0x116148 with edx = 2): 0x400 bytes, entry i = ((a >> 1) << 11) | (b << 5) | (c >> 1) over the
// record's 3-byte colour table; the PNG loader stores those bytes already reduced to six bits (raw >> 2), so the
// 16-bit word the rasterisers read is RGB565: ((r >> 3) << 11) | ((g >> 2) << 5) | (b >> 3).  A
// record that is already 16-bit (+0x10 == 2) is returned unchanged: the material then copies its +0xc, which the JPEG
// loader never initialises (the port reads it as 0).
//
// Measured over the demo (web/tools/test-mattex.mjs, all 14 scenes in TRIBES.TP7): 266 materials - 82 type 1 with an
// empty name (the flat path) and 184 type 3 with a name (the textured path), every name a 256x256 'j' or 'p' entry
// (51 names: 34 JPEG + 17 PNG), and no material with [mat+0x6b] bit 4.  So the demo never takes the 8-bit packer, the
// mip chain, or either extra-name branch; those are marked `unsupported` rather than guessed at.
//
// Not ported, and why: 0x1163f0 (pool packer, only for a non-256 texture), 0x12e2a0/0x116364 (mips, never enabled),
// 0x13fde0 (the 0x20000-byte 16-bit table the type 1/2-with-name path builds), and 0x115de4's archive load itself (the
// port's decoders stand in).  The flat path's table (0x140270) is ported in data/ramp.js - see re/NOTES.md.
import { decodeJpeg } from './jpeg.js';
import { decodePng } from './png.js';
import { shadeTable, litTextureTable } from './ramp.js';

/** 0x19101c as a double: the reciprocal of the texture size the +0xb1 / +0xb5 scales normalise by. */
export const SIZE_SCALE = 1 / 256;

/**
 * 0x136728: a run of 24-bit RGB pixels to 16-bit, in place per pixel:
 *   ((r & 0xf8) << 8) | ((g & 0xfc) << 3) | (b >> 3)
 * The loader 0x11d522 calls it row by row (`eax` = destination, `edx` = source, `ebx` = pixel count).  Verified against
 * the original routine by re/tex555ref.py.
 */
export function rgb555(rgb, out = new Uint16Array((rgb.length / 3) | 0)) {
  for (let i = 0, o = 0; i + 2 < rgb.length; i += 3, o++) {
    out[o] = (((rgb[i] & 0xf8) << 8) | ((rgb[i + 1] & 0xfc) << 3) | (rgb[i + 2] >>> 3)) & 0xffff;
  }
  return out;
}

/** 0x116148 with edx = 2: the 256-entry palette table an 8-bit texture's record gets at +0xc.
 *  The routine's own shifts are `(a >> 1) << 11 | b << 5 | c >> 1` over the palette bytes the PNG loader kept at
 *  [tex+8]; those are the file's 8-bit colours already reduced to six bits (>> 2), so the result is plain RGB565:
 *  `((r >> 3) << 11) | ((g >> 2) << 5) | (b >> 3)`.  Measured against the two palette tables the capture holds
 *  (PETBODY.PNG 0x40ebd88, PETFACE.PNG 0x40ec540): 256/256 entries identical each. */
export function paletteTable(colours, out = new Uint32Array(256)) {
  for (let i = 0; i < 256; i++) {
    const r = colours[i * 3], g = colours[i * 3 + 1], b = colours[i * 3 + 2];
    out[i] = (((r >> 3) << 11) | ((g >> 2) << 5) | (b >> 3)) >>> 0;
  }
  return out;
}

/** The PLTE chunk of a PNG as its raw bytes (0x300 for a 256-colour image), plus the 8-bit indices recovered from the
 *  decoded pixels.  The original's PNG path keeps the file's palette at [tex+8] and its indices at [tex+4]; the port's
 *  decoder (data/png.js) expands the palette, so the indices come back through the palette's own colours. */
function pngIndexed(buf, rgb) {
  let pos = 8, palette = null;
  while (pos + 8 <= buf.length) {
    const len = (buf[pos] << 24 | buf[pos + 1] << 16 | buf[pos + 2] << 8 | buf[pos + 3]) >>> 0;
    const type = String.fromCharCode(buf[pos + 4], buf[pos + 5], buf[pos + 6], buf[pos + 7]);
    if (type === 'PLTE') { palette = buf.subarray(pos + 8, pos + 8 + len); break; }
    pos += 12 + len;
  }
  if (!palette) return { palette: null, indices: null };
  const map = new Map();
  for (let i = 0; i < (palette.length / 3) | 0; i++) {
    const key = (palette[i * 3] << 16) | (palette[i * 3 + 1] << 8) | palette[i * 3 + 2];
    if (!map.has(key)) map.set(key, i);
  }
  const indices = new Uint8Array((rgb.length / 3) | 0);
  for (let i = 0, o = 0; i + 2 < rgb.length; i += 3, o++) {
    const key = (rgb[i] << 16) | (rgb[i + 1] << 8) | rgb[i + 2];
    indices[o] = map.has(key) ? map.get(key) : 0;
  }
  return { palette, indices };
}

/**
 * One texture record as 0x115de4's cache holds it, built with the port's decoders:
 *   name, width, height, format (+0x10: 2 = 16-bit, 1 = 8-bit), pixels (+0x4), colours (+0x8: the 0x300 palette or
 *   null), palette (+0xc: the 0x400 table, built on demand by `paletteFor`).
 */
export function loadTexture(tp7, name) {
  const ent = tp7.get(name);
  const data = tp7.packed(name);
  if (ent.type === 'j') {
    // 0x11d522 (the 16-bit 'j' loader): libjpeg fast IDCT + box-filter upsampling, then rgb555 (0x136728).
    const img = decodeJpeg(data, { fast: true });
    return { name, width: img.width, height: img.height, format: 2, rgb: img.rgb,
             pixels: rgb555(img.rgb), colours: null, palette: null };
  }
  if (ent.type === 'p') {
    const img = decodePng(data);
    const { palette, indices } = pngIndexed(data, img.rgb);
    return { name, width: img.width, height: img.height, format: 1, rgb: img.rgb,
             pixels: indices, colours: palette, palette: null };
  }
  throw new Error(`${name}: entry type '${ent.type}' is not a texture`);
}

/** 0x116148(name, 2) for a record: the palette table at +0xc.  A 16-bit record is returned as-is (0x11616c). */
export function paletteFor(rec) {
  if (rec.format === 2) return rec;
  if (!rec.palette && rec.colours) rec.palette = paletteTable(rec.colours);
  return rec;
}

/** The texture cache 0x115de4 walks: case-insensitive by name, one record per name (the demo's names are unique). */
export class TextureCache {
  constructor(tp7) { this.tp7 = tp7; this.map = new Map(); this.loads = 0; }
  find(name) {
    const key = name.toLowerCase();
    let rec = this.map.get(key);
    if (!rec) { rec = loadTexture(this.tp7, name); this.map.set(key, rec); this.loads++; }
    return rec;
  }
}

const strlen = (s) => s.indexOf('\0') < 0 ? s.length : s.indexOf('\0');

/**
 * 0x12e40e for one material record (`mat` = exp.js's material: `{ tex, b6c, b6b, ... }`).  Returns the fields the routine
 * writes, and `path` naming the branch it took:
 *
 *   'flat'      the type 1 empty-name path, 0x12e8ec..0x12e9d8
 *   'textured'  a type 3/4 material with a name, 0x12e614..0x12e720
 *   'none'      a type outside 1..4 with no name: the routine writes nothing
 *   'unsupported' a branch the demo's scenes never take (the 8-bit packer, the mips, a second or third name, or the
 *               type 1/2-with-name path)
 *
 * `base` is [material+0], `palette` [material+0x10], `scratch` [material+0x14], `w`/`h` [mat+0xa9] / [mat+0xad] and
 * `su`/`sv` [mat+0xb1] / [mat+0xb5].  The colour keys c95 / c99 / ca1 / ca5 are +0x95 / +0x99 / +0xa1 / +0xa5.
 */
export function bindMaterial(mat, cache) {
  const name0 = mat.tex[0] || '';
  const type = mat.b6c & 0xff;
  const out = { path: 'none', type, flags: mat.b6b & 0xff, base: null, palette: null, scratch: null,
                w: 0, h: 0, su: 0, sv: 0, c95: 0, c99: 0, ca1: 0, ca5: 0 };
  const name1 = mat.tex[1] || '', name2 = mat.tex[2] || '';

  if (strlen(name0) <= 2) {
    // 0x12e8ec: no first name.  Types 2..4 take 0x12ea8f (the global texture at 0x191010), which no scene uses.
    if (type === 1) {
      out.path = 'flat';                                     // 0x12e90e..0x12e9d8
      out.base = null;
      out.c95 = 16; out.c99 = 224; out.ca5 = 254;             // +0x95, +0x99, +0xa5
      out.w = 0; out.h = 0;                                   // +0xa9 / +0xad
      // 0x12e924 allocates the 0x200 bytes at +0x14, then 0x12e9bd calls 0x140270 on them with the material's nine
      // floats (+0x70..+0x90) and the byte at +0x94 as the exponent (see data/ramp.js).  The add colours come from
      // [material+0x2c]+0x38 when that pointer is set (0x12e947..0x12e96b): the light the mesh names (exp.js).
      const base = mat.floats.slice(0, 3), add = mat.light || mat.floats.slice(3, 6), mul = mat.floats.slice(6, 9);
      out.table = new Uint16Array(256);
      shadeTable(out.table, 16, 224, base, add, mul, mat.b94);
      out.scratch = new Uint8Array(out.table.buffer);
    } else if (type === 2) {
      // 0x12e9db: the same table from the material's own colours, for polygons shaded per vertex.  This branch never
      // writes the start level +0xa1 and the clamp +0xa5; both are 0 in the record, so every vertex level is clamped
      // to 0 and the polygon comes out in the material's flat base colour (KID HAIR in scene8.exp).
      out.path = 'gouraud';
      out.c95 = 16; out.c99 = 224; out.c9d = 120; out.ca1 = 0; out.ca5 = 0;
      out.gouraudTable = shadeTable(new Uint16Array(256), 16, 224, mat.floats.slice(0, 3), mat.floats.slice(3, 6),
                                    mat.floats.slice(6, 9), mat.b94);
    } else if (type >= 3 && type <= 4) {
      out.path = 'unsupported'; out.table = '0x12ea8f (global texture) not ported';
    }
    if (strlen(name1) > 2 || strlen(name2) > 2) out.extra = 'second/third name branch not ported';
    return out;
  }

  if (type === 2) {                                          // 0x12e485: a texture lit per vertex
    const rec = cache.find(name0);
    if (rec.format !== 1 || rec.width !== 256 || rec.height !== 256 || strlen(name1) > 2 || strlen(name2) > 2) {
      out.path = 'unsupported';
      out.reason = '0x12e485 with a 16-bit, resized or second texture: not used by the demo, not ported';
      return out;
    }
    out.path = 'lit';
    out.record = rec;
    out.base = rec.pixels;                                   // 0x12e4dc
    out.w = rec.width; out.h = rec.height;
    out.su = Math.fround(rec.width * SIZE_SCALE);
    out.sv = Math.fround(rec.height * SIZE_SCALE);
    out.c95 = 16; out.c99 = 224; out.ca5 = 254;              // 0x12e522..0x12e536
    out.c9d = Math.fround((out.c99 + out.c95) / 2);          // 0x12e560: the scene start passes 2.0 (0x117aa2)
    out.ca1 = Math.fround(out.c95 / out.c9d);
    out.litTable = litTextureTable(rec.colours, out.c95, out.c99, mat.floats.slice(0, 3), mat.light || mat.floats.slice(3, 6),
                                   mat.floats.slice(6, 9), mat.b94);
    return out;
  }
  if (type === 1) {                                          // 0x12e485
    out.path = 'unsupported';
    out.reason = '0x12e485 (type 1 with a name): no scene has one';
    return out;
  }
  if (type < 3 || type > 4) {                                // 0x12e720
    out.path = 'none';
    return out;
  }

  // 0x12e614: the palette first, from the 0x116148 lookup of the first name
  const rec = cache.find(name0);
  const pal = paletteFor(rec);
  out.path = 'textured';
  out.record = rec;
  out.palette = rec.format === 2 ? rec.palette : pal.palette;   // [mat+0x10] = [result+0xc]
  out.w = rec.width;                                          // 0x12e63c: [mat+0xa9]
  out.h = rec.height;                                         // 0x12e64e
  out.su = Math.fround(rec.width * SIZE_SCALE);               // 0x12e645..0x12e666: [mat+0xb1]
  out.sv = Math.fround(rec.height * SIZE_SCALE);              // 0x12e66c: [mat+0xb5]
  if (rec.width === 256 && rec.height === 256) {
    out.base = rec.pixels;                                    // 0x12e684: [mat+0] = [tex+4]
  } else {
    out.pack = '0x1163f0 not ported';                          // 0x12e68c
    out.flags |= 0x08;                                        // 0x12e699: or byte [mat+0x6b],8
  }
  if (out.flags & 0x04) out.mips = '0x12e2a0 / 0x116364 not ported';   // 0x12e69f..0x12e71b
  if (strlen(name2) > 2) out.extra = '0x12e738 (second name) not ported';
  else if (strlen(name1) > 2) out.extra = '0x12ebf9 (third name) not ported';
  return out;
}

/** The whole 0x12e40e loop over one scene's material array. */
export function bindMaterials(materials, cache) {
  return materials.map((m) => bindMaterial(m, cache));
}
