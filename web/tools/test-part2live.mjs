// tribesfi -- the player's part 2 frames against the emulator's page flips (re/part2ref.py CAPTURE).
//
//   node web/tools/test-part2live.mjs CAPTURE [--from VT] [--pick N]
//
// The player's clock (part2clock.js) is not the emulator's, but both draw the same camera record at the same scene time again
// and again.  Every flip whose (scene, record, time) or (end screen, fade level) is also one of the player's frames is
// compared with that frame, drawn by a jump as the player would.  (scene8's first flips differ through the gaps in its picture:
// scene7's last frame, which shows there, is another one in the two runs.)  Left out: girl.exp, and scene7.exp once its particles are on,
// whose particles depend on the frames before; and scene8 once it fades (the level depends on the emulator's own ticks).
// --pick N prints N exact frames per scene with their hash, for web/tools/fftest.mjs.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { Tp7 } from '../js/data/tp7.js';
import { createPart2Live } from '../js/render/part2live.js';
import { rgbaHash } from './png.mjs';

const args = process.argv.slice(2);
const opt = (name, def) => { const i = args.indexOf(name); return i < 0 ? def : +args[i + 1]; };
const cap = JSON.parse(fs.readFileSync(args[0] + '.json', 'utf8'));
const fd = fs.openSync(args[0] + '.pages', 'r');
const live = createPart2Live(new Tp7(new Uint8Array(fs.readFileSync(path.resolve(import.meta.dirname, '../assets/tribes.tp7')))));
const particlesOn = live.entries.findIndex((e) => e.cmd === 'particleson');
const key = (mode, rec, time) => `${mode} ${rec} ${time}`;
const frameOf = new Map();
for (const f of live.frames) {
  if (f.mode === 'girl' || (f.mode === 'scene7' && f.line >= particlesOn) || f.ethnoTicks !== undefined) continue;
  const k = f.mode === 'endscreen' ? key(f.mode, f.line, f.tick) : key(f.mode, f.rec, f.time);
  if (!frameOf.has(k)) frameOf.set(k, f);
}
const page = new Uint16Array(64000), ref = Buffer.alloc(128000), stats = new Map();
let mi = 0, fi = -1, lastBlends = 0;
for (const [vt, , , off, len, n, , ncams, nblends] of cap.flips) {
  fi++;
  const blend = nblends > lastBlends ? cap.blends[nblends - 1] : null;
  lastBlends = nblends;
  while (mi < cap.moves.length && cap.moves[mi].flips - (cap.moves[mi].loop ? 1 : 0) <= fi) mi++;
  if (n !== 128000 || !len || !ncams || vt < opt('--from', 0)) continue;
  let line = mi - 1;
  while (line > 0 && !['init', 'playfade'].includes(live.entries[line].cmd)) line--;
  const e = live.entries[line], cam = cap.cams[ncams - 1];
  if (e.cmd === 'playfade' && !blend) continue;
  const mode = e.cmd === 'playfade' ? 'endscreen' : e.args[0].slice(0, -4).toLowerCase();
  if (mode === 'scene8' && blend) continue;
  const s = stats.get(mode) || stats.set(mode, { flips: 0, shared: 0, exact: 0, worst: 0, picks: [] }).get(mode);
  s.flips++;
  const f = frameOf.get(mode === 'endscreen' ? key(mode, line, blend.tick) : key(mode, cam.rec, cam.time));
  if (!f) continue;
  const z = Buffer.alloc(len);
  fs.readSync(fd, z, 0, len, off);
  zlib.inflateSync(z).copy(ref);
  const want = new Uint16Array(ref.buffer, ref.byteOffset, 64000);
  live.drawAfterJump(page, f);
  let bad = 0;
  for (let p = 0; p < 64000; p++) if (page[p] !== want[p]) bad++;
  s.shared++; s.worst = Math.max(s.worst, bad);
  if (!bad) { s.exact++; s.picks.push([+(f.t + 0.002).toFixed(3), mode, f.rec ?? f.line, f.time ?? f.tick, rgbaHash(want)]); }
}
for (const [mode, s] of stats) {
  console.log(`${mode}: ${s.flips} flips, ${s.shared} of them also a frame of the player; ${s.exact}/${s.shared} identical, worst ${s.worst} pixels`);
  const n = opt('--pick', 0);
  for (let k = 0; k < n && s.picks.length; k++) console.log('  ' + JSON.stringify(s.picks[Math.floor((k + 0.5) * s.picks.length / n)]) + ',');
}
