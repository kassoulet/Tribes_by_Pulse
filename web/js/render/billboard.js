// tribesfi -- 0x116ae4, the billboard (particle) draw the chain walk calls for a kind-2 node (0x132bd2).
//
// The node's +0x4 is a sprite record: a list of vertices in the *camera* frame, each one projected and clipped here,
// and every surviving vertex blitted as an N x N sprite by the size-selected routine (N = 3 -> 0x129a98, N = 5 ->
// 0x129b6f, 0x116b0e..0x116b36; the else branch 0x117624 is the "no blitter for this size" abort).  The record:
//
//   +0x28 / +0x2c / +0x30  the position the walk's particle phase depth-sorts by (0x1329d0..0x1329ef)
//   +0x88                  the vertex count (0x116b6a)
//   +0x8c                  the vertex array, 0x1c bytes each (0x116b4e, 0x116c96)
//   +0x94                  the pixel base the blitter writes from (0x116c87)
//   +0x98                  the sprite size N: both the clip margin and the blitter selector
//   +0x9c                  the mode: 1 -> 0x116b83, anything else -> 0x116ca2
//
// A vertex is { +0, +4, +8 } camera-space xyz and { +0x18 } a row (mode 2 only, 0x116d9b).  The transform is the frame
// matrix's three rows over that point (X, Y, W - the same matrix walks.js's lightNode uses), and a vertex is dropped
// unless W > [0x1a1404] (0x116bb6, the near plane).  What survives becomes:
//
//   sx = fistp(focalX * X * invW32 + [0x1a1400])       0x116bc5..0x116c43
//   sy = fistp(focalY * Y32 * invW32 + [0x1a13fc])     0x116c45..0x116c5b
//
// with W stored float32 at [esp+0x44], invW32 = float32(1/W) stored at [esp+0x1c] (0x116c23 multiplies by that slot,
// so the reciprocal is rounded to float32 before use), X left in extended precision and Y rounded to float32 at
// [esp+0x20] (0x116c3f).  `fistp` honours the control word, whose default RC is nearest-even, so the port rounds
// half-to-even.  The vertex is then clipped to 0 <= sx <= width - N and 0 <= sy <= height - N (0x116c61..0x116c76,
// the bounds from 0x116b4c / 0x116b60) and the blitter called with eax = sx, edx = sy, ebx = 2 * the row stride in
// pixels (640 at 320x200, 0x116b3a..0x116b62) and ecx = the record's +0x94 (mode 1) or that plus
// 2 * N^2 * round(vertex +0x18) (mode 2, 0x116d97..0x116dbc).
//
// The blitters themselves are not ported here: this module stops at the call arguments, which is what a check against
// the original can compare (the pixels they write are the sprite path already replayed by frame.js).

import { viewDot, NEAR_320x200 } from './walk.js';

/** The sprite record's fields this module reads. */
export const SPRITE_VERTEX = { x: 0x00, y: 0x04, z: 0x08, row: 0x18 };

/** The size-selected blitters (0x116b13 / 0x116b22; any other size takes 0x117624). */
export const SPRITE_BLIT = new Map([[3, 0x129a98], [5, 0x129b6f]]);

/**
 * `fistp` with the default control word: round to nearest, ties to even.  (The blitter arguments use `fistp` too, so
 * the same rounding applies to the row.)  Values outside int32 store 0x80000000, like the FPU.
 */
export function roundInt32(x) {
  if (!(Math.abs(x) < 2147483648)) return -2147483648;
  const f = Math.floor(x), d = x - f;
  if (d > 0.5) return f + 1;
  if (d < 0.5) return f;
  return f % 2 === 0 ? f : f + 1;
}

/**
 * 0x116ae4: the vertices of one sprite record, in the order the original blits them.
 *
 * `frame` is the drawing context (width at +0x24, height at +0x28, stride in pixels at +0x2c, matrix at +0xa8),
 * `constants` the frame constants from walk.js's `frameConstants`, and `rec` the sprite record.  Returns one entry per
 * vertex: `{ x, y, row }` for a blitted vertex, `null` for one dropped by the near plane or the clip.  `row` is
 * `round(+0x18)` (mode 2 only; 0 for mode 1, where the original passes the base pointer unchanged).
 */
export function billboardVertices(frame, constants, rec, near = NEAR_320x200) {
  const m = frame.matrix;
  const n = rec.size | 0;
  const maxX = (frame.width | 0) - n, maxY = (frame.height | 0) - n;   // 0x116b4c, 0x116b60
  const stride2 = roundInt32((frame.stride | 0) * 2);                   // 0x116b3a..0x116b62
  const mode2 = (rec.mode | 0) !== 1;                                   // 0x116b7a
  const out = [];
  const count = rec.count | 0;                                          // 0x116b6a
  for (let i = 0; i < count; i++) {                                     // 0x116b83 / 0x116c9d
    const v = rec.verts[i];
    const W = Math.fround(viewDot(v.x, v.y, v.z, m, 2));                // 0x116b8e..0x116bb2
    if (!(W > near)) { out.push(null); continue; }                      // 0x116bbf jbe
    const invW = Math.fround(1 / W);                                    // 0x116bc5..0x116c23
    const X = viewDot(v.x, v.y, v.z, m, 0);                             // 0x116bcd..0x116c19
    const Y = Math.fround(viewDot(v.x, v.y, v.z, m, 1));                // 0x116c3f
    const x = roundInt32(constants.focalX * X * invW + constants.centreX);   // 0x116c35..0x116c43
    const y = roundInt32(constants.focalY * Y * invW + constants.centreY);   // 0x116c4b..0x116c5b
    if (x < 0 || y < 0 || x > maxX || y > maxY) { out.push(null); continue; }  // 0x116c61..0x116c76
    // particles.js names +0x18 `life` (it is the countdown 0x1167d8 decays); the billboard draw reads the same dword
    // as the sprite row, and test-part.mjs's capture records call it `row`.
    const rv = v.row !== undefined ? v.row : v.life;
    out.push({ x, y, stride2, row: mode2 ? roundInt32(rv) : 0,
               pixels: (rec.pixels >>> 0) + (mode2 ? 2 * n * n * roundInt32(rv) : 0) });
  }
  return out;
}

/** The blitter a record's size selects, as an address (the caller maps it to a routine); 0 when the original aborts. */
export function blitterFor(rec) {
  return SPRITE_BLIT.get(rec.size | 0) || 0;
}
