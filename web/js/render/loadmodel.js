// tribesfi -- scene loads on a fast machine: when each scene's clock starts if loading takes no time.
//
// The measured frame table (assets/timeline/scene1-frames.json) comes from one Unicorn run of the original at a
// virtual 50 MIPS.  There, each `Init <scene>.exp` line spends 1-3.5 s of virtual time loading the scene file inside
// Init's start function, the dispatcher is blocked meanwhile, and the screen keeps its last picture.  How long that
// takes is a property of the emulator's arbitrary CPU speed, not of the demo: nothing in the code waits for a time.
//
// What the code does (re/rc/code.dis):
//   * Init's start loads the scene and sets the camera pointer [0x1a13e8] to the scene's first camera record
//     (0x117b0e..0x117b1b: [0x1a13e8] = [0x1a144c], i.e. record 0) and pops the next Play/Dof value into the rate
//     [0x1a1288] (0x117c7a);
//   * SetCam's start 0x1100c8 points [0x1a13e8] at its record (0x1100fa), copies its rate into [0x1a1288] (0x110112)
//     and sets the tick [0x19437c] = trunc(start * 100 / rate) (0x110117..0x110135);
//   * the dispatcher 0x111368 enters at most one script line per call and then calls that line's loop function (0x1114f7).
//     Init's is 0 (0x1117ef), a SetCam copies the one of the line before it (0x111fbd), Play's is the scene's driver
//     (0x111a36): nothing is drawn before Play, and the screen keeps the last picture (the loader flips only for eyetun);
//   * the driver's first frame zeroes the tick (0x119350 / 0x1187f4, while [0x1959a8] is 0), whatever a SetCam before it set;
//   * the tick counter advances at 100.00687 Hz from the PIT callback 0x1133b0, whatever the frame rate.
//
// The model here ("fast machine"): loading takes no time.  For each scene 1-6, from its Init line to the first reset
// that the emulator also took on time (the scene's second SetCam, or its DeInit), the frames are derived instead of
// measured: they start at the Play row at scene time 0, with the record and rate of the SetCam that comes before Play in the
// file (scenes 1, 2, 4, 6: its start time has no effect), or record 0 and Init's rate (scenes 3, 5).  In scene 5 the SetCam comes
// after Play on the same row: Play's own frame is drawn first, the next dispatcher call enters the SetCam and its start time counts.
// One frame per tick (a fast machine draws faster than the 100 Hz tick, so every tick value gets a picture; a choice).  Scene 1's
// credit fade (0x132e82) is derived the same way: its step start t0 is the counter at the first frame of the step,
// i.e. at the `showcredit` row.  Each frame's pictures are the same function of (record, time, fade level) that the
// measured frames use; only *when* they are shown changes.  No capture backs these times: they are what the script
// and the code say when loads are instant.  Everything else (TitleParticles, scenes after their second SetCam,
// tatoomorph, eyepeop, the hand pictures) keeps the measured table.
//
// eyetun and eyepeop (Session 107).  An Init entry has no loop function (0x1117ef stores 0), so nothing is drawn before the scene's
// Play entry, one row later; that entry's loop is the scene's driver (0x1195a0 / 0x118a30, set at 0x111ab5 / 0x111a88), whose first
// frame zeroes the tick.  A driver draws nothing once its time reaches the scene file's length - 0.5: the last picture stays up.
//   * eyetun's loader is the only one that clears the page and flips it (0x117a02..0x117a62): the screen is black from Init to Play.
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
    let firstSet = null, end = null, play = null, setFirst = false;
    for (let j = i + 1; j < table.length && !end; j++) {
      const x = table[j];
      if (x.cmd === 'play') { play ??= x; setFirst = !!firstSet; }
      if (x.cmd === 'deinit' || x.cmd === 'init') end = x;
      else if (x.cmd === 'setcam') { if (!firstSet) firstSet = x; else end = x; }
    }
    out.push({
      scene: n, mode: n === 1 ? 'fade' : `scene${n}`, init: e, initT: at(e),
      play, startT: at(play), setcam: firstSet, setBeforePlay: setFirst, end, endT: end ? at(end) : Infinity,
    });
  }
  return out;
}

const JUST_AFTER = 1e-6;          // s: keeps rounding from putting a row's own frame before the row

/** Frames of one window, derived from the script (see the header). */
function windowFrames(w, states, table, clock, musicStart) {
  const frames = [];
  const stAt = (t) => scriptStateAt(states, table, clock, t, musicStart);
  const cam = w.setcam && { rec: parseInt(w.setcam.args[0], 10), start: parseFloat(w.setcam.args[1]), rate: parseFloat(w.setcam.args[2]) };
  // the shot of the driver's first frame, which zeroes the tick
  let shot = w.setBeforePlay ? cam : { rec: 0, rate: stAt(w.initT).rate };
  let base = 0;
  // the credit fade: [0x194380] counts the same ticks and is never reset; t0 is its value at the step's first frame
  let credit = null, t0 = 0;
  for (let k = 0; ; k++) {
    const vt = w.startT + JUST_AFTER + k / TICK_HZ;
    if (vt >= w.endT) break;
    if (k === 1 && cam && !w.setBeforePlay) { shot = cam; base = setCamTick(cam.start, cam.rate) - k; }   // entered after Play's own frame
    const tick = base + k;
    const f = { vt, rec: shot.rec, time: sceneTime(tick, shot.rate), mode: w.mode, model: 'fast', tick };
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

/** eyetun's frames, the black page its loader flips first, if its load ends before its Play row.  `length` is the scene file's header float ([0x1a1484]); `lt`, the tick the
 *  cross-fade reads after the walk, is the camera's tick on a machine that draws within a tick. */
export function eyetunFrames({ states, table, clock }, length, musicStart = MUSIC_START) {
  const init = table.findIndex((e) => e.cmd === 'init' && /^eyetun\.exp$/i.test(e.args[0] || ''));
  const play = table.slice(init).find((e) => e.cmd === 'play');
  const at = (e) => musicStart + clock.rows.find((r) => r.order > e.order || (r.order === e.order && r.row >= e.row)).t;
  const start = at(play);
  const { rate } = scriptStateAt(states, table, clock, start + 1e-6, musicStart);
  const frames = [{ vt: at(table[init]), mode: 'cleared', model: 'fast' }];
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
