// tribesfi -- the player shell: pause, seek, and the 4:3 display of the 320x200 frame.
//
// What it plays today is `frames/manifest.json`, the frames `web/tools/test-frame.mjs` paints from the readable port's
// own writers and finds **exact** against the emulator's copy of the page (see the README's exactness table).  The
// renderer's scene data layer is not finished, so there are no in-between frames yet: seeking holds the last verified
// frame at or before the requested time, and the manifest carries each frame's own timestamp on the demo's clock.
//
// The player is also what `web/tools/fftest.mjs` drives in headless Firefox: the canvas backing store stays 320x200
// while the element is laid out at 4:3, `PLAYER.state()` reports the clock, and `PLAYER.hash()` is an FNV-1a of the
// painted pixels so the test can compare them with the frame the port rendered in node.

const ctx = document.getElementById('screen').getContext('2d', { alpha: false, willReadFrequently: true });
const playButton = document.getElementById('play');
const seekBar = document.getElementById('seek');
const timeLabel = document.getElementById('time');
const note = document.getElementById('note');

const state = { position: 0, playing: false, frame: null, duration: 1 };
const images = [];
let manifest = null;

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

function paint() {
  const i = frameAt(state.position);
  if (state.frame === i) return;
  state.frame = i;
  ctx.drawImage(images[i], 0, 0, 320, 200);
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

async function init() {
  manifest = await (await fetch('frames/manifest.json')).json();
  for (const f of manifest.frames) images.push(await loadImage(`frames/${f.file}`));
  state.duration = manifest.frames.length ? manifest.frames[manifest.frames.length - 1].t : 1;
  seekBar.max = String(state.duration);
  const exact = manifest.frames.filter((f) => f.exact).length;
  note.textContent = `${exact} verified frame${exact === 1 ? '' : 's'} of the demo's own clock ` +
    `(${manifest.note || 'rendered by the readable port, exact against the emulator'}).`;
  seek(0);
  requestAnimationFrame(tick);
  window.PLAYER.ready = true;
}

window.PLAYER = {
  ready: false,
  frames: () => (manifest ? manifest.frames : []),
  state: () => ({ position: state.position, playing: state.playing, frame: state.frame, duration: state.duration }),
  seek, play, pause, hash,
};

playButton.addEventListener('click', () => (state.playing ? pause() : play()));
seekBar.addEventListener('input', () => seek(parseFloat(seekBar.value)));
window.addEventListener('keydown', (e) => {
  if (e.code === 'Space') { e.preventDefault(); state.playing ? pause() : play(); }
  if (e.code === 'ArrowRight') seek(state.position + 1);
  if (e.code === 'ArrowLeft') seek(state.position - 1);
});

init().catch((e) => { note.textContent = String(e); window.PLAYER.error = String(e); });
