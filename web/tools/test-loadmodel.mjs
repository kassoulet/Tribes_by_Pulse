// tribesfi -- the derived frames of scenes 1-6 (render/loadmodel.js) against the measured ones and the emulator's captures.
//
// The emulator showed these scenes at other times, but a picture depends only on the camera record, the scene time and, in scene 1, the
// credit picture and its fade level.  So wherever a derived frame has the same values as a frame of the measured table, the
// player must draw the same picture for both; and where the emulator's flip of such a frame was captured, that picture.
//
// usage: node web/tools/test-loadmodel.mjs [CAPTURE.json ...]      (re/fbwr2.py or re/fbcap.py captures)
import fs from 'node:fs';
import path from 'node:path';
import { parseScript, tableOf, statesOf } from '../js/data/script.js';
import { parseXm, rowClock } from '../js/data/xmtiming.js';
import { scriptStateAt, cameraTime } from '../js/render/scenestate.js';
import { creditLevel } from '../js/render/creditFade.js';

const WEB = path.resolve(import.meta.dirname, '..');
globalThis.fetch = async (url) => {
  const b = fs.readFileSync(path.join(WEB, url));
  return { ok: true, arrayBuffer: async () => b.buffer.slice(b.byteOffset, b.byteOffset + b.length), json: async () => JSON.parse(b) };
};
const { createLive } = await import('../js/live.js');
const asset = (n) => new Uint8Array(fs.readFileSync(path.join(WEB, 'assets/timeline', n)));
const entries = parseScript(asset('script.unr'));
const timeline = { table: tableOf(entries), states: statesOf(entries), clock: rowClock(parseXm(asset('begin.xm'))) };
const fast = await createLive('.'), measured = await createLive('.', { table: JSON.parse(fs.readFileSync(path.join(WEB, '../re/timeline/scene1-frames.json'))).frames });

// The title's particles start moving at its first frame: on the emulator that was 0.037 s after the row, at scene time 345.03.  For the
// comparison the derived frames start there too (tick 307 of the shot instead of 306).
const late = await createLive('.', { titleT: 35.305 });

const image = { data: new Uint8ClampedArray(256000) }, ctx = { putImageData() {} };
/** The picture the player shows for a frame, and the values it was drawn from. */
function draw(live, f) {
  const drawn = live.render(f, timeline, ctx, image, true);
  if (!drawn) return null;                                // a frame the emulator drew after the script had left the scene
  const { shot, time, level, picture } = drawn;
  return { pixels: image.data.slice(), key: [f.mode, shot.camera, time, picture, picture === 'none' ? null : level].join(' ') };
}
const same = (a, b) => { let n = 0; for (let i = 0; i < a.length; i += 4) n += a[i] === b[i] && a[i + 1] === b[i + 1] && a[i + 2] === b[i + 2]; return n; };
/** Without drawing: the values a frame's picture depends on. */
const valuesOf = (f) => {
  const s = scriptStateAt(timeline.states, timeline.table, timeline.clock, f.vt), mode = f.mode || 'fade';
  const values = [mode, f.rec ?? s.camera, f.time ?? cameraTime(s, f.tick)];
  if (mode === 'fade') values.push(s.creditStep, s.creditStep < 0 ? null : creditLevel(f.r, f.t0));
  if (mode === 'scene6') values.push(f.vt < morphT ? -1 : f.tl ?? 255);
  return values.join(' ');
};
const morphT = fast.loadModel.windows.at(-1).morphT;

let fails = 0;
const TITLE_STEPS = 200;                // pixels: the title's particles are moved in float32 steps, one per picture, so the size of the steps shows
const derivedOf = new Map();            // measured frame's vt -> the derived frame with the same values
for (const w of fast.loadModel.windows) {
  for (const mode of w.scene === 1 ? ['fade', 'title'] : [w.mode]) {
    const live = mode === 'title' ? late : fast, all = live.frames.map((f, index) => ({ index, ...f }));
    const derived = all.filter((f) => f.mode === mode);
    if (mode === w.mode && (derived[0].time !== 0 || Math.abs(derived[0].vt - w.startT) > 1e-5)) { console.log(`scene ${w.scene}: FAIL first frame`); fails++; }
    const byValues = new Map(derived.map((f) => [valuesOf(f), f]));
    let equal = 0, common = 0, own = 0, worst = 0, latest = -Infinity, earliest = Infinity;
    const missing = [];
    let carried = 0;
    measured.frames.forEach((g, index) => {
      if ((g.mode || 'fade') !== mode) return;
      const m = { index, ...g };
      own++;
      const d = byValues.get(valuesOf(m));
      if (!d) { missing.push(m.vt); return; }
      const a = draw(measured, m), b = a && draw(live, d);
      if (!a) { own--; return; }
      common++;
      const n = same(a.pixels, b.pixels);
      if (n === 64000) equal++;
      else {
        worst = Math.max(worst, 64000 - n);
        if (mode === 'title') { if (64000 - n > TITLE_STEPS) { fails++; console.log(`  FAIL ${valuesOf(m)}: ${n}/64000`); } }
        else {
          // on its last key the camera keeps zoom and roll as the picture before left them, and that was another one here: with
          // the emulator's own the picture must be the same
          if (same(a.pixels, draw(fast, { ...d, kept: measured.cameraLeft(m) }).pixels) === 64000) carried++;
          else { fails++; console.log(`  FAIL ${valuesOf(m)}: ${n}/64000`); }
        }
      }
      earliest = Math.min(earliest, m.vt - d.vt); latest = Math.max(latest, m.vt - d.vt);
      derivedOf.set(m.vt, d);
    });
    console.log(`${mode}: ${derived.length} derived frames from ${derived[0].vt.toFixed(3)} s; ${common} of the ${own} measured frames have a derived one with the same values` +
      (common ? `, ${equal} of these with the same picture${worst ? ` (the others: at most ${worst} pixels${carried ? `; ${carried} equal with the zoom and roll the emulator's picture before had left` : ''})` : ''}; the emulator showed them ${earliest.toFixed(3)}..${latest.toFixed(3)} s later` : '') +
      (missing.length && missing.length < 12 ? `; without: ${missing.map((t) => t.toFixed(2)).join(' ')}` : ''));
  }
}

let exact = 0, tested = 0;
for (const file of process.argv.slice(2)) {
  const cap = JSON.parse(fs.readFileSync(file, 'utf8'));
  for (const c of cap.frames || [{ vt: cap.vt, hex: cap.frame.hex }]) {
    const w = fast.loadModel.windows.find((x) => c.vt >= x.initT && c.vt < x.endT + 0.2);
    if (!w) continue;
    const raw = Buffer.from(c.hex || c.frame.hex, 'hex'), ref = new Uint8Array(256000);
    for (let i = 0; i < 64000; i++) {
      const p = raw.readUInt16LE(2 * i), r = p >> 11, g = (p >> 5) & 63, b = p & 31;
      ref[4 * i] = (r << 3) | (r >> 2); ref[4 * i + 1] = (g << 2) | (g >> 4); ref[4 * i + 2] = (b << 3) | (b >> 2);
    }
    // the flip shows the frame of a camera call next to it: fbwr2's flip time is before the call, fbcap's after it
    const around = measured.frames.filter((m) => Math.abs(m.vt - c.vt) < 0.15 && (m.mode === w.mode || (w.scene === 1 && m.mode === 'title')));
    const m = around.find((x) => same(draw(measured, x)?.pixels ?? [], ref) === 64000);
    const name = `${path.basename(file)} ${c.vt.toFixed(3)} s`;
    if (!m) { console.log(`${name}: no measured frame near it has this picture`); continue; }
    const d = derivedOf.get(m.vt);
    if (!d) { console.log(`${name}: scene ${w.scene}, no derived frame with its values`); continue; }
    tested++;
    const n = same(draw(fast, d).pixels, ref);
    if (n === 64000) exact++; else fails++;
    console.log(`${name}: scene ${w.scene} record ${d.rec} time ${d.time.toFixed(2)}, in the player at ${d.vt.toFixed(3)} s: ${n}/64000`);
  }
}
console.log(`${exact}/${tested} captured flips equal the derived frame with their values`);
console.log(fails ? `FAILED: ${fails}` : 'all passed');
process.exit(fails ? 1 : 0);
