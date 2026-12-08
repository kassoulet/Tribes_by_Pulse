// tribesfi -- the 3D renderer's matrix helpers, ported from the original's own routines.
//
// Two layouts are in use and both are plain row-major:
//   a 3x3 is 9 floats  (9*4 = 0x24 bytes; 0x133258 zeroes exactly nine dwords),
//   a 4x4 is 16 floats (0x40 bytes; 0x133298 zeroes sixteen).
// The 4x4 is the shape the mesh matrix has at +0x168 / +0x1a8 and the one the vertex transform
// (web/js/data/exp.js, meshVertex) reads.
//
// All of these accumulate in float32: the original keeps the running sum in the destination
// (fadd [ebx] / fstp [ebx] at 0x133ba1..0x133ba4 and 0x133a4c..0x133a51), so every product is added
// to a value that has already been rounded to float32.  A double accumulator is not the same
// function, and the test reports the difference.
//
// Revisions of the disassembly each function was read from are named in the comments; the numbers
// are checked by `node web/tools/test-mat.mjs` against re/matref.py's dump of the original.

// 0x133258: zero a 3x3 (nine stores at +0x00..+0x20, in the order 0xc,0x18,0x04,0x10,0x1c,0x08,0x14,0x20,0x00).
export function zero3(m, o = 0) {
  for (let i = 0; i < 9; i++) m[o + i] = 0;
}

// 0x133298: zero a 4x4 (sixteen stores).
export function zero4(m, o = 0) {
  for (let i = 0; i < 16; i++) m[o + i] = 0;
}

// 0x1334dc: the identity, sixteen stores (1 on the diagonal).
export function identity4(m, o = 0) {
  for (let i = 0; i < 16; i++) m[o + i] = i % 5 === 0 ? 1 : 0;
}

// 0x1339b0: copy sixteen floats, eax = source, edx = destination.
export function copy4(src, si, dst, di) {
  for (let i = 0; i < 16; i++) dst[di + i] = src[si + i];
}

/** 0x13354c: embed a 3x3 into a 4x4.  The destination is an identity first and the source's nine
 *  floats go into its first three rows; the source's tail (if it has one) is not read - the
 *  function only loads +0x00, +0x0c, +0x18, +0x04, +0x10, +0x1c, +0x08, +0x14, +0x20. */
export function embed3to4(src, si, dst, di) {
  identity4(dst, di);
  for (let r = 0; r < 3; r++)
    for (let c = 0; c < 3; c++)
      dst[di + 4 * r + c] = src[si + 3 * r + c];
}

/** 0x133cd8: rotation about X from a cosine and a sine the caller already has (two stack args:
 *  arg1 = sin, arg2 = cos - they land as stored, the function only negates arg1).
 *  rows: (1,0,0), (0,cos,-sin), (0,sin,cos). */
export function rotXFromSinCos(dst, di, sin, cos) {
  zero3(dst, di);
  dst[di + 0] = 1;
  dst[di + 4] = cos; dst[di + 5] = -sin;
  dst[di + 7] = sin; dst[di + 8] = cos;
}

/** 0x133ee4: rotation about Z from a cosine and a sine (same two-argument shape as 0x133cd8).
 *  rows: (cos,sin,0), (-sin,cos,0), (0,0,1) - the sine goes in positive at +0x04 and negated at
 *  +0x0c (0x133f1f / 0x133f26), the opposite of 0x133cd8's placement. */
export function rotZFromSinCos(dst, di, sin, cos) {
  zero3(dst, di);
  dst[di + 0] = cos; dst[di + 1] = sin;
  dst[di + 3] = -sin; dst[di + 4] = cos;
  dst[di + 8] = 1;
}

/** 0x133e50: the third axis rotation, built from an angle with the x87 `fsin`/`fcos`.  Unlike the
 *  other two builders this one writes a whole 4x4 (sixteen stores at +0x00..+0x3c: the identity
 *  with rows (cos,-sin,0,0), (sin,cos,0,0)).  The original's sin/cos are the host libm's doubles;
 *  `sin`/`cos` are parameters so the test can say which pair it used. */
export function rotFromAngle4(dst, di, sin, cos) {
  identity4(dst, di);
  dst[di + 0] = cos; dst[di + 1] = -sin;
  dst[di + 4] = sin; dst[di + 5] = cos;
}

/** 0x133b2c: out = B * A, 4x4, float32 accumulation.
 *  The loop walks column j of A against row i of B (A's stride 0x10 at 0x133ba1, B's row
 *  advanced at 0x133bc3), so out[i][j] += B[i][k] * A[k][j] for k = 0..3.  When `out` is also
 *  `a` or `b` the original copies through a stack temporary (0x133bdc); here the product is
 *  computed into a local so any aliasing works. */
export function mul4(B, bi, A, ai, out, oi) {
  const r = new Float64Array(16);
  for (let i = 0; i < 4; i++)
    for (let j = 0; j < 4; j++) {
      let acc = 0;
      for (let k = 0; k < 4; k++) acc = Math.fround(acc + B[bi + 4 * i + k] * A[ai + 4 * k + j]);
      r[4 * i + j] = acc;
    }
  for (let i = 0; i < 16; i++) out[oi + i] = r[i];
}

/** 0x1339f4: out = B * A for two 3x3s, same float32 accumulation and the same k order.
 *  Only the first nine floats of the destination are written (0x133a5b stops after i = 2 and the
 *  inner loop at 0x133a53 is the three-element one). */
export function mul3(B, bi, A, ai, out, oi) {
  const r = new Float64Array(9);
  for (let i = 0; i < 3; i++)
    for (let j = 0; j < 3; j++) {
      let acc = 0;
      for (let k = 0; k < 3; k++) acc = Math.fround(acc + B[bi + 3 * i + k] * A[ai + 3 * k + j]);
      r[3 * i + j] = acc;
    }
  for (let i = 0; i < 9; i++) out[oi + i] = r[i];
}
