// The fade level the colour pass uses to dim (or brighten) everything it paints, as the credit sequence ramps it
// between pictures.
//
// 0x11952c..0x119588, one call per frame:
//   mov    eax, [0x194380]       the demo's own counter `r` (a 32-bit int, incremented with the scene tick's
//                                11931-count PIT timer at 100.00687 Hz; it is never reset)
//   fild   QWORD [esp]           (r as int64), fsub DWORD [0x1c2bc0]: minus `t0`, stored by 0x119521 as float32
//   fmul   QWORD [0x190c25]      times 2.0
//   call   0x11338e              frndint with the control word forced to truncate
//   fistp  DWORD [esp+0x8]       -> the level, as an int
//   then the two-sided clamp: a level above 255 is folded back with 510 - level, and anything still below 0 is 0.
//
// `t0` is `r` at the first driver frame of a new credit step (0x1194ef..0x119521): the driver compares the step to
// [0x1959bc] and, when it changed, copies the picture pointer into 0x132e04 and stores `r` into 0x1c2bc0.  Measured
// in re/clocksref.py: step 1 starts at r 386 (t0 becomes 389 by the next frame), step 2 at r 762 (t0 765).
//
// So the level is a triangle wave with a period of 510 counter ticks (255 up, 255 down) and a slope of 2.0 per tick.
// Measured over 263 calls spanning four credit steps at 25 fps (re/creditref.py, r and t0 at each 0x119588 call):
// 263/263 exact, level 0 at the reference frame's call (r 717, t0 389) included.
//
// `r` is the demo's counter, not the flip count: it advances by 4 to 7 between frames (the flip clock and the counter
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
