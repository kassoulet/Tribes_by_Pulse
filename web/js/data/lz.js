// LZSS decoder of the original (0x11db00), used for TP7 entries of type '2': the EXP scene files, the RAW pictures and TRIBES.PIC.
// The loader calls it as (file buffer, byte count, destination) and skips the entry's 17-byte header (`lea esi,[eax+0x11]`, 0x11db03).
//
// Stream: a 16-bit bit buffer, read little-endian (`lods ax`) and shifted right (`shr bp,1`), one flag bit per item. The buffer is
// refilled the moment its 16th bit is used, i.e. *before* the branches that follow - this matters, because refill words and the
// plain bytes below are interleaved in stream order (the decoder that reads bits lazily decodes the first codes right and then
// quietly reads the wrong bytes).
//   flag 1 : literal - one byte from the stream is copied to the output.
//   flag 0 : match. The next flag bit is shifted *before* the offset byte is loaded (0x11dc12 shifts it, 0x11dc19 may refill,
//            0x11dc20 loads the byte), so the refill of that bit comes before the byte:
//     bit 1: near match. The high byte of the offset starts at 0xff and bits are rotated into it (`rcl bh,1`, 0x11db29); one
//            flag bit decides whether more bits follow (up to three, with a mask subtracted at 0x11db64). Then a length code at
//            0x11db66: one of four flags gives 3, 4, 5 or 6; otherwise two more flags give 7 or 8; otherwise one flag picks
//            9..16 (three flags) or 0x11 + a byte.
//     bit 0: next flag 1 = far match, high byte = (0xf8 | three bits) - 1, length 2; next flag 0 = length 2, and an offset byte
//            of 0xff with both flags 0 ends the stream (`cmp bh,bl`, 0x11dc3b).
// A match copies from the bytes already produced, at a signed 16-bit displacement (`movsx ebx,bx`, `[ebx+edi]`), byte by byte, so
// overlapping matches repeat (0x11dbf8..0x11dbfd). No match of the archive reaches before the start of the output; a corrupt stream
// that did would read whatever was in the original's heap, so this port reads 0 there.

export function unlz(src, at = 0x11) {
  let p = at;
  const word = () => { const v = src[p] | (src[p + 1] << 8); p += 2; return v; };
  let buf = word(), left = 16;
  const bit = () => {                               // 0x11dbff: shr bp,1; dec dl; if dl == 0 { lods ax; bp = ax; dl = 16 }
    const b = buf & 1;
    buf >>= 1;
    if (--left === 0) { buf = word(); left = 16; }
    return b;
  };
  let out = new Uint8Array(1 << 16), n = 0;
  const put = v => {
    if (n === out.length) { const g = new Uint8Array(out.length * 2); g.set(out); out = g; }
    out[n++] = v;
  };
  for (;;) {
    if (bit()) { put(src[p++]); continue; }          // literal
    const near = bit();                              // shifted before the offset byte is loaded
    const lo = src[p++];
    let hi = 0xFF, len = 0;
    if (near) {                                      // 0x11db1b
      hi = ((hi << 1) | bit()) & 0xFF;               // 0x11db29 rcl bh,1
      if (!bit()) {                                  // 0x11db39
        let mask = 2;
        for (let i = 0; i < 3; i++) {
          if (bit()) break;
          hi = ((hi << 1) | bit()) & 0xFF;           // 0x11db5d rcl bh,1
          mask = (mask << 1) & 0xFF;
        }
        hi = (hi - mask) & 0xFF;                     // 0x11db64 sub bh,dh
      }
      for (let m = 3; m <= 6; m++) { if (bit()) { len = m; break; } }   // 0x11db6a
      if (!len) {
        if (!bit()) {                                // 0x11db8d -> 0x11dba7
          if (bit()) len = src[p++] + 0x11;          // 0x11dbd3 lods al; add cx,0x11
          else { let v = 0; for (let i = 0; i < 3; i++) v = (v << 1) | bit(); len = v + 9; }   // 0x11dbbb
        } else if (bit()) len = 8;                   // 0x11db8f..0x11dba1
        else len = 7;
      }
    } else if (bit()) {                              // 0x11dbdc: far match
      hi = 0xFF;
      for (let i = 0; i < 3; i++) hi = ((hi << 1) | bit()) & 0xFF;
      hi = (hi - 1) & 0xFF;
      len = 2;
    } else {
      if (hi === lo) break;                          // 0xff with both flags 0: end of stream
      len = 2;                                       // 0x11dbf3 mov cl,2
    }
    let dist = (hi << 8) | lo;
    if (dist & 0x8000) dist -= 0x10000;
    for (let i = 0; i < len; i++) { const j = n + dist; put(j < 0 ? 0 : out[j]); }
  }
  return out.subarray(0, n);
}
