// tribesfi -- the object fill 0x12b900..0x12c568: the scene's UEXP records as the runtime keeps them.
//
// This is the loader half that follows the setup 0x12b7a0 (scenearr.js): the setup allocates the five arrays, and
// 0x12b900 fills two of them from the same struct the setup read - 16 materials of 0xb9 bytes at [0x1a1450], then the
// 0x358-byte meshes at [0x1a1444].  `exp.js` already decodes the file (and was checked against the original parser), so
// what is here is only the layout: which file field lands at which record offset, and the fields the loader derives.
//
// Materials (0x12b91b..0x12bb7d, `MATERIAL_SIZE` = 0xb9):
//
//   0x34  16 bytes  the name, copied as-is
//   0x44  13 bytes  texture 0, after strupr (0x11d487); 0x51 and 0x5e are textures 1 and 2, copied as-is
//   0x6b  byte      the file's third trailing byte      (written 0 first at 0x12ba34, then the file's byte)
//   0x6c  byte      the file's first trailing byte      (written 3 first at 0x12ba28; stays 2 for the PNG material)
//   0x6d  byte      0
//   0x6e  byte      the material's index
//   0x70  9 floats  the material's floats
//   0x94  byte      the file's second trailing byte
//   0x99  float     224.0 (0x43600000), the constant the tails use
//   0x00..0x0f, 0x24: zeroed / the array's base pointer (not modelled), and the last record's +0x24 is cleared
//
// Meshes (0x12bbd5..0x12c568, `MESH_SIZE` = 0x358):
//
//   0x08  the 0x60-stride vertex buffer, nv entries: meshVertex(inverse, v) in the first three floats (the loop at
//         0x12bf13, which is where 0x12bf83's store sits)
//   0x10 nv   0x18 the 0x3c-stride triangle array   0x1c nt   0x20 nu   0x24 the 8-byte uv array (meshUV: x*256, -y*256)
//   0x200 k1 count  0x204 k2 count  0x208 c5  0x20c c6  0x28 the flags dword
//   0x344 the name (16 bytes, the 16th forced to 0)   0x334 the alternate name when flags & 0x4000 clears the primary
//   0x354 the mesh's index (word)   0x356 the file's u16   0x353 0 and 0x38/0x3c/0x40/0x44/0x48 zeroed   0x4c the
//         next record (not modelled).  The 0xffff at 0x12bc18 is only the first half of that field: 0x12bd47 stores the
//         u16 there as `[eax+0x1ee]` with eax = record + 0x168, so the *same* instruction that fills the matrix's tail
//         writes 0x356 (see re/mesh356.py), and 32 of 32 meshes agree.
//   0x168 the 12 file floats as a row-major 4x4 (last column 0,0,0,1); 0x1a8 its inverse (0x13416c); 0x1e8 the
//         next three floats (the translation); 0x1f4 the three floats that follow the triangle uv array (scale)
//   0x210 the 0x34-stride position keys, (k1 + 3) slots: slot 0 is a copy of slot 1, the real keys are slots 1..k1, and
//         the two trailing slots repeat the last key; slot 0's and slot 1's time are 0, the trailing slots' times are
//         32639.0f (0x477ffe00) and 32640.0f (0x477fff00).  Each slot holds the file's 6 floats at +0, +4, +8, +0xc,
//         +0x28, +0x2c and its u32 at +0x30; +0x10..+0x24 stay zero.
//   0x214 the 0x40-stride quaternion keys, (k2 + 3) slots on the same scheme: the file's 8 floats at +0..+0x1c, with
//         the four at +4..+0x10 normalised (0x134c70) and accumulated; the slot times are the file's first float.
//
// The triangles keep four file dwords, a 3 at +0x10, three vertex pointers at +0x30..+0x38 and three uv pointers at
// +0x24..+0x2c (all the array's base when nu is 0), plus the material's pointer at +0; only the dwords and the 3 are
// deterministic, so the port returns those and leaves the pointers to a caller with a heap.

import { meshMatrix, meshVertex, meshUV, matrixInverse, normalizeQuat } from '../data/exp.js';

export const MATERIAL_SIZE = 0xb9;
export const MESH_SIZE = 0x358;
export const OBJECT_SIZE = 0x1c0;
export const KEY1_STRIDE = 0x34;
export const KEY2_STRIDE = 0x40;
export const MATERIAL_CONST = 224.0;             // 0x43600000 at +0x99
export const KEY_END_TIMES = [65534.0, 65535.0]; // 0x477ffe00, 0x477fff00
const IDENTITY = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];

const up = (s) => s.replace(/[a-z]/g, (c) => c.toUpperCase());
const bytes = (s, n) => { const b = new Uint8Array(n); for (let i = 0; i < n && i < s.length; i++) b[i] = s.charCodeAt(i); return b; };

/** One material record: `{ bytes }`, `MATERIAL_SIZE` long, with `mat` from exp.js's parse (`{name, tex, floats, b94, b6c, b6b, index}`). */
export function fillMaterial(mat) {
  const b = new Uint8Array(MATERIAL_SIZE);
  const dv = new DataView(b.buffer);
  b.set(bytes(mat.name, 16), 0x34);
  b.set(bytes(up(mat.tex[0]), 13), 0x44);
  b.set(bytes(mat.tex[1], 13), 0x51);
  b.set(bytes(mat.tex[2], 13), 0x5e);
  b[0x6b] = mat.b6b;
  b[0x6c] = mat.b6c;
  b[0x6d] = 0;
  b[0x6e] = mat.index;
  for (let k = 0; k < 9; k++) dv.setFloat32(0x70 + 4 * k, mat.floats[k], true);
  b[0x94] = mat.b94;
  dv.setFloat32(0x99, MATERIAL_CONST, true);
  return { bytes: b };
}

/**
 * The two key arrays, as the loader leaves them: `(count + 3)` slots of `stride`, from `keys` (the file's key list).
 * `width` floats are taken from each key's start, then `tail` more are placed at `tailAt` (for the position keys,
 * whose 6 floats are split across the slot).  The quaternion keys get their four floats at +4 normalised already
 * by exp.js's parse, which is what 0x134c70 does here.
 */
function keyArray(keys, count, stride, width, tail, tailAt) {
  const dwords = stride / 4, n = count + 3;
  const out = new Float32Array(n * dwords);
  const at = (slot) => slot * dwords;
  for (let j = 0; j < count; j++) {
    const s = at(j + 1);
    for (let k = 0; k < width; k++) out[s + k] = keys[j][k];
    for (let k = 0; k < tail; k++) out[s + tailAt / 4 + k] = keys[j][width + k];
  }
  out.copyWithin(at(0), at(1), at(2));                          // slot 0 repeats the first key
  out.copyWithin(at(count + 1), at(count), at(count + 1));       // the two trailing slots repeat the last
  out.copyWithin(at(count + 2), at(count), at(count + 1));
  out[at(0)] = 0;                                               // 0x12c4fc / 0x12c51c
  out[at(1)] = 0;
  out[at(count + 1)] = KEY_END_TIMES[0];                        // 0x477ffe00
  out[at(count + 2)] = KEY_END_TIMES[1];                        // 0x477fff00
  return out;
}

// ---- the chaining pass (0x134894 per key, then 0x12f2f0 per key) ----
//
// The file's quaternion keys are increments: the fill multiplies each into the one before it (0x12d8d2: dst = slot j's
// quaternion, a = slot j, b = slot j+1, out = a*b into slot j+1), which is 0x134894 - the Hamilton product, its four
// stores narrowed to float32.  After that 0x12f2f0 gives every key its two control quaternions (+0x20 and +0x30),
// from the neighbours:
//
// each a weighted sum of the logs of the steps to the two neighbours, turned back into a quaternion and multiplied by
// the key.  `setControls` keeps the routine's two separate evaluations and its order of operations: a condensed single
// formula is equal on paper but one or two float32 units off in the controls, which moved part 2's meshes by a pixel.
// The first and the last key are their own controls.  The key's three tension floats (+0x14, +0x18, +0x1c) are zero in
// every key of part 1's six scenes.  Checks: `test-fillkeys.mjs` (re/fillkeys.py), `test-part2mesh.mjs` (matrices).
const f32 = Math.fround;

function quatAt(a, s) { return [a[s], a[s + 1], a[s + 2], a[s + 3]]; }

/**
 * The position keys' tangents, 0x12d64c..0x12d858 calling 0x130bd8 once per slot.  The fill leaves +0x10..+0x24 zero and
 * this pass fills the two tangents the position evaluation 0x130fd0 (and the object phase's own copy of it) multiplies
 * by: the in tangent at +0x10..+0x18 and the out tangent at +0x1c..+0x24 of every slot 1..count+1.
 *
 * 0x130bd8 is a Kochanek-Bartels tangent: the three floats a key carries after its position (+0x28 tension, +0x2c bias,
 * +0x30 continuity) weight the two chords around it.  They are zero in every key of all six scenes, and with them zero
 * the routine is the chord's central difference scaled by the segment's own time:
 *
 *   slope = (p[i+1] - p[i-1]) / (t[i+1] - t[i-1])
 *   in    = slope * (t[i]   - t[i-1])            (the segment ending at i)
 *   out   = slope * (t[i+1] - t[i])              (the segment starting at i)
 *
 * checked against the demo's own keys (re/tangentref.py hooks 0x12d85a, right after the pass, and test-tangents compares
 * them).  The segment ratios and the weights are stored as float32 on the way, and that is kept here.  Only the
 * zero-tension form is ported; the three parameters' branches are not (they are zero in every key of all six scenes).
 */
export function splineTangents(keys, count) {
  const at = (i) => i * 13;
  for (let i = 1; i <= count + 1; i++) {
    const p = at(i - 1), c = at(i), n = at(i + 1);
    const tension = keys[c + 10], bias = keys[c + 11], continuity = keys[c + 12];
    const less = f32(1 - tension), minusB = f32((1 - bias) * less), plusB = (1 + bias) * less;
    const plusC = f32(1 + continuity), minusC = f32(1 - continuity);
    const inP = f32(minusB * plusC), inN = f32(plusB * minusC), outP = f32(plusB * plusC), outN = f32(minusB * minusC);
    const inv = 1 / (keys[n] - keys[p]);
    const before = f32((keys[c] - keys[p]) * inv);       // the segment that ends here, as a part of both (0x130df1)
    const after = f32((keys[n] - keys[c]) * inv);        // the segment that starts here (0x130e32)
    for (let k = 1; k <= 3; k++) {
      const d0 = keys[c + k] - keys[p + k], d1 = keys[n + k] - keys[c + k];
      keys[c + 3 + k] = f32((d0 * inP + d1 * inN) * before);   // +0x10, +0x14, +0x18: the in tangent
      keys[c + 6 + k] = f32((d0 * outP + d1 * outN) * after);  // +0x1c, +0x20, +0x24: the out tangent
    }
  }
}

/** 0x134894 = 0x12edc0: the Hamilton product, w first, its sums in the original's order. */
function quatMul(a, b) {
  const [aw, ax, ay, az] = a, [bw, bx, by, bz] = b;
  return [
    f32(aw * bw - ax * bx - ay * by - az * bz),
    f32(aw * bx + ax * bw + ay * bz - az * by),
    f32(aw * by + ay * bw + az * bx - ax * bz),
    f32(aw * bz + az * bw + ax * by - ay * bx),
  ];
}

const dot4 = (a, b) => a[1] * b[1] + a[2] * b[2] + a[3] * b[3] + a[0] * b[0];

/** 0x12ee80: the inverse; |q|^2 and its reciprocal are both stored as float32. */
function quatInverse(q) {
  const r = f32(1 / (f32(dot4(q, q)) || 1));
  return [f32(q[0] * r), f32(-q[1] * r), f32(-q[2] * r), f32(-q[3] * r)];
}

/** 0x12ecfc: the length, float32, 1 for a zero quaternion. */
const quatLength = (q) => f32(Math.sqrt(dot4(q, q))) || 1;

/** 0x12f3ce..0x12f417: a neighbour on the other side of the sphere (negative cosine) is replaced by its conjugate. */
function sameSide(neighbour, q) {
  const cosine = f32(dot4(neighbour, q)) / (quatLength(q) * quatLength(neighbour));
  if (!(cosine < 0)) return neighbour;
  const r = 1 / quatLength(neighbour);
  return [f32(neighbour[0] * r), f32(neighbour[1] * -r), f32(neighbour[2] * -r), f32(neighbour[3] * -r)];
}

/** 0x12f074: log(a^-1 b), as (0, axis * half-angle).  The angle is atan(|v| / dot(a, b)), so in (-pi/2, pi/2). */
function quatLogBetween(a, b) {
  const d = quatMul(quatInverse(a), b);
  const s = f32(Math.sqrt(d[1] * d[1] + d[2] * d[2] + d[3] * d[3])), c = f32(dot4(a, b));
  let k = f32(c !== 0 ? Math.atan(s / c) : Math.PI);
  if (s !== 0) k = f32(k / s);
  return [0, f32(d[1] * k), f32(d[2] * k), f32(d[3] * k)];
}

/** 0x12ef84: exp of a pure quaternion. */
function quatExp(v) {
  const angle = f32(Math.sqrt(v[1] * v[1] + v[2] * v[2] + v[3] * v[3]));
  const k = angle > 0 ? f32(Math.sin(angle) / angle) : 1;
  return [f32(Math.cos(angle)), f32(v[1] * k), f32(v[2] * k), f32(v[3] * k)];
}

/**
 * Chain one key array (16 floats per slot, `count + 3` slots) in place: the cumulative products first, then each
 * key's two control quaternions at +0x20 and +0x30.  Slots 0, count+1 and count+2 are the loader's sentinels and are
 * not chained (0x12d92f's loop runs over the real keys only).
 */
export function chainQuatKeys(keys, count) {
  const time = (i) => keys[16 * i];
  const quat = (i) => quatAt(keys, 16 * i + 1);
  const put = (i, q, at) => { for (let k = 0; k < 4; k++) keys[16 * i + at + k] = q[k]; };

  for (let j = 1; j < count; j++) put(j + 1, quatMul(quat(j), quat(j + 1)), 1);

  // 0x12f2f0: the two controls of key b between a and c (Kochanek-Bartels tangents of the two quaternion logs)
  const setControls = (a, b, c) => {
    const q = quat(b), tension = keys[16 * b + 5], continuity = keys[16 * b + 6], bias = keys[16 * b + 7];
    const before = quatLogBetween(sameSide(quat(a), q), q), after = quatLogBetween(q, sameSide(quat(c), q));
    // the uneven key spacing (0x12f613..0x12f67a)
    const c1 = Math.abs(continuity), scale = 1 / ((time(c) - time(a)) * 0.5);
    const lead = f32((time(b) - time(a)) * scale), trailWide = (time(c) - time(b)) * scale, trail = f32(trailWide);
    const weightA = f32(lead + c1 - c1 * lead), weightC = f32(trailWide + c1 - c1 * trail);
    // the four products of the tension, continuity and bias factors (0x12f681..0x12f6e4)
    const half = (1 - tension) * 0.5, notC = f32(1 - continuity);
    const hC = half * notC, hPlus = half * (2 - notC), minus = 1 - bias, plus = 2 - minus;
    const outBefore = plus * hPlus * weightC, outAfterWide = hC * minus * weightC - 1, outAfter = f32(outAfterWide);
    const inBefore = f32(1 - hC * plus * weightA), inAfter = f32(-hPlus * minus * weightA);
    const outTangent = [0], inTangent = [0];
    for (let k = 1; k <= 3; k++) {
      outTangent[k] = f32((outBefore * before[k] + (k === 1 ? outAfterWide : outAfter) * after[k]) * 0.5);
      inTangent[k] = f32((inBefore * before[k] + inAfter * after[k]) * 0.5);
    }
    put(b, quatMul(q, quatExp(outTangent)), 8);       // +0x20
    put(b, quatMul(q, quatExp(inTangent)), 12);       // +0x30
  };

  for (let j = 2; j < count; j++) setControls(j - 1, j, j + 1);
  if (count >= 1) {
    // The first and the last key have one neighbour.  The original then copies the wrong way round (0x12f58f, 0x12f5bd: the
    // block it has not written over the one it has), so both logs are the same stale value, the tangents cancel, and the
    // controls are the key itself.
    for (const b of [1, count + 1]) {
      const q = quatMul(quat(b), [1, 0, 0, 0]);
      put(b, q, 8); put(b, q, 12);
    }
  }
}

/**
 * One mesh record.  `rec` is exp.js's parse (`name, alt, u16, floats, f3, n, v, uv, tri, k1, k2, inv`).
 * Returns `{ bytes, verts, uvs, tris, keys1, keys2 }`: the 0x358 record with pointer fields left 0, the nv*6-float
 * vertex buffer, the nu*2 uv buffer, the triangle dwords (`[i0,i1,i2,i3]` per triangle) and the two key arrays.
 */
export function fillMesh(rec, index) {
  const b = new Uint8Array(MESH_SIZE);
  const dv = new DataView(b.buffer);
  const [nv, nt, nu] = rec.n;
  const k1 = rec.n[3], k2 = rec.n[4];

  b.set(bytes(rec.name, 16), 0x344);           // the 16th byte is forced to 0 (0x12bc11)
  if (rec.alt) b.set(bytes(rec.alt, 16), 0x334);
  b[0x353] = 0;
  dv.setUint32(0x10, nv, true);
  dv.setUint32(0x1c, nt, true);
  dv.setUint32(0x20, nu, true);
  dv.setUint32(0x200, k1, true);
  dv.setUint32(0x204, k2, true);
  dv.setUint32(0x208, rec.n[5] >>> 0, true);
  dv.setUint32(0x20c, rec.n[6] >>> 0, true);
  dv.setUint32(0x28, rec.flags >>> 0, true);
  dv.setUint16(0x354, index & 0xffff, true);
  dv.setUint16(0x356, rec.u16 & 0xffff, true);     // 0x12bd47: [record + 0x168 + 0x1ee]

  const m = meshMatrix(rec.floats);
  for (let k = 0; k < 16; k++) dv.setFloat32(0x168 + 4 * k, m[k], true);
  // +0x168's inverse is what the vertex pass transforms with (0x12be8a computes it, 0x12bef8 hands it to the loop),
  // but the record's +0x1a8 does *not* keep it: when the fill ends +0x1a8 is the identity in every mesh of both
  // captures (32 of 32), and the frame loop keeps writing its own matrices there.  So the inverse stays local here.
  const inv = rec.inv ?? matrixInverse(m);
  for (let k = 0; k < 16; k++) dv.setFloat32(0x1a8 + 4 * k, IDENTITY[k], true);
  for (let k = 0; k < 3; k++) dv.setFloat32(0x1e8 + 4 * k, rec.floats[12 + k], true);
  for (let k = 0; k < 3; k++) dv.setFloat32(0x1f4 + 4 * k, rec.f3[k], true);

  const verts = new Float32Array(6 * nv);
  for (let j = 0; j < nv; j++) {
    const p = meshVertex(inv, rec.v[j]);
    verts[6 * j] = p[0]; verts[6 * j + 1] = p[1]; verts[6 * j + 2] = p[2];
  }
  const uvs = new Float32Array(2 * nu);
  for (let j = 0; j < nu; j++) {
    const t = meshUV(rec.uv[j]);
    uvs[2 * j] = t[0]; uvs[2 * j + 1] = t[1];
  }
  const tris = new Uint32Array(4 * nt);
  for (let j = 0; j < nt; j++) for (let k = 0; k < 4; k++) tris[4 * j + k] = rec.tri[j][k] >>> 0;

  const keys1 = keyArray(rec.k1, k1, KEY1_STRIDE, 4, 2, 0x28);
  const keys1raw = Float32Array.from(keys1);    // before the tangent pass, which is what re/fillref.py captures
  splineTangents(keys1, k1);
  // the quaternion keys are the file's own, normalised per key (0x134c70); the chained form exp.js keeps for the objects
  // is not what the mesh fill writes
  const raw = (rec.k2raw ?? rec.k2).map((k) => normalizeQuat(k.slice(), 1));
  // `keys2raw` is the array as the record loop leaves it (relative rotations, no chaining); `keys2` is what the
  // chaining pass 0x12d8d2 / 0x12f2f0 makes of it, which is what the animation reads.
  const keys2raw = keyArray(raw, k2, KEY2_STRIDE, 8, 0, 0);
  const keys2 = Float32Array.from(keys2raw);
  chainQuatKeys(keys2, k2);
  // the position keys' u32 (the file's 7th field) sits at +0x30 of each slot
  {
    const dv1 = new DataView(keys1.buffer);
    for (let j = 0; j < k1; j++) dv1.setUint32((j + 1) * KEY1_STRIDE + 0x30, rec.k1[j][6] >>> 0, true);
  }
  // the per-triangle uv indices (three dwords per triangle, parsed only when nu != 0): 0x12c102's branch reads them at
  // 0x12c119..0x12c170 to fill the triangle record's +0x24/+0x28/+0x2c pointers.  When nu == 0, 0x12c182 makes all three
  // pointers the uv array base (the single shared record, pair 0).
  return { bytes: b, verts, uvs, tris, triuv: rec.triuv || [], keys1, keys1raw, keys2, keys2raw };
}

/**
 * One 0x1c0 object record (0x12c56e..0x12cac6).  `rec` is exp.js's parse (`m` 12 floats, `v1`, `v2`, `u16`, `rot`,
 * `pos`), `index` the object's and `meshCount` [0x1a1470].  Returns `{ bytes, rotKeys, posKeys }`.
 *
 *   0x04  a 4x4 (0x1334dc's identity first): the 12 file floats fill rows 0-3 columns 0-2, so the last column stays
 *         0,0,0,1 - the same shape as a mesh's +0x168, just at this record's own base + 4
 *   0x84  v1[0..2] and v2[0..2], six floats, contiguously
 *   0x9c  the position-key count, 0xa0 the turn-key count (the file's two dwords land here first and are then
 *         overwritten by the counts the arrays are allocated from)
 *   0xa4 / 0xa8  the position and turn key arrays (pointers, not modelled)
 *   0x1b8 0   0x1ba the file's u16   0x1bc **meshCount + index** (0x12c5e4), the word the object phase reads as its
 *         class
 */
export function fillObject(rec, index, meshCount) {
  const b = new Uint8Array(OBJECT_SIZE);
  const dv = new DataView(b.buffer);
  // 4k + the row's skipped last column: 0x04 0x08 0x0c | 0x14 0x18 0x1c | 0x24 0x28 0x2c | 0x34 0x38 0x3c
  for (let k = 0; k < 12; k++) dv.setFloat32(0x04 + 4 * k + 4 * Math.floor(k / 3), rec.m[k], true);
  dv.setFloat32(0x40, 1, true);
  for (let k = 0; k < 3; k++) dv.setFloat32(0x84 + 4 * k, rec.v1[k], true);
  for (let k = 0; k < 3; k++) dv.setFloat32(0x90 + 4 * k, rec.v2[k], true);
  dv.setUint32(0x9c, rec.pos.length, true);
  dv.setUint32(0xa0, rec.rot.length, true);
  dv.setUint32(0x1b8, 0, true);
  dv.setUint16(0x1be, rec.u16 & 0xffff, true);      // the store is +0x1ba *after* eax += 4 (0x12c614, 0x12c632)
  dv.setUint16(0x1bc, (meshCount + index) & 0xffff, true);

  const rawRot = (rec.rotraw ?? rec.rot).map((k) => normalizeQuat(k.slice(), 1));   // 0x134c70 per key
  const rotKeysraw = keyArray(rawRot, rec.rot.length, KEY2_STRIDE, 8, 0, 0);
  const rotKeys = Float32Array.from(rotKeysraw);
  chainQuatKeys(rotKeys, rec.rot.length);
  const posKeys = keyArray(rec.pos, rec.pos.length, KEY1_STRIDE, 4, 2, 0x28);
  const posKeysraw = Float32Array.from(posKeys);
  splineTangents(posKeys, rec.pos.length);
  {
    // the file's 7th position float goes to +0x30 of the same slot, as a float (the mesh keys put a u32 there)
    const dv1 = new DataView(posKeys.buffer);
    for (let j = 0; j < rec.pos.length; j++) dv1.setFloat32((j + 1) * KEY1_STRIDE + 0x30, rec.pos[j][6], true);
  }
  return { bytes: b, rotKeys, rotKeysraw, posKeys, posKeysraw };
}

/**
 * 0x140c70, the mesh box: called at 0x130008 from the loaders' per-mesh init 0x12ff10 (0x117b41 / 0x11806f /
 * 0x1183aa / 0x119c97), after the fill has left the transformed vertices at the record's +0x8 buffer.  It walks the nv
 * vertices (0x60 bytes apart, xyz in the first three floats), takes the minimum and maximum of each axis and stores
 * the box at the record's +0xb0 (min x, min y, min z, max x, max y, max z) and the eight corners at +0x50: corner k
 * (k = 0..7) has x = bit 0 ? max x : min x, y = bit 1 ? max y : min y, z = bit 2 ? max z : min z.  The comparisons
 * are strict on both sides (the initial slots are 3.4e38 / -3.4e38 = 0x7f7d87d7 / 0xff7d87d7, the same pair the
 * cull's 0x141288 starts its box with); a mesh with nv <= 0 keeps those sentinels.  The fill's own end does not write
 * this block (re/fillref.py's record at 0x12c56e has zeros there) - it is the init that does, which is why the port
 * runs it in buildScene, not fillMesh. */
export function meshBox(b, verts, nv) {
  const dv = new DataView(b.buffer, b.byteOffset, MESH_SIZE);
  const maxF = new Float32Array(new Uint32Array([0x7f7d87d7]).buffer)[0];
  const minF = new Float32Array(new Uint32Array([0xff7d87d7]).buffer)[0];
  let x0 = maxF, y0 = maxF, z0 = maxF, x1 = minF, y1 = minF, z1 = minF;
  for (let j = 0; j < nv; j++) {
    const x = verts[6 * j], y = verts[6 * j + 1], z = verts[6 * j + 2];
    if (x < x0) x0 = x;
    if (x > x1) x1 = x;
    if (y < y0) y0 = y;
    if (y > y1) y1 = y;
    if (z < z0) z0 = z;
    if (z > z1) z1 = z;
  }
  dv.setFloat32(0xb0, x0, true); dv.setFloat32(0xb4, y0, true); dv.setFloat32(0xb8, z0, true);
  dv.setFloat32(0xbc, x1, true); dv.setFloat32(0xc0, y1, true); dv.setFloat32(0xc4, z1, true);
  for (let k = 0; k < 8; k++) {
    const at = 0x50 + 12 * k;
    dv.setFloat32(at, (k & 1) ? x1 : x0, true);
    dv.setFloat32(at + 4, (k & 2) ? y1 : y0, true);
    dv.setFloat32(at + 8, (k & 4) ? z1 : z0, true);
  }
}

/** The whole fill: `{ materials, meshes, objects }` from exp.js's parse. */
export function fillScene(parsed) {
  const meshCount = parsed.meshes.length;
  return {
    materials: parsed.materials.map(fillMaterial),
    meshes: parsed.meshes.map(fillMesh),
    objects: parsed.objects.map((o, i) => fillObject(o, i, meshCount)),
  };
}
