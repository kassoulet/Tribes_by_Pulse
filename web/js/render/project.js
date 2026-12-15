// tribesfi -- the renderer's vertex stage, ported from the original (0x15a894..0x15aa97).
//
// Every vertex record (0x60 bytes) is transformed and projected at most once per frame.  The record carries the frame id
// at +0x40, so the pass skips a vertex that some earlier polygon has already stamped.  The fields this module owns:
//
//   +0x00, +0x04, +0x08   world x, y, z: the input of this stage.  They are written once per instance by the
//                         object->world transform (0x12bf83 / 0x12bfb4 / 0x12bfe1 - a 3x4 matrix on the caller's stack,
//                         one 0x60-byte vertex per step), never inside a draw frame, so this module only reads them.
//
// The record's +0x0c / +0x10 / +0x14 hold a smooth vertex normal (zeroed, accumulated from the face normals and
// normalised at 0x13fbc5..0x13fd98, also once per instance).  Nothing in the pixel path reads it - the mapper is unlit -
// which is why a clipped record can be drawn with the allocator fill still in those three dwords.
//   +0x18, +0x1c, +0x28   view space x, y and the homogeneous depth w      (0x15a8ac..0x15a92e)
//   +0x20, +0x24          screen x, y in the 320x200 drawing buffer        (0x15a9ee / 0x15a9f1)
//   +0x5c                 1 / w                                            (0x15a9d4)
//   +0x3c                 frustum flags: 1 right, 2 left, 4 bottom, 8 top, 0x10 behind the eye
//                         (0x15a9d9 / 0x15aa8a; the behind branch starts the word at 0x10, 0x15aa45)
//   +0x40                 frame id stamp                                   (0x15a8a9)
//
// The view matrix is the 3x4 at 0x1c61b0.  It is stored column-major *by output*: M[o], M[4+o], M[8+o] are the x, y, z
// coefficients of output o and M[12+o] is its translation, which is the same shape as the mesh matrix the loader
// inverts (web/js/data/exp.js, matrixInverse), so a Float32Array of 16 floats in row-major file order works unchanged.
//
// The projection constants are the four floats the scene sets at 0x1a13f4..0x1a1404 before drawing; two of them are
// copies of the camera record's own +0x38 / +0x3c (238.532 and 198.777 in scene 1, seen in re/frametrace.py's camera
// dump).  They are per-view state, not constants of the renderer, so they are passed in.
//
// Not ported here: the polygon-level tail of the same routine (0x15aa8d..0x15aa97) also accumulates the sum of the three
// w values in x87 extended precision for the depth-sort key.  This returns a plain double sum and makes no exactness
// claim about it; the span/triangle setup that consumes it is not ported yet either.

export const VERTEX_STRIDE = 0x60;
export const VERTEX_FLOATS = VERTEX_STRIDE / 4;

// field indices in a Float32Array view of a vertex record
export const V = {
  x: 0, y: 1, z: 2,                 // +0x00
  vx: 6, vy: 7,                     // +0x18, +0x1c
  sx: 8, sy: 9,                     // +0x20, +0x24
  w: 10,                            // +0x28
  uvU: 11, uvV: 12,                 // +0x2c, +0x30 (the drawer's copy of the triangle's uv pair, see copyTextureCoords)
  flags: 15,                        // +0x3c
  stamp: 16,                        // +0x40
  invW: 23,                         // +0x5c
};

export const RIGHT = 1, LEFT = 2, BOTTOM = 4, TOP = 8, BEHIND = 0x10;

/** The integer view of a record's memory: +0x3c (flags) and +0x40 (stamp) are dwords, not floats (the same view
 *  clip.js caches as `rec.ints`).  Storing them through the Float32Array would encode the number as a float bit pattern
 *  (1.0f = 0x3f800000) and the clipper's `flagsOf` would read that instead of the flag word. */
const intsOf = (rec) => rec.ints || (rec.ints = new Int32Array(rec.buffer));

/** Scene 1's view: a 320x200 buffer, the focal lengths the camera record carries (+0x38 / +0x3c) and a near plane of
 *  0.5 (0x1a1404: a vertex at w < 0.5 takes the "behind the eye" branch and is only flagged, never projected). */
export const VIEW_320x200 = { focalX: 238.53244018554688, focalY: 198.77703857421875,
                             centreX: 160, centreY: 100, near: 0.5 };

// 1.5 * 2^44, the double at 0x196c70.  The original adds it to a float before packing the result into a double and
// comparing the low dword as a signed integer: adding a power of two well above the value's ulp turns the IEEE
// sign/exponent/mantissa layout into a monotone integer key, so an integer compare orders the floats.  Keeping the
// original's own test (rather than a plain float compare) is what makes the flags bit-exact for denormals and NaN.
const BIAS = 26388279066624;
const probe = new DataView(new ArrayBuffer(8));

function biasKey(v) {                 // low dword of the double (v + BIAS), as a signed 32-bit integer
  probe.setFloat64(0, v + BIAS, true);
  return probe.getInt32(0, true);
}

/** One dot product of the view matrix: x*M[o] + y*M[4+o] + z*M[8+o] + M[12+o].
 *  The products of two float32 values are exact in a double and the four terms here add up exactly in double for every
 *  value the demo produces, so this reproduces the original's x87 extended-precision sum bit for bit
 *  (0x15a8ac..0x15a8d0 for output 0, and the same sequence interleaved for outputs 1 and 2). */
function viewDot(x, y, z, m, o) {
  return ((x * m[o] + y * m[4 + o]) + z * m[8 + o]) + m[12 + o];
}

/** 0x15a894..0x15a9f1: transform and project one vertex record in place.
 *  `rec` is a Float32Array holding the record at `o`; `stamp` is the current frame id (0x1a13ec).
 *  Returns true when the vertex was already stamped and the pass skipped it. */
export function projectVertex(rec, o, matrix, view, stamp) {
  const ints = intsOf(rec);
  if (ints[o + V.stamp] === stamp) return true;                    // 0x15a89e: same frame, done already
  ints[o + V.stamp] = stamp | 0;                                   // 0x15a8a9

  const x = rec[o + V.x], y = rec[o + V.y], z = rec[o + V.z];
  const vx = Math.fround(viewDot(x, y, z, matrix, 0));             // 0x15a92b
  const vy = Math.fround(viewDot(x, y, z, matrix, 1));             // 0x15a928
  const w = Math.fround(viewDot(x, y, z, matrix, 2));              // 0x15a92e
  rec[o + V.vx] = vx;
  rec[o + V.vy] = vy;
  rec[o + V.w] = w;

  // 0x15a931: the projection works from the float32 values just stored, not from the extended intermediates.
  const ax = vx * view.focalX;                                     // 0x15a934
  const ay = vy * view.focalY;                                     // 0x15a93d

  let flags;
  if (w < view.near) {
    // 0x15a9f9..0x15aa8a: behind the eye.  Nothing is projected (+0x20, +0x24 and +0x5c keep their old values; the
    // polygon is culled anyway), only the four plane tests are evaluated.
    const kx = biasKey(ax), ky = biasKey(ay);
    const kRight = biasKey(view.centreX * w), kBottom = biasKey(view.centreY * w);
    const kLeft = biasKey(-ax), kTop = biasKey(-ay);
    flags = BEHIND | (kx >= kRight ? RIGHT : 0) | (kLeft >= kRight ? LEFT : 0) |
            (ky >= kBottom ? BOTTOM : 0) | (kTop >= kBottom ? TOP : 0);
  } else {
    const invW = 1 / w;                                            // 0x15a985 fdivr
    rec[o + V.invW] = Math.fround(invW);                           // 0x15a9d4
    rec[o + V.sx] = Math.fround(ax * invW + view.centreX);         // 0x15a9ee
    rec[o + V.sy] = Math.fround(ay * invW + view.centreY);         // 0x15a9f1
    const halfW = view.centreX * w, halfH = view.centreY * w;      // 0x15a960 / 0x15a969
    flags = (ax >= halfW ? RIGHT : 0) | (-ax >= halfW ? LEFT : 0) |
            (ay >= halfH ? BOTTOM : 0) | (-ay >= halfH ? TOP : 0);
  }
  ints[o + V.flags] = flags | 0;                                   // 0x15a9d9 / 0x15aa8a
  return false;
}

/** 0x15a894..0x15aa97 for one polygon: the vertex records the polygon points at ([poly+0x30], [poly+0x34], [poly+0x38],
 *  passed here as record offsets in `recs`).  The original ANDs the three flag words (edi starts at -1) and treats a
 *  non-zero result as "off screen, drop the polygon"; it also sums the three w values for the depth-sort key, returned
 *  here as `sumW` (plain double, not claimed exact - see the note at the top). */
export function vertexStage(recs, offsets, matrix, view, stamp) {
  let flags = -1, sumW = 0;
  const ints = intsOf(recs);
  for (const o of offsets) {
    projectVertex(recs, o, matrix, view, stamp);
    flags &= ints[o + V.flags];
    sumW += recs[o + V.w];
  }
  return { visible: flags === 0, flags, sumW };
}

/** 0x13212c..0x13214c: what the material drawer copies into the last two fields of the range, +0x2c and +0x30.
 *  They are NOT projection output: the triangle record holds three pointers at +0x24/+0x28/+0x2c and the drawer reads the
 *  first two dwords of each and stores them into its vertex records.  Measured with re/vrec.py: in one frame
 *  0x132134 (x) and 0x132140 (y) each write 339 times, always into [+0x2c] / [+0x30] of a record, from [[tri+0x24+4i]].
 *  `uv` is the pair the triangle points at; the port keeps the same three-step copy so the record ends up complete. */
export function copyTextureCoords(rec, o, uv) {
  rec[o + V.uvU] = uv[0];                    // 0x132134: mov ebx,[ebx] / mov [edi+0x2c],ebx
  rec[o + V.uvV] = uv[1];                    // 0x132140: mov ebx,[ebx+4] / mov [edi+0x30],ebx
}
