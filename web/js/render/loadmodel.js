// tribesfi -- scene loads on a fast machine: when each scene's clock starts if loading takes no time.
//
// The measured frame table (assets/timeline/scene1-frames.json) comes from one Unicorn run of the original at a
// virtual 50 MIPS.  There, each `Init <scene>.exp` line spends 1-3.5 s of virtual time loading the scene file inside
// Init's start function, the dispatcher is blocked meanwhile, and the screen keeps its last picture.  How long that
// takes is a property of the emulator's arbitrary CPU speed, not of the demo: nothing in the code waits for a time.
//
// What the code does (re/rc/code.dis):
//   * Init's start loads the scene and sets the camera pointer [0x1a13e8] to the scene's first camera record
//     (0x117b0e..0x117b1b: [0x1a13e8] = [0x1a144c], i.e. record 0), pops the next Play/Dof value into the rate
//     [0x1a1288] (0x117c7a) and zeroes the tick counter [0x19437c]; the scene driver's first frame zeroes it again
//     (0x119350 / 0x1187f4) - so the scene clock starts at the first frame after the load;
//   * SetCam's start 0x1100c8 points [0x1a13e8] at its record (0x1100fa), copies its rate into [0x1a1288] (0x110112)
//     and sets [0x19437c] = trunc(start * 100 / rate) (0x110117..0x110135) when the dispatcher enters its line;
//   * the tick counter advances at 100.00687 Hz from the PIT callback 0x1133b0, whatever the frame rate.
// On the emulator, a SetCam line that falls inside the load (scenes 1, 2, 4, 5, 6: the first SetCam is 1 or 33 rows
// after Init) is entered only once the load returns, and for scenes 2 and 6 the driver's first-frame reset then
// overwrote its tick, so those scenes ran from time 0 instead of the SetCam start (Session 103).
//
// The model here ("fast machine"): loading takes no time.  For each scene 1-6, from its Init line to the first reset
// that the emulator also took on time (the scene's second SetCam, or its DeInit), the frames are derived instead of
// measured:
//   * from the Init row: record 0, the rate Init popped, tick = ticks since the Init row;
//   * from the first SetCam row: its record and rate, tick = setCamTick(start, rate) + ticks since that row;
// one frame per tick (a fast machine draws faster than the 100 Hz tick, so every tick value gets a picture).  Scene 1's
// credit fade (0x132e82) is derived the same way: its step start t0 is the counter at the first frame of the step,
// i.e. at the `showcredit` row.  Each frame's pictures are the same function of (record, time, fade level) that the
// measured frames use; only *when* they are shown changes.  No capture backs these times: they are what the script
// and the code say when loads are instant.  Everything else (TitleParticles, scenes after their second SetCam,
// tatoomorph, eyepeop, the hand pictures) keeps the measured table.
//
// eyetun and eyepeop (Session 107).  An Init entry has no loop function (0x1117ef stores 0), so nothing is drawn before the scene's
// Play entry, one row later; that entry's loop is the scene's driver (0x1195a0 / 0x118a30, set at 0x111ab5 / 0x111a88), whose first
// frame zeroes the tick.  A driver draws nothing once its time reaches the scene file's length - 0.5: the last picture stays up.
//   * eyetun: Play at 26:0 (197.105 s), first emulator frame 197.541 s: the load overran the row.  Here it starts at the row,
//     one frame per tick, at the rate Init popped, until its end test.
//   * eyepeop: Play at 26:31 (201.410 s), first emulator frame 201.540 s.  0.130 s is what the emulator needs to act on
//     any row (0.13-0.28 s, Session 103), so little or nothing of it is the load.  Its measured frames stay: the trail is blended
//     once per drawn frame, so other frame times would make other pictures than the captured ones.  The still picture before
//     it is eyetun past its end, not a load.

import { MUSIC_START } from '../data/xmtiming.js';
import { TICK_HZ, setCamTick, scriptStateAt } from './scenestate.js';
import { sceneTime, framePending } from './driver.js';

/** The windows the model replaces: one per `Init sceneN.exp` (N = 1..6), from the script alone. */
export function loadWindows(table, clock, musicStart = MUSIC_START) {
  // when the dispatcher passes an entry: the first row at or after (order, row).  `3 65 Init scene2.exp` and `6 64 Init
  // scene4.exp` name rows past their pattern's end (64 rows), so they are entered at the next order's row 0, with the
  // SetCam of that row (script.js dispatch: `order > next.order` passes)
  const at = (e) => {
    const r = clock.rows.find((x) => x.order > e.order || (x.order === e.order && x.row >= e.row));
    return musicStart + (r ? r.t : Infinity);
  };
  const out = [];
  for (let i = 0; i < table.length; i++) {
    const e = table[i];
    const m = e.cmd === 'init' && /^scene([1-6])\.exp$/i.exec(e.args[0] || '');
    if (!m) continue;
    const n = Number(m[1]);
    let firstSet = null, end = null;
    for (let j = i + 1; j < table.length && !end; j++) {
      const x = table[j];
      if (x.cmd === 'deinit' || x.cmd === 'init') end = x;
      else if (x.cmd === 'setcam') { if (!firstSet) firstSet = x; else end = x; }
    }
    out.push({
      scene: n, mode: n === 1 ? 'fade' : `scene${n}`, init: e, initT: at(e),
      setcam: firstSet, setT: firstSet ? at(firstSet) : null, end, endT: end ? at(end) : Infinity,
    });
  }
  return out;
}

/** Frames of one window, derived from the script (see the header). */
function windowFrames(w, states, table, clock, musicStart) {
  const frames = [];
  const stAt = (t) => scriptStateAt(states, table, clock, t, musicStart);
  const initRate = stAt(w.initT).rate;
  const setEnd = w.setT ?? w.endT;
  // from the Init row to the first SetCam: record 0 (0x117b1b), Init's rate, ticks since the Init row
  for (let k = 0; ; k++) {
    const vt = w.initT + k / TICK_HZ;
    if (vt >= setEnd) break;
    frames.push({ vt, rec: 0, time: sceneTime(k, initRate), mode: w.mode, model: 'fast', r: 0, t0: 0, tick: k });
  }
  if (!w.setcam) return frames;
  const rec = parseInt(w.setcam.args[0], 10), start = parseFloat(w.setcam.args[1]), rate = parseFloat(w.setcam.args[2]);
  const base = setCamTick(start, rate);
  // the credit fade: [0x194380] counts the same ticks and is never reset; t0 is its value at the step's first frame
  let credit = null, t0 = 0;
  for (let k = 0; ; k++) {
    const vt = w.setT + k / TICK_HZ;
    if (vt >= w.endT) break;
    const f = { vt, rec, time: sceneTime(base + k, rate), mode: w.mode, model: 'fast', tick: k };
    if (w.mode === 'fade') {
      const st = stAt(vt);
      const r = Math.floor((vt - w.initT) * TICK_HZ + 1e-9);
      if (st.credit !== credit) { credit = st.credit; t0 = r; }
      f.r = r; f.t0 = t0;
    }
    frames.push(f);
  }
  return frames;
}

/** eyetun's frames if its load ends before its Play row.  `length` is the scene file's header float ([0x1a1484]); `lt`, the tick the
 *  cross-fade reads after the walk, is the camera's tick on a machine that draws within a tick. */
export function eyetunFrames({ states, table, clock }, length, musicStart = MUSIC_START) {
  const init = table.findIndex((e) => e.cmd === 'init' && /^eyetun\.exp$/i.test(e.args[0] || ''));
  const play = table.slice(init).find((e) => e.cmd === 'play');
  const start = musicStart + clock.rows.find((r) => r.order > play.order || (r.order === play.order && r.row >= play.row)).t;
  const { rate } = scriptStateAt(states, table, clock, start + 1e-6, musicStart);
  const frames = [];
  for (let tick = 0; framePending(sceneTime(tick, rate), length); tick++)
    frames.push({ vt: start + tick / TICK_HZ, rec: 0, time: sceneTime(tick, rate), rate, mode: 'eyetun', lt: tick, model: 'fast' });
  return frames;
}

/**
 * The frame table with the load windows replaced by the fast-machine model.  `frames` is the measured table (sorted by
 * vt), `timeline` = { states, table, clock }.  Measured frames inside a window are dropped, and so are the measured
 * frames just after it that still belong to the window's camera (they carry the probe's own `rec`, which differs from
 * the script's: the emulator entered the next SetCam a frame late).  `eyetunLength`: EYETUN.EXP's length (its frames
 * are replaced too when it is given).  Returns { frames, windows }.
 */
export function fastLoadFrames(frames, timeline, { musicStart = MUSIC_START, eyetunLength = null } = {}) {
  const { states, table, clock } = timeline;
  const windows = loadWindows(table, clock, musicStart);
  const drop = new Set();
  const added = [];
  for (const w of windows) {
    const derived = windowFrames(w, states, table, clock, musicStart);
    w.frames = derived.length;
    w.measured = frames.filter((f) => f.vt >= w.initT && f.vt < w.endT);
    w.measuredFirst = w.measured.find((f) => f.mode === w.mode) || null;
    for (const f of w.measured) drop.add(f);
    // the window camera's late frames after the next SetCam row
    for (const f of frames) {
      if (f.vt < w.endT) continue;
      if (f.mode !== w.mode || f.rec === undefined) break;
      const st = scriptStateAt(states, table, clock, f.vt, musicStart);
      if (f.rec !== st.camera) drop.add(f); else break;
    }
    added.push(...derived);
  }
  if (eyetunLength !== null) {
    for (const f of frames) if (f.mode === 'eyetun') drop.add(f);
    added.push(...eyetunFrames(timeline, eyetunLength, musicStart));
  }
  const out = frames.filter((f) => !drop.has(f)).concat(added).sort((a, b) => a.vt - b.vt);
  return { frames: out, windows, dropped: drop.size, added: added.length };
}
