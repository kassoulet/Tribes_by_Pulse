// tribesfi -- when eyepeop (0x118a30) draws, and what the music switches in it.
//
// The scene is drawn once per refresh of the 70 Hz screen, showing the latest tick, like part 2 (part2clock.js).  Its camera is a pure
// function of the tick.  The times below are events of a 50 MIPS emulator run of the original (re/eyeref.py), in seconds of demo
// time; only the pictures between them are more than that run had (it drew 13 a second).
import { sceneTime } from './driver.js';
import { TICK_HZ, refreshes } from './scenestate.js';

const FIRST_PICTURE = 201.54025454639006;         // Play is row 26:31, 201.410 s: the original acts on a row a little late
const TICK_ZERO = 201.53436;                      // where tick 0 lies for that run's 567 camera times (median; they spread over 16 ms)
const INIT_HANDY0 = 227.367, SHOW_HANDY1 = 244.808;
const RATE = 32;                                  // SetCam's rate

/** The hand: the times the music's sync handlers ran (0x118de8 on, 0x118e20 off), 0.105-0.198 s after their rows, by no constant delay. */
const HAND_ON = [
  201.669, 202.790, 203.933, 205.011, 206.140, 207.261, 208.318, 209.432, 210.547, 211.589, 212.625, 213.668, 214.639, 215.610, 216.525, 217.453,
  218.389, 219.182, 220.032, 220.874, 221.667, 222.453, 223.174, 223.895, 224.617, 225.338, 225.988, 226.710, 227.367, 228.009, 228.624, 229.231,
  229.838, 230.459, 230.966, 231.545, 232.109, 232.666, 233.230, 233.695, 234.266, 234.766, 235.266, 235.766, 236.259, 236.759];
const HAND_OFF = [
  201.976, 203.097, 204.176, 205.311, 206.383, 207.504, 208.625, 209.740, 210.789, 211.832, 212.875, 213.911, 214.882, 215.853, 216.768, 217.696,
  218.567, 219.424, 220.274, 221.060, 221.846, 222.638, 223.360, 224.081, 224.803, 225.524, 226.174, 226.831, 227.488, 228.102, 228.816, 229.424,
  229.938, 230.559, 231.159, 231.723, 232.288, 232.759, 233.316, 233.880, 234.359, 234.866, 235.359, 235.859, 236.352, 236.852];

/**
 * The trail (0x118d17) mixes every picture half and half with the one before it, enlarged.  That run drew one in 76 ms; at one in 14 ms the
 * trail would fade and grow five times as fast.  Our choice: only every fifth refresh (71 ms) goes into the trail; the pictures between are mixed with
 * the last of these.
 */
export const TRAIL_LAG = 5;

/** The scene's frames, then handy1.jpg:  { vt, rec, time, rate, mode: 'eyepeop', lt, handy, hand }. */
export function eyepeopFrames() {
  const passed = (times, t) => times.filter((x) => x <= t).length;
  const frames = refreshes(FIRST_PICTURE, SHOW_HANDY1).map((vt) => {
    const tick = Math.max(0, Math.floor((vt - TICK_ZERO) * TICK_HZ));
    return { vt, rec: 0, time: sceneTime(tick, RATE), rate: RATE, mode: 'eyepeop', lt: tick, handy: vt >= INIT_HANDY0,
             hand: passed(HAND_ON, vt) > passed(HAND_OFF, vt) ? 1 : 0, model: 'fast' };
  });
  return [...frames, { vt: SHOW_HANDY1, mode: 'handy1' }];
}
