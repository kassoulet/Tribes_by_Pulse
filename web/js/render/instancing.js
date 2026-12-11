// tribesfi -- 0x14c3d0, the per-mesh frame stage of the walk 0x132606.  The walk calls it once per 0x358 mesh record
// (0x13281a), with eax = the mesh record and edx = the camera record ([0x1a13e8]), after writing the three negated
// +0x1e8 floats into 0x1c5d00..0x1c5d08.  What it does, in order:
//
//   0x14c3d4  [mesh+0x28] bit 4 set -> nothing at all (the mesh is skipped for this frame)
//   0x14c3de  the camera in the mesh's frame: the camera position (+0x98..+0xa0) through the mesh's 4x3 at +0x2a8,
//             rows [0]=+0x2a8, [1]=+0x2b8, [2]=+0x2c8, translation [3]=+0x2d8, each component summed in instruction order
//             and stored float32 at 0x1c61f0..0x1c61f8
//   0x14c49f  the global view matrix 0x1c61b0 = mesh+0x268 . camera+0xa8 (0x133b2c, in that operand order)
//   0x1414a4  a cull: eax = mesh+0x50, edx = the view matrix.  A non-zero result drops the mesh at 0x14c5b5 when
//             [0x1a12a4] is 0; see `culled` below
//   0x14c4f4  [0x1a12b4] += 1 (the meshes-staged counter)
//   0x14c50e  every record of the light chain at 0x1a1460 has its +0x14..+0x1c put through the same 4x3, the three
//             results stored at +0x20/+0x24/+0x28 (the source fields are left alone)
//   0x14c58d  [0x196c8c] = [0x1a1498] + [mesh+0x00], then 0x15a824 over the mesh's 0x3c object records: eax = the base
//             at [mesh+0x18], edx = base + 60 * [mesh+0x1c] (the end pointer the loop compares against)
//
// So the stage produces three things: the mesh's view matrix, the camera in the mesh's frame, and the lights moved into
// it; the object list itself (scene.js `buildObjectNodes`) is the next call.  What is *not* modelled here is the cull
// 0x1414a4: it is read as a return-code test only, and every call captured so far passes it.

import { ddAdd, ddMul, toF32 } from './dd.js';
import { mul4 } from './matrix.js';

/** The row-major 4x3 transform 0x14c3de..0x14c48d (and, for the lights, 0x14c50e..0x14c583):
 *  out[i] = v[0]*M[i] + v[1]*M[4+i] + v[2]*M[8+i] + M[12+i], each rounded once to float32.
 *  The products are exact in double (both operands are float32) and the sums are kept in double-double, which is the
 *  x87's 64-bit accumulator - in plain double the store lands one ULP away on some calls. */
export function transform4x3(M, v, out = new Float32Array(3)) {
  for (let i = 0; i < 3; i++) {
    let s = ddMul([v[0], 0], [M[i], 0]);
    s = ddAdd(s, ddMul([v[1], 0], [M[4 + i], 0]));
    s = ddAdd(s, ddMul([v[2], 0], [M[8 + i], 0]));
    s = ddAdd(s, [M[12 + i], 0]);
    out[i] = toF32(s);
  }
  return out;
}

/** [mesh+0x28] bit 4 (the byte at +0x28, mask 0x10 - 0x14c3d4 tests the byte, so bit 4 of it). */
export function skipped(mesh) {
  return ((mesh.flags28 >>> 4) & 1) === 1;
}

/**
 * One 0x14c3d0 call.
 *
 *   mesh    { flags28, at268 (16 floats), at2a8 (16 floats), objects: { base, count } }
 *   camera  { position: [x, y, z], matrix: Float32Array(16) }        the record at [0x1a13e8]
 *   lights  [{ pos: [x, y, z], ... }]                                the chain at 0x1a1460, in chain order
 *
 * Returns null when the mesh is skipped outright, else
 *   { cam: Float32Array(3), view: Float32Array(16), lights: [copies with at20 = [x, y, z]] }
 * `view` is the global 0x1c61b0, `cam` the global 0x1c61f0..8.
 */
export function meshStage(mesh, camera, lights, out = {}) {
  if (skipped(mesh)) return null;
  const cam = transform4x3(mesh.at2a8, camera.position, new Float32Array(3));
  const view = new Float32Array(16);
  mul4(mesh.at268, 0, camera.matrix, 0, view, 0);          // 0x14c49f: out = mesh . camera
  const moved = lights.map((l) => Object.assign({}, l, { at20: transform4x3(mesh.at2a8, l.pos) }));
  out.cam = cam;
  out.view = view;
  out.lights = moved;
  return out;
}

/** The object handoff of 0x14c58d, as the two pointers 0x15a824 is called with: the base and the end of the mesh's
 *  0x3c records (60 bytes each).  `bias` is the float stored to 0x196c8c, [0x1a1498] + [mesh+0x00]. */
export function objectList(mesh, lightBias) {
  return { base: mesh.objects.base, end: mesh.objects.base + 60 * mesh.objects.count,
           bias: Math.fround(lightBias + mesh.at0) };
}
