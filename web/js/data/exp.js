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
//   +0x88/+0x68 and +0x8c/+0x6c  value tracks: 2 floats per key in the file, element i at (i+1)*0x1c.  Only the first
//   of the two is converted, to 2400 / (v * 180 * (1/pi)) (0x12ceaa, constants at 0x190fbb/0x190fc3/0x190fd3); the
//   second is stored as it sits in the file (0x12d10a: both dwords of the key are moved straight from the buffer).
// Keyframe (light) lists: 16-byte name, colour, three floats, key count and seven values per key.  The loader turns each
//   list into the 0xf4-byte light record the scene walk 0x132606 iterates (0x12d283); see lightRecord / lightStores
//   below for the in-memory layout and the order it writes it.
// Mesh matrix: the source 4x4 at +0x168 (identity first, then the file's 12 floats into rows 0-2 / row 3 columns 0-2) is
//   inverted into +0x1a8 by 0x13416c (adjugate / determinant, see matrixInverse); vertices are stored as the dot of
//   (x, y, z, 1) with the inverse's columns (0x12bf13) and UVs scaled by 256.0 / -256.0 (0x12c013, doubles at
//   0x190f83 / 0x190f8b).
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

// ---- double-double, for the loader stages the original evaluates in x87 extended precision (see meshVertex) ----
const SPLIT = 134217729;                                   // 2^27 + 1, Dekker's splitter
function twoProd(a, b) {
  const p = a * b, t = SPLIT * a, ah = t - (t - a), al = a - ah,
        u = SPLIT * b, bh = u - (u - b), bl = b - bh;
  return [p, ((ah * bh - p) + ah * bl + al * bh) + al * bl];
}
const ddAdd = (x, y) => { const [s, e] = twoSum(x[0], y[0]); return twoSum(s, x[1] + y[1] + e); };
const ddMulD = (x, b) => { const [p, e] = twoProd(x[0], b); return twoSum(p, e + x[1] * b); };
function ddRecip(x) {                                       // 1/x by one Newton step in double-double
  const q1 = 1 / x[0];
  const [ph, pl] = twoProd(q1, x[0]);
  const r = ddAdd([1, 0], [-ph, -pl]);
  r[1] -= q1 * x[1];
  return twoSum(q1, r[0] / x[0]);
}
function ddSqrt(x) {
  const s = Math.sqrt(x[0]);
  const [ph, pl] = twoProd(s, s);
  return twoSum(s, ((x[0] - ph) + (x[1] - pl)) / (2 * s));
}

// 0x134c70: divides a quaternion by its length.  The sum order (y^2+z^2)+w^2+x^2 is the instruction order at
// 0x134c76..0x134c8d; the length is left in extended precision and the components are multiplied by its reciprocal
// (fld1 / fdivrp / fmul, 0x134c93), then stored float32.  A double length and reciprocal leaves 3711 of the 20840
// composed key floats one ulp out, which is why the double-double helpers are here.
export function normalizeQuat(q, at = 0) {
  const x = q[at], y = q[at + 1], z = q[at + 2], w = q[at + 3];
  let s = [y * y, 0];
  s = ddAdd(s, [z * z, 0]);
  s = ddAdd(s, [w * w, 0]);
  s = ddAdd(s, [x * x, 0]);
  const inv = ddRecip(ddSqrt(s));
  // `r[0] + r[1]` turns a -0 product into +0 (the sum of the pair is exact zero), while the x87 keeps the sign of
  // 0*inv: measure it on a key whose components include -0 (SCENE1's second object) and it is -0x80000000 there.
  const c = v => { const r = ddMulD(inv, v); const t = r[0] + r[1]; return t === 0 ? v * inv[0] : Math.fround(t); };
  q[at] = c(x); q[at + 1] = c(y); q[at + 2] = c(z); q[at + 3] = c(w);
  return q;
}

// The turn keys are stored as relative rotations: the loader composes each key with the one before it (checked against
// the dumps: q_i = q_(i-1) * q_i in (w,x,y,z) Hamilton order, both normalised) before storing the array.
export function quatMul(a, ai, b, bi) {
  const aw = a[ai], ax = a[ai + 1], ay = a[ai + 2], az = a[ai + 3];
  const bw = b[bi], bx = b[bi + 1], by = b[bi + 2], bz = b[bi + 3];
  // The chains are the association the x87 code uses (0x134894, traced instruction by instruction: the products of two
  // float32 values are exact, and each addition is one extended-precision round).
  const chain = (p0, p1, p2, p3) => {          // ((p0 op1 p1) op2 p2) op3 p3, signed by the caller
    let acc = [p0, 0];
    for (const p of [p1, p2, p3]) acc = ddAdd(acc, [p, 0]);
    return Math.fround(acc[0] + acc[1]);
  };
  return [chain(aw * bw, -ax * bx, -ay * by, -az * bz),
          chain(aw * bx, ax * bw, ay * bz, -az * by),
          chain(aw * by, ay * bw, az * bx, -ax * bz),
          chain(aw * bz, az * bw, ax * by, -ay * bx)];
}

// The loader's second pass (0x12d85a..0x12d916) walks every mesh's turn keys in order and replaces key i with
// q_(i-1) * q_i (0x134894), left as the raw product: only the file's own keys are normalised, above.
export function accumulateQuats(arr) {
  for (let i = 1; i < arr.length; i++) {
    const q = quatMul(arr[i - 1], 1, arr[i], 1);
    arr[i] = [arr[i][0], q[0], q[1], q[2], q[3], arr[i][5], arr[i][6], arr[i][7]];
  }
  return arr;
}

// The loader's keyframe arrays are indexed from 1 and bracketed by copies of the end keys: element 0 mirrors element 1
// with time 0, element count+1 mirrors element count with time 65534, element count+2 the same with 65535 (0x12c888..
// 0x12ca97 for objects, 0x12cd9b..0x12ce25 for scenes).  KEYS holds the raw per-key floats.
const END = [0, 0, 0x477ffe00, 0x477fff00];        // float bits: 0.0, 0.0, 65534.0, 65535.0
export function keyTimeBits(i, n) { return i === 0 || i === 1 ? END[0] : i === n + 1 ? END[2] : i === n + 2 ? END[3] : null; }

// The 3x3 left after deleting row r and column c, expanded in the order the x87 accumulates it at 0x13418a..: three
// triple products added, then three subtracted.  Every product here is exact in a double (float32 * float32 * float32
// needs at most 72 bits, but each pair is 48 and the x87's 64-bit result agrees), and one rounding after the sum matches
// its float32 store - measured, not assumed: `node web/tools/test-inv.mjs` compares this against 0x13416c itself on
// every pair the original produces (27 pairs, 432 values, 0 differ), and the fancier variants were all worse.
function cofactorSum(m, r, c) {
  const R = [0, 1, 2, 3].filter(x => x !== r), C = [0, 1, 2, 3].filter(x => x !== c);
  const g = (a, b) => m[4 * R[a] + C[b]];
  const a = g(0, 0), b = g(0, 1), c2 = g(0, 2), d = g(1, 0), e = g(1, 1), f = g(1, 2),
        h = g(2, 0), i2 = g(2, 1), j = g(2, 2);
  return ((((a * e * j + d * i2 * c2) + h * b * f) - h * e * c2) - d * b * j) - a * i2 * f;
}

// 0x13416c: the mesh matrix's inverse, `d[4i+j] = C[j][i] * sign / det`, with the reciprocal determinant rounded to
// float32 first (0x134193..0x1341cc: `fld1 / fdivrp` then `fstp DWORD [esp+4]`, and every element is one multiply by
// that float32 followed by a float32 store).
export function matrixInverse(src) {     // src: 16 floats, row-major, last column 0,0,0,1
  const m = src.slice();
  const det = m[0] * (m[5] * m[10] - m[6] * m[9]) - m[1] * (m[4] * m[10] - m[6] * m[8]) +
              m[2] * (m[4] * m[9] - m[5] * m[8]);
  const inv = Math.fround(1 / det);
  const d = new Array(16);
  for (let k = 0; k < 16; k++) {         // d[4i+j] = C[j][i] / det
    const j = k & 3, i = k >> 2;
    const s = (i + j) & 1 ? -1 : 1;
    d[k] = Math.fround(cofactorSum(m, j, i) * (s * inv));
  }
  return d;
}

// The 4x4 the loader starts from: the file's 12 floats fill rows 0-2 columns 0-2 and row 3 columns 0-2 (0x12bd..), the last
// column is the identity's (0, 0, 0, 1).
export function meshMatrix(f) {
  return [f[0], f[1], f[2], 0, f[3], f[4], f[5], 0, f[6], f[7], f[8], 0, f[9], f[10], f[11], 1];
}

// Error-free sum of two doubles, for stages the original computes in x87 extended precision (64-bit mantissa, i.e. more
// than a double's 53): rounding the exactly-summed value once matches its float32 store.
function twoSum(a, b) { const s = a + b, bb = s - a; return [s, (a - (s - bb)) + (b - bb)]; }

// The vertex transform 0x12bf13: each output i is the dot of (x, y, z, 1) with column i of the +0x1a8 inverse, accumulated
// as ((y*D[4+i] + x*D[i]) + z*D[8+i]) + D[12+i] (the code loads y first at 0x12bf3b, then x, then z, then adds the row-3
// element).  Vertices are stored float32.  The products of float32 values are exact in a double, so only the three
// additions need error-free transformations: a plain double sum differs from the original in 12 of 94338 values (1 ulp).
export function meshVertex(D, v) {
  const out = [];
  for (let i = 0; i < 3; i++) {
    let h = v[1] * D[4 + i], l = 0;
    for (const x of [v[0] * D[i], v[2] * D[8 + i], D[12 + i]]) {
      const [s, e] = twoSum(h, x);
      [h, l] = twoSum(s, l + e);
    }
    out.push(Math.fround(h + l));
  }
  return out;
}

// 0x12c013: the UVs are scaled by the doubles 256.0 and -256.0 at 0x190f83 / 0x190f8b before they are stored.
export const UV_SCALE = 256.0;
export function meshUV(uv) { return [Math.fround(uv[0] * UV_SCALE), Math.fround(uv[1] * -UV_SCALE)]; }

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
    rec.flags = flags;                         // the loader keeps it at +0x28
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
    rec.inv = matrixInverse(meshMatrix(rec.floats));   // +0x1a8: the mesh matrix's inverse (0x13416c)
    // the mesh keys exactly as the file lists them: the mesh fill only normalises each quaternion (0x134c70, called
    // per key at 0x12c315) - it does not chain them like the object keys, so the raw values are kept for scenefill.js
    rec.k2raw = rec.k2.map((k) => k.slice());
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
    rec.rotraw = rec.rot.map((k) => k.slice());   // the file's own keys, normalised but not chained (see scenefill.js)
    accumulateQuats(rec.rot);
    n = dv.getUint32(p, true); p += 4;
    rec.pos = [];
    for (let j = 0; j < n; j++, p += 28) {
      const a = []; for (let k = 0; k < 7; k++) a.push(dv.getFloat32(p + 4 * k, true));
      rec.pos.push(a);
    }
    rec.rotCount = rec.rot.length;             // +0xa0
    rec.posCount = rec.pos.length;             // +0x9c
    // both key arrays are bracketed by copies of the end keys (0x12c888.. and 0x12c9ef..) and the first real key's time
    // is zeroed in place ([base+0x40] / [base+0x34]); the same first-time zeroing the mesh keys get
    if (rec.rot.length) rec.rot[0][0] = 0;
    if (rec.pos.length) rec.pos[0][0] = 0;
    // the file's 5th..7th position floats are written at (i+1)*0x34 + 0x28..0x30, i.e. one key ahead of the slot they
    // belong to (edx is bumped by 0x34 before those three stores, 0x12c9a3); they are all zero in the demo's scenes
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
          rec.tracks[k].push([t, k === 2 ? sceneValue(v) : v]);   // track 3 keeps the file's value
        }
      }
    }
    scenes.push(rec);
  }
  // keyframe (light) lists: 16-byte name, colour, three floats, key count, seven values per key (six floats and a dword)
  const keys = [];
  for (let i = 0; i < counts.keys; i++) {
    const rec = {};
    rec.raw = bytes.subarray(p, p + 16);      // the 16-byte field as it sits in the file (the fill copies all of it)
    rec.name = cstr(bytes, p, 16); p += 16;
    rec.rgb = []; for (let k = 0; k < 3; k++, p += 4) rec.rgb.push(dv.getFloat32(p, true));
    rec.v = []; for (let k = 0; k < 3; k++, p += 4) rec.v.push(dv.getFloat32(p, true));
    const n = dv.getUint32(p, true); p += 4;
    rec.keys = [];
    for (let j = 0; j < n; j++, p += 28) {
      const a = [];
      for (let k = 0; k < 6; k++) a.push(dv.getFloat32(p + 4 * k, true));
      a.push(dv.getUint32(p + 24, true));     // the seventh value is moved as a dword, not loaded as a float
      rec.keys.push(a);
    }
    keys.push(rec);
  }
  const lights = lightRecords(keys);
  applyMeshLighting(meshes, materials, lights);
  return { counts, f, materials, meshes, objects, scenes, keys, lights, offset: p };
}

// ---- the 0xf4-byte light records the walk iterates (0x12d283..0x12d4d9) -------------------------------------------
//
// The record in memory:
//   +0x04  16-byte name, copied whole (four dwords, 0x12d2a7)
//   +0x2c  the third of the file's three floats (a dword store, 0x12d317)
//   +0x30  the next record of the array, written once the key array is filled (0x12d48e); after the loop the last
//          record's is zeroed (0x12d4db) and the array's head goes to 0x1a1424, where the walk picks the chain up
//   +0x34  the *second* of the file's three floats: the first is stored at 0x12d2f4 and overwritten at 0x12d301, so
//          of the two the file provides only the second survives
//   +0x38/+0x3c/+0x40  the file's colour
//   +0x58  the key count
//   +0x60  the key array, (n+3) records of 0x34 bytes (arena tag 0x273)
//   +0xf2  0xffff
//
// A key holds six floats at +0x00/+0x04/+0x08/+0x0c/+0x28/+0x2c and a dword at +0x30 (0x12d357..0x12d3de, the source
// cursor advancing 0x20 bytes per key).  Once the file's keys are in place, key 0 is copied from key 1 and keys n+1 /
// n+2 from key n (0x12d3f9..0x12d43b), the times of keys 0 and 1 are zeroed and keys n+1 / n+2 take 65534 and 65535
// (0x12d440..0x12d471) - the same sentinel pattern as the mesh and object key arrays.  A key is kept as the flat array
// [t, f1, f2, f3, f4, f5, dword] in those offsets' order.
export const LIGHT = 0xf4;
export const LIGHT_KEY = 0x34;
export const KEY_TIME_END = [65534, 65535];      // float bits 0x477ffe00 / 0x477fff00
export const KEY_OFFSETS = [0x00, 0x04, 0x08, 0x0c, 0x28, 0x2c, 0x30];

/** One file key list as the 0xf4-byte memory record.  `next` is the following record (0 on the last one, and until
 *  lightRecords has chained them). */
export function lightRecord(rec) {
  const n = rec.keys.length;
  const keys = new Array(n + 3);
  for (let j = 0; j < n; j++) keys[j + 1] = rec.keys[j].slice();
  // with no keys the original copies from the two uninitialised slots of its (3 * 0x34)-byte array; nothing in the demo
  // has an empty list, so the port leaves the three sentinel slots undefined
  if (n) {
    keys[0] = keys[1].slice();
    keys[n + 1] = keys[n].slice();
    keys[n + 2] = keys[n].slice();
    keys[0][0] = 0;                              // 0x12d440
    keys[1][0] = 0;                              // 0x12d449
    keys[n + 1][0] = KEY_TIME_END[0];            // 0x12d453
    keys[n + 2][0] = KEY_TIME_END[1];            // 0x12d471
  }
  return {
    nameBytes: rec.raw,          // +0x04
    name: rec.name,
    value: rec.v[2],             // +0x2c
    next: 0,                     // +0x30
    energy: rec.v[1],            // +0x34
    firstEnergy: rec.v[0],       // +0x34 too: 0x12d2f4 stores it and 0x12d301 overwrites it at once
    colour: rec.rgb.slice(),     // +0x38, +0x3c, +0x40
    keyCount: n,                 // +0x58
    keys,                        // +0x60
    word: 0xffff,                // +0xf2
  };
}

/** The array the fill builds, chained: record i's +0x30 points at record i+1, the last at 0. */
export function lightRecords(keys) {
  const recs = keys.map(lightRecord);
  for (let i = 0; i < recs.length; i++) recs[i].next = i + 1 < recs.length ? recs[i + 1] : 0;
  return recs;
}

/**
 * The fill's stores in the order 0x12d283 makes them, for a check against the original's own write log: per record the
 * 16 name bytes as four dwords, the colour, the first energy (overwritten at once), 0xffff, the third float, the key
 * count, the key-array pointer, and - after the key array - the chain pointer.  `keyArray` and `next` are returned as
 * `{alloc: bytes}` / `{record: index or -1}` because their values are heap addresses the port does not reproduce.
 */
export function lightStores(recs) {
  const out = [];
  for (let i = 0; i < recs.length; i++) {
    const r = recs[i], at = i * LIGHT;
    for (let b = 0; b < 16; b += 4)
      out.push({ at: at + 0x04 + b, size: 4, value: nameDword(r.nameBytes, b) });    // 0x12d2a7
    out.push({ at: at + 0x38, size: 4, value: fbits(r.colour[0]) });                  // 0x12d2c7
    out.push({ at: at + 0x3c, size: 4, value: fbits(r.colour[1]) });                  // 0x12d2d8
    out.push({ at: at + 0x40, size: 4, value: fbits(r.colour[2]) });                  // 0x12d2e5
    out.push({ at: at + 0x34, size: 4, value: fbits(r.firstEnergy) });                // 0x12d2f4 (lost)
    out.push({ at: at + 0x34, size: 4, value: fbits(r.energy) });                     // 0x12d301
    out.push({ at: at + 0xf2, size: 2, value: r.word });                              // 0x12d30b
    out.push({ at: at + 0x2c, size: 4, value: fbits(r.value) });                      // 0x12d317
    out.push({ at: at + 0x58, size: 4, value: r.keyCount });                          // 0x12d31d
    out.push({ at: at + 0x60, size: 4, value: { alloc: (r.keyCount + 3) * LIGHT_KEY } });  // 0x12d34a
    // 0x12d48e: the next slot, which for the last record is one past the array - zeroed again right after the loop
    out.push({ at: at + 0x30, size: 4, value: { record: i + 1 } });
  }
  if (recs.length) out.push({ at: (recs.length - 1) * LIGHT + 0x30, size: 4, value: 0 });  // 0x12d4db
  return out;
}

/** The bits of a float the record stores, as the dword the original's `fstp` leaves. */
const fb = new DataView(new ArrayBuffer(4));
function fbits(v) { fb.setFloat32(0, v, true); return fb.getUint32(0, true); }
function nameDword(b, i) { return (b[i] | (b[i + 1] << 8) | (b[i + 2] << 16) | (b[i + 3] << 24)) >>> 0; }

/**
 * What the loader does to the materials once everything is read (0x12d4e8..0x12d64c).  A mesh with bit 14 of its flags
 * names a light (its alternate name; the compare 0x11a1d0 is case-sensitive): every material its triangles use gets
 * that light in +0x2c, and the shade tables then take the light's colour instead of the material's own (`light` here).
 * A mesh with bit 16 turns its materials into type 2, texture times light per vertex.
 */
function applyMeshLighting(meshes, materials, lights) {
  const used = (mesh) => new Set(mesh.tri.map((t) => t[3]));
  for (const mesh of meshes) {
    if (!(mesh.flags & 0x4000)) continue;
    for (const light of lights) if (light.name === mesh.alt) for (const i of used(mesh)) materials[i].light = light.colour;
  }
  for (const mesh of meshes) if (mesh.flags & 0x10000) for (const i of used(mesh)) materials[i].b6c = 2;
}
