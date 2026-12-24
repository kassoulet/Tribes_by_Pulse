// tribesfi -- the scene records' four key tracks as the loader 0x12cafe expands them, so the camera 0x1312d4 can be
// driven from the EXP file instead of from a captured record.
//
// A scene record (0x138 bytes, exp.js `scenes[i]`) carries four tracks in file order:
//
//   track 0  7 floats per key  -> +0x80, the 13-float position track C (the camera position)
//   track 1  7 floats per key  -> +0x84, the 13-float position track D (the look-at point)
//   track 2  2 floats per key  -> +0x88, the 7-float value track A (the field of view, degrees)
//   track 3  2 floats per key  -> +0x8c, the 7-float value track B (the roll, degrees)
//
// and the record keeps the file's key counts at +0x60/+0x64/+0x68/+0x6c (the arrays themselves hold count + 3 slots).
//
// The 7-float keys are `[time, x, y, z, f4, f5, f6]`: the loader writes the first four floats at slot floats 0..3 and
// the remaining three at 10..12 (0x12cb65's stores at +0, +4, +8, +0xc, then +0x28, +0x2c, +0x30 of the slot), which
// leaves 4..9 for the tangents.  The 2-float keys are `[time, value]`, the value converted by sceneValue (0x12ceaa)
// and stored at slot float 1; the loader zeroes floats 2..6 (the 0x1136ac allocation is calloc).
//
// Then, for every track:
//   * slot 0 is a copy of slot 1 and its time becomes 0; slot 1's time becomes 0 too (0x12cc84, 0x12cc96)
//   * the two slots after the file's last key are copies of it, with times 65534.0f and 65535.0f (0x477ffe00,
//     0x477fff00; 0x12cca3, 0x12ccb7)
//   * the tangent pass 0x12d72f fills the two control points of every slot 1..count+1: the 13-float tracks with
//     0x130bd8 (in tangent at floats 4..6, out at 7..9), the 7-float ones with 0x130ec0 (in at float 2, out at 3).
//
// Both tangent routines are Kochanek-Bartels with the three floats a key carries after its position as tension, bias
// and continuity; for the scene tracks those are the file's f4/f5/f6, zero in every key of every scene here.  With them
// zero both routines reduce to one expression each, and the shape of that expression is what makes the result exact:
//
//   in  = f32( (p[i+1] - p[i-1]) * ((t[i]   - t[i-1]) * (1 / (t[i+1] - t[i-1]))) )
//   out = f32( (p[i+1] - p[i-1]) * ((1 / (t[i+1] - t[i-1])) * (t[i+1] - t[i])) )
//
// The two interesting parts, both read off the listing: the chord is the *central* one (the next key's value minus the
// previous key's, not the segment's own), and the whole product is evaluated in the x87's 64-bit register and rounded
// to float32 once, at the store.  Narrowing the time ratio to float32 first - the obvious transcription - is a
// different number: that form leaves one of the demo's tangent floats 1 ulp out (see the test for the count).
//
// `node web/tools/test-camera-archive.mjs` compares the arrays this builds against the demo's own (re/scenetrackref.py).
import { sceneValue } from './exp.js';
import { ddMul, ddDiv, toF32 } from '../render/dd.js';
import { focals } from '../render/camera.js';

/** The product narrowed once, keeping the original's sign when it is a zero: a double-double's tail can carry the
 *  opposite sign of zero out of 0 * w, while the x87's product has the sign of its operands (want +0, not -0). */
function narrow(chord, w) {
  const v = toF32(ddMul([chord, 0], w));
  return v === 0 ? f32(chord * w[0]) : v;
}

export const VECTOR_STRIDE = 13;                 // track C/D slot, in floats
export const SCALAR_STRIDE = 7;                  // track A/B slot
export const KEY_END_TIMES = [65534, 65535];     // 0x477ffe00 / 0x477fff00
const f32 = Math.fround;


/**
 * The zero-tension Kochanek-Bartels pass over slots 1..count+1: the in tangent at `inAt + 1..3` and the out tangent
 * at `outAt + 1..3` of each slot (the three offsets are in floats; each track's own 1..3 are its position or value).
 *
 * The chord and both segments are differences of two float32 values, exact in double.  1/span is a quotient the
 * routine keeps at the x87's 64 bits (0x130f3a `fdivrp`), multiplies by the segment (0x130f94/0x130f98 for the in
 * tangent, 0x130fb7..0x130fc3 for the out), multiplies by the chord and stores once (`fstp DWORD`): double-double
 * carries more than 64 bits, and `toF32` rounds the whole product the way that one store does.  Narrowing the ratio
 * to float32 first instead leaves one of the demo's tangent floats 1 ulp out (measured, 1084/1085).
 *
 * `comps` is the number of position/value components the key carries: 3 for the 13-float tracks, 1 for the 7-float
 * ones (their value is a single float, and only floats 2 and 3 of a slot are the two tangents).
 */
export function splineTangents(keys, count, stride, inAt, outAt, comps = 3) {
  const at = (i) => i * stride;
  for (let i = 1; i <= count + 1; i++) {
    const p = at(i - 1), c = at(i), q = at(i + 1);
    const span = keys[q] - keys[p];
    const invSpan = ddDiv([1, 0], [span, 0]);                        // 0x130f3a: 1 / (t[i+1] - t[i-1])
    // The two routines differ in where they narrow.  0x130bd8 keeps each component's weight as a float32
    // (`fstp DWORD [esp+0x5c]` and friends) and multiplies the narrowed value by the chord, which is the ratio form;
    // 0x130ec0 keeps 1/span in the x87 register and never narrows the product until the tangent's own store.
    const win = comps === 3 ? f32((keys[c] - keys[p]) / span) : ddMul([keys[c] - keys[p], 0], invSpan);
    const wout = comps === 3 ? f32((keys[q] - keys[c]) / span) : ddMul(invSpan, [keys[q] - keys[c], 0]);
    for (let k = 1; k <= comps; k++) {
      const chord = keys[q + k] - keys[p + k];                      // exact: a difference of two float32
      if (comps === 3) {
        keys[c + inAt + k] = f32(chord * win);
        keys[c + outAt + k] = f32(chord * wout);
      } else {
        keys[c + inAt + k] = narrow(chord, win);
        keys[c + outAt + k] = narrow(chord, wout);
      }
    }
  }
}

/** One 13-float position track (file tracks 0 and 1): slot floats 0..3 and 10..12, sentinels, then the tangents. */
export function vectorTrack(keys) {
  const n = keys.length, out = new Float32Array((n + 3) * VECTOR_STRIDE);
  for (let j = 0; j < n; j++) {
    const s = (j + 1) * VECTOR_STRIDE;
    for (let k = 0; k < 4; k++) out[s + k] = keys[j][k];
    for (let k = 0; k < 3; k++) out[s + 10 + k] = keys[j][4 + k];
  }
  out.copyWithin(0, VECTOR_STRIDE, 2 * VECTOR_STRIDE);                   // slot 0 repeats slot 1
  out.copyWithin((n + 1) * VECTOR_STRIDE, n * VECTOR_STRIDE, (n + 1) * VECTOR_STRIDE);
  out.copyWithin((n + 2) * VECTOR_STRIDE, n * VECTOR_STRIDE, (n + 1) * VECTOR_STRIDE);
  out[0] = 0;                                                           // 0x12cc84 / 0x12cc96
  out[VECTOR_STRIDE] = 0;
  out[(n + 1) * VECTOR_STRIDE] = KEY_END_TIMES[0];
  out[(n + 2) * VECTOR_STRIDE] = KEY_END_TIMES[1];
  splineTangents(out, n, VECTOR_STRIDE, 3, 6);                          // in 4..6, out 7..9
  return out;
}

/** One 7-float value track (file tracks 2 and 3): [time, value, in, out, 0, 0, 0], sentinels, then the tangents.
 *  Unlike the 13-float tracks, this one's two leading times are not zeroed (0x12cf41.. only copies slot 1 to slot 0
 *  and sets the two trailing times; the vector tracks' zero stores at 0x12cc84/0x12cc96 have no counterpart here). */
export function scalarTrack(keys) {
  const n = keys.length, out = new Float32Array((n + 3) * SCALAR_STRIDE);
  for (let j = 0; j < n; j++) {
    const s = (j + 1) * SCALAR_STRIDE;
    out[s] = keys[j][0];
    out[s + 1] = keys[j][1];                    // already sceneValue()'d by exp.js
  }
  out.copyWithin(0, SCALAR_STRIDE, 2 * SCALAR_STRIDE);
  out.copyWithin((n + 1) * SCALAR_STRIDE, n * SCALAR_STRIDE, (n + 1) * SCALAR_STRIDE);
  out.copyWithin((n + 2) * SCALAR_STRIDE, n * SCALAR_STRIDE, (n + 1) * SCALAR_STRIDE);
  out[(n + 1) * SCALAR_STRIDE] = KEY_END_TIMES[0];
  out[(n + 2) * SCALAR_STRIDE] = KEY_END_TIMES[1];
  splineTangents(out, n, SCALAR_STRIDE, 1, 2, 1);                       // in 2, out 3
  return out;
}

/**
 * One scene record as 0x1312d4 reads it: `{ fov, roll, pos, aim }`, each `{ keys, index, count }` with `index` 0 and
 * `count` the record's own (+0x60..+0x6c), ready for camera.js's `updateCamera`.
 * The position and look-at indexes start at 1 (0x131252..0x13126c): keys 0 and 1 are both at time 0, so index 0 would
 * make the fraction of a call at time 0 a 0/0.  `rec` is exp.js's parse
 * (`{ tracks: [[...], [...], [...], [...]] }`), tracks 0/1 the 7-float ones and 2/3 the 2-float ones.
 */
export function sceneCamera(rec, cached = {}) {
  const [c, d, a, b] = rec.tracks;
  const fov = scalarTrack(a);
  // The loader stores the two initial focals at +0x38/+0x3c from the fov track's first key (0x12d012..0x12d078,
  // reading [array+0x20] = slot 1 float 1) with the same curve the camera routine uses.  A camera call whose
  // fraction is at or below 1e-4 leaves them alone, so before the first key of a multi-key track this is the value
  // the frame projects with.
  const f = focals(fov[SCALAR_STRIDE + 1]);
  // 0x12d223..0x12d232: the same loader copies the roll track's first key value ([array+0x20], slot 1 float 1) to
  // +0x40, the roll the camera uses until a call's roll fraction is above 1e-4 - with a one-key roll track (eyetun's
  // -0.8028, scene 5 record 7's -0.244) that is the roll for the whole camera.
  const roll = scalarTrack(b);
  return {
    fov: { keys: fov, index: cached.fov | 0, count: a.length },
    roll: { keys: roll, index: cached.roll | 0, count: b.length },
    pos: { keys: vectorTrack(c), index: cached.pos ?? 1, count: c.length },
    aim: { keys: vectorTrack(d), index: cached.aim ?? 1, count: d.length },
    focalX: f.x,
    focalY: f.y,
    rollAngle: roll[SCALAR_STRIDE + 1],
  };
}

export { sceneValue };
