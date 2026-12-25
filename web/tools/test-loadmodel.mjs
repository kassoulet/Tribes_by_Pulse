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
import { scriptStateAt } from '../js/render/scenestate.js';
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
const fast = await createLive('.', { loads: 'fast' }), measured = await createLive('.', { loads: 'measured' });

const image = { data: new Uint8ClampedArray(256000) }, ctx = { putImageData() {} };
/** The picture the player shows for a frame, and the values it was drawn from. */
function draw(live, f) {
  const drawn = live.render(f, timeline, ctx, image, true);
  if (!drawn) return null;                                // a frame the emulator drew after the script had left the scene
  const { shot, time, level, picture } = drawn;
  return { pixels: image.data.slice(), key: [f.mode, shot.camera, time, picture, picture === 'none' ? null : level].join(' ') };
}
const same = (a, b) => { let n = 0; for (let i = 0; i < a.length; i += 4) n += a[i] === b[i] && a[i + 1] === b[i + 1] && a[i + 2] === b[i + 2]; return n; };
/** Without drawing: could these two have the same key? */
const near = (f) => {
  const s = scriptStateAt(timeline.states, timeline.table, timeline.clock, f.vt);
  return `${f.mode} ${f.mode === 'fade' ? `${s.creditStep} ${s.creditStep < 0 ? '' : creditLevel(f.r, f.t0)}` : ''}`;
};

let fails = 0;
const derivedOf = new Map();            // measured frame's vt -> the derived frame with the same values
for (const w of fast.loadModel.windows) {
  const derived = fast.frames.filter((f) => f.model === 'fast' && f.mode === w.mode && f.vt >= w.startT && f.vt < w.endT);
  if (derived[0].time !== 0 || Math.abs(derived[0].vt - w.startT) > 1e-5) { console.log(`scene ${w.scene}: FAIL first frame`); fails++; }
  let equal = 0, common = 0, own = 0;
  for (const m of measured.frames) {
    if (m.mode !== w.mode || m.vt < w.initT || m.vt >= w.endT) continue;
    const a = draw(measured, m);
    if (!a) continue;
    own++;
    const d = derived.find((f) => near(f) === near(m) && String(f.time) === a.key.split(' ')[2] && String(f.rec) === a.key.split(' ')[1]);
    if (!d) continue;
    const b = draw(fast, d);
    if (a.key !== b?.key) { console.log(`  FAIL ${a.key} / ${b?.key}`); fails++; continue; }
    common++;
    if (same(a.pixels, b.pixels) === 64000) equal++; else fails++;
    derivedOf.set(m.vt, d);
  }
  console.log(`scene ${w.scene}: derived from ${w.startT.toFixed(3)} s; ${common} of the ${own} measured frames have a derived frame with the same values, ${equal} of these with the same picture`);
}

let exact = 0, tested = 0;
for (const file of process.argv.slice(2)) {
  const cap = JSON.parse(fs.readFileSync(file, 'utf8'));
  for (const c of cap.frames || [{ vt: cap.vt, hex: cap.frame.hex }]) {
    const w = fast.loadModel.windows.find((x) => c.vt >= x.initT && c.vt < x.endT);
    if (!w) continue;
    const raw = Buffer.from(c.hex || c.frame.hex, 'hex'), ref = new Uint8Array(256000);
    for (let i = 0; i < 64000; i++) {
      const p = raw.readUInt16LE(2 * i), r = p >> 11, g = (p >> 5) & 63, b = p & 31;
      ref[4 * i] = (r << 3) | (r >> 2); ref[4 * i + 1] = (g << 2) | (g >> 4); ref[4 * i + 2] = (b << 3) | (b >> 2);
    }
    // the flip shows the frame of a camera call next to it: fbwr2's flip time is before the call, fbcap's after it
    const around = measured.frames.filter((m) => Math.abs(m.vt - c.vt) < 0.15 && m.mode === w.mode);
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
