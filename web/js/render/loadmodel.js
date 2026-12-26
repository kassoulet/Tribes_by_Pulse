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
// The model here ("fast machine"): loading takes no time and every tick gets a picture, for scenes 1-6 from their Play row to their
// DeInit.  Nothing of it is measured:
//   * a scene starts at its Play row at scene time 0, with the record and rate of the SetCam that comes before Play in the file (scenes
//     1, 2, 4, 6: its start time has no effect), or record 0 and Init's rate (scenes 3, 5).  In scene 5 the SetCam comes after Play on
//     the same row: Play's own frame is drawn first, the next dispatcher call enters the SetCam and its start time counts;
//   * every later SetCam takes effect on its own row and sets the tick to trunc(start * 100 / rate).  (The emulator, which looks at the
//     script once per frame, got there 0.12-0.22 s later: it showed the old shot for that long);
//   * scene 1's credit fade (0x132e82): its step start t0 is the counter at the first frame of the step, at the `showcredit` row;
//   * TitleParticles (2:32) goes on with the same camera and clock under the driver without the fade;
//   * tatoomorph (21:0): see morphLevel;
//   * the depth-of-field stretch (23:0 to 25:0) is dof.js's; the camera of `25 0 SetCam` draws again from the Play on that row.
// The tick runs at 100 Hz and the screen at 70: the player shows the latest tick at each refresh (player.js), as a machine
// does that draws faster than its screen.  The original does not wait for the retrace (re/NOTES.md Session 109).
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

/** Scenes 1-6 out of the script: { scene, mode, startT (the Play row), endT (the DeInit row), shots, titleT, morphT, pause }. */
export function loadWindows(table, clock, musicStart = MUSIC_START) {
  // when the dispatcher passes an entry: the first row at or after (order, row).  `3 65 Init scene2.exp` and `6 64 Init
  // scene4.exp` name rows past their pattern's end (64 rows), so they are entered at the next order's row 0, with the
  // SetCam of that row (script.js dispatch: `order > next.order` passes)
  const at = (e) => {
    const r = clock.rows.find((x) => x.order > e.order || (x.order === e.order && x.row >= e.row));
    return musicStart + (r ? r.t : Infinity);
  };
  const out = [];
  table.forEach((init, i) => {
    const m = init.cmd === 'init' && /^scene([1-6])\.exp$/i.exec(init.args[0] || '');
    if (!m) return;
    const stop = table.findIndex((e, j) => j > i && (e.cmd === 'deinit' || e.cmd === 'init'));
    const lines = table.slice(i + 1, stop), row = (cmd) => { const e = lines.find((x) => x.cmd === cmd); return e ? at(e) : Infinity; };
    const playAt = lines.findIndex((e) => e.cmd === 'play');
    const cameras = lines.map((e, j) => ({ e, afterPlay: j > playAt })).filter(({ e }) => e.cmd === 'setcam').map(({ e, afterPlay }) => ({
      t: at(e), afterPlay, rec: parseInt(e.args[0], 10), start: parseFloat(e.args[1]), rate: parseFloat(e.args[2]),
    }));
    // the depth-of-field lines have no 3D driver; the next Play brings it back
    const again = lines.filter((e) => e.cmd === 'play')[1];
    out.push({
      scene: Number(m[1]), mode: m[1] === '1' ? 'fade' : `scene${m[1]}`, initT: at(init), startT: at(lines[playAt]), endT: at(table[stop]),
      cameras, titleT: row('titleparticles'), morphT: row('tatoomorph'), pause: [row('initdof1'), again ? at(again) : Infinity],
    });
  });
  return out;
}

const JUST_AFTER = 1e-6;          // s: keeps rounding from putting a row's own frame before the row

/**
 * tatoomorph's cross-fade level under frame k of its shot: 0x118970..0x118a18 calls the blend after the walk, so a frame shows the level
 * of the frame before it.  The command's line comes after the SetCam's on the same row, so frame 1 is the first that sees it (as in
 * the emulator) and sets t0; its blend is the first, at level 0.  -1 = the texture is still untouched.
 */
function morphLevel(k, rate) {
  return k < 2 ? -1 : Math.min(255, Math.trunc(Math.fround((k - 2) * Math.fround(Math.fround(rate) * Math.fround(0.04)))));
}

/** The frames of one scene, one per tick, derived from the script (see the header). */
function windowFrames(w, states, table, clock, musicStart) {
  const frames = [];
  const stAt = (t) => scriptStateAt(states, table, clock, t, musicStart);
  // the driver's first frame zeroes the tick, whatever a SetCam before it set
  const before = w.cameras.filter((c) => !c.afterPlay).at(-1);
  const shots = [{ t: w.startT, base: 0, ...(before ? { rec: before.rec, rate: before.rate } : { rec: 0, rate: stAt(w.initT).rate }) }];
  for (const c of w.cameras) if (c.afterPlay) shots.push({ t: c.t, rec: c.rec, rate: c.rate, base: setCamTick(c.start, c.rate) });
  // the credit fade: [0x194380] counts the same ticks and is never reset; t0 is its value at the step's first frame
  let credit = null, t0 = 0;
  shots.forEach((shot, i) => {
    const next = shots[i + 1];
    const until = next ? Math.max(next.t, shot.t + 1.5 / TICK_HZ) : w.endT;       // scene 5: Play's own frame, then the SetCam of the same row
    const first = i && shot.t === shots[i - 1].t ? 1 : 0;
    if (first) shot.base -= 1;
    for (let k = first; ; k++) {
      const vt = shot.t + JUST_AFTER + k / TICK_HZ;
      if (vt >= until || (first === 0 && next && next.t === shot.t && k > 0)) break;
      if (vt >= w.pause[0] && vt < w.pause[1]) continue;
      const tick = shot.base + k;
      const f = { vt, rec: shot.rec, time: sceneTime(tick, shot.rate), mode: vt >= w.titleT ? 'title' : w.mode, model: 'fast', tick };
      if (f.mode === 'fade') {
        const st = stAt(vt);
        const r = Math.floor((vt - w.initT) * TICK_HZ + 1e-9);
        if (st.credit !== credit) { credit = st.credit; t0 = r; }
        f.r = r; f.t0 = t0;
      }
      if (vt >= w.morphT) f.tl = shot.t === w.morphT ? morphLevel(k, shot.rate) : 255;
      frames.push(f);
    }
  });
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
 * The frame table with scenes 1-6 (and eyetun, if its file's length is given) derived.  `frames` is the measured table (sorted by vt),
 * `timeline` = { states, table, clock }.  `titleT` (tests) puts the TitleParticles line at another time.  Returns { frames, windows }.
 */
export function fastLoadFrames(frames, timeline, { musicStart = MUSIC_START, eyetunLength = null, titleT = null } = {}) {
  const { states, table, clock } = timeline;
  const windows = loadWindows(table, clock, musicStart);
  if (titleT !== null) windows[0].titleT = titleT;
  const derived = windows.flatMap((w) => windowFrames(w, states, table, clock, musicStart));
  const replaced = new Set([...windows.map((w) => w.mode), 'title']);
  if (eyetunLength !== null) { replaced.add('eyetun'); derived.push(...eyetunFrames(timeline, eyetunLength, musicStart)); }
  const out = frames.filter((f) => !replaced.has(f.mode || 'fade')).concat(derived).sort((a, b) => a.vt - b.vt);
  return { frames: out, windows };
}
