// tribesfi -- the shade tails of 0x15a824, the routine that also transforms an object's vertices and accumulates its
// depth (`project.js` and `objtable.js`).  After the vertex loop (or instead of it, see the plane test below) the
// object's material byte [ctx+0x6c] & 0xf picks one of three tails, and the depth at 0x15ace9 follows all of them:
//
//   4  0x15aad4  per record (0x38, 0x34, 0x30): the record's normal (+0xc..+0x14) through the view matrix's first two
//               outputs, times [0x196c78] (127.0), plus [0x196c7c] (128.0), into +0x2c and +0x30.  Stamp +0x48.
//   1  0x15ab54  the object's light sum into +0x8: base [ctx+0xa1] plus, for every light of the chain at [0x1a1460]
//               whose normalised dot with the object's normal is not negative, dot * [ctx+0x99].
//   2  0x15abca  per record: a point-light term at +0x44 from (light - vertex), the record's normal and a 7-bit
//               reciprocal-square-root table at 0x195a0c, scaled by [ctx+0x9d] and clamped by [ctx+0xa5].  Stamp +0x48.
//
// All three tails visit the same three records at +0x30, +0x34, +0x38, last first.  The loop also loads [obj+0x2c] on
// its final pass, but at 0x15ab48..0x15ab4d that load runs *before* `dec ecx` and `jns` with ecx already 0, so the value
// is discarded: there is no fourth record, which is what the first kind-4 capture showed (its +0x48 untouched).
//
// Before any of this, an object whose [ctx+0x6b] bit 0 is clear takes the plane test 0x15a83a instead of the vertex
// loop: `((v - camera) . normal)`, evaluated on the record at [obj+0x30] against [0x1c61f0..+8].  When its float32 has
// the sign bit clear the routine leaves at 0x15ad19, so the object gets no tail, no depth and is never inserted into the
// object table; when the sign bit is set it falls through and runs everything as usual.
//
// Measured (`re/tailsref.py`, scene 1 from vt 18.0, 400 objects, `node web/tools/test-shade.mjs`): kind 1 - 91 of 174
// objects take the plane-test early exit and are left untouched, the other 83 reproduce their +0x8 bit-exactly with the
// light sum above (174/174).  Kind 3 chooses no tail (straight to 0x15ace9) and its 226 objects are untouched, which the
// dump confirms.  Kind 4 and kind 2 do not occur in that window: their code is read off the listing and checkable from
// a dump that reaches them, and the README says so.

const f = Math.fround;

/** 0x195a0c: the 128 bytes the kind-2 tail's reciprocal-square-root approximation indexes. */
export const RSQRT_TABLE = new Uint8Array([
  0x6a, 0x67, 0x64, 0x62, 0x5f, 0x5c, 0x5a, 0x57, 0x55, 0x53, 0x50, 0x4e, 0x4c, 0x4a, 0x48, 0x46,
  0x44, 0x42, 0x40, 0x3e, 0x3c, 0x3a, 0x38, 0x36, 0x34, 0x33, 0x31, 0x2f, 0x2e, 0x2c, 0x2a, 0x29,
  0x27, 0x26, 0x24, 0x23, 0x21, 0x20, 0x1f, 0x1d, 0x1c, 0x1a, 0x19, 0x18, 0x16, 0x15, 0x14, 0x13,
  0x11, 0x10, 0x0f, 0x0e, 0x0d, 0x0c, 0x0a, 0x09, 0x08, 0x07, 0x06, 0x05, 0x04, 0x03, 0x02, 0x01,
  0xff, 0xfc, 0xf8, 0xf4, 0xf0, 0xed, 0xe9, 0xe6, 0xe2, 0xdf, 0xdc, 0xd9, 0xd6, 0xd3, 0xd0, 0xcd,
  0xca, 0xc7, 0xc4, 0xc1, 0xbf, 0xbc, 0xb9, 0xb7, 0xb4, 0xb2, 0xb0, 0xad, 0xab, 0xa8, 0xa6, 0xa4,
  0xa2, 0xa0, 0x9e, 0x9b, 0x99, 0x97, 0x95, 0x93, 0x91, 0x8f, 0x8e, 0x8c, 0x8a, 0x88, 0x86, 0x85,
  0x83, 0x81, 0x7f, 0x7e, 0x7c, 0x7a, 0x79, 0x77, 0x76, 0x74, 0x73, 0x71, 0x70, 0x6e, 0x6d, 0x6b,
]);

const bits32 = (v) => { const b = bits32.buf || (bits32.buf = new DataView(new ArrayBuffer(4))); b.setFloat32(0, v, true); return b.getUint32(0, true); };
const fromBits = (u) => { const b = bits32.buf || (bits32.buf = new DataView(new ArrayBuffer(4))); b.setUint32(0, u >>> 0, true); return b.getFloat32(0, true); };

/** The sign bit of a float32, which is what `test eax,eax` on the stored value tests. */
export function signBit(v) {
  return bits32(v) >>> 31;
}

/** 0x15a83a..0x15a876: the plane test.  Returns true when the object leaves early (the test's sign bit is clear). */
export function planeSkip(b6b, vertex, normal, camera) {
  if (b6b & 1) return false;                                   // 0x15a832: a full object never takes this path
  const d = (((vertex[0] - camera[0]) * normal[0] + (vertex[1] - camera[1]) * normal[1]) +
             (vertex[2] - camera[2]) * normal[2]);
  return !signBit(f(d));                                       // 0x15a869..0x15a876: `test eax,eax` / `jns`
}

/**
 * 0x15ab54..0x15abc5: the object's light sum, `+0x8`.  The light chain is walked with its terminating record (the one
 * whose +0x30 is 0) included, because the test is after the body.  A light whose float32 dot has the sign bit set is
 * skipped (the `fcompp` at 0x15aba7); the dot itself is computed in x87 extended precision, which double reproduces
 * here for the captured objects.
 */
export function lightSum(base, scale, normal, lights) {
  let acc = base;
  for (const L of lights) {                                    // 0x15ab62
    // A light node from instancing.js carries the mesh-space position at at20 (the +0x20 the original reads); a plain
    // [x, y, z] array (the direct tests) is the position itself.
    const P = L.at20 ?? L;
    const r = Math.sqrt(P[0] * P[0] + P[1] * P[1] + P[2] * P[2]);   // 0x15ab62..0x15ab75
    const d = ((P[0] / r) * normal[0] + (P[1] / r) * normal[1]) + (P[2] / r) * normal[2];
    if (signBit(f(d))) continue;                               // 0x15ab97..0x15aba9
    acc = acc + d * scale;                                     // 0x15abab..0x15abb9
  }
  return f(acc);                                               // 0x15abc2
}

/**
 * 0x15aad4..0x15ab4d: the kind-4 tail, one record at a time.  The normal goes through the view matrix's first two
 * outputs (`M[o], M[4+o], M[8+o]`), is scaled by `scale` and biased by `bias`.  The x87 stack holds the second output
 * on top when the stores run, so the second lands at +0x2c and the first at +0x30.  A record whose +0x48 stamp is
 * already the frame's is skipped.  Records are processed in the routine's own order, 0x38, 0x34, 0x30, 0x2c.
 */
export function shadeNormals(records, matrix, scale, bias, stamp) {
  for (let k = records.length - 1; k >= 0; k--) {
    const rec = records[k];                                    // [obj+0x38], then [obj+0x34], [obj+0x30]
    if (rec.stamp48 === stamp) continue;                       // 0x15aad7
    const n = rec.normal;
    const o0 = ((n[0] * matrix[0] + n[1] * matrix[4]) + n[2] * matrix[8]);    // 0x15aadb..0x15ab1d
    const o1 = ((n[0] * matrix[1] + n[1] * matrix[5]) + n[2] * matrix[9]);
    rec.at2c = f(o0 * scale + bias);                           // 0x15ab1f..0x15ab3f
    rec.at30 = f(o1 * scale + bias);                           // 0x15ab42
    rec.stamp48 = stamp;                                       // 0x15ab45
  }
}

/**
 * 0x15abca..0x15acdb: the kind-2 tail.  For each record (same order, same +0x48 stamp test) it sums over the light
 * chain: `dot = (L - v) . n` (skipped when the float32 dot is negative), then the distance term
 *   `dot * (0.5 * f) * (3 - d2 * f * f)`,  where d2 is the float32 squared distance and f the table approximation of
 * 1/sqrt(d2) built at 0x15ac3e..0x15ac73 - times 1/sqrt(d2) that is dot / distance.  The sum starts at [ctx+0xa1],
 * is scaled by [ctx+0x9d] and then clamped to [ctx+0xa5] as an *unsigned* dword compare (0x15accc).
 */
export function shadePointLights(records, ctx, lights, stamp) {
  for (let k = records.length - 1; k >= 0; k--) {
    const rec = records[k];
    if (rec.stamp48 === stamp) continue;
    const n = rec.normal, v = rec.xyz;
    let acc = ctx.ca1;
    for (const L of lights) {
      const P = L.at20 ?? L;                                             // mesh-space position, as in lightSum
      const dx = P[0] - v[0], dy = P[1] - v[1], dz = P[2] - v[2];       // 0x15abea..0x15abf8
      const dot = (dx * n[0] + dy * n[1]) + dz * n[2];                   // 0x15abfb..0x15ac1e
      if (signBit(f(dot))) continue;                                     // 0x15ac20..0x15acad
      const d2 = f((dx * dx + dy * dy) + dz * dz);                       // 0x15ac30..0x15ac36
      const g = approxInvSqrt(d2);                                       // 0x15ac3e..0x15ac7a
      const term = dot * ((0.5 * g) * (3 - d2 * g * g));                 // 0x15ac80..0x15ac9f
      acc = acc + term;
    }
    const r = f(acc * ctx.c9d);                                          // 0x15acba..0x15acc0
    const clamped = ctx.ca5;
    rec.at44 = (bits32(r) > bits32(clamped)) ? clamped : r;              // 0x15accc (jbe, unsigned)
    rec.stamp48 = stamp;                                                 // 0x15acdb
  }
}

/** 0x15ac3e..0x15ac73: the table approximation of 1/sqrt(d2) from the float32 the routine stored at 0x196c90. */
export function approxInvSqrt(d2) {
  const b = bits32(d2);
  const idx = (b >>> 17) & 0x7f;                                 // 0x15ac49..0x15ac52
  const e = b & 0x7f800000;                                      // 0x15ac4c..0x15ac55
  const exp = (((0xbe000000 - e) >>> 1) & 0x7f800000) >>> 0;     // 0x15ac5d..0x15ac6a
  return fromBits((exp | (RSQRT_TABLE[idx] << 15)) >>> 0);       // 0x15ac61..0x15ac7a
}

/** The order the routine visits the three record pointers: 0x38, 0x34, 0x30. */
export const TAIL_ORDER = [0x38, 0x34, 0x30];

/**
 * 0x15aa9a..0x15ace9: the material's tail for one object, after the vertex loop and its frustum test.  `obj` is
 * { kind, config, records (in +0x2c..+0x38 order), normal, matrix, lights, stamp }.  `obj.config` carries the
 * context fields and constants the tails read; the mapping for a ported scene is in scene.js.
 */
export function objectTail(obj) {
  const kind = obj.kind & 0xf;
  if (kind === 4) shadeNormals(obj.records, obj.matrix, obj.config.normalScale, obj.config.normalBias, obj.stamp);
  else if (kind === 1) obj.at8 = lightSum(obj.config.ca1, obj.config.c99, obj.normal, obj.lights);
  else if (kind === 2) shadePointLights(obj.records, obj.config, obj.lights, obj.stamp);
  return kind;
}

/** The record at [obj+0x30], which the plane test reads (the other two are +0x34 and +0x38). */
export function recordAt30(obj) {
  const [r38, , r30] = obj.records;                 // objectlist.js's order; other callers may pass another
  return r30 && r30.off === 0x30 ? r30 : obj.records.find((r) => r.off === 0x30) || r38;
}

/**
 * One object's shade half in the original's order: the plane test 0x15a83a, then the material's tail.  `obj` also
 * needs { b6b, camera, ctx } and for the tail's constants `ctx` holds ca1, c99, c9d, ca5, normalScale, normalBias.
 * Returns true when the plane test sent the object home (no tail, no depth, no insert).
 */
export function objectShade(obj) {
  if (planeSkip(obj.b6b, recordAt30(obj).xyz, obj.normal, obj.camera)) return true;   // 0x15a83a..0x15a876
  obj.config = obj.ctx;
  objectTail(obj);
  return false;
}
