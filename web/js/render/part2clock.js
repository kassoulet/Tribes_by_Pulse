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
// The model is part 1's (loadmodel.js): loading takes no time and the machine is faster than its screen.  Here a frame is one refresh of the
// 70 Hz screen, showing the latest tick, and not one tick: some of these scenes draw over the picture before, so it matters which pictures there were.
//
// The particle trails of scene7 and girl move in steps of TRAIL_STEP ticks (our choice): the number of particles born per step is rounded (0x116ab1),
// so shorter steps would thin the trails out (by a fifth at one tick), and the original's own number depends on the machine.  Between two
// steps a picture shows the particles moved on by the odd tick (trails.js betweenSteps), so their motion is as fine as the rest.
import { sceneTime } from './driver.js';
import { TICK_HZ, setCamTick, refreshes } from './scenestate.js';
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
 * The part's frames in order, the steps its scenes advance in, and its length (the TheEnd line).  `start` is the demo time ALEX.XM starts at.
 *   3D      { vt, t, mode, file, n, line, rec, rate, time, step, between, ethnoTicks? }   n counts the scene's frames, line = script entry
 *   end     { vt, t, mode: 'endscreen', line, screen, tick }
 *   steps   Map(file -> [{ mode, file, line, rec, rate, time }]): the trail scenes' two-tick steps, the frames themselves for the others.
 *           frame.step is the last step at or before the frame, `between` says that the frame is a tick past it
 */
export function part2Frames(entries, clock, endScreenOf, start = 0) {
  const at = entryTimes(entries, clock), states = statesOf(entries);
  const frames = [], steps = new Map();
  const end = at[entries.findIndex((e) => e.cmd === 'theend')];
  /** The last line entered by time `t`, from line `i` on. */
  const lineAt = (t, i) => { while (i + 1 < at.length && at[i + 1] <= t) i++; return i; };

  for (let i = 0; i < entries.length; i++) {
    if (entries[i].cmd === 'init') {
      const file = entries[i].args[0].toUpperCase(), mode = file.slice(0, -4).toLowerCase();
      const after = (...cmds) => entries.findIndex((e, k) => k > i && cmds.includes(e.cmd));
      const play = after('play'), stop = after('deinit', 'loadendscreens');
      // the shots: the scene's first, at tick 0, then one per later SetCam, on its row
      let camera = 0;
      for (let k = i; k <= play; k++) if (entries[k].cmd === 'setcam') camera = states[k].camera;
      const shots = [{ from: at[play], line: play, rec: camera, rate: states[play].rate, base: 0 }];
      for (let k = play + 1; k < stop; k++) if (entries[k].cmd === 'setcam')
        shots.push({ from: at[k], line: k, rec: states[k].camera, rate: states[k].rate, base: setCamTick(states[k].cameraStart, states[k].rate) });
      const list = [];
      steps.set(file, list);
      const drawn = refreshes(start + at[play], start + at[stop]);
      let n = 0, d = 0, ethnoTick = null;
      shots.forEach((shot, s) => {
        const until = shots[s + 1]?.from ?? at[stop];
        const { rec, rate } = shot, stepsFrom = list.length;
        const cut = { mode, file, rec, rate };
        if (TRAIL_SCENES.has(file)) for (let k = 0; ; k += TRAIL_STEP) {
          const t = shot.from + k / TICK_HZ;
          if (t >= until) break;
          list.push({ ...cut, line: lineAt(t, shot.line), time: sceneTime(shot.base + k, rate) });
        }
        for (; d < drawn.length && drawn[d] - start < until; d++) {
          const vt = drawn[d], t = vt - start, k = Math.floor((t - shot.from) * TICK_HZ + 1e-6), line = lineAt(t, shot.line), tick = shot.base + k;
          const frame = { vt, t, ...cut, n: n++, line, time: sceneTime(tick, rate) };
          if (entries.slice(i, line + 1).some((e) => e.cmd === 'crossethno')) frame.ethnoTicks = tick - (ethnoTick ??= tick);
          if (TRAIL_SCENES.has(file)) {
            frame.step = Math.min(list.length - 1, stepsFrom + Math.floor(k / TRAIL_STEP));
            frame.between = list[frame.step].time !== frame.time;
          } else {
            frame.step = list.length;
            list.push(frame);
          }
          frames.push(frame);
        }
      });
    } else if (entries[i].cmd === 'playfade') {
      const screen = endScreenOf(i), stop = at[i + 1];
      for (let tick = 0; ; tick++) {
        const t = at[i] + tick / TICK_HZ;
        if (t >= stop || endFadeLevel(tick, screen.rate) === null) break;       // past the fade the page stays as it is
        frames.push({ vt: start + t, t, mode: 'endscreen', line: i, screen, tick });
      }
    }
  }
  return { frames, steps, end };
}
