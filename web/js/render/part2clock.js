// tribesfi -- when each frame of the second part is drawn: SCRIPT2.UNR's lines on ALEX.XM's rows, nothing measured.
//
// Times are seconds after ALEX.XM starts.  What the listing does, and what an emulator run confirms (re/part2ref.py's camera
// calls, re/NOTES.md Session 105):
//   * only a Play line installs a driver, so between Init (or DeInit) and the next Play nothing is drawn and the screen keeps
//     its last picture;
//   * a driver's first frame zeroes the tick counter [0x19437c] (0x1187f4), after the scene's first SetCam has set it: every
//     scene starts at time 0, whatever start time that SetCam names (scene8's 55 has no effect);
//   * a later SetCam sets the counter to trunc(start * 100 / rate), 0x1100c8; the counter runs at 100.00687 Hz;
//   * Init points the camera at record 0 and pops its rate from the queue of all Play values.  `10 0 Play 25.0` puts one more
//     value into it than there are Inits before girl.exp, so girl.exp, which has no SetCam, runs at scene8's 70, not its own 40;
//   * CrossEthno and PlayFade count ticks from their own first frame (0x118fd5, 0x111272).
//
// The model is part 1's (loadmodel.js): loading takes no time, one frame per tick.  The two scenes with particle trails get
// one frame per TRAIL_STEP ticks: the number of particles born per frame is rounded (0x116ab1), so at 100 frames a second
// that rounding would thin the trails out by a fifth.
import { sceneTime } from './driver.js';
import { TICK_HZ, setCamTick } from './scenestate.js';
import { statesOf } from '../data/script.js';
import { endFadeLevel } from './part2.js';

export const TRAIL_STEP = 2;
const TRAIL_SCENES = new Set(['SCENE7.EXP', 'GIRL.EXP']);

/** The time each script line is entered: the first row played at or after the one it names. */
export function entryTimes(entries, clock) {
  return entries.map((e) => {
    const row = clock.rows.find((r) => r.order > e.order || (r.order === e.order && r.row >= e.row));
    return row ? row.t : Infinity;
  });
}

/**
 * The part's frames in order, and its length (the TheEnd line):
 *   3D      { t, mode, file, n, line, rec, rate, time, ethnoTicks? }   n counts the scene's frames, line = script entry
 *   end     { t, mode: 'endscreen', line, screen, tick }
 */
export function part2Frames(entries, clock, endScreenOf) {
  const at = entryTimes(entries, clock), states = statesOf(entries);
  const frames = [];
  const end = at[entries.findIndex((e) => e.cmd === 'theend')];
  /** The last line entered by time `t`, from line `i` on. */
  const lineAt = (t, i) => { while (i + 1 < at.length && at[i + 1] <= t) i++; return i; };

  for (let i = 0; i < entries.length; i++) {
    if (entries[i].cmd === 'init') {
      const file = entries[i].args[0].toUpperCase(), mode = file.slice(0, -4).toLowerCase();
      const play = entries.findIndex((e, k) => k > i && e.cmd === 'play');
      const stop = entries.findIndex((e, k) => k > i && (e.cmd === 'deinit' || e.cmd === 'loadendscreens'));
      const step = TRAIL_SCENES.has(file) ? TRAIL_STEP : 1;
      let camera = 0, shotFrom = at[play], baseTick = 0, line = play, ethnoTick = null, n = 0;
      for (let k = i; k <= play; k++) if (entries[k].cmd === 'setcam') camera = states[k].camera;
      let rate = states[play].rate;
      for (let k = 0; ; k += step) {
        const t = shotFrom + k / TICK_HZ;
        const next = lineAt(t, line);
        if (at[stop] <= t) break;
        const cut = entries.findIndex((e, j) => j > line && j <= next && e.cmd === 'setcam');
        if (cut >= 0) {                                      // the next shot starts on its own row
          camera = states[cut].camera; rate = states[cut].rate;
          shotFrom = at[cut]; baseTick = setCamTick(states[cut].cameraStart, rate);
          line = cut; k = -step;
          continue;
        }
        line = next;
        const tick = baseTick + k;
        const frame = { t, mode, file, n: n++, line, rec: camera, rate, time: sceneTime(tick, rate) };
        if (entries.slice(i, line + 1).some((e) => e.cmd === 'crossethno')) frame.ethnoTicks = tick - (ethnoTick ??= tick);
        frames.push(frame);
      }
    } else if (entries[i].cmd === 'playfade') {
      const screen = endScreenOf(i), stop = at[i + 1];
      for (let tick = 0; ; tick++) {
        const t = at[i] + tick / TICK_HZ;
        if (t >= stop || endFadeLevel(tick, screen.rate) === null) break;       // past the fade the page stays as it is
        frames.push({ t, mode: 'endscreen', line: i, screen, tick });
      }
    }
  }
  return { frames, end };
}
