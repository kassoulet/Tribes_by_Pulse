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
//     The three channels are packed as RGB565:
//       red   = (T1[R] + T2[dither])              & 0xf8
//       green = (T1[G] + T2[green_field << 2])    >> 2
//       blue  = (T1[B] + T2[low << 3 & 0xff])     >> 3
//     (the `shl al,3` at 0x132ec4 is an 8-bit shift, so the blue index is the low byte's top five bits).
//
// Two details that only show up in a handful of pixels, both reproduced here because they are what the code does:
//   * the red dither index is one instruction pair behind.  On a *store* iteration the tail does
//     `and ebx,0x7e0 / shr ebx,3` and then `mov bl,[next pixel high] / and bl,0xf8`, so the next pixel's index is just
//     `high & 0xf8`.  On a *skipped* iteration the `shr ebx,3` (0x132f04, on the store path) never runs, so the index
//     keeps this pixel's green field in bits 8..10: `(pixel & 0x7e0) | (high_next & 0xf8)`, up to 0x7f8.  The lookup
//     then reads up to ~500 bytes past the table's 64 KiB - through the 32-byte gap at 0x04079c10 and into the start
//     of the colour table - which is why the two tables are handed in as one contiguous buffer.
//   * the very first pixel's index is the high byte unmasked (the setup at 0x132eae does not mask); every later one
//     has had `and bl,0xf8` applied.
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
  let dither = out[0] >>> 8;                         // 0x132eae mov bl,[pixel 0 high] - not masked yet
  for (let i = 0; i < count; i++) {
    const px = out[i];                               // the pixel as the rasteriser left it
    const s = 3 * i;
    const hiNext = i + 1 < count ? out[i + 1] >>> 8 : 0;
    if (src[s + 1] === TRANSPARENT) {                // 0x132f02 je 0x132f5b - leave the pixel alone
      dither = (px & 0x7e0) | (hiNext & 0xf8);       // 0x132f5b..0x132f83, no shr on this path
      continue;
    }
    const red = (tab[t1Off + row + src[s]] + tab[row + dither]) & 0xff;
    const green = (tab[t1Off + row + src[s + 1]] + tab[row + (((px >>> 5) & 0x3f) << 2)]) & 0xff;
    const blue = (tab[t1Off + row + src[s + 2]] + tab[row + ((px << 3) & 0xff)]) & 0xff;
    out[i] = ((red & 0xf8) << 8) | ((green >>> 2) << 5) | (blue >>> 3);   // 0x132f36
    dither = hiNext & 0xf8;                          // 0x132f21/0x132f33 and 0x132f5e/0x132f72
  }
}
