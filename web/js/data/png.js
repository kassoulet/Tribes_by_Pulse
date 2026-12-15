// png.js - PNG reader for the demo's textures: 8-bit palette (colour type 3) images without interlacing, the only kind
// the archive holds.  The executable decodes them with the libpng + zlib it links; this module implements the same steps
// in plain JS: inflate (RFC 1951), per-row unfiltering (PNG spec filters 0-4) and palette expansion, producing the
// RGB24 buffer the original's loader hands to the renderer.
//
// decodePng(bytes) -> { width, height, rgb }

// ---- inflate (RFC 1951), streaming-free: the whole zlib stream is decoded at once ----
const LEN_BASE = [3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258];
const LEN_EXTRA = [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0];
const DIST_BASE = [1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537, 2049, 3073,
  4097, 6145, 8193, 12289, 16385, 24577];
const DIST_EXTRA = [0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13, 13];
const CLEN_ORDER = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15];

// canonical Huffman table as a code -> symbol lookup per length (simple and readable; the tables are tiny)
function huffTable(lengths) {
  let maxLen = 0;
  for (const l of lengths) if (l > maxLen) maxLen = l;
  const counts = new Uint16Array(maxLen + 1);
  for (const l of lengths) if (l) counts[l]++;
  const first = new Uint16Array(maxLen + 2), index = new Uint16Array(maxLen + 2);
  let code = 0;
  for (let l = 1; l <= maxLen; l++) { first[l] = code; code = (code + counts[l]) << 1; }
  for (let i = 0; i < lengths.length; i++) if (lengths[i]) index[lengths[i]] = index[lengths[i]] || 0;
  const next = new Int32Array(maxLen + 1);
  for (let l = 1; l <= maxLen; l++) { next[l] = first[l]; first[l] = 0; }
  const table = [];
  for (let l = 1; l <= maxLen; l++) table[l] = new Int16Array(1 << l).fill(-1);
  const order = [];
  for (let i = 0; i < lengths.length; i++) if (lengths[i]) order.push(i);
  // assign canonical codes
  const canon = new Uint32Array(lengths.length);
  let c = 0, k = 0;
  const byLen = [];
  for (let l = 1; l <= maxLen; l++) byLen[l] = [];
  for (let i = 0; i < lengths.length; i++) if (lengths[i]) byLen[lengths[i]].push(i);
  for (let l = 1; l <= maxLen; l++) {
    for (const sym of byLen[l]) { canon[sym] = c; c++; }
    c <<= 1;
  }
  for (let i = 0; i < lengths.length; i++) if (lengths[i]) table[lengths[i]][canon[i]] = i;
  return { maxLen, table };
}

function inflateRaw(data, start) {
  let pos = start, bit = 0, buf = 0;
  const out = [];
  const bits = (n) => {
    while (bit < n) { buf |= data[pos++] << bit; bit += 8; }
    const v = buf & ((1 << n) - 1);
    buf >>>= n; bit -= n;
    return v;
  };
  const sym = (h) => {                                // deflate packs Huffman codes MSB-first
    let code = 0;
    for (let l = 1; l <= h.maxLen; l++) {
      code = (code << 1) | bits(1);
      const v = h.table[l][code];
      if (v >= 0) return v;
    }
    throw new Error('bad Huffman code');
  };
  let last = 0;
  while (!last) {
    last = bits(1);
    const type = bits(2);
    if (type === 0) {                                  // stored
      bit = 0; buf = 0;
      const len = data[pos] | (data[pos + 1] << 8); pos += 4;
      for (let i = 0; i < len; i++) out.push(data[pos++]);
    } else if (type === 1 || type === 2) {
      let lit, dist;
      if (type === 1) {
        const ll = new Uint8Array(288);
        for (let i = 0; i < 144; i++) ll[i] = 8;
        for (let i = 144; i < 256; i++) ll[i] = 9;
        for (let i = 256; i < 280; i++) ll[i] = 7;
        for (let i = 280; i < 288; i++) ll[i] = 8;
        const dl = new Uint8Array(30).fill(5);
        lit = huffTable(ll); dist = huffTable(dl);
      } else {
        const hlit = bits(5) + 257, hdist = bits(5) + 1, hclen = bits(4) + 4;
        const cl = new Uint8Array(19);
        for (let i = 0; i < hclen; i++) cl[CLEN_ORDER[i]] = bits(3);
        const clh = huffTable(cl);
        const lens = [];
        while (lens.length < hlit + hdist) {
          const s = sym(clh);
          if (s < 16) lens.push(s);
          else if (s === 16) { const r = 3 + bits(2), prev = lens[lens.length - 1]; for (let i = 0; i < r; i++) lens.push(prev); }
          else if (s === 17) { const r = 3 + bits(3); for (let i = 0; i < r; i++) lens.push(0); }
          else { const r = 11 + bits(7); for (let i = 0; i < r; i++) lens.push(0); }
        }
        lit = huffTable(lens.slice(0, hlit));
        dist = huffTable(lens.slice(hlit, hlit + hdist));
      }
      for (;;) {
        const s = sym(lit);
        if (s < 256) out.push(s);
        else if (s === 256) break;
        else {
          const li = s - 257;
          const len = LEN_BASE[li] + bits(LEN_EXTRA[li]);
          const ds = sym(dist);
          const d = DIST_BASE[ds] + bits(DIST_EXTRA[ds]);
          const from = out.length - d;
          for (let i = 0; i < len; i++) out.push(out[from + i]);
        }
      }
    } else throw new Error('bad deflate block type');
  }
  return Uint8Array.from(out);
}

function inflateZlib(data) {
  if ((data[0] & 15) !== 8) throw new Error('not a zlib stream');
  const fd = data[1];
  if (fd & 0x20) throw new Error('zlib preset dictionary not supported');
  return inflateRaw(data, 2);
}

// ---- PNG ----
export function decodePng(buf) {
  const sig = [137, 80, 78, 71, 13, 10, 26, 10];
  for (let i = 0; i < 8; i++) if (buf[i] !== sig[i]) throw new Error('not a PNG');
  let pos = 8, ihdr = null, palette = null;
  const idat = [];
  while (pos + 8 <= buf.length) {
    const len = (buf[pos] << 24 | buf[pos + 1] << 16 | buf[pos + 2] << 8 | buf[pos + 3]) >>> 0;
    const type = String.fromCharCode(buf[pos + 4], buf[pos + 5], buf[pos + 6], buf[pos + 7]);
    const data = buf.subarray(pos + 8, pos + 8 + len);
    if (type === 'IHDR') {
      ihdr = {
        width: (data[0] << 24 | data[1] << 16 | data[2] << 8 | data[3]) >>> 0,
        height: (data[4] << 24 | data[5] << 16 | data[6] << 8 | data[7]) >>> 0,
        bitDepth: data[8], colorType: data[9], compression: data[10], filter: data[11], interlace: data[12],
      };
    } else if (type === 'PLTE') palette = data;
    else if (type === 'IDAT') idat.push(data);
    else if (type === 'IEND') break;
    pos += 12 + len;
  }
  if (!ihdr) throw new Error('PNG has no IHDR');
  if (ihdr.bitDepth !== 8 || ihdr.colorType !== 3 || ihdr.interlace !== 0) {
    throw new Error('PNG ' + ihdr.bitDepth + 'bpp color type ' + ihdr.colorType +
      (ihdr.interlace ? ' interlaced' : '') + ' not supported (the archive holds only 8-bit paletted images)');
  }
  const { width, height } = ihdr;
  const total = idat.reduce((n, b) => n + b.length, 0);
  const zdata = new Uint8Array(total);
  for (let i = 0, o = 0; i < idat.length; o += idat[i].length, i++) zdata.set(idat[i], o);
  const raw = inflateZlib(zdata);

  // unfilter: one filter byte per row, bpp = 1 for palette images
  const stride = width;
  const rows = new Uint8Array(height * stride);
  let p = 0;
  for (let y = 0; y < height; y++) {
    const filter = raw[p++];
    const o = y * stride;
    for (let x = 0; x < stride; x++) {
      const v = raw[p++];
      const a = x > 0 ? rows[o + x - 1] : 0;
      const b = y > 0 ? rows[o - stride + x] : 0;
      const c = x > 0 && y > 0 ? rows[o - stride + x - 1] : 0;
      let r;
      switch (filter) {
        case 0: r = v; break;
        case 1: r = v + a; break;
        case 2: r = v + b; break;
        case 3: r = v + ((a + b) >> 1); break;
        case 4: {
          const pa = Math.abs(b - c), pb = Math.abs(a - c), pc = Math.abs(a + b - 2 * c);
          r = v + (pa <= pb && pa <= pc ? a : pb <= pc ? b : c);
          break;
        }
        default: throw new Error('bad PNG filter ' + filter);
      }
      rows[o + x] = r & 255;
    }
  }

  const rgb = new Uint8Array(width * height * 3);
  for (let i = 0; i < width * height; i++) {
    const idx = rows[i] * 3;
    rgb[i * 3] = palette[idx];
    rgb[i * 3 + 1] = palette[idx + 1];
    rgb[i * 3 + 2] = palette[idx + 2];
  }
  return { width, height, rgb };
}
