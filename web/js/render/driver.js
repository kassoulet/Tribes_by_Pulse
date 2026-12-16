// tribesfi -- 0x119338, the frame driver: the routine that advances the demo's own clock, runs the frame's phases and
// then calls the walk 0x132608.  It is where the walk's "no call site" ends: 0x1194c0 loads [0x1a13e8] (the frame
// context) into eax, zeroes edx and calls 0x132608 (0x1194c7), so the walk runs once per driver frame with the flag off
// (0x132626 skips 0x114b18 when edx is 0).  0x1195a0 is the same driver with 0x190c2d as the tick scale instead of
// 0x190c11, i.e. the other mode of the title/scene setup.
//
// The phases, in the order 0x119338 runs them (all of them still replayed by frame.js, with their addresses here so the
// port can grow into them):
//
//   0x119360   the clock: t = [0x19437c] * ([0x1a1288] * 0.01), stored float32 at [0x1a122c] (0x1193a0), and the frame
//              is *not* rendered when t >= [0x1a1484] - 0.5 (0x119396 `jae` -> the tail at 0x119597)
//   0x1193ac   0x115496: the picture/credit setup for the scene, its result at 0x1c2ba8 and [ctx+0x4]
//   0x1193f0   the 0xf4 records' chaining: every record whose +0x2c is 0 is pushed onto [0x1a1460] (0x119413), the list
//              the walk's light phase later walks
//   0x119434   per particle: 0x1167d8 with t * 0.5 (0x190c1d) - the particle update
//   0x11946c   per 0x358 record (stride 0x358): 0x130434 with t
//   0x11949d   per object (stride 0xf4): 0x13110c with t - the object's animation/transform phase
//   0x1194c7   the walk 0x132608
//   0x11952c   the fade: level = trunc(([0x194380] - [0x1c2bc0]) * 2.0), mirrored as 0x1fe - level above 0xff and
//              clamped at 0, then 0x132e82(buffer, 0xfa00, level) (0x119588); [0x1c2bc0] is the tick the fade started
//              (0x119502..0x119521)
//   0x119592   0x1154d7([0x1a128c]) - the scene's own update (it decides the next scene)
//
// What this module ports is the arithmetic the driver owns (the clock and the pending test, and the fade's level) plus
// the two animation phases that no longer need the capture: `animationPhases` runs 0x11946c (every 0x358 record through
// 0x130434, meshanim.js) and 0x11949d (every 0xf4 object's 0x13110c, whose class half is modelmat.js `modelBlock`).
// Both passes reach the object phase 0x13083c through the class table now: each 0x358 record's class branch
// (0x130785..0x1307bd) calls `[slot+0x49]`, and so does 0x13110c's (0x13115d..0x13116f) - classslot.js dispatches on
// that function pointer, so a slot holding 0x13083c runs the object phase and one holding 0x130434 runs the mesh
// animation, exactly as the original's pointer does.  The 0x1c0 objects' own pose is the scene load's work
// (scenebuild.js `buildScene`, the loaders' 0x130018), not a driver pass.  The credit setup 0x115496 and the walk
// 0x132608 are still replayed by frame.js; the particle update 0x1167d8 (with its emitter 0x116674) is ported in
// particles.js but is not wired into a live driver yet.

import { frameMeshes } from './meshanim.js';
import { modelBlock } from './modelmat.js';

/**
 * 0x11946c..0x1194be: the two per-record passes before the walk, in the driver's order.
 * `frame` is { meshes, objects, time, consts }; each object is modelmat.js's `modelBlock` shape (position, cls, mx,
 * clsSlot).  The mesh pass always runs (the stamp test inside 0x130434 decides) and its class branch may enter 0x13083c
 * through a slot whose fn is 0x13083c; the object pass returns null for the class -1 objects the demo actually has, so
 * `classes` counts only the objects that entered the class block.
 */
export function animationPhases(frame) {
  const meshes = frameMeshes(frame.meshes, frame.time, frame.consts);              // 0x11946c
  let classes = 0;
  for (const o of frame.objects) {                                                  // 0x11949d -> 0x13110c
    if (frame.consts) o.consts = frame.consts;
    if (modelBlock(o, frame.time)) classes++;
  }
  return { meshes, classes };
}

/** The tick scale ([0x190c11] in this driver, [0x190c2d] in the 0x1195a0 twin): the float32 0.01, not the double. */
export const TICK_SCALE = Math.fround(0.01);

/** 0x190c15: the -0.5 the pending test subtracts from the scene's limit [0x1a1484]. */
export const PENDING_BIAS = -0.5;

/** 0x190c25: the fade's rate, levels (palette steps) per tick. */
export const FADE_RATE = 2.0;

/**
 * 0x119360..0x11938d: `t = [0x19437c] * ([0x1a1288] * scale)`, computed in extended precision and **stored narrowed to
 * float32** at [0x1a122c] (0x11938d `fst DWORD` then 0x1193a0).  `rate` is [0x1a1288], `tick` the driver's own counter
 * [0x19437c] (a 32-bit int, loaded with `fild`).
 */
export function sceneTime(tick, rate, scale = TICK_SCALE) {
  return Math.fround((tick | 0) * (rate * scale));
}

/** 0x11937f..0x119396: the frame is skipped when `t` is at or past the scene's limit less the 0.5 bias. */
export function framePending(time, limit) {
  return time < limit + PENDING_BIAS;
}

/**
 * 0x11952c..0x119552: the palette fade level before the clamps.  `now` is [0x194380] (an integer counter), `start` the
 * float32 [0x1c2bc0] the fade was started at; the difference is scaled by 2.0 and **truncated** (0x119549 is the x87
 * truncation helper, not the default rounding), so the ramp is a staircase of one level per half-tick.
 *
 * After the store the listing mirrors a level above 0xff (`0x1fe - level`) and clamps at 0 (0x11955c..0x119576).  That
 * tail is also ported, as `creditLevel` in creditFade.js, which takes `r` and `t0` and matches the original's 0x119588
 * argument on 263/263 emulator calls; the earlier note that the original handed 0x132e82 a level the listing's mirror
 * would not produce came from a read of the wrong counter, not from a different law.  `fadeLevelRaw` stays because
 * `test-driver.mjs` compares it with re/drivref.py's raw store.
 */
export function fadeLevelRaw(now, start, rate = FADE_RATE) {
  return Math.trunc((now - start) * rate);
}
