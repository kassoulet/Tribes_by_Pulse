// Arithmetic decoder of the original (0x11dc41), used for TP7 entries of type '3': the two XM modules and the five
// RGB credit pictures.  The stream starts with a u32 output size, then an adaptive arithmetic code with five models
// (literal-run length, literal byte, match/literal flag, match length high, match distance low).  Matches copy from
// the output itself (overlapping allowed), like LZ.
//
// The original keeps each model as a 0xdfc-byte area of 16-bit words, addressed by *byte offsets*; this port keeps the
// same offsets in a Uint16Array (word index = offset >> 1) so the tree code below is a direct transcription:
//   +0x000  freq[512]   leaf frequencies 0..255, internal sums 256..510, 0xffff marker at 511
//   +0x400  child[]     parent links; the array reaches to +0x9fe, so its top part *is* the symbol map
//   +0x7fe  sym[256]    symbol -> freq byte offset (written through child[0x3fe + 2*symbol])
//   +0x9fe  cum[511]    leaf encodings 0x3fe + 2*symbol, internal nodes hold their left child's byte offset
const MODEL_SIZE = 0xdfc;
const CHILD = 0x400, SYM = 0x7fe, CUM = 0x9fe;
const LEAF = 0x3fe;                              // node values >= LEAF are leaves: symbol = (node - LEAF) >> 1

class Model {
  constructor() {
    const w = this.w = new Uint16Array(MODEL_SIZE >> 1);
    for (let i = 0; i < 256; i++) w[i] = 1;                     // freq leaves start at 1 (byte offset 2i)
    for (let i = 0; i < 256; i++) w[(CUM + 2 * i) >> 1] = LEAF + 2 * i;   // cum leaf encodings
    for (let i = 0; i < 256; i++) w[(SYM + 2 * i) >> 1] = 2 * i;          // sym[i] = 2i
    for (let e = 0, u = 0x200; u <= 0x3fc; e += 4, u += 2) {    // build the internal nodes bottom-up
      const sum = w[e >> 1] + w[(e + 2) >> 1];
      w[u >> 1] = sum;
      w[(CUM + u) >> 1] = e;                                    // left child (byte offset of freq entry)
      w[(CHILD + e) >> 1] = u;
      w[(CHILD + e + 2) >> 1] = u;
    }
    w[0x3fe >> 1] = 0xffff;                                     // freq[511]: stop marker
    w[(SYM - 2) >> 1] = 0;                                      // child[510] = 0
  }
  f(o) { return this.w[o >> 1]; }            // freq[o]
  setF(o, v) { this.w[o >> 1] = v; }
  c(o) { return this.w[(CUM + o) >> 1]; }    // cum[o]
  setC(o, v) { this.w[(CUM + o) >> 1] = v; }
  k(o) { return this.w[(CHILD + o) >> 1]; }  // child[o] (aliases sym[] for leaf encodings)
  setK(o, v) { this.w[(CHILD + o) >> 1] = v; }
}

// Raise the frequency of the entry at `at`, sift it up the sorted list, and update the tree links.
function bump(m, at) {
  m.setF(at, (m.f(at) + 1) & 0xffff);
  const freq = m.f(at);
  if (freq <= m.f(at + 2)) return at;
  let p = at + 2;
  do { p += 2; } while (freq > m.f(p));
  p -= 2;
  const other = m.f(p);
  m.setF(at, other);
  m.setF(p, freq);
  const pe = m.c(at);                       // parent of this entry
  m.setK(pe, p);
  if (pe < LEAF) m.setK(pe + 2, p);         // internal node: also fix the right-child link
  const pe2 = m.c(p);
  m.setC(p, pe);
  m.setK(pe2, at);
  if (pe2 < LEAF) m.setK(pe2 + 2, at);
  m.setC(at, pe2);
  return p;
}

// Halve every leaf frequency and rebuild the whole tree (the original's 0x11de16).
function rebuild(m) {
  let u = 0;
  for (let x = 0; x !== 0x3fe; x += 2) {
    if (m.c(x) >= LEAF) {                                   // leaf
      m.setF(u, (m.f(x) + 1) >> 1);
      m.setC(u, m.c(x));
      u += 2;
    }
  }
  let e = 0;
  u = 0x200;
  while (u < 0x3fe) {
    const sum = m.f(e) + m.f(e + 2);
    m.setF(u, sum);
    let p = u - 2;
    while (sum < m.f(p)) p -= 2;
    p += 2;
    let n = u - p;                                          // shift the entries from p up by one slot
    while (n) { m.setF(p + n, m.f(p + n - 2)); n -= 2; }
    m.setF(p, sum);
    n = u - p;
    while (n) { m.setC(p + n, m.c(p + n - 2)); n -= 2; }
    m.setC(p, e);
    e += 4;
    u += 2;
  }
  for (let x = 0; x < 0x3fe; x += 2) {                       // relink parents
    const parent = m.c(x);
    m.setK(parent, x);
    if (parent < LEAF) m.setK(parent + 2, x);
  }
}

class BitReader {
  constructor(src, pos) { this.src = src; this.pos = pos; this.bits = 0; }
  bit() {                                        // the original's 0x11e044/0x11e04a pair: AL = bits, AH = count
    let b = this.bits;
    if ((b & 0xff00) === 0) b = (b & 0xffff0000) | 0x0800 | this.src[this.pos++];
    const bit = (b & 0x80) !== 0;
    const al = (b << 1) & 0xff;
    const ah = ((b >> 8) - 1) & 0xff;
    this.bits = (b & 0xffff0000) | (ah << 8) | al;
    return bit;
  }
}

export function arithDecode(src) {
  const dv = new DataView(src.buffer, src.byteOffset, src.byteLength);
  const size = dv.getUint32(0, true);
  const out = new Uint8Array(size);
  const models = [new Model(), new Model(), new Model(), new Model(), new Model()];
  const bits = new BitReader(src, 4);
  let dst = 0;

  // model 0 = match/literal flag, 1 = match length high, 2 = match distance low,
  // 3 = literal-run length, 4 = literal byte.  The window is the total frequency that triggers a rescale.
  const sym = (i, window) => {
    const m = models[i];
    let node = m.w[0xdfa >> 1];                 // cum[510] = root's left child
    for (;;) {
      if (bits.bit()) node = (node + 2) & 0xffff;
      node = m.c(node);
      if (node >= LEAF) break;
    }
    const s = (node - LEAF) >> 1;
    if (m.f(0x3fc) === window) rebuild(m);      // root frequency hit the window: rescale after decoding
    let e = m.w[(SYM + 2 * s) >> 1];            // freq byte offset of the symbol
    e = bump(m, e);
    for (let cur = m.k(e); cur !== 0; cur = m.k(e)) e = bump(m, cur);   // ancestors
    return s;
  };

  for (;;) {
    if (dst >= size) break;
    // literal run
    const n = sym(3, 0x800);
    if (n !== 0) {
      for (let i = 0; i < n; i++) out[dst++] = sym(4, 0x480);
      if (dst >= size) break;
    }
    // one or more matches
    for (;;) {
      const len = sym(0, 0xe00);
      if (len === 0) break;                     // back to a literal run
      const high = len === 2 ? 0 : sym(1, 0x1c00);
      const low = sym(2, 0x200);
      const dist = (((high << 8) | low) + 1) >>> 0;
      for (let i = 0; i < len; i++, dst++) out[dst] = out[dst - dist];
      if (dst >= size) return out.subarray(0, dst);
      if (bits.bit()) break;                    // bit 1 = literal run next, 0 = another match
    }
  }
  return out.subarray(0, dst);
}
