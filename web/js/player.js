// tribesfi -- the player shell: pause, seek, the 4:3 display of the 320x200 frame, and the demo's own timeline.
//
// Two things drive it.  The clock is the demo's: SCRIPT.UNR lists `order row command` lines, the dispatcher (0x111368,
// ported in js/data/script.js) moves through them as the XM player's position passes each one, and js/data/xmtiming.js
// turns a time into that position from BEGIN.XM's own order table, row counts, speed and tempo.  So the player knows,
// for any second, which scene file the demo had loaded, which camera record it had selected and which script line it
// was on - the same script that drove the original.
//
// Every picture is drawn by the readable port, live, in the browser (js/live.js): no captured or precomputed frames
// are shipped.  For a time, live.frameAt gives the demo frame shown then (the measured per-frame scene clock table,
// assets/timeline/scene1-frames.json: when each frame happened and its tick, not its pixels), and live.render draws
// it from TRIBES.TP7.  Scenes 1-6's load pauses are replaced by a fast-machine model (js/render/loadmodel.js; the
// emulator's timing with ?loads=measured).  Across a gap (the eyetun/eyepeop loads, where the original flips nothing,
// and the depth-of-field stretch the port does not draw) the last frame is held, and the label says so.  Before scene 1's first frame the intro picture
// comein3.jpg is shown (from the first flip at 2.087 s), decoded by the port.
//
// `PLAYER.state()` reports the clock, the script position and which picture is up, `PLAYER.hash()` is an FNV-1a of the
// painted pixels and `PLAYER.timeline()` the parsed script.

const ctx = document.getElementById('screen').getContext('2d', { alpha: false, willReadFrequently: true });
const playButton = document.getElementById('play');
const seekBar = document.getElementById('seek');
const timeLabel = document.getElementById('time');
const note = document.getElementById('note');

const state = { position: 0, playing: false, picture: null, duration: 1, entry: null, source: null, sourceTime: null,
                liveInfo: null };
let live = null;          // js/live.js: the port's renderer in the browser (null when its assets are missing)
let liveImage = null;     // the 320x200 ImageData the live renderer paints into
let liveError = null;
const FIRST_FLIP = 2.087; // vt of the original's first flip (the intro picture), re/gold.py
let timeline = null;

// The music starts this long into the demo's virtual clock: measured, not derived - web/tools/test-timeline.mjs takes
// the median of `vt - t(order,row)` over the 385 music positions the emulator was sampled at (14.790 s), and the
// clock's residual is constant to +-0.02 s across the whole song now that the effect columns are decoded.  The value
// itself lives in js/data/xmtiming.js; loadTimeline copies it here so the seek code can use it before the timeline is
// up.
let MUSIC_START = 14.79;

/** FNV-1a over the canvas' pixels; the same function is in web/tools/png.mjs. */
function hash() {
  const d = ctx.getImageData(0, 0, 320, 200).data;
  let h = 0x811c9dc5;
  for (let i = 0; i < d.length; i++) {
    h ^= d[i];
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

/** The script line the demo was on at a time, from the timeline. */
function entryAtTime(t) {
  if (!timeline) return null;
  const pos = timeline.clock.positionAt(t - MUSIC_START);
  const i = timeline.indexAt(pos.order, pos.row);
  return timeline.states[i];
}

function describe(s) {
  const parts = [];
  if (state.source === 'live' && state.liveInfo) {
    const L = state.liveInfo;
    if (L.mode === 'title') {
      parts.push(`picture: the port's own renderer, live TitleParticles (vt ${L.vt.toFixed(3)}: camera record ${L.record}, ` +
                 `t=${L.time.toFixed(3)}, ${L.particles} particle vertices, no fade)`);
    } else if (L.mode && L.mode.startsWith('scene')) {
      parts.push(`picture: the port's own renderer, live scene ${L.mode.slice(5)} (vt ${L.vt.toFixed(3)}: camera record ${L.record}, ` +
                 `t=${L.time.toFixed(3)}, rate ${L.rate}, no fade)` +
                 (L.unported === 'tatoomorph' ? ' - the tatoomorph fade is in progress: drawn by the port but not exact (measured 59092/64000 at 153.58 s)' : L.unported ? ` - the ${L.unported} effect is not ported: geometry only, its colours differ from the original` : ''));
    } else if (L.mode === 'eyetun' || L.mode === 'eyepeop') {
      parts.push(`picture: the port's own renderer, live ${L.mode} (vt ${L.vt.toFixed(3)}: camera record ${L.record}, ` +
                 `t=${L.time.toFixed(3)}${L.mode === 'eyetun' ? `, cross-fade level ${L.level}` : ''})`);
    } else if (L.mode === 'dof') {
      parts.push(`picture: the depth-of-field stretch, drawn by the port: kag picture cross-fade at level ${L.time} (vt ${L.vt.toFixed(3)})`);
    } else if (L.mode === 'handy1') {
      parts.push(`picture: ShowHandy1's still handy1.jpg, decoded by the port (vt ${L.vt.toFixed(3)})`);
    } else if (L.mode === 'end') {
      parts.push(`picture: TheEnd at vt ${L.vt.toFixed(3)}: part 1 ends (black; the original goes on to a second part on ALEX.XM, not ported)`);
    } else {
      parts.push(`picture: the port's own renderer, live (vt ${L.vt.toFixed(3)}: camera record ${L.record}, ` +
                 `t=${L.time.toFixed(3)}, rate ${L.rate}, credit step ${L.step}, fade level ${L.level})`);
    }
    if (L.model === 'fast') parts.push('when: the fast-machine load model (scene loads taken as instant), not a measured frame time');
    if (L.held) parts.push(`held since ${L.vt.toFixed(2)} s (the original flips nothing here: scene load, or a stretch the port does not draw)`);
  } else if (state.source === 'intro') {
    parts.push('picture: the intro picture comein3.jpg, decoded by the port (its 640x480 display is not ported or compared)');
  } else if (state.source === 'black') {
    parts.push('picture: black (before the first flip / after TheEnd)');
  }
  if (s) {
    parts.push(`script: order ${s.entry.order} row ${s.entry.row} ${s.entry.cmd}` +
               (s.entry.args.length ? ' ' + s.entry.args.join(' ') : ''));
    if (s.scene) parts.push(`scene ${s.scene}`);
    if (s.camera !== null) parts.push(`camera ${s.camera}`);
    if (s.credit) parts.push(`credit step ${s.credit}`);
  }
  return parts.join(' - ');
}

function paint() {
  const s = entryAtTime(state.position);
  state.entry = s ? { order: s.entry.order, row: s.entry.row, cmd: s.entry.cmd, args: s.entry.args,
                      scene: s.scene, camera: s.camera, credit: s.credit } : null;
  // scene 1 is drawn by the port itself, live, at the frame the measured scene clock table puts at this time
  const lf = live && timeline ? live.frameAt(state.position) : null;
  const liveKey = lf ? `live${lf.index}` : null;
  if (liveKey && state.picture === liveKey) {
    if (state.liveInfo) state.liveInfo.held = lf.held;
    note.textContent = describe(s) || note.dataset.base || '';
    return;
  }
  if (liveKey) {
    const info = live.render(lf, timeline, ctx, liveImage);
    if (info) {
      state.picture = liveKey;
      state.source = 'live';
      state.sourceTime = lf.vt;
      state.liveInfo = { vt: lf.vt, tick: lf.tick, time: info.time, record: info.shot.camera, model: lf.model || null,
                         start: info.shot.cameraStart, rate: info.shot.cameraRate, step: info.shot.creditStep,
                         level: info.level, picture: info.picture, mode: info.mode, particles: info.particles ?? null,
                         unported: info.unported, held: lf.held };
      note.textContent = describe(s) || note.dataset.base || '';
      return;
    }
  }
  const key = !live || state.position < FIRST_FLIP ? 'black' : 'intro';
  if (state.picture !== key) {
    state.picture = key;
    state.source = key;
    state.sourceTime = null;
    state.liveInfo = null;
    if (key === 'intro') { live.introPicture(liveImage); ctx.putImageData(liveImage, 0, 0); }
    else { ctx.fillStyle = '#000'; ctx.fillRect(0, 0, 320, 200); }
  }
  note.textContent = describe(s) || note.dataset.base || '';
}

function seek(seconds) {
  state.position = Math.max(0, Math.min(state.duration, seconds));
  tBase = state.position; wall0 = nowS();
  if (state.playing) syncMusic(true);
  state.picture = null;
  paint();
  seekBar.value = String(state.position);
  timeLabel.textContent = `${state.position.toFixed(2)} s`;
}

// ---- the music ------------------------------------------------------------------------------------------------
// The original plays BEGIN.XM with its own USS/MIDAS-era XM player from SCRIPT.UNR's first line (0x113454, re/NOTES.md
// Session 102) and stops it when the script reaches `34 0 TheEnd` (0x1133e8).  Here the same module (the TP7 entry,
// decoded by the port: assets/timeline/begin.xm) is played by libopenmpt (chiptune3 worklet, web/vendor), not by the
// original player.  libopenmpt plays the same 1829 rows in the same (order, row) sequence as the port's row clock
// (Session 102), but renders whole-sample ticks: floor(rate * 2.5 / BPM) samples, so its rows run early against the
// module's nominal 2.5/BPM s per tick that the port's row clock and the script use (at 48 kHz by up to 0.0435 s at
// the song's end, at 44.1 kHz by 0.19 s).  libopenmpt's own seconds are not usable as a song position either: its
// set_position_seconds and duration follow a fixed internal estimate (237.408 s at any output rate), not the rate it
// renders at.  So the music is followed by (order, row), which libopenmpt reports with every block: row k starts at
// MUSIC_START + rows[k].t on the demo clock, and inside a row the samples rendered since the row's start (chained
// from row to row with the floor model, which reproduces the system libopenmpt's row starts to 1 ms at 48 and 44.1
// kHz) are scaled to the port's row length.  A seek goes to the row start (set_position_order_row).
//
// Clock = the music while it plays.  The worklet posts libopenmpt's position after each 128-sample block it renders;
// the sound heard now is that position + the AudioContext time since, minus that block and the output latency (the
// moral hard candy player's rule).  Before MUSIC_START (the loader's part: the original plays nothing) and with no
// audio at all for 1 s (no AudioContext, autoplay refused, headless) the clock is the wall clock.
let ac = null, cp = null, audioState = 'off', audioError = null, rowOf = null, resyncs = 0;
let musicOn = false, anc = null, seekRow = -1, waitSince = 0, wallMode = false, tBase = 0, wall0 = 0;
const nowS = () => performance.now() / 1000;
const block = () => 128 / ac.sampleRate;
const lat = () => block() + (ac.outputLatency || ac.baseLatency || 0);
const rearm = () => { anc = null; waitSince = nowS(); wall0 = nowS(); wallMode = false; };

/** Row k's length: the port's (nominal ticks) and libopenmpt's (whole-sample ticks at the context's rate). */
const portLen = (k) => { const r = timeline.clock.rows[k]; return r.speed * 2.5 / r.bpm; };
const mptLen = (k) => { const r = timeline.clock.rows[k], rate = ac.sampleRate; return r.speed * Math.floor(rate * 2.5 / r.bpm) / rate; };
/** The port's row index that contains demo time t (t >= MUSIC_START). */
function rowAtTime(t) {
  const rows = timeline.clock.rows, x = t - MUSIC_START;
  let lo = 0, hi = rows.length - 1;
  while (lo < hi) { const m = (lo + hi + 1) >> 1; if (rows[m].t <= x) lo = m; else hi = m - 1; }
  return lo;
}

/** Demo time of the sound heard now, from the last block's row and the samples since its start. */
function heardTime() {
  const heard = anc.pos + (ac.currentTime - anc.at) - lat();
  return MUSIC_START + timeline.clock.rows[anc.k].t + (heard - anc.start) * portLen(anc.k) / mptLen(anc.k);
}

/** The clock: the music when it plays, the wall clock otherwise. */
function cur() {
  if (!state.playing) return tBase;
  if (musicOn) {
    if (anc) return Math.min(state.duration, Math.max(tBase, heardTime()));
    if (!wallMode && nowS() - waitSince > 1) { wallMode = true; wall0 = nowS(); }
    return wallMode ? Math.min(state.duration, tBase + (nowS() - wall0)) : tBase;
  }
  return Math.min(state.duration, tBase + (nowS() - wall0));
}

/** One block rendered: follow libopenmpt's (order, row). */
function onBlock(d) {
  if (!state.playing || !musicOn) return;
  const k = rowOf.get(d.order * 256 + d.row);
  if (k === undefined) return;
  const at = ac.currentTime;
  if (seekRow >= 0) {                                    // the first block after a seek starts at the row's start
    if (k !== seekRow) return;                           // (a block rendered before the seek was applied)
    seekRow = -1;
    anc = { k, start: d.pos - block(), pos: d.pos, at };
    return;
  }
  if (!anc || k < anc.k) return;                         // song end (libopenmpt reports 0:0 there)
  if (k === anc.k) { anc.pos = d.pos; anc.at = at; return; }
  let start = anc.start;
  for (let i = anc.k; i < k; i++) start += mptLen(i);    // chained row starts (whole-sample ticks)
  if (start < d.pos - block() - 0.001 || start > d.pos + 0.001) { start = d.pos - block() / 2; resyncs++; }
  anc = { k, start, pos: d.pos, at };
}

/** Create the AudioContext and the module on the first Play (a user gesture). */
async function initAudio() {
  if (audioState !== 'off' || !timeline || !timeline.xm) return;
  audioState = 'loading';
  try {
    const { ChiptuneJsPlayer } = await import('../vendor/chiptune3.js');
    // `?rate=44100` forces the context's sample rate (fftest checks the row model at 48 and 44.1 kHz)
    const rate = Number(new URLSearchParams(location.search).get('rate')) || 0;
    ac = rate ? new AudioContext({ sampleRate: rate }) : new AudioContext();
    cp = new ChiptuneJsPlayer({ context: ac, repeatCount: 0 });
    cp.gain.connect(ac.destination);
    await new Promise((r) => cp.onInitialized(r));
    cp.onProgress(onBlock);
    cp.onError((e) => { audioError = JSON.stringify(e); });
    rowOf = new Map(timeline.clock.rows.map((r, k) => [r.order * 256 + r.row, k]));
    cp.play(timeline.xm.slice().buffer);
    cp.pause();
    audioState = 'ready';
    syncMusic(true);
  } catch (e) {
    audioState = 'failed';
    audioError = String(e);
  }
}

/** Start, move or stop the module so that it matches the clock's position (call after a seek, play or pause). */
function syncMusic(force) {
  if (audioState !== 'ready') return;
  const t = state.position;
  const inSong = state.playing && t >= MUSIC_START && t < state.duration;
  if (inSong && (!musicOn || force)) {
    const k = rowAtTime(t), r = timeline.clock.rows[k];
    tBase = state.position = MUSIC_START + r.t;           // the module restarts at the row's start
    cp.setOrderRow(r.order, r.row);
    cp.unpause();
    if (ac.state !== 'running') ac.resume();
    musicOn = true; seekRow = k; rearm();
  } else if (!inSong && musicOn) {
    cp.pause();
    musicOn = false; anc = null; tBase = t; wall0 = nowS();
  }
}

function play() {
  if (state.position >= state.duration) state.position = 0;
  tBase = state.position; state.playing = true; rearm();
  playButton.textContent = 'pause';
  if (audioState === 'off') initAudio();
  syncMusic(true);
}
function pause() {
  if (state.playing) state.position = cur();
  state.playing = false; tBase = state.position;
  playButton.textContent = 'play';
  if (musicOn) { cp.pause(); musicOn = false; anc = null; }
}

function tick() {
  if (state.playing) {
    state.position = cur();
    if (!musicOn && audioState === 'ready' && state.position >= MUSIC_START && state.position < state.duration) {
      syncMusic(false);                                  // the wall clock reached the music's start
    }
    if (state.position >= state.duration) { state.position = state.duration; pause(); }
    paint();
    seekBar.value = String(state.position);
    timeLabel.textContent = `${state.position.toFixed(2)} s`;
  }
  requestAnimationFrame(tick);
}

/** For web/tools/fftest.mjs: which clock drives the picture, and where libopenmpt is. */
window.clockSource = () => {
  const rows = timeline ? timeline.clock.rows : null, k = rowOf && cp ? rowOf.get(cp.order * 256 + cp.row) : undefined;
  return {
    source: !state.playing ? 'paused' : musicOn ? (anc ? 'music' : wallMode ? 'wall (no audio)' : 'waiting') : 'wall',
    audio: audioState, error: audioError, ctx: ac ? ac.state : null, latency: ac ? lat() : null, rate: ac ? ac.sampleRate : null,
    picture: cur(), musicPos: cp ? cp.getCurrentTime() || 0 : null, order: cp ? cp.order : null, row: cp ? cp.row : null,
    // the demo time of the last rendered block's end (its row's start + samples since, scaled), and the chain resyncs
    renderedTime: anc ? MUSIC_START + rows[anc.k].t + (anc.pos - anc.start) * portLen(anc.k) / mptLen(anc.k) : null,
    blockRow: k === undefined ? null : k, resyncs,
    libopenmptDuration: cp ? cp.duration : null,
    songEnd: ac && rows ? rows.reduce((a, _, i) => a + mptLen(i), 0) : null,
  };
};

/** The script and the module, out of the demo's own archive. */
async function loadTimeline() {
  const [S, X] = await Promise.all([import('./data/script.js'), import('./data/xmtiming.js')]);
  // web/tools/export-timeline.mjs pulls these two entries out of TRIBES.TP7 with the port's own decoder
  const get = async (name) => new Uint8Array(await (await fetch(`assets/timeline/${name}`)).arrayBuffer());
  const [script, xm] = await Promise.all([get('script.unr'), get('begin.xm')]);
  const entries = S.parseScript(script);
  const table = S.tableOf(entries);
  const clock = X.rowClock(X.parseXm(xm));
  MUSIC_START = X.MUSIC_START;
  return {
    entries, table, clock, states: S.statesOf(entries), xm,
    indexAt: (order, row) => S.entryAt(table, order, row),
    // the end of the song's last row (33:63): the dispatcher steps to `34 0 TheEnd` there, ends part 1 and stops the
    // music (0x1114c8, 0x1133e8; Session 102)
    end: (() => { const r = clock.rows[clock.rows.length - 1]; return r.t + r.speed * 2.5 / r.bpm + MUSIC_START; })(),
  };
}

async function init() {
  state.duration = 1;
  try {
    timeline = await loadTimeline();
    state.duration = timeline.end;
  } catch (e) {
    note.dataset.base = `timeline unavailable (${e})`;
  }
  if (timeline) {
    try {
      const { createLive } = await import('./live.js');
      // ?loads=measured keeps the emulator's scene-load times (the measured table as it is); the default models a
      // fast machine whose loads take no time (js/render/loadmodel.js)
      const loads = new URLSearchParams(location.search).get('loads') === 'measured' ? 'measured' : 'fast';
      live = await createLive('.', { loads });
      liveImage = ctx.createImageData(320, 200);
    } catch (e) {
      live = null;
      liveError = String(e);
    }
  }
  seekBar.max = String(state.duration);
  let baseNote;
  if (live) {
    const modes = [...new Set(live.frames.map((f) => f.mode || 'fade'))];
    const range = (mode) => {
      const fs = live.frames.filter((f) => (f.mode || 'fade') === mode);
      const label = mode === 'fade' ? 'scene 1 fade' : mode === 'title' ? 'TitleParticles' :
        mode.startsWith('scene') ? `scene ${mode.slice(5)}` : mode;
      return fs.length ? `${label} (${fs.length} frame${fs.length === 1 ? '' : 's'} ${fs[0].vt.toFixed(1)}-${fs[fs.length - 1].vt.toFixed(1)} s)` : label;
    };
    baseNote = `every picture is drawn live by the readable port from the demo's own TRIBES.TP7: ${modes.map(range).join(', ')}`;
  } else {
    baseNote = `live renderer unavailable (${liveError})`;
  }
  note.dataset.base = baseNote + `; the line below says which picture is up and where the demo's script is`;
  seek(0);
  requestAnimationFrame(tick);
  window.PLAYER.ready = true;
}

window.PLAYER = {
  ready: false,
  timeline: () => (timeline ? { entries: timeline.entries, table: timeline.table, end: timeline.end } : null),
  state: () => ({ position: state.position, playing: state.playing, picture: state.picture,
                  source: state.source, sourceTime: state.sourceTime, live: state.liveInfo,
                  duration: state.duration, entry: state.entry, liveFrames: live ? live.frames.length : 0,
                  loads: live ? (live.loadModel ? 'fast' : 'measured') : null,
                  liveError }),
  seek, play, pause, hash, MUSIC_START,
  /** The demo times of the live frames with this mode, camera record and scene time (fftest seeks to them). */
  /** The demo time of the depth-of-field frame with this phase and level (and no text overlay). */
  findDof: (phase, level) => (live ? live.frames.filter((f) => f.mode === 'dof' && f.phase === phase && f.level === level &&
    !f.text).map((f) => f.vt) : []),
  findLive: (mode, rec, time) => (live ? live.frames.filter((f) => f.mode === mode && f.rec === rec && f.time === time)
    .map((f) => f.vt) : []),
  /** The port's row clock at demo time t: the (order, row) the script sees (for the music check in fftest). */
  rowAt: (t) => { const p = timeline ? timeline.clock.positionAt(t - MUSIC_START) : null; return p ? { order: p.order, row: p.row, t: p.t } : null; },
};

playButton.addEventListener('click', () => (state.playing ? pause() : play()));
seekBar.addEventListener('input', () => seek(parseFloat(seekBar.value)));
window.addEventListener('keydown', (e) => {
  if (e.code === 'Space') { e.preventDefault(); state.playing ? pause() : play(); }
  if (e.code === 'ArrowRight') seek(state.position + 1);
  if (e.code === 'ArrowLeft') seek(state.position - 1);
});

init().catch((e) => { note.textContent = String(e); window.PLAYER.error = String(e); });
