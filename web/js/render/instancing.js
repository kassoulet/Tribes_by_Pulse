// tribesfi -- 0x14c3d0, the per-mesh frame stage of the walk 0x132606.  The walk calls it once per 0x358 mesh record
// (0x13281a), with eax = the mesh record and edx = the camera record ([0x1a13e8]), after writing the three negated
// +0x1e8 floats into 0x1c5d00..0x1c5d08.  What it does, in order:
//
//   0x14c3d4  [mesh+0x28] bit 4 set -> nothing at all (the mesh is skipped for this frame)
//   0x14c3de  the camera in the mesh's frame: the camera position (+0x98..+0xa0) through the mesh's 4x3 at +0x2a8,
//             rows [0]=+0x2a8, [1]=+0x2b8, [2]=+0x2c8, translation [3]=+0x2d8, each component summed in instruction order
//             and stored float32 at 0x1c61f0..0x1c61f8
//   0x14c49f  the global view matrix 0x1c61b0 = mesh+0x268 . camera+0xa8 (0x133b2c, in that operand order)
//   0x1414a4  the cull: eax = mesh+0x50 (the eight box corners, 0x60 bytes inline), edx = the view matrix.  0x141288
//             transforms the eight corners, keeps the box in mesh+0xb0..+0xc8, and 0x14c940 turns each transformed
//             corner into a six-bit "outside this plane" mask; the eight masks are ANDed, and a non-zero result drops
//             the mesh at 0x14c5b5 (before the stage counter and the lights).  [0x1a12a4] only switches a trace print on,
//             so the decision is the mask alone.  See `cull` below
//   0x14c4f4  [0x1a12b4] += 1 (the meshes-staged counter)
//   0x14c50e  every record of the light chain at 0x1a1460 has its +0x14..+0x1c put through the same 4x3, the three
//             results stored at +0x20/+0x24/+0x28 (the source fields are left alone)
//   0x14c58d  [0x196c8c] = [0x1a1498] + [mesh+0x00], then 0x15a824 over the mesh's 0x3c object records: eax = the base
//             at [mesh+0x18], edx = base + 60 * [mesh+0x1c] (the end pointer the loop compares against)
//
// So the stage produces three things: the mesh's view matrix, the camera in the mesh's frame, and the lights moved into
// it; the object list itself (scene.js `buildObjectNodes`) is the next call.  A culled mesh produces only the first
// two: the counter, the lights and the object handoff are all skipped (`culled` in `meshStage`).

import { ddAdd, ddMul, toF32 } from './dd.js';
import { mul4 } from './matrix.js';

/** The row-major 4x3 transform 0x14c3de..0x14c48d (and, for the lights, 0x14c50e..0x14c583):
 *  out[i] = v[0]*M[i] + v[1]*M[4+i] + v[2]*M[8+i] + M[12+i], each rounded once to float32.
 *  The products are exact in double (both operands are float32) and the sums are kept in double-double, which is the
 *  x87's 64-bit accumulator - in plain double the store lands one ULP away on some calls. */
export function transform4x3(M, v, out = new Float32Array(3), at = 0, o = 0) {
  for (let i = 0; i < 3; i++) {
    let s = ddMul([v[at], 0], [M[i], 0]);
    s = ddAdd(s, ddMul([v[at + 1], 0], [M[4 + i], 0]));
    s = ddAdd(s, ddMul([v[at + 2], 0], [M[8 + i], 0]));
    s = ddAdd(s, [M[12 + i], 0]);
    out[o + i] = toF32(s);
  }
  return out;
}

/** The two constants 0x1412a6/0x1412b0 start the min/max at: the float bits 0x7f7d87d7 (3.40e38) and its negation. */
const MAXF = new Float32Array(new Uint32Array([0x7f7d87d7]).buffer)[0];
const MINF = new Float32Array(new Uint32Array([0xff7d87d7]).buffer)[0];

/**
 * 0x141288: the eight corners at mesh+0x50 (inline, 12 bytes each) through the view matrix with 0x11a75c - the same
 * 4x3 transform as `transform4x3` - then the box those eight points span, in the order the original stores it at
 * mesh+0xb0..+0xc8 (min x, y, z, max x, y, z).  The comparisons are the x87's (`fcomp` + `sahf`): the min slots
 * take a value only when it is not above the current minimum (so an unordered NaN lands there too), the max slots only
 * when it is above.  Every value compared is the float32 the transform stored.
 */
export function transformedBox(mesh, view, out = {}) {
  const corners = out.corners || new Float32Array(24);
  for (let k = 0; k < 8; k++) transform4x3(view, mesh.at50, corners, k * 3, k * 3);
  let x0 = MAXF, y0 = MAXF, z0 = MAXF, x1 = MINF, y1 = MINF, z1 = MINF;
  for (let k = 0; k < 8; k++) {
    const x = corners[k * 3], y = corners[k * 3 + 1], z = corners[k * 3 + 2];
    if (!(x >= x0)) x0 = x;
    if (!(y >= y0)) y0 = y;
    if (!(z >= z0)) z0 = z;
    if (x > x1) x1 = x;
    if (y > y1) y1 = y;
    if (z > z1) z1 = z;
  }
  out.corners = corners;
  out.box = [x0, y0, z0, x1, y1, z1];
  return out;
}

/**
 * 0x14c940: one transformed corner's mask.  `clip` is the block 0x132762 writes from the camera's +0x24/+0x28:
 * focalX/focalY (0x1a13f4/0x1a13f8) and the three plane values 0x1a1400 / 0x1a13fc / 0x1a1404.
 *
 *   bit 0x01   x*focalX >  z*clip.x           bit 0x02   -x*focalX > z*clip.x
 *   bit 0x04   y*focalY >  z*clip.y           bit 0x08   -y*focalY > z*clip.y
 *   bit 0x10   z <= clip.near (or unordered)
 *
 * Each product is narrowed to float32 before the comparisons (the `fstp DWORD PTR [esp]` stores), and the negatives
 * are exact.  `ja` is the ordered `>`, so a NaN never sets 0x01/0x02/0x04/0x08; the 0x10 test is a `jbe` on z vs the
 * near plane, so an unordered z takes it.
 */
export function cornerTest(p, at, clip) {
  const x = p[at], y = p[at + 1], z = p[at + 2];
  const dx = Math.fround(x * clip.focalX), dy = Math.fround(y * clip.focalY);
  const zx = Math.fround(z * clip.x), zy = Math.fround(z * clip.y);
  let m = 0;
  if (!(z > clip.near)) m |= 0x10;
  if (dx > zx) m |= 0x01;
  if (dy > zy) m |= 0x04;
  if (-dx > zx) m |= 0x02;
  if (-dy > zy) m |= 0x08;
  return m;
}

/**
 * 0x1414a4: the box through 0x141288, the eight corner masks through 0x14c940, ANDed.  A non-zero result means every
 * corner is outside the same plane, i.e. the whole box is, and the caller drops the mesh.  Returns the corners, the
 * box, the eight masks and the ANDed one.
 */
export function cull(mesh, view, clip, out = {}) {
  transformedBox(mesh, view, out);
  const masks = out.masks || new Uint8Array(8);
  let m = 0xff;
  for (let k = 0; k < 8; k++) {
    masks[k] = cornerTest(out.corners, k * 3, clip);
    m &= masks[k];
  }
  out.masks = masks;
  out.mask = m;
  out.culled = m !== 0;
  return out;
}

/** [mesh+0x28] bit 4 (the byte at +0x28, mask 0x10 - 0x14c3d4 tests the byte, so bit 4 of it). */
export function skipped(mesh) {
  return ((mesh.flags28 >>> 4) & 1) === 1;
}

/**
 * One 0x14c3d0 call.
 *
 *   mesh    { flags28, at50 (24 floats), at268 (16 floats), at2a8 (16 floats), objects: { base, count } }
 *   camera  { position: [x, y, z], matrix: Float32Array(16) }        the record at [0x1a13e8]
 *   lights  [{ pos: [x, y, z], ... }]                                the chain at 0x1a1460, in chain order
 *   clip    { focalX, focalY, x, y, near }                           the 0x1a13f4..0x1a1404 block
 *
 * Returns null when the mesh is skipped outright, else
 *   { cam, view, cull: { corners, box, masks, mask, culled }, culled, lights }
 * `view` is the global 0x1c61b0, `cam` the global 0x1c61f0..8.  A culled mesh stops at 0x14c5b5: `lights` is left
 * empty and `culled` is true, which is what the caller needs to know to skip it.
 */
export function meshStage(mesh, camera, lights, clip, out = {}) {
  if (skipped(mesh)) return null;
  const cam = transform4x3(mesh.at2a8, camera.position, new Float32Array(3));
  const view = new Float32Array(16);
  mul4(mesh.at268, 0, camera.matrix, 0, view, 0);          // 0x14c49f: out = mesh . camera
  out.cam = cam;
  out.view = view;
  out.cull = cull(mesh, view, clip, out.cull || {});
  if (out.cull.culled) { out.culled = true; out.lights = []; return out; }
  out.culled = false;
  out.lights = lights.map((l) => Object.assign({}, l, { at20: transform4x3(mesh.at2a8, l.pos) }));
  return out;
}

/** The object handoff of 0x14c58d, as the two pointers 0x15a824 is called with: the base and the end of the mesh's
 *  0x3c records (60 bytes each).  `bias` is the float stored to 0x196c8c, [0x1a1498] + [mesh+0x00]. */
export function objectList(mesh, lightBias) {
  return { base: mesh.objects.base, end: mesh.objects.base + 60 * mesh.objects.count,
           bias: Math.fround(lightBias + mesh.at0) };
}
