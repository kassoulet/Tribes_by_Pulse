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
  return { counts, f, materials, offset: p };
}
