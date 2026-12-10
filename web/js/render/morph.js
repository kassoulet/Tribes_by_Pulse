// tribesfi -- the per-vertex morph 0x12fbb8, the pair blend the mesh animation runs between two mesh records.
//
// 0x130434 calls it only when the record's 9-float track search returned a non-zero fraction (0x1305a6..0x1305b8), with
// the fraction as the argument and the record in eax.  The routine:
//
//   0x12fbc5   copies the record's +0x1e8..+0x1f0 (the translation) to its frame
//   0x12fbce   track record +0x04 * 0x358 + [0x1a1444] and the next record's +0x04 * 0x358 + [0x1a1444]: the two
//              meshes to blend  (the index is scaled by 9 and added *unscaled* to the record pointer: 0x12fbf2, so the
//              second tag is read 9 bytes into the array, not 36.  The port takes the two meshes from its caller and
//              leaves that quirk to classanim.js's track search.)
//   0x12fc0d   for each of the record's +0x10 vertices, six floats at 0x18 stride, stores
//
//                dest.x/y/z = (A + T) - (A - B) * t         0x12fc38..0x12fc55 (T = the record's +0x1e8..+0x1f0)
//                dest.3/4/5 =  A      - (A - B) * t         0x12fcd8..0x12fd56
//
//              into the record's +0x8 buffer at a 0x60-byte stride.  The x/y/z slots take the translation *before* the
//              blend, so it is added once, not scaled.
//
// Every operand is a float32 load and every store is a float32 `fstp`; the intermediates stay on the x87 stack.  Each
// step is exact in a double (a difference and a sum of float32 values, and a product of two float32 values is at most
// 48 significant bits), so the port computes in double and narrows once per store; a measurement with dd.js's 64-bit
// pair instead changed no value, so the simple form is what ships.
//
// Dead in the production and therefore measured only with forced inputs: see re/morphref.py and
// web/tools/test-morph.mjs.

export const MORPH_STRIDE = 24;          // 0x60 bytes per destination vertex (only the first six are written)

/**
 * 0x12fbb8: blend `count` vertices of `srcA` and `srcB` (6 floats each, the meshes' 0x18-byte source records) into
 * `dst` at `dstOff`, the record's 0x60-stride transformed-vertex buffer, adding `translate` to the three position
 * slots.  `dst` is a Float32Array view; slots 6..23 of each vertex are left untouched, as the original leaves them.
 */
export function morphMesh(dst, dstOff, srcA, srcB, count, t, translate) {
  t = Math.fround(t);                    // the caller pushes the fraction as the float32 it holds; 0x12fc1a loads it
  let a = 0;
  let d = dstOff;
  for (let v = 0; v < count; v++, a += 6, d += MORPH_STRIDE) {
    // the three position slots: the original loads A, subtracts B, scales by t, loads A again, adds T, and subtracts
    dst[d + 0] = Math.fround((srcA[a + 0] + translate[0]) - (srcA[a + 0] - srcB[a + 0]) * t);
    dst[d + 1] = Math.fround((srcA[a + 1] + translate[1]) - (srcA[a + 1] - srcB[a + 1]) * t);
    dst[d + 2] = Math.fround((srcA[a + 2] + translate[2]) - (srcA[a + 2] - srcB[a + 2]) * t);
    // the three remaining slots, no translation
    dst[d + 3] = Math.fround(srcA[a + 3] - (srcA[a + 3] - srcB[a + 3]) * t);
    dst[d + 4] = Math.fround(srcA[a + 4] - (srcA[a + 4] - srcB[a + 4]) * t);
    dst[d + 5] = Math.fround(srcA[a + 5] - (srcA[a + 5] - srcB[a + 5]) * t);
  }
  return dst;
}
