// tribesfi -- the player shell: pause, seek, the 4:3 display of the 320x200 frame, and the demo's own timeline.
//
// Two things drive it.  The clock is the demo's: SCRIPT.UNR lists `order row command` lines, the dispatcher (0x111368,
// ported in js/data/script.js) moves through them as the XM player's position passes each one, and js/data/xmtiming.js
// turns a time into that position from BEGIN.XM's own order table, row counts, speed and tempo.  So the player knows,
// for any second, which scene file the demo had loaded, which camera record it had selected and which script line it
// was on - the same script that drove the original.
//
// What it can *draw* is still only the frames web/tools/test-frame.mjs has proved exact against the emulator (see the
// README's exactness table): the readable port's renderer has no scene-level draw yet, so seeking holds the last
// verified frame at or before the requested time and the label beside it is the timeline's own description of where
// the demo is.
//
// `PLAYER.state()` reports the clock and the script position, `PLAYER.hash()` is an FNV-1a of the painted pixels, and
// `PLAYER.timeline()` the parsed script, which is what web/tools/fftest.mjs checks.

const ctx = document.getElementById('screen').getContext('2d', { alpha: false, willReadFrequently: true });
const playButton = document.getElementById('play');
const seekBar = document.getElementById('seek');
const timeLabel = document.getElementById('time');
const note = document.getElementById('note');

const state = { position: 0, playing: false, frame: null, duration: 1, entry: null };
const images = [];
let manifest = null;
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

/** The frame to show at a time: the last verified one at or before it (the first, before its time). */
function frameAt(t) {
  let i = 0;
  for (let k = 0; k < images.length; k++) if (manifest.frames[k].t <= t) i = k;
  return i;
}

/** The script line the demo was on at a time, from the timeline. */
function entryAtTime(t) {
  if (!timeline) return null;
  const pos = timeline.clock.positionAt(t - MUSIC_START);
  const i = timeline.indexAt(pos.order, pos.row);
  return timeline.states[i];
}

function describe(s) {
  if (!s) return '';
  const parts = [`order ${s.entry.order} row ${s.entry.row} ${s.entry.cmd}` +
                 (s.entry.args.length ? ' ' + s.entry.args.join(' ') : '')];
  if (s.scene) parts.push(`scene ${s.scene}`);
  if (s.camera !== null) parts.push(`camera ${s.camera}`);
  if (s.credit) parts.push(`credit step ${s.credit}`);
  return parts.join(' - ');
}

function paint() {
  const i = frameAt(state.position);
  if (state.frame !== i) {
    state.frame = i;
    ctx.drawImage(images[i], 0, 0, 320, 200);
  }
  const s = entryAtTime(state.position);
  state.entry = s ? { order: s.entry.order, row: s.entry.row, cmd: s.entry.cmd, args: s.entry.args,
                      scene: s.scene, camera: s.camera, credit: s.credit } : null;
  note.textContent = state.entry ? describe(s) : (note.dataset.base || '');
}

function seek(seconds) {
  state.position = Math.max(0, Math.min(state.duration, seconds));
  state.frame = null;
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
    timeline = await loadTimeline();
    // the timeline knows when the demo ends, which is later than the last verified frame
    state.duration = Math.max(state.duration, timeline.end);
  } catch (e) {
    note.dataset.base = `timeline unavailable (${e}); showing the verified frames only`;
  }
  seekBar.max = String(state.duration);
  const exact = manifest.frames.filter((f) => f.exact).length;
  note.dataset.base = `${exact} verified frame${exact === 1 ? '' : 's'} of the demo's own clock; the label below ` +
    `is the script's line for the current time (${manifest.note || 'rendered by the readable port'})`;
  seek(0);
  requestAnimationFrame(tick);
  window.PLAYER.ready = true;
}

window.PLAYER = {
  ready: false,
  frames: () => (manifest ? manifest.frames : []),
  timeline: () => (timeline ? { entries: timeline.entries, table: timeline.table, end: timeline.end } : null),
  state: () => ({ position: state.position, playing: state.playing, frame: state.frame,
                  duration: state.duration, entry: state.entry }),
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
