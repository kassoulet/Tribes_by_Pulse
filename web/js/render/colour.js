// tribesfi -- the colour pass 0x132e82, the last writer of a scene-1 frame (5630 of the 64000 pixels).
//
// One caller (0x119588) hands it the video page (`edx = [0x1a13e8] + 4`), a pixel count (`ebx = 0xfa00` = 64000) and a
// fade level in eax, which the caller clamps to 0..255 and mirrors (`510 - level` above 255), so the level ramps up
// and back down over a long fade.
//
// What it does, per pixel of the page, left to right:
//   * a 24-bit source image (3 bytes per pixel) says what to put there.  Its middle byte is a transparency key: when it
//     is 0xc1 the pixel keeps whatever the rasteriser put there, which is why the pass ends up owning only the part of
//     the frame the 3D scene did not draw.
//   * elsewhere the new pixel is built from two 64 KiB tables of bytes, both used as `row + index` with
//     row = level << 8 (one 256-byte row per fade level):
//       tab + t1Off  the colour of the source channel at this fade level,
//       tab          an ordered-dither term taken from the pixel's own components as they were before the pass.
//     The three channels are packed as RGB565, each with its own dither index taken from the pixel *before* the pass:
//       red   = (T1[R] + T2[low  & 0xf8])        & 0xf8      (the first pixel: T2[low], unmasked, 0x132eae)
//       green = (T1[G] + T2[(px >> 5) & 0x3f << 2]) >> 2
//       blue  = (T1[B] + T2[(px << 3) & 0xff])   >> 3
//     (the `shl al,3` at 0x132ec4 is an 8-bit shift, so the blue index is the high byte's top five bits).
//
// The red index is the only one that is not simply a field of the pixel, and it is carried from one iteration to the
// next in bl:
//   * the setup loads `bl = [page+1]`, the FIRST pixel's high byte, unmasked (0x132eae/0x132eb1);
//   * a store iteration ends with `mov bl,[page+2i+3]` / `and bl,0xf8` (0x132f21/0x132f33): the *next* pixel's high
//     byte, so a stored pixel's index is its own high byte masked - and `shr ebx,3` has already emptied the rest;
//   * a skipped iteration ends with the same two instructions (0x132f5e/0x132f72) but without that `shr`, so the
//     index keeps the skipped pixel's green field in bits 8..10 **and bits 5..7**: `mov bl` overwrites the whole low
//     byte, so only bits 8, 9 and 10 of the green field survive, i.e. `(pixel & 0x700) | (high_next & 0xf8)`.
// `re/dithref.py` dumps the loop's registers per pixel and this rule reproduces the emulator's ebx at **64000/64000**
// pixels of the level-172 frame; the `0x7e0` variant (bits 5..7 included) matches 26128, the plain "own high" 15154.
// The earlier version of this file used `0x7e0` plus the next pixel's high byte and still passed the one frame it was
// checked on, because that frame's level was 250: the dither row is then 6, so `T2[i] = (i*6) >> 8` is 0..5 for every
// index and the difference was invisible.  At level 172 (frame `fb13`) it cost 253 pixels.
//
// Every index stays inside the dither table (`row + 0xff` at most), so the pass never reads past it.  The buffer still
// holds the two tables contiguously in the emulator's own layout (dither, the 32-byte allocator header, colour at
// 0x10020) because that is where they are, not because the pass walks through the gap.
//
// Not here: the tables and the 24-bit source image themselves.  The tables are built by the demo's own fade code,
// which this port does not have yet, and the image is loaded from disk; both are dumped from the capture
// (re/fbwr.py) and passed in.

export const TRANSPARENT = 0xc1;   // 0x132eff cmp dl,0xc1
export const PAGE_PIXELS = 0xfa00; // 0x11957c mov ebx,0xfa00

/**
 * Apply the pass in place to `out` (the 320x200 page as 16-bit RGB565 words).
 * `src` is 3 bytes per pixel (R,G,B) with `TRANSPARENT` in the middle byte marking holes; `tab` holds both fade tables
 * contiguously, the dither one first and the colour one at `t1Off`; `level` is the fade level 0..255.
 */
export function fadePage(out, src, tab, t1Off, level, count = PAGE_PIXELS) {
  const row = (level << 8) & 0xff00;                 // 0x132e8c shl eax,8
  let dither = out[0] >>> 8;                         // 0x132eae/0x132eb1: pixel 0's high byte, not masked yet
  for (let i = 0; i < count; i++) {
    const px = out[i];                               // the pixel as the rasteriser left it
    const s = 3 * i;
    const hiNext = i + 1 < count ? out[i + 1] >>> 8 : 0;   // [page+2i+3], still the rasteriser's value
    if (src[s + 1] === TRANSPARENT) {                // 0x132f02 je 0x132f5b - the pixel keeps its colour
      dither = (px & 0x700) | (hiNext & 0xf8);       // 0x132f5e/0x132f72: no `shr ebx,3` on this path
      continue;
    }
    const red = (tab[t1Off + row + src[s]] + tab[row + dither]) & 0xff;
    const green = (tab[t1Off + row + src[s + 1]] + tab[row + (((px >>> 5) & 0x3f) << 2)]) & 0xff;
    const blue = (tab[t1Off + row + src[s + 2]] + tab[row + ((px << 3) & 0xff)]) & 0xff;
    out[i] = ((red & 0xf8) << 8) | ((green >>> 2) << 5) | (blue >>> 3);   // 0x132f36
    dither = hiNext & 0xf8;                          // 0x132f21/0x132f33
  }
}
