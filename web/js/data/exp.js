// UEXP scene files (the original's loaduexp.c at 0x12b7a0).  A file is: 'UEXP', six u32 counts, one float, then records
// back to back in this order: meshes, objects, scenes, keyframe lists, materials (the sixth count, an unhandled "extra"
// array).  Record fields are read sequentially, with the variable-length arrays appended to each record.
//
// This file currently ports the header and the material records only; the mesh/object/scene/keyframe readers are the next
// step (their record layouts are in re/NOTES.md session 13 and the reference dumps in re/uexpref2.py).  Counts are exposed
// so the partial parser can be checked against the original's own structures.
//
// Material record in memory (0xb9 bytes; see the loop at 0x12b91b):
//   +0x34 name[16], +0x44/+0x51/+0x5e three 13-byte texture names,
//   +0x70..+0x90 nine floats, +0x94 / +0x6c / +0x6b three bytes (file order),
//   +0x6d = 0, +0x6e = material index (low byte), +0x99 = 224.0f.
const MAT = 0xb9;

function cstr(bytes, at, n) {
  let s = '';
  for (let i = 0; i < n && bytes[at + i]; i++) s += String.fromCharCode(bytes[at + i]);
  return s;                          // the original stores latin1 bytes with a NUL terminator
}

export function parseUexp(bytes) {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (String.fromCharCode(bytes[0], bytes[1], bytes[2], bytes[3]) !== 'UEXP')
    throw new Error('not a UEXP file');
  const counts = { meshes: dv.getUint32(4, true), scenes: dv.getUint32(8, true), objects: dv.getUint32(12, true),
                   keys: dv.getUint32(16, true), extra: dv.getUint32(20, true), materials: dv.getUint32(24, true) };
  const f = dv.getFloat32(28, true);
  let p = 32;

  // materials: 16-byte name, three 13-byte texture names, nine floats, three bytes (0x12b91b..0x12bb7d)
  const materials = [];
  for (let i = 0; i < counts.materials; i++) {
    const name = cstr(bytes, p, 16); p += 16;
    // the loader runs strupr (0x11d487) on the first texture name; the other two are always empty in the demo's scenes
    const upper = s => s.replace(/[a-z]/g, c => c.toUpperCase());
    const tex = [upper(cstr(bytes, p, 13)), cstr(bytes, p + 13, 13), cstr(bytes, p + 26, 13)]; p += 39;
    const floats = [];
    for (let k = 0; k < 9; k++, p += 4) floats.push(dv.getFloat32(p, true));
    const b94 = bytes[p++], b6c = bytes[p++], b6b = bytes[p++];
    materials.push({ name, tex, floats, b94, b6c, b6b, index: i, c: 224.0 });
  }
  // meshes (0x12bbc0..0x12c568): 16-byte name, seven u32 (verts, uv, tris, three more counts, flags), 16-byte alternate
  // name when bit 14 of the flags is set, a u16 in a 4-byte slot, fifteen floats, then the vertex/uv/triangle arrays and
  // two keyframe arrays (K2 * 8 floats, stride 0x40; K1 * (6 floats + 1 u32), stride 0x34).  The loader then transforms the
  // vertices with a matrix built from the fifteen floats (0x1339b0) and scales the UVs; this parser keeps the raw file values.
  const meshes = [];
  for (let i = 0; i < counts.meshes; i++) {
    const rec = {};
    rec.name = cstr(bytes, p, 15); p += 16;   // the loader forces the 16th name byte to 0 (0x12bc11)
    const nv = dv.getUint32(p, true), nu = dv.getUint32(p + 4, true), nt = dv.getUint32(p + 8, true);
    const nk1 = dv.getUint32(p + 12, true), nk2 = dv.getUint32(p + 16, true);
    const c5 = dv.getUint32(p + 20, true), c6 = dv.getUint32(p + 24, true);
    const flags = dv.getUint32(p + 28, true); p += 32;
    rec.alt = '';
    if (flags & 0x4000) {                 // the loader then clears the primary name (0x12bd12), so only the alternate survives
      rec.alt = cstr(bytes, p, 16); p += 16;
      rec.name = '';
    }
    rec.u16 = dv.getUint16(p, true); p += 4;
    rec.floats = [];
    for (let k = 0; k < 15; k++, p += 4) rec.floats.push(dv.getFloat32(p, true));
    rec.n = [nv, nt, nu, nk1, nk2, c5, c6];      // nk1/nk2 in the header are unused; the real counts are after the arrays
    rec.v = [];
    for (let j = 0; j < nv; j++, p += 12) rec.v.push([dv.getFloat32(p, true), dv.getFloat32(p + 4, true), dv.getFloat32(p + 8, true)]);
    rec.uv = [];
    for (let j = 0; j < nu; j++, p += 8) rec.uv.push([dv.getFloat32(p, true), dv.getFloat32(p + 4, true)]);
    rec.tri = [];
    for (let j = 0; j < nt; j++, p += 16) rec.tri.push([0, 1, 2, 3].map(k => dv.getUint32(p + 4 * k, true)));
    rec.triuv = [];
    if (nu) for (let j = 0; j < nt; j++, p += 12) rec.triuv.push([0, 1, 2].map(k => dv.getUint32(p + 4 * k, true)));
    rec.f3 = [dv.getFloat32(p, true), dv.getFloat32(p + 4, true), dv.getFloat32(p + 8, true)]; p += 12;
    const k2 = dv.getUint32(p, true); p += 4;
    rec.k2 = [];
    for (let j = 0; j < k2; j++, p += 32) {
      const a = []; for (let k = 0; k < 8; k++) a.push(dv.getFloat32(p + 4 * k, true));
      rec.k2.push(a);
    }
    const k1 = dv.getUint32(p, true); p += 4;
    rec.k1 = [];
    for (let j = 0; j < k1; j++, p += 28) {
      const a = []; for (let k = 0; k < 6; k++) a.push(dv.getFloat32(p + 4 * k, true));
      a.push(dv.getUint32(p + 24, true));
      rec.k1.push(a);
    }
    rec.n[3] = rec.k1.length;                   // the loader stores the two keyframe counts in +0x200/+0x204
    rec.n[4] = rec.k2.length;
    meshes.push(rec);
  }
  return { counts, f, materials, meshes, offset: p };
}
