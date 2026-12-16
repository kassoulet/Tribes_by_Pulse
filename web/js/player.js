// tribesfi -- the player shell: pause, seek, the 4:3 display of the 320x200 frame, and the demo's own timeline.
//
// Two things drive it.  The clock is the demo's: SCRIPT.UNR lists `order row command` lines, the dispatcher (0x111368,
// ported in js/data/script.js) moves through them as the XM player's position passes each one, and js/data/xmtiming.js
// turns a time into that position from BEGIN.XM's own order table, row counts, speed and tempo.  So the player knows,
// for any second, which scene file the demo had loaded, which camera record it had selected and which script line it
// was on - the same script that drove the original.
//
// The pictures come from three places, and the label says which one is showing:
//   * the port's own renderer, live (js/live.js): for scene 1, the readable JS port draws the frame from the demo's
//     own data file and the script timeline - camera, meshes, textures, the walk, the rasterisers and the colour pass
//     - using the archive copy in assets/tribes.tp7;
//   * frames/manifest.json - still frames the port painted and that are bit-exact against the emulator
//     (web/tools/export-frames.mjs only exports a frame when test-frame.mjs finds 0 differing pixels);
//   * frames/gold/manifest.json - one frame per second copied from the emulator's own screen (re/gold2.py,
//     re/goldframes.py).  This is footage of the original: scenes the port does not render yet are shown from here.
// Seeking shows the last picture at or before the requested time, so the demo plays from start to finish as far as the
// port and the captures go, and the label beside it is the timeline's own description of where the demo is.
//
// `PLAYER.state()` reports the clock, the script position and which picture is up, `PLAYER.hash()` is an FNV-1a of the
// painted pixels, `PLAYER.frames()` the port's exact frames (what fftest.mjs checks), `PLAYER.gold()` the captures, and
// `PLAYER.timeline()` the parsed script.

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
const images = [];        // decoded exact frames, parallel to manifest.frames
const goldImages = [];    // decoded captures, parallel to goldManifest.frames
const entries = [];       // { t, kind: 'exact' | 'gold', i } sorted by time
let manifest = null;
let goldManifest = null;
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

function buildEntries() {
  entries.length = 0;
  manifest.frames.forEach((f, i) => entries.push({ t: f.t, kind: 'exact', i }));
  (goldManifest ? goldManifest.frames : []).forEach((f, i) => entries.push({ t: f.t, kind: 'gold', i }));
  // at the same time the port's exact frame wins (pictureAt takes the last entry at or before the time)
  entries.sort((a, b) => (a.t - b.t) || (a.kind === 'exact' ? 1 : -1));
}

/** The picture at a time: the last one at or before it (the first, before its time). */
function pictureAt(t) {
  let e = entries[0] || null;
  for (const c of entries) if (c.t <= t) e = c;
  return e;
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
                 `t=${L.time.toFixed(3)}, rate ${L.rate}, no fade)`);
    } else {
      parts.push(`picture: the port's own renderer, live (vt ${L.vt.toFixed(3)}: camera record ${L.record}, ` +
                 `t=${L.time.toFixed(3)}, rate ${L.rate}, credit step ${L.step}, fade level ${L.level})`);
    }
  } else if (state.source) {
    parts.push(state.source === 'exact'
      ? `picture: the port's frame at ${state.sourceTime.toFixed(2)} s (bit-exact against the emulator)`
      : `picture: emulator capture at ${state.sourceTime.toFixed(2)} s (the original, not the port's renderer)`);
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
    note.textContent = describe(s) || note.dataset.base || '';
    return;
  }
  if (liveKey) {
    const info = live.render(lf, timeline, ctx, liveImage);
    if (info) {
      state.picture = liveKey;
      state.source = 'live';
      state.sourceTime = lf.vt;
      state.liveInfo = { vt: lf.vt, tick: lf.tick, time: info.time, record: info.shot.camera,
                         start: info.shot.cameraStart, rate: info.shot.cameraRate, step: info.shot.creditStep,
                         level: info.level, picture: info.picture, mode: info.mode, particles: info.particles ?? null };
      note.textContent = describe(s) || note.dataset.base || '';
      return;
    }
  }
  const e = pictureAt(state.position);
  const key = e ? `${e.kind}${e.i}` : null;
  if (state.picture !== key) {
    state.picture = key;
    state.source = e ? e.kind : null;
    state.sourceTime = e ? e.t : null;
    state.liveInfo = null;
    if (e) ctx.drawImage(e.kind === 'exact' ? images[e.i] : goldImages[e.i], 0, 0, 320, 200);
  }
  note.textContent = describe(s) || note.dataset.base || '';
}

function seek(seconds) {
  state.position = Math.max(0, Math.min(state.duration, seconds));
  state.picture = null;
  paint();
  seekBar.value = String(state.position);
  timeLabel.textContent = `${state.position.toFixed(2)} s`;
}

function play() { state.playing = true; playButton.textContent = 'pause'; }
function pause() { state.playing = false; playButton.textContent = 'play'; }

let last = 0;
function tick(now) {
  if (state.playing) {
    const dt = last ? Math.min(0.25, (now - last) / 1000) : 0;
    state.position += dt;
    if (state.position >= state.duration) { state.position = state.duration; pause(); }
    paint();
    seekBar.value = String(state.position);
    timeLabel.textContent = `${state.position.toFixed(2)} s`;
  }
  last = now;
  requestAnimationFrame(tick);
}

function loadImage(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error(`cannot load ${src}`));
    img.src = src;
  });
}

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
    entries, table, clock, states: S.statesOf(entries),
    indexAt: (order, row) => S.entryAt(table, order, row),
    end: clock.rows[clock.rows.length - 1].t + MUSIC_START,
  };
}

async function init() {
  manifest = await (await fetch('frames/manifest.json')).json();
  for (const f of manifest.frames) images.push(await loadImage(`frames/${f.file}`));
  state.duration = manifest.frames.length ? manifest.frames[manifest.frames.length - 1].t : 1;
  try {
    goldManifest = await (await fetch('frames/gold/manifest.json')).json();
    for (const f of goldManifest.frames) goldImages.push(await loadImage(`frames/gold/${f.file}`));
    const end = goldManifest.frames[goldManifest.frames.length - 1].t;
    if (end) state.duration = Math.max(state.duration, end);
  } catch (e) {
    goldManifest = null;
    note.dataset.base = `no captured footage (${e}); showing the port's exact frames only`;
  }
  buildEntries();
  try {
    timeline = await loadTimeline();
    // the timeline knows when the demo ends, which is later than the last picture
    state.duration = Math.max(state.duration, timeline.end);
  } catch (e) {
    note.dataset.base = `timeline unavailable (${e}); showing the frames only`;
  }
  if (timeline) {
    try {
      const { createLive } = await import('./live.js');
      live = await createLive('.');
      liveImage = ctx.createImageData(320, 200);
    } catch (e) {
      live = null;
      liveError = String(e);
    }
  }
  seekBar.max = String(state.duration);
  const exact = manifest.frames.length;
  const gold = goldManifest ? goldManifest.frames.length : 0;
  let baseNote;
  if (live) {
    const modes = [...new Set(live.frames.map((f) => f.mode || 'fade'))];
    const range = (mode) => {
      const fs = live.frames.filter((f) => (f.mode || 'fade') === mode);
      const label = mode === 'fade' ? 'scene 1 fade' : mode === 'title' ? 'TitleParticles' : `scene ${mode.slice(5)}`;
      return fs.length ? `${label} (${fs.length} frames ${fs[0].vt.toFixed(1)}-${fs[fs.length - 1].vt.toFixed(1)} s)` : label;
    };
    baseNote = `${modes.map(range).join(', ')} are drawn live by the readable port from the demo's own TRIBES.TP7; ` +
      `outside those ranges and over the scene load gaps ${gold} emulator captures and ${exact} exact still frames ` +
      `show what the port does not render yet`;
  } else {
    baseNote = `live renderer unavailable (${liveError}); ${exact} frame${exact === 1 ? '' : 's'} painted by the port and ` +
      `bit-exact against the emulator, and ${gold} emulator capture${gold === 1 ? '' : 's'}`;
  }
  note.dataset.base = baseNote + `; the line below says which picture is up and where the demo's script is`;
  seek(0);
  requestAnimationFrame(tick);
  window.PLAYER.ready = true;
}

window.PLAYER = {
  ready: false,
  frames: () => (manifest ? manifest.frames : []),
  gold: () => (goldManifest ? goldManifest.frames : []),
  timeline: () => (timeline ? { entries: timeline.entries, table: timeline.table, end: timeline.end } : null),
  state: () => ({ position: state.position, playing: state.playing, picture: state.picture,
                  source: state.source, sourceTime: state.sourceTime, live: state.liveInfo,
                  duration: state.duration, entry: state.entry, liveFrames: live ? live.frames.length : 0,
                  liveError }),
  seek, play, pause, hash, MUSIC_START,
};

playButton.addEventListener('click', () => (state.playing ? pause() : play()));
seekBar.addEventListener('input', () => seek(parseFloat(seekBar.value)));
window.addEventListener('keydown', (e) => {
  if (e.code === 'Space') { e.preventDefault(); state.playing ? pause() : play(); }
  if (e.code === 'ArrowRight') seek(state.position + 1);
  if (e.code === 'ArrowLeft') seek(state.position - 1);
});

init().catch((e) => { note.textContent = String(e); window.PLAYER.error = String(e); });
