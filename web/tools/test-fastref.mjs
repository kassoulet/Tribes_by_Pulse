// tribesfi -- the player's frames against the original on a fast machine: re/fastref.py's flips, drawn by the emulator at 1000 MIPS (more
// than one picture per 100 Hz tick; scene loads almost instant).
//
// Each flip belongs to the camera call before it.  The player's frame with the same camera record, scene time and fade levels must have the same
// 64000 pixels, and its time on the demo clock must be the flip's, within what the original needs to act on a row.
//
// The title's particles and eyepeop's trail depend on every picture drawn before, so those flips (and all others again) are also compared with
// the port drawing the emulator's own sequence of pictures: its camera calls, fade levels and hand states as a frame table.
//
// usage: node web/tools/test-fastref.mjs FAST.jsonl
import fs from 'node:fs';
import readline from 'node:readline';
import zlib from 'node:zlib';
import { makeLive, draw, image, timeline } from './live-node.mjs';
import { scriptStateAt } from '../js/render/scenestate.js';
import { creditLevel } from '../js/render/creditFade.js';

const lines = [];
for await (const line of readline.createInterface({ input: fs.createReadStream(process.argv[2]) })) {
  try { lines.push(JSON.parse(line)); } catch { break; }              // the emulator is still writing
}
const live = await makeLive();
const windows = live.loadModel.windows, morphT = windows.at(-1).morphT;
/** Everything but eyepeop, by what its picture depends on. */
const byValues = new Map();
live.frames.forEach((g, index) => {
  if (!g.mode || g.part === 2 || g.rec === undefined || g.mode === 'eyepeop') return;
  const f = { index, ...g };
  const key = keyOf(f.mode, f.rec, f.time, f.mode === 'fade' && scriptStateAt(timeline.states, timeline.table, timeline.clock, f.vt).creditStep >= 0 ? creditLevel(f.r, f.t0) : null, f.tl);
  if (!byValues.has(key)) byValues.set(key, f);
});
function keyOf(mode, rec, time, credit, tl) {
  if (mode === 'title') return `title ${rec} ${time}`;
  return [mode, rec, time, mode === 'fade' ? credit : mode === 'scene6' ? tl ?? -1 : ''].join(' ');
}

const page = new Uint8Array(256000);
const differing = () => { let n = 0; for (let i = 0; i < 256000; i += 4) if (page[i] !== image.data[i] || page[i + 1] !== image.data[i + 1] || page[i + 2] !== image.data[i + 2]) n++; return n; };
function rgba(raw) {
  for (let i = 0; i < 64000; i++) {
    const p = raw[2 * i] | raw[2 * i + 1] << 8, r = p >> 11, g = (p >> 5) & 63, b = p & 31;
    page[4 * i] = (r << 3) | (r >> 2); page[4 * i + 1] = (g << 2) | (g >> 4); page[4 * i + 2] = (b << 3) | (b >> 2);
  }
}
const groups = new Map();
let cam = null, credit = null, morph = -1, lastCrc = null, mode = null;
for (const d of lines) {
  if (d.k === 'cam') { cam = d; credit = null; cam.morph = morph; }
  if (d.k === 'credit') credit = d.regs[0];
  if (d.k === 'blend' && cam?.vt > morphT && cam.vt < morphT + 10) morph = Math.min(255, d.level);
  if (d.k !== 'flip' || !cam) continue;
  const w = windows.filter((x) => x.startT <= d.vt).at(-1);
  if (!w) continue;
  const s = scriptStateAt(timeline.states, timeline.table, timeline.clock, d.vt);
  mode = d.vt > 196.9 ? 'other' : w.scene === 1 ? (d.vt >= w.titleT && credit === null ? 'title' : 'fade') : w.mode;
  if (mode === 'other') continue;
  const raw = zlib.inflateSync(Buffer.from(d.z, 'base64')), crc = zlib.crc32(raw);
  if (crc === lastCrc) continue;                                      // the same picture again: no new tick
  lastCrc = crc;
  const name = `${mode} record ${cam.rec}`;
  const g = groups.get(name) || groups.set(name, { flips: 0, found: 0, exact: 0, worst: 0, early: Infinity, late: -Infinity, from: d.vt, none: [] }).get(name);
  g.flips++; g.to = d.vt;
  const f = byValues.get(keyOf(mode, cam.rec, cam.time, credit, mode === 'scene6' ? cam.morph : undefined));
  if (!f) { g.none.push(`${d.vt.toFixed(3)}:${cam.time.toFixed(2)}${mode === 'fade' ? `/${credit}` : ''}`); continue; }
  g.found++;
  g.early = Math.min(g.early, d.vt - f.vt); g.late = Math.max(g.late, d.vt - f.vt);
  rgba(raw);
  draw(live, f);
  const n = differing();
  if (n) g.worst = Math.max(g.worst, n); else g.exact++;
}
let all = 0, found = 0, exact = 0;
for (const [name, g] of groups) {
  all += g.flips; found += g.found; exact += g.exact;
  console.log(`${name}, ${g.from.toFixed(3)}-${g.to.toFixed(3)} s: ${g.flips} pictures, ${g.found} with a player frame of the same values, ${g.exact} exact` +
    `${g.worst ? ` (worst ${g.worst} pixels)` : ''}, shown ${g.early.toFixed(3)}..${g.late.toFixed(3)} s after the player's` + (g.none.length ? `; none for ${g.none.slice(0, 6).join(' ')}` : ''));
}
console.log(`${all} pictures, ${found} with a player frame, ${exact} exact`);

// the emulator's own sequence
const table = [];
let hand = 0, handy = false, scene = null, f = null, tl = -1, credits = 0, creditAt = null;
for (const d of lines) {
  if (d.k === 'event') { if (d.what === 'hand_on') hand = 1; if (d.what === 'hand_off') hand = 0; if (d.what === 'inithandy0') handy = true; }
  if (d.k === 'cam') {
    const s = scriptStateAt(timeline.states, timeline.table, timeline.clock, d.vt);
    // a new scene's first picture has time 0; until then the pictures belong to the scene before
    const next = s.scene && s.scene.slice(0, -4);
    if (next !== scene && (scene === null || d.time === 0)) { scene = next; hand = 0; }
    f = { vt: d.vt + table.length * 1e-9, order: table.length, time: d.time, rec: d.rec, rate: d.rate, mode: scene === 'scene1' ? 'title' : scene, hand, lt: d.tick, r: d.r, credited: false };
    if (handy) f.handy = true;
    if (scene === 'scene6') f.tl = d.vt < morphT ? -1 : tl;
    table.push(f);
  } else if (!f) continue;
  else if (d.k === 'credit') { f.mode = 'fade'; f.level = d.regs[0]; }
  else if (d.k === 'blend') { f.lt = d.tick; if (scene === 'scene6') tl = Math.min(255, d.level); }
  else if (d.k === 'flip') f.flip = d.z;
}
for (const f of table) if (f.mode === 'title' && f.vt < windows[0].titleT - 0.2) f.mode = 'fade';
for (const f of table) if (f.mode === 'fade') f.t0 = f.r - (f.level ?? 0) / 2;               // creditLevel(r, t0) = the level of the call
const own = await makeLive({ loads: 'measured', table });
const totals = new Map();
own.frames.forEach((g, index) => {
  if (!g.flip) return;
  const n = totals.get(g.mode) || totals.set(g.mode, { flips: 0, exact: 0, worst: 0, undrawn: 0 }).get(g.mode);
  n.flips++;
  if (!draw(own, { index, ...g }, false)) { n.undrawn++; return; }
  rgba(zlib.inflateSync(Buffer.from(g.flip, 'base64')));
  const k = differing();
  if (k) { n.worst = Math.max(n.worst, k); if (process.env.LIST) console.log(`  ${g.mode} ${g.vt.toFixed(4)} record ${g.rec} time ${g.time}: ${k} pixels`); } else n.exact++;
});
console.log('drawn as the emulator\'s own sequence of pictures: ' + [...totals].map(([m, n]) => `${m} ${n.exact}/${n.flips} exact${n.worst ? ` (worst ${n.worst} pixels)` : ''}${n.undrawn ? `, ${n.undrawn} not drawn` : ''}`).join('; '));
