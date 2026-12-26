// tribesfi -- what the demo is doing at a given time: the script's own scene state, camera record, camera time and
// credit step, from SCRIPT.UNR + BEGIN.XM alone.
//
// The demo's frame loop (0x119338, and Play's twin 0x1187dc) is driven by the script: `Init scene1.exp` sets the
// current entry's loop to the scene's frame driver (0x111798), `SetCam` (0x111ef0) appends an entry whose start
// function 0x1100c8 selects the camera record and resets the scene's tick counter, `showcredit` (0x1126bc) increments
// the credit counter [0x194308], and the dispatcher (0x111368) moves to the next entry when the XM position passes its
// (order, row).  `data/script.js` has the parse and the entry state, `data/xmtiming.js` the row clock.
//
// The scene clock (driver.js `sceneTime`): `time = tick * rate * float32(0.01)`, where `tick` is [0x19437c] and `rate`
// is [0x1a1288] (SetCam's third number, Play's number).
//
// The tick counter.  [0x19437c] (with [0x194380], the counter the fade reads) is incremented by a PIT-ISR callback
// (0x1133b0) registered with period 0x2e9b = 11931 (0x11347c..0x113486) on the 1.193182 MHz PIT, so it advances
// 1193182 / 11931 = 100.00687 times a second - not 100.  And it is reset twice:
//   * `Init`'s start (0x117990) zeroes it, and the first call of the scene driver (0x119350 / 0x1187f4, guarded by
//     [0x1959a8] == 0, which 0x117aae cleared) zeroes it again *when the scene is ready to draw* - the scene load
//     happens inside Init's start, so the scene's clock starts at its first frame, not at the script row;
//   * `SetCam`'s start (0x1100c8) sets it to trunc(start * [0x190004] / rate), i.e. the camera's starting time.
// So the camera's time at a frame is `sceneTime(tick, rate)` with `tick = setCamTick + ticks elapsed at 100.00687 Hz
// since the scene's first frame (or since the SetCam entry was entered)`.
//
// What the port cannot derive from the script: where that first frame falls on the music's timeline.  The emulator
// spends ~2.34 s of virtual time loading scene 1 before the first frame (at 50 MIPS: `re/clocksref.py`), and the
// script's SetCam entry is entered after the load returns; a faster or slower machine puts the scene's t=0 at a
// different music position.  So the rule is expressed in *scene frames since the first frame* (a tick count), and the
// caller supplies the tick; the script supplies the camera record, rate, start time and credit step for a demo time.

import { statesOf, tableOf, entryAt } from '../data/script.js';
import { MUSIC_START } from '../data/xmtiming.js';
import { sceneTime } from './driver.js';

/** 0x11347c: the PIT timer period the tick callback 0x1133b0 is registered with (0x2e9b). */
export const TICK_PERIOD = 0x2e9b;

/** The PIT's input clock, Hz (the 1193182 the timer's own rate rule divides). */
export const PIT_HZ = 1193182;

/** The tick counter's rate: one increment per TIMER_PERIOD PIT counts. */
export const TICK_HZ = PIT_HZ / TICK_PERIOD;      // 100.00687...

/** The refresh rate of the screen the demo runs on: 320x200 in VBE mode 0x410e, a 400-line VGA timing. */
export const REFRESH_HZ = 25.175e6 / (800 * 449); // 70.086...

/** The refreshes from time `from` up to `to` (seconds of demo time; refresh n is at n / REFRESH_HZ). */
export function refreshes(from, to) {
  const out = [];
  for (let n = Math.ceil(from * REFRESH_HZ); n / REFRESH_HZ < to; n++) if (n / REFRESH_HZ >= from) out.push(n / REFRESH_HZ);
  return out;
}

/** [0x190004]: the number of ticks in a second of SetCam's `start` time (measured by re/clocksref.py). */
export const TICKS_PER_TIME = 100;

/**
 * 0x110117..0x110135: the tick counter after a `SetCam <record> <start> <rate>` entry begins:
 * `trunc(start * [0x190004] / rate)` (x87 `fld start / fmul [0x190004] / fdiv rate / frndint trunc / fistp`).
 * `rate` zero would divide by zero in the original too; the script never has one.
 */
export function setCamTick(start, rate, ticksPerTime = TICKS_PER_TIME) {
  return Math.trunc((Math.fround(start) * Math.fround(ticksPerTime)) / Math.fround(rate));
}

/**
 * The script's scene state at demo time `vt` (the demo's virtual clock, the same one MUSIC_START is measured on):
 * `{ entry, scene, camera, cameraStart, cameraRate, play, credit, creditStep }`.  `creditStep` is the colour pass's
 * picture index ([0x194308] - 1): -1 when no `showcredit` has been passed yet (the pass does not run).
 * `state` is the parsed script state list from `statesOf(entries)`, `table` the sorted entries and `clock` the row
 * clock; `vt` is measured from the demo's start, so the module position is `clock.positionAt(vt - MUSIC_START)`.
 */
export function scriptStateAt(states, table, clock, vt, musicStart = MUSIC_START) {
  const pos = clock.positionAt(vt - musicStart);
  const i = entryAt(table, pos.order, pos.row);
  const s = states[i];
  return {
    entry: s.entry, scene: s.scene, camera: s.camera, cameraStart: s.cameraStart, cameraRate: s.cameraRate,
    play: s.play, rate: s.rate, credit: s.credit, creditStep: s.credit - 1,
  };
}

/** Convenience: parse-once form of `scriptStateAt` (`entries` is parseScript's output). */
export function stateAt(entries, clock, vt, musicStart = MUSIC_START) {
  return scriptStateAt(statesOf(entries), tableOf(entries), clock, vt, musicStart);
}

/**
 * The scene time at a frame: `sceneTime(tick, rate)` (driver.js) with the scene's rate, where
 * `tick = setCamTick(state.cameraStart, state.cameraRate) + ticksSinceStart` and `ticksSinceStart` is the number of
 * 100.00687 Hz ticks since the last reset (the scene's first frame, or the SetCam entry).  Returns the float32 the
 * driver stores at 0x1a122c.
 */
export function cameraTime(state, ticksSinceStart, ticksPerTime = TICKS_PER_TIME) {
  const rate = state.rate ?? state.cameraRate ?? state.play ?? 0;
  const tick = setCamTick(state.cameraStart ?? 0, rate, ticksPerTime) + (ticksSinceStart | 0);
  return sceneTime(tick, rate);
}

/** How many ticks have elapsed at demo time `vt` since `firstFrameVt`: `floor((vt - first) * TICK_HZ)`. */
export function ticksSince(vt, firstFrameVt) {
  return Math.max(0, Math.floor((vt - firstFrameVt) * TICK_HZ));
}
