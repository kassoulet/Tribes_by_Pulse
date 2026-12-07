// UEXP scene files (the original's loaduexp.c at 0x12b7a0).  A file is: 'UEXP', six u32 counts, one float, then records
// back to back in this order: meshes, objects, scenes, keyframe lists, materials (the sixth count, an unhandled "extra"
// array).  Record fields are read sequentially, with the variable-length arrays appended to each record.
//
// It ports the whole file: header, materials, meshes, objects, scenes and keyframe (light) lists.  The loader's in-memory
// transforms (identity 0x1334dc, matrix copy 0x1339b0, quaternion normalisation 0x134c70, the vertex/UV transform and the
// keyframe sentinels) are done here too, so the parsed records are the records the original builds, not raw file values.
// re/uexpref2.py dumps the original's structures after the same parse; web/tools/test-exp.mjs compares field by field.
//
// Object record in memory (0x1c0 bytes, read at 0x12c5ab):
//   +0x04 4x4 matrix (row-major: rows 0-2 basis, row 3 translation; the 4th column stays 0,0,0,1)
//   +0x84/+0x90 two 3-vectors, +0x9c position-key count, +0xa0 rotation-key count,
//   +0xa8 rotation keys (element i at (i+1)*0x40, quaternion at +4..+0x10 normalised by 0x134c70),
//   +0xa4 position keys (element i at (i+1)*0x34).  Both arrays get sentinel copies at 0 and count+1/count+2 with times
//   0 / 0 / 65534 / 65535 (the loader holds the animation at time 0 at the ends).
// Scene record in memory (0x138 bytes, read at 0x12cafe): four key tracks:
//   +0x80/+0x60 and +0x84/+0x64  position tracks: 7 floats per key, element i at (i+1)*0x34;
//   +0x88/+0x68 and +0x8c/+0x6c  value tracks: 2 floats per key in the file, element i at (i+1)*0x1c, the second value
//   stored as 2400 / (v * 180 * (1/pi)) (0x12ceaa, constants at 0x190fbb/0x190fc3/0x190fd3).
// Keyframe (light) record in memory (0xf4 bytes, 0x12d...): 16-byte name at +0x04, colour at +0x38, +0x30/+0x34 two
//   energies from the file's (80, 320), key count at +0x58 and the key array at +0x60.
// Mesh matrix: the source 4x4 at +0x168 (identity first, then the file's 12 floats into rows 0-2 / row 3 columns 0-2) is
//   orthonormalised into +0x1a8 by 0x13416c; vertices are stored as (v - T) . rows (0x12bf13) and UVs scaled by 256.0
//   (0x12c013, constant 0x190f83).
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

// 0x1334dc: the loader's matrix initialiser, a 4x4 identity in row-major order.
export function matrixIdentity() {
  const m = new Array(16).fill(0);
  m[0] = m[5] = m[10] = m[15] = 1;
  return m;
}

// 0x1339b0: copies one 4x4 matrix over another (eax -> edx), 16 floats.
export function matrixCopy(dst, src) { for (let i = 0; i < 16; i++) dst[i] = src[i]; }

// 0x134c70: divides a quaternion by its length.  The sum order (y^2+z^2)+w^2+x^2 is the instruction order at
// 0x134c76..0x134c8d; the result of each division is rounded to float32 because the loader stores it with fstp dword.
export function normalizeQuat(q, at = 0) {
  const x = q[at], y = q[at + 1], z = q[at + 2], w = q[at + 3];
  const len = Math.sqrt(((y * y + z * z) + w * w) + x * x);
  const inv = 1 / len;
  q[at] = Math.fround(x * inv);
  q[at + 1] = Math.fround(y * inv);
  q[at + 2] = Math.fround(z * inv);
  q[at + 3] = Math.fround(w * inv);
  return q;
}

// The turn keys are stored as relative rotations: the loader composes each key with the one before it (checked against
// the dumps: q_i = q_(i-1) * q_i in (w,x,y,z) Hamilton order, both normalised) before storing the array.
export function quatMul(a, ai, b, bi) {
  const aw = a[ai], ax = a[ai + 1], ay = a[ai + 2], az = a[ai + 3];
  const bw = b[bi], bx = b[bi + 1], by = b[bi + 2], bz = b[bi + 3];
  return [aw * bw - ax * bx - ay * by - az * bz,
          aw * bx + ax * bw + ay * bz - az * by,
          aw * by - ax * bz + ay * bw + az * bx,
          aw * bz + ax * by - ay * bx + az * bw];
}
export function accumulateQuats(arr) {
  for (let i = 1; i < arr.length; i++) {
    const q = quatMul(arr[i - 1], 1, arr[i], 1);
    arr[i] = [arr[i][0], q[0], q[1], q[2], q[3], arr[i][5], arr[i][6], arr[i][7]];
    normalizeQuat(arr[i], 1);
  }
  return arr;
}

// The loader's keyframe arrays are indexed from 1 and bracketed by copies of the end keys: element 0 mirrors element 1
// with time 0, element count+1 mirrors element count with time 65534, element count+2 the same with 65535 (0x12c888..
// 0x12ca97 for objects, 0x12cd9b..0x12ce25 for scenes).  KEYS holds the raw per-key floats.
const END = [0, 0, 0x477ffe00, 0x477fff00];        // float bits: 0.0, 0.0, 65534.0, 65535.0
export function keyTimeBits(i, n) { return i === 0 || i === 1 ? END[0] : i === n + 1 ? END[2] : i === n + 2 ? END[3] : null; }

// The vertex transform 0x12bf13: the loader subtracts the matrix's translation row and dots the result with the three
// basis rows.  It reads them from the copy 0x13416c builds at +0x1a8, which is the transpose of the file matrix's 3x3
// part (the dot product at 0x12bf42..0x12bfdc multiplies vx by [esp+0x00], vy by [esp+0x10], vz by [esp+0x20], i.e. the
// columns of the copy = the rows of the file matrix).  Vertices are stored float32.
export function meshVertex(m, v) {
  const dx = v[0] - m[9], dy = v[1] - m[10], dz = v[2] - m[11];
  return [Math.fround(dx * m[0] + dy * m[1] + dz * m[2]),
          Math.fround(dx * m[3] + dy * m[4] + dz * m[5]),
          Math.fround(dx * m[6] + dy * m[7] + dz * m[8])];
}

// 0x12c013: the UVs are scaled by the double 256.0 at 0x190f83 before they are stored.
export const UV_SCALE = 256.0;

// The scene's value tracks (0x12ceaa): the file's second float becomes 2400 / (v * 180 * (1/pi)).
export const VALUE_SCALE = 180.0 * 0.3183098861827565;
export function sceneValue(v) { return Math.fround(2400.0 / (v * VALUE_SCALE)); }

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
    // the two keyframe arrays as the loader leaves them: element i at (i+1)*stride, k2's quaternion (+4..+0x10) normalised
    for (const key of rec.k2) normalizeQuat(key, 1);
    accumulateQuats(rec.k2);
    if (rec.k2.length) rec.k2[0][0] = 0;          // like k1's first time, the loader zeroes it (0x12c51c)
    for (let j = 0; j < rec.k1.length; j++) if (j === 0) rec.k1[j][0] = 0;   // 0x12c51c zeroes the first key's time
    meshes.push(rec);
  }
  // objects (0xc0..; 0x1c0 bytes in memory); see the layout comment at the top of the file
  const objects = [];
  for (let i = 0; i < counts.objects; i++) {
    const rec = {};
    rec.a = dv.getUint32(p, true); rec.b = dv.getUint32(p + 4, true); rec.u16 = dv.getUint16(p + 8, true); p += 12;
    rec.m = [];
    for (let k = 0; k < 12; k++, p += 4) rec.m.push(dv.getFloat32(p, true));
    rec.v1 = []; for (let k = 0; k < 3; k++, p += 4) rec.v1.push(dv.getFloat32(p, true));
    rec.v2 = []; for (let k = 0; k < 3; k++, p += 4) rec.v2.push(dv.getFloat32(p, true));
    let n = dv.getUint32(p, true); p += 4;
    rec.rot = [];
    for (let j = 0; j < n; j++, p += 32) {
      const a = []; for (let k = 0; k < 8; k++) a.push(dv.getFloat32(p + 4 * k, true));
      rec.rot.push(normalizeQuat(a, 1));
    }
    accumulateQuats(rec.rot);
    n = dv.getUint32(p, true); p += 4;
    rec.pos = [];
    for (let j = 0; j < n; j++, p += 28) {
      const a = []; for (let k = 0; k < 7; k++) a.push(dv.getFloat32(p + 4 * k, true));
      rec.pos.push(a);
    }
    rec.rotCount = rec.rot.length;             // +0xa0
    rec.posCount = rec.pos.length;             // +0x9c
    objects.push(rec);
  }
  // scenes: four tracks, the first two with 7 floats per key, the last two with 2
  const scenes = [];
  for (let i = 0; i < counts.scenes; i++) {
    const rec = { tracks: [[], [], [], []] };
    for (let k = 0; k < 4; k++) {
      let n = dv.getUint32(p, true); p += 4;
      for (let j = 0; j < n; j++) {
        if (k < 2) {
          const a = []; for (let q = 0; q < 7; q++, p += 4) a.push(dv.getFloat32(p, true));
          rec.tracks[k].push(a);
        } else {
          const t = dv.getFloat32(p, true), v = dv.getFloat32(p + 4, true); p += 8;
          rec.tracks[k].push([t, sceneValue(v)]);
        }
      }
    }
    scenes.push(rec);
  }
  // keyframe (light) lists: 16-byte name, colour, three floats, key count, seven floats per key
  const keys = [];
  for (let i = 0; i < counts.keys; i++) {
    const rec = {};
    rec.name = cstr(bytes, p, 16); p += 16;
    rec.rgb = []; for (let k = 0; k < 3; k++, p += 4) rec.rgb.push(dv.getFloat32(p, true));
    rec.v = []; for (let k = 0; k < 3; k++, p += 4) rec.v.push(dv.getFloat32(p, true));
    const n = dv.getUint32(p, true); p += 4;
    rec.keys = [];
    for (let j = 0; j < n; j++, p += 28) {
      const a = []; for (let k = 0; k < 7; k++) a.push(dv.getFloat32(p + 4 * k, true));
      rec.keys.push(a);
    }
    keys.push(rec);
  }
  return { counts, f, materials, meshes, objects, scenes, keys, offset: p };
}
