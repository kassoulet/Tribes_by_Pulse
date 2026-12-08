// The fade level the colour pass uses to dim (or brighten) everything it paints, as the credit sequence ramps it
// between pictures.
//
// 0x11952c..0x119588, one call per frame:
//   fild   DWORD [0x194380]      the demo's own frame counter `r` (a 32-bit int, reset per credit step)
//   fsub   DWORD [0x1c2bc0]      minus `t0`, the counter value this step started at
//   fmul   QWORD [0x190c25]      times 2.0
//   call   0x11338e              frndint with the control word forced to truncate
//   fistp  DWORD [0x19437c]      -> the level, as an int
//   then the two-sided clamp: a level above 255 is folded back with 510 - level, and anything still below 0 is 0.
//
// So the level is a triangle wave with a period of 510 counter ticks (255 up, 255 down) and a slope of 2.0 per tick.
// Measured over 263 calls spanning four credit steps at 25 fps (re/creditref.py): 263/263 exact.
//
// `r` is the demo's counter, not the flip count: it advances by 6 or 7 between frames (the flip clock and the counter
// drift apart), which is where the 12/12/14 steps in the ramp come from.

export const LEVEL_PER_TICK = 2;      // the f64 at 0x190c25, exactly 2.0
export const LEVEL_PEAK = 255;        // the mirror is at 255; the wave's period is 2 * 255 = 510 ticks

/// The fade level at counter value `r` for a step that started at counter value `t0` (the f32 at 0x1c2bc0).
export function creditLevel(r, t0) {
  let level = Math.trunc((r - t0) * LEVEL_PER_TICK);   // frndint, truncating
  if (level > LEVEL_PEAK) level = 2 * LEVEL_PEAK - level;
  if (level < 0) level = 0;
  return level;
}
