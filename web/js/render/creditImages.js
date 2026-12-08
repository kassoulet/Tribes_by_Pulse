// tribesfi -- the 24-bit credit pictures the colour pass composites over the 3D scene, loaded and keyed here.
//
// 0x110e8c (called once at start-up, like the fade tables) loads three pictures and keys them:
//
//   call 0x114f64 with eax = "crdalx.rgb" -> [0x19d7c0]     (0x114f64 dispatches on the TP7 type byte: '3' here,
//   call 0x114f64 with eax = "crdcml.rgb" -> [0x19d7c4]      arithmetic coded, decoded by web/js/data/arith.js)
//   call 0x114f64 with eax = "crdfln.rgb" -> [0x19d7c8]
//
// then, over five pointers (0x19d7c0..0x19d7d0, 0x110ed3..0x110f04; 0x19d7cc/0x19d7d0 are set elsewhere), for every
// pixel of the 320x200 / 192000-byte picture:
//
//   0x110edf  cmp BYTE PTR [eax],0x0      ; red    == 0
//   0x110ee4  cmp BYTE PTR [eax+1],0xff   ; green  == 255
//   0x110ee9  cmp BYTE PTR [eax+2],0x0    ; blue   == 0
//   0x110eef  mov BYTE PTR [eax+1],0xc1   ; -> the green byte becomes 0xc1
//
// So pure green marks a hole, and the colour pass's `cmp dl,0xc1` (0x132eff) is the same key after renaming: it skips
// those pixels so the rasterised scene shows through.  The keyed count is the pass's skipped count exactly (58370 in
// the checked frame).
//
// Checked against the emulator's own copy of the picture the pass read (re/fbwr.py dumps it): crdalx.rgb decoded and
// keyed here is 192000/192000 bytes identical - see web/tools/test-credit.mjs.

import { TRANSPARENT } from './colour.js';

/** 0x110ed3: the pictures the start-up loader keys, in the order the three pointers are filled. */
export const CREDIT_IMAGES = ['crdalx.rgb', 'crdcml.rgb', 'crdfln.rgb'];

/**
 * 0x110ed7..0x110efc: rename the key in place.  `rgb` is 3 bytes per pixel (R,G,B); every pure-green pixel gets its
 * green byte replaced by TRANSPARENT (0xc1).  Returns the number of pixels keyed.
 */
export function keyTransparent(rgb, out = rgb) {
  let keyed = 0;
  for (let i = 0; i + 2 < rgb.length; i += 3) {
    const [r, g, b] = [rgb[i], rgb[i + 1], rgb[i + 2]];
    if (r === 0x00 && g === 0xff && b === 0x00) { out[i + 1] = TRANSPARENT; keyed++; }
  }
  return keyed;
}

/** The three pictures the loader hands the colour pass: TP7 entry -> arithmetic decode (tp7.js) -> keyed. */
export function loadCreditImages(tp7, names = CREDIT_IMAGES) {
  return names.map(name => {
    const bytes = Uint8Array.from(tp7.open(name));    // 320x200x3 = 192000 bytes, TP7 type '3'
    const keyedPixels = keyTransparent(bytes);
    return { name, bytes, keyedPixels };
  });
}
