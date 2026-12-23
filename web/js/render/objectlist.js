// tribesfi -- the object list 0x15a824 walks, built from the archive alone.
//
// The fill's triangle builder 0x12c060..0x12c1b3 writes one 0x3c-byte record per triangle, into the array whose base the
// mesh keeps at +0x18 and whose count is +0x1c.  Per record, in the listing's order:
//
//   0x12c072  [obj+0x10] = 3
//   0x12c080  the triangle's three vertex indices, read as dwords from the file's quad, become pointers:
//             [obj+0x30] = vertex buffer + i0 * 0x60,  [obj+0x34] = ... i1 ...,  [obj+0x38] = ... i2 ...
//   0x12c0d0  the quad's fourth dword is the *material index*: [obj+0] = material array + index * 0xb9
//
// The vertex buffer is the fill's own (`fillMesh`'s `verts`, six floats per vertex: the transformed position at +0/+4/+8,
// the normal at +0xc/+0x10/+0x14 is the normal pass's output).  The uv pointers at +0x24..+0x2c are the uv array plus the
// triangle's uv indices, which no reader of the record here uses.
//
// The object's own face normal at +0x14/+0x18/+0x1c is the normal pass's per-triangle value (0x13fa6a..0x13fb07), the
// same `faceNormal` normals.js checks 767/767 for scene 1.  The light sum at +0x8 and the tail fields the object stage
// writes (+0x2c / +0x30 / +0x44 / +0x48) start at zero: the fill does not write them.
//
// Measured against re/tailsref.py's dump of 0x15a824 (the objects it read at 0x15a82d, scene 1): for the 226 kind-3
// objects in ~/tmp/claude/tribes-agent/tails1.json, all 678 vertex coordinates, all 678 vertex normals and all 226 face normals
// are bit-exact, each triangle found by its three vertices among the archive's 767; the material's +0x6b and the kind
// nibble of +0x6c agree on all 226.  `web/tools/test-objectlist.mjs` redoes that comparison.

import { faceNormal, computeVertexNormals } from './normals.js';

/** One material's bytes as a DataView (the fill's record shape, 0xb9 bytes). */
function materialView(mat) {
  const bytes = mat.bytes;
  return {
    b6b: bytes[0x6b],
    b6c: bytes[0x6c],
    c99: new DataView(bytes.buffer, bytes.byteOffset).getFloat32(0x99, true),
    c9d: new DataView(bytes.buffer, bytes.byteOffset).getFloat32(0x9d, true),
    ca1: new DataView(bytes.buffer, bytes.byteOffset).getFloat32(0xa1, true),
    ca5: new DataView(bytes.buffer, bytes.byteOffset).getFloat32(0xa5, true),
  };
}

/**
 * One mesh's triangles as the object stage's records.  `mesh` is data/scenefill.js's `fillMesh` output (its `verts`
 * and `tris`), `materials` the scene's `fillMaterial` array.  Returns one record per triangle, in file order:
 *
 *   ptr       a stable identity for the port (the original's is the record's address)
 *   b6b/kind  the material's +0x6b and +0x6c & 0xf, the two bytes the plane test and the kind switch read
 *   config    the material floats the tails read (c99/c9d/ca1/ca5; normalScale/normalBias are frame globals)
 *   normal    the face normal
 *   records   the three vertex records in the order scene.js takes them: +0x38, +0x34, +0x30, i.e. file vertex 2, 1, 0
 *   uv        the three uv indices, kept for the textured tails
 */
export function meshObjectList(mesh, materials, firstId = 0) {
  const nv = mesh.verts.length / 6;
  const nt = mesh.tris.length / 4;
  const V = new Array(nv);
  for (let i = 0; i < nv; i++) V[i] = [mesh.verts[6 * i], mesh.verts[6 * i + 1], mesh.verts[6 * i + 2]];
  const tri = new Array(nt);
  for (let t = 0; t < nt; t++) tri[t] = [mesh.tris[4 * t], mesh.tris[4 * t + 1], mesh.tris[4 * t + 2], mesh.tris[4 * t + 3]];
  const vn = computeVertexNormals(V, tri);
  const uvs = mesh.uvs;
  const triuv = mesh.triuv;
  // One projected record per mesh vertex, shared by every triangle that uses it: the original's 0x60-byte vertex
  // records live in one buffer and the clipper re-projects survivors in place (0x14c7fc), so a record drawn in a
  // clipped list keeps the rounded-1/w screen position for later triangles of the same frame (scene 4, frame 0:
  // world vertex 4990.846/9102.968/831.797 has sy 23.70405197 in spans 3/6 and 23.70405006 from span 12 on).
  const slots = new Array(nv);
  for (let i = 0; i < nv; i++) slots[i] = { f32: null };
  // 0x12c060's uv pointers (+0x24/+0x28/+0x2c, one per vertex pointer +0x30/+0x34/+0x38): when the mesh has a uv array
  // (nu != 0, 0x12c102) the builder reads three uv indices per triangle from the file stream (0x12c119..0x12c170) and
  // points at uv[idx]; when nu == 0 (0x12c182) all three stay at the uv array base, i.e. the shared pair 0.
  const uvAt = (t, k) => {
    if (triuv && triuv[t]) {
      const idx = triuv[t][k];
      return [uvs[2 * idx] ?? 0, uvs[2 * idx + 1] ?? 0];
    }
    return [uvs[0] ?? 0, uvs[1] ?? 0];
  };

  const out = new Array(nt);
  for (let t = 0; t < nt; t++) {
    const [i0, i1, i2, matIndex] = tri[t];
    const m = materialView(materials[matIndex]);
    const rec = (off, i, uvPair) => ({ off, xyz: V[i], normal: vn[i], u: uvPair, slot: slots[i],
                                       at2c: 0, at30: 0, at44: 0, stamp48: 0 });
    out[t] = {
      ptr: firstId + t,
      mat: matIndex,                 // the material record the drawing entry reads through [obj]
      b6b: m.b6b,
      kind: m.b6c & 0xf,
      config: { c99: m.c99, c9d: m.c9d, ca1: m.ca1, ca5: m.ca5 },
      normal: faceNormal(V[i0], V[i1], V[i2]),
      records: [rec(0x38, i2, uvAt(t, 2)), rec(0x34, i1, uvAt(t, 1)), rec(0x30, i0, uvAt(t, 0))],
    };
  }
  return out;
}

/** Every mesh's list, in mesh order; the ids stay unique across meshes. */
export function sceneObjectLists(fill) {
  const lists = new Array(fill.meshes.length);
  let next = 0;
  for (let i = 0; i < fill.meshes.length; i++) {
    lists[i] = meshObjectList(fill.meshes[i], fill.materials, next);
    next += lists[i].length;
  }
  return lists;
}
