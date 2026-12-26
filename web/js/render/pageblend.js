// tribesfi -- the whole-page passes of the last two scenes (eyetun.exp, eyepeop.exp) and the hand pictures.
//
// 0x1159c0 (with its setup 0x115958) is a cross-fade between two pictures written over the video page.  The setup
// patches the routine's own displacements (self-modifying code): `eax` -> the 16-bit picture A (read at
// [ebp*2 + A + 0x1f400], ebp running from -count to 0), `edx` -> a 24-bit picture B (3 bytes a pixel, esi += 3),
// `ecx` -> the fade table applied to B's channels, `ebx` -> the one applied to A's channel fields.  Both tables are
// `row + index` with row = level << 8 (render/fadeTables.js: 0x1a1254 is the "dither" ramp v*(256-L)>>8, 0x1a1258
// the "colour" ramp v*L>>8).  Per pixel, as in the colour pass 0x132e82 but with no transparency key:
//   red   = (TB[row + B.r] + TA[row + redIndex]) & 0xf8
//   green = (TB[row + B.g] + TA[row + (((A >> 5) & 0x3f) << 2)]) >> 2
//   blue  = (TB[row + B.b] + TA[row + ((A << 3) & 0xff)]) >> 3
// with redIndex = A[0]'s high byte unmasked for the first pixel (0x1159ec) and A[p]'s high byte & 0xf8 afterwards
// (0x115a5a / 0x115a6c, loaded one pixel ahead).  Every sum wraps at 8 bits (byte adds).
//
// The two callers in the played script:
//   * a scene load (0x117a35 / 0x11829d): A = the render page, B = a fresh 0x2ee00-byte heap block ([0x1a1290]),
//     TB = 0x1a1254 (dither), TA = 0x1a1258 (colour): output = A*L + B*(256-L).  The eyetun driver 0x1195a0 runs it
//     every frame at L = clamp(cos(tick * 0.006) * 255, 0, 255) (0x119734..0x11979a);
//   * InitHandy0's start 0x110940: A = the render page, B = handy0.jpg converted to 8:8:8 (`rgbFrom565`),
//     TB = 0x1a1258 (colour), TA = 0x1a1254 (dither): output = B*L + A*(256-L), L = (tick - tick0) * rate *
//     0.44642857142857145 * 0.01 (eyepeop driver 0x118ca2..0x118cfb), until L >= 255.
//
// 0x117818 builds a 320x200 table of 16-bit pixel indexes, a 0.9 zoom about the centre (160, 100), in x87 extended
// precision with truncating frndint (0x11338e):
//   map[y][x] = trunc( trunc((y - 100) * 0.9 + 100) * 320 + ((x - 160) * 0.9 + 160) )
// and the eyepeop driver (0x118d0e..0x118d8c, while [0x1959a4] != 0, which starts at 1) blends the page with the
// previous blended page read through that table, then keeps the result as the next "previous" (a zoom feedback trail):
//   page[p] = ((page[p] & 0xf7df) >> 1) + ((prev[map[p]] & 0xf7df) >> 1);  prev = page
// The previous page starts filled with 0xee bytes (0x1136ac: allocate + memset 0xee).

import * as x87 from './x87.js';

export const PAGE_PIXELS = 0xfa00;

/** 0x1159c0: cross-fade `a` (RGB565 words) and `b` (RGB bytes) into `dest` (may be `a`). `tab` holds the tables;
 *  `tabA` / `tabB` are the byte offsets of the table applied to A's fields / B's channels. */
export function crossfadePage(dest, a, b, tab, tabA, tabB, level, count = PAGE_PIXELS) {
  const row = level * 256, onA = tab.subarray(tabA + row, tabA + row + 256), onB = tab.subarray(tabB + row, tabB + row + 256);
  let mask = 0xff;                                    // 0x1159ec: the first pixel's high byte is not masked
  for (let p = 0, s = 0; p < count; p++, s += 3) {
    const px = a[p];
    const red = (onB[b[s]] + onA[(px >>> 8) & mask]) & 0xf8;
    const green = (onB[b[s + 1]] + onA[(px >>> 3) & 0xfc]) & 0xfc;
    const blue = (onB[b[s + 2]] + onA[(px << 3) & 0xf8]) & 0xf8;
    dest[p] = (red << 8) | (green << 3) | (blue >>> 3);
    mask = 0xf8;
  }
}

/** 0x110963..0x1109b8: a 16-bit RGB565 picture to the 3-byte form the cross-fade reads (low bits zero). */
export function rgbFrom565(img, count = PAGE_PIXELS) {
  const out = new Uint8Array(3 * count);
  for (let p = 0; p < count; p++) {
    const v = img[p];
    out[3 * p] = ((v >>> 11) & 0x1f) << 3;
    out[3 * p + 1] = ((v >>> 5) & 0x3f) << 2;
    out[3 * p + 2] = (v & 0x1f) << 3;
  }
  return out;
}

/** 0x117818: the zoom table (constants 0x190a94 = 0.9, 0x190a9c = -160, 0x190aa0 = 160, 0x190aa4 = -100,
 *  0x190aa8 = 100); the 53-bit rounding of each step decides which way the truncations go. */
export function zoomMap() {
  const map = new Uint16Array(PAGE_PIXELS);
  for (let y = 0; y < 200; y++) {
    const yi = Math.trunc((y - 100) * 0.9 + 100);
    for (let x = 0; x < 320; x++) map[y * 320 + x] = Math.trunc(((x - 160) * 0.9 + 160) + yi * 320) & 0xffff;
  }
  return map;
}

/** The previous-page buffer as 0x1136ac leaves it: every byte 0xee. */
export function freshFeedback() {
  return new Uint16Array(PAGE_PIXELS).fill(0xeeee);
}

/** 0x118d17..0x118d74 alone: the blend of `page` with the page `prev` through `map`, as a new page. */
export function feedbackPage(page, prev, map) {
  const out = new Uint16Array(PAGE_PIXELS);
  for (let p = 0; p < PAGE_PIXELS; p++) out[p] = ((page[p] & 0xf7df) >>> 1) + ((prev[map[p]] & 0xf7df) >>> 1);
  return out;
}

/** 0x118d17..0x118d8c: blend the page with the previous page through `map`, then copy the page to `prev`. */
export function feedbackBlend(page, prev, map, count = PAGE_PIXELS) {
  for (let p = 0; p < count; p++)
    page[p] = (((page[p] & 0xf7df) >>> 1) + ((prev[map[p]] & 0xf7df) >>> 1)) & 0xffff;
  prev.set(page.subarray(0, count));
}

/**
 * The page the feedback leaves after the last of a list of pages, when what was there before the list is not known: `pageOf(n)` gives the
 * nth page counted back from the wanted one  (0 = the wanted one), `count` how
 * many there are.  Returns { page, used } or null when all `count` pages are not enough.
 *
 * Each colour channel becomes floor(page/2) + floor(previous/2): the carries never cross channels (0xf7df clears the bits that would),
 * and a brighter past can only give a brighter or equal result.  So the result of any past lies between the results of an all-black
 * and an all-white one: where these two are equal, the past does not matter, and the page is exact.
 */
export function feedbackFromUnknown(pageOf, count, map, first = 24, more = 8) {
  const pages = [];
  for (let n = first; ; n += more) {
    n = Math.min(n, count);
    while (pages.length < n) pages.push(pageOf(pages.length).slice());
    const dark = new Uint16Array(PAGE_PIXELS), bright = new Uint16Array(PAGE_PIXELS).fill(0xffff);
    const page = new Uint16Array(PAGE_PIXELS);
    for (let k = n - 1; k >= 0; k--)
      for (const past of [dark, bright]) { page.set(pages[k]); feedbackBlend(page, past, map); }
    if (dark.every((v, i) => v === bright[i])) return { page: dark, used: n };
    if (n === count) return null;
  }
}

/** 0x119734..0x11979a: the eyetun fade level from the scene tick counter. */
export function eyetunLevel(tick) {
  // fild tick; fmul 0.006 (double); fcos; fmul 255.0; fst float32; clamp; trunc (0x11338e)
  const arg = x87.toF64(x87.mul(x87.from(tick), x87.from(0.006)));
  let v = Math.fround(Math.cos(arg) * 255);
  if (v > 255) v = 255;
  if (v < 0) v = 0;
  return Math.trunc(v);
}

/** 0x118ca2..0x118cd1: the InitHandy0 fade level ((tick - tick0) * rate * 0.44642857142857145 * 0.01), or null once it
 *  reaches 255 (the driver then clears [0x1959a4] and [0x1942f8]: no fade and no more feedback). */
export function handyLevel(tick, tick0, rate) {
  const d = x87.sub(x87.from(tick), x87.from(Math.fround(tick0)));
  const r = x87.mul(x87.mul(x87.from(Math.fround(rate)), x87.from(0.44642857142857145)), x87.from(0.01));
  const v = Math.fround(x87.toF64(x87.mul(d, r)));
  if (v >= 255) return null;
  return Math.trunc(v);
}
