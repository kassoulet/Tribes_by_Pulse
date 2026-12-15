// tribesfi -- the scene's light chain (0x1a1460) and its per-frame position evaluation.
//
// Setup 0x118448..0x118486 walks the 0xf4-byte records the fill 0x12d283 built (exp.js `lights`) and calls 0x13128c on
// each one (identity matrix at +0x70, key-search cache +0x5c = 1, then the initial evaluation at time 0).  At 0x118876
// every record whose +0x2c (`value`, the third float the file carries in the light header) is zero is pushed onto the
// head of [0x1a1460], so the chain is the reverse of the file's list: SCENE1.EXP's records 0, 1 become 1 -> 0.
//
// A record's key array (+0x60, `keyCount` + 3 slots of 0x34 bytes = 13 floats) has the same shape as an animation
// track - [time, x, y, z, in tangent 4..6, out tangent 7..9, f4..f6 at 10..12] - except the fill only copies the
// file's seven floats (0..3 and 10..12) and never runs the tangent pass, so the tangents stay zero.
//
// Each driver frame 0x11949d calls 0x13110c on every record; its first step 0x130fd0 is anim.js's keySearch and
// trackPosition with the Hermite constants (2, 3, -2), and the result is stored at +0x14/+0x18/+0x1c - the position
// the walk's light loop and the per-mesh stage (instancing.js: at20) read.
//
// The time is the driver's own [0x1a122c], which 0x11938d stores narrowed to float32.
import { RECORD, keySearch, trackPosition } from './anim.js';

/** The key array of a light record as a flat 13-float track for anim.js (sentinel slots included, tangents zero). */
export function lightTrack(record) {
  const slots = record.keyCount + 3;
  const track = new Float32Array(slots * RECORD);
  for (let j = 0; j < slots; j++) {
    const k = record.keys[j];
    if (!k) continue;
    for (let c = 0; c < 4; c++) track[j * RECORD + c] = k[c];
    for (let c = 0; c < 3; c++) track[j * RECORD + 10 + c] = k[4 + c];
  }
  return track;
}

/** One record's position at `time`: 0x130fd0 / the first step of 0x13110c. */
export function lightPosition(record, time) {
  const track = lightTrack(record);
  const t = Math.fround(time);
  const search = keySearch(track, t, 1);                 // 0x13129b sets the cache +0x5c to 1
  return trackPosition(track, search.index, t, 2, 3, -2); // HERMITE constants: c 2, a0 3, a4 -2
}

/** The chain [0x1a1460] in its walk order (reverse file order, records with +0x2c == 0), positioned at `time`. */
export function sceneLights(records, time) {
  const out = [];
  for (let k = records.length - 1; k >= 0; k--) {
    const r = records[k];
    if (r.value !== 0) continue;
    out.push({ ...r, pos: lightPosition(r, time) });
  }
  return out;
}
