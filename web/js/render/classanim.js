// tribesfi -- the two key searches the class animation uses:
//
//   0x1300f8  the class's own key search over its 16-float records (time at +0, two quaternions at +4..+0x10 and
//             +0x44..+0x50), called by 0x130434 once per object.  It is the same bracket search as anim.js `keySearch`
//             (0x12f90c) but with a 0x40-byte stride, a different cache and a different wrap test.
//   0x12fa88  a second key search over a 9-float record array (time at +0 as an *integer*, a "record tag" dword at +4),
//             returning the fraction into its bracket and 0 when the bracket's tags match.
//
// Both work on a plain object standing in for the class's data block, because the block's fields are the state that
// has to survive between frames:
//
//   +0x204 count     +0x214 keys      +0x248 index     +0x29 flags (bit 4 = wrap, bit 8 = wrap)
//   +0x250 span      +0x254 t1        +0x258 t0        +0x25c fraction
//   +0x220 quatA     +0x230 quatB   (the two cached key quaternions, recached when the index moves)
//   +0x20c count     +0x21c records   +0x240 index                       (the 9-float track)
//
// The arithmetic: every load and every store is float32, the intermediates are x87 64-bit.  The division is the only
// place that rounds, so one Math.fround on the result is exact.
//
// 0x1300f8 (measured, re/classref.py + web/tools/test-classseek.mjs): the search, the span/t0/t1 cache and the fraction
// agree with the original on every captured call, including the recache of the two quaternions.
//
// 0x12fa88: two places in the original do not do what the code around them implies, and neither is reached by any
// captured call (every class block in the demo has a 0-count track, so the routine returns 0 at its first test):
//   - the forward loop's second compare (`fild [ecx+esi]`, 0x12fb1f) reads rec + 9i + 9 + records, i.e. it adds the
//     base pointer a second time and reads an address twice as far out as intended, instead of rec[i+1].time;
//   - the fraction's divisor (0x12fb70..0x12fb77) is the integer difference of the two times' IEEE bit patterns, not
//     of the two times.
// The port below does the evident intent (rec[i+1].time < t, and t1 - t0 from the truncated times) and is UNMEASURED on
// both: no capture in the demo enters either path.  Say so rather than claim the routine is exact.

const F32 = new Float32Array(1);
const U32 = new Uint32Array(F32.buffer);

/** the raw bits of a float32, for the tag compare (`cmp` on the stored dwords) */
export function f32bits(v) {
  F32[0] = v;
  return U32[0];
}

/**
 * 0x1300f8: bracket `time` in the class's key array and cache the pair.  `cls` is the block stand-in described above
 * (`keys` is an array of Float32Array(16), at least `count + 1` long: the wrap test uses keys[count]).  Returns the
 * fraction that lands in +0x25c; the index, span, t0, t1 and the two quaternions are written back to `cls`.
 */
export function classSeek(cls, time) {
  let t = Math.fround(time);

  // 0x130101..0x130132: with flag bit 4 the time is first wrapped modulo the *one-past-the-end* key's time (x87 fprem).
  if (cls.flag4) t = Math.fround(t % cls.keys[cls.count][0]);

  const k = cls.keys;
  let i = cls.index;

  // 0x130132..0x13014d: back while key[i].time > t (fcomp + jbe).
  while (k[i][0] > t) i--;
  // 0x13014f..0x13016b: forward while key[i+1].time < t (fcomp + jae).
  while (k[i + 1][0] < t) i++;

  if (i !== cls.index) {
    // 0x130179 / 0x13019b: 0x134ce4 is a plain 4-float copy; the two calls cache key[i]'s quaternions at +0x220/+0x230.
    cls.index = i;
    cls.quatA.set(k[i].subarray(1, 5));        // key +0x04..+0x10
    cls.quatB.set(k[i].subarray(0x11, 0x15));  // key +0x44..+0x50 (the next record's first quaternion)
    // 0x1301e3..0x13020c: the cached times are the *truncated* key times (0x11338e), the span their difference.
    cls.t1 = Math.trunc(k[i + 1][0]);
    cls.t0 = Math.trunc(k[i][0]);
    cls.span = cls.t1 - cls.t0;
  }

  // 0x130220..0x130230: (t - t0) / span, stored to +0x25c.
  cls.frac = Math.fround((t - cls.t0) / cls.span);
  return cls.frac;
}

/**
 * 0x12fa88: find the bracket of a 9-float record array and return the fraction, or 0.  Writes the new index to
 * `track.index` (+0x240) only when the two bracketing records' tag dwords (+0x04) differ.  Unmeasured past the
 * count-0 return: see the header.
 */
export function trackSearch(track, time) {
  const { recs, count } = track;
  if (count === 0) return 0;                     // 0x12fa98..0x12faa6

  let t = Math.fround(time);
  // 0x12faab..0x12fad4: wrap modulo the *second-to-last* record's time (count - 2), loaded with fild.
  if (track.flag8) t = Math.fround(t % Math.trunc(recs[count - 2][0]));

  let i = track.index;
  while (recs[i][0] > t) i--;                    // 0x12fad7..0x12fafb
  while (recs[i + 1][0] < t) i++;                // 0x12fb0c..0x12fb31 (port of the intent; the original adds recs twice)

  // 0x12fb33..0x12fb60: stop when the bracket is a single record (equal tags), without storing the index.
  if (f32bits(recs[i][1]) === f32bits(recs[i + 1][1])) return 0;

  track.index = i;                               // 0x12fb62
  const t0 = Math.trunc(recs[i][0]);
  const dt = Math.trunc(recs[i + 1][0]) - t0;    // 0x12fb70..0x12fb87 (port of the intent: the original subtracts bits)
  return Math.fround((t - t0) / dt);
}
