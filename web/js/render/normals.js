// tribesfi -- the smooth-normal pass, ported from the original (0x13fa30..0x13fdda).
//
// It runs over every mesh instance (the record array at [0x1a1444], count at [0x1a1470]) and fills the three dwords
// +0x0c / +0x10 / +0x14 of each 0x60-byte vertex record.  Four loops, in this order:
//
//   1. 0x13fa6a  per triangle: a face normal from the three world positions (record +0x00/+0x04/+0x08, the fields the
//                object->world transform wrote).  The edge vectors are (v1 - v0) and (v2 - v0) taken component by
//                component and cross-multiplied; the cross product is divided by its length (0x13fb07) and the three
//                results are stored at tri+0x14/+0x18/+0x1c.  A zero-length normal would divide by the constant
//                1e-6 (the double at 0x190... the code writes 0x3eb0c6f7a0b5ed8d when both dwords are zero, 0x13fb21).
//   2. 0x13fbc5  every vertex's +0x0c/+0x10/+0x14 is cleared.
//   3. 0x13fc41  every triangle adds its face normal to each of the three vertices it names (tri+0x30/34/38) - three
//                float32 adds per vertex, one per component, in triangle order.
//   4. 0x13fd30  each vertex normal is normalised: length = sqrt(x^2 + y^2 + z^2), the reciprocal is multiplied
//                component by component and stored float32; when the length is zero the same 1e-6 divisor is used.
//
// Measurement, not inference: the face normal is exactly `unit((v1-v0) x (v2-v0))` in plain double arithmetic -
// 767/767 triangles of scene 1 match to the bit (a double-double emulation of the x87 extended-precision path is
// *worse*: 766/767, so the two roundings cancel where it matters).  The accumulate/normalise model matches 580/580
// vertices bit for bit.  Numbers and the check: re/xfmref.py + web/tools/test-normals.mjs, re/NOTES.md session 25.
//
// Nothing in the pixel path reads these three fields: the mapper is unlit (the projection, the clip and every span
// body touch other offsets), so they are output only, but they are part of the record the demo builds and are
// reproduced exactly all the same.

const f = Math.fround;

/** The face normal of one triangle, in the original's own component order. Inputs are float32 values. */
export function faceNormal(v0, v1, v2) {
  const ux = v1[0] - v0[0], uy = v1[1] - v0[1], uz = v1[2] - v0[2];
  const vx = v2[0] - v0[0], vy = v2[1] - v0[1], vz = v2[2] - v0[2];
  const nx = uy * vz - uz * vy;
  const ny = uz * vx - ux * vz;
  const nz = ux * vy - uy * vx;
  let len = Math.sqrt(nx * nx + ny * ny + nz * nz);
  if (len === 0) len = 1e-6;                       // 0x13fb21 / 0x13fb2b
  return [f(nx / len), f(ny / len), f(nz / len)];
}

/**
 * Port 1..4 for one mesh.  `v` is an array of [x, y, z] world positions (the record's +0x00/+0x04/+0x08, i.e. the
 * output of the object->world transform) and `tri` an array of [i0, i1, i2, material] index quads.
 * Returns the vertex normals as [x, y, z] triples, in record order.
 */
export function computeVertexNormals(v, tri) {
  const n = v.map(() => [0, 0, 0]);
  for (const t of tri) {
    const fn = faceNormal(v[t[0]], v[t[1]], v[t[2]]);
    for (let k = 0; k < 3; k++) {                  // 0x13fc41: the same face normal into all three vertices
      const vi = t[k];
      n[vi][0] = f(n[vi][0] + fn[0]);
      n[vi][1] = f(n[vi][1] + fn[1]);
      n[vi][2] = f(n[vi][2] + fn[2]);
    }
  }
  for (const q of n) {                             // 0x13fd30
    let len = Math.sqrt(q[0] * q[0] + q[1] * q[1] + q[2] * q[2]);
    if (len === 0) len = 1e-6;
    const inv = 1 / len;
    q[0] = f(q[0] * inv);
    q[1] = f(q[1] * inv);
    q[2] = f(q[2] * inv);
  }
  return n;
}
