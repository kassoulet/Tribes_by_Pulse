// tribesfi -- the second part (SCRIPT2.UNR on ALEX.XM) against re/part2ref.py's page flips.
//
// Every 320x200 flip in the capture belongs to the last 0x1312d4 camera call before it.  For each one this tool draws
// the scene file the script has loaded at that call's record and time, then compares all 64000 RGB565 pixels.
//
// usage: node web/tools/test-part2.mjs CAPTURE [--scene FILE.EXP] [--every N] [--from VT] [--to VT] [--dump VT DIR] [--hashes FILE] [--misses FILE] [-v]
//   --misses: write the differing pixels of every frame that is not exact, for re/part2tri.py and tri-part2.mjs
//   --hashes: write one line per drawn frame (vt, scene, CRC of our page), to compare two versions of the port
//   CAPTURE: the OUT argument of re/part2ref.py (reads CAPTURE.json and CAPTURE.pages)
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { Tp7 } from '../js/data/tp7.js';
import { createPart2, PART2_RNG } from '../js/render/part2.js';

const ROOT = path.resolve(import.meta.dirname, '..', '..');
const args = process.argv.slice(2);
const opt = (name, def) => { const i = args.indexOf(name); return i < 0 ? def : args[i + 1]; };
const cap = JSON.parse(fs.readFileSync(args[0] + '.json', 'utf8'));
const fd = fs.openSync(args[0] + '.pages', 'r');
const only = opt('--scene', null), every = +opt('--every', 1), from = +opt('--from', 0), to = +opt('--to', 1e9);
const dumpAt = +opt('--dump', -1), dumpDir = args[args.indexOf('--dump') + 2], verbose = args.includes('-v');
const hashFile = opt('--hashes', null), hashes = [];
const missFile = opt('--misses', null), misses = [];
const rng = { ...PART2_RNG };
const part2 = createPart2(new Tp7(new Uint8Array(fs.readFileSync(path.join(ROOT, 'TRIBES.TP7')))), { rng });
// a capture that jumped over the earlier scenes (part2ref.py JUMP=) has recorded the random state girl.exp starts with
const girl = cap.events.find((e) => e.what === 'girl');
let girlSeen = false;

// the script entry a flip was drawn under.  A move is logged at the dispatcher call after the change, with the number of
// flips so far: an entry with a loop function has drawn its first frame by then, one without draws nothing itself.
const page = new Uint16Array(64000), ref = Buffer.alloc(128000);
const per = new Map();
let lastBlends = 0, ethnoT0 = null;
let k = -1, fi = -1, mi = 0;
for (const [vt, , , off, len, n, crc, ncams, nblends] of cap.flips) {
  fi++;
  if (n !== 128000 || !len || !ncams) continue;
  if (vt > to) break;
  const cam = { ...cap.cams[ncams - 1] };
  const blend = nblends > lastBlends ? cap.blends[nblends - 1] : null;      // the 0x1159c0 call of this frame, if any
  lastBlends = nblends;
  while (mi < cap.moves.length && cap.moves[mi].flips - (cap.moves[mi].loop ? 1 : 0) <= fi) mi++;
  const index = mi - 1;
  const screen = part2.endScreenOf(index), file = screen ? 'END SCREENS' : part2.sceneOf(index);
  if (blend && file === 'SCENE8.EXP') { ethnoT0 ??= blend.tick; cam.ethnoTicks = blend.tick - ethnoT0; }
  if (!file || (only && file !== only.toUpperCase())) continue;
  if (girl && !girlSeen && file === 'GIRL.EXP') { girlSeen = true; rng.index = girl.index; rng.seed = girl.seed; }
  if (vt < from || ++k % every) { if (!screen) part2.advance(file, cam, index); continue; }
  const z = Buffer.alloc(len);
  fs.readSync(fd, z, 0, len, off);
  zlib.inflateSync(z).copy(ref);
  const got = new Uint16Array(ref.buffer, ref.byteOffset, 64000);
  const s = per.get(file) || { n: 0, exact: 0, worst: 64000, ms: 0, sum: 0, unsupported: 0 };
  per.set(file, s);
  const t0 = performance.now();
  const stats = screen ? { unsupported: 0 } : part2.draw(page, file, cam, index);
  if (screen && blend) part2.drawEndScreen(page, screen, blend.tick);
  const ms = performance.now() - t0;
  s.ms += ms; s.slowest = Math.max(s.slowest || 0, ms);
  if (hashFile) hashes.push(`${vt} ${file} ${zlib.crc32(new Uint8Array(page.buffer))}`);
  let eq = 0;
  for (let i = 0; i < 64000; i++) if (page[i] === got[i]) eq++;
  if (missFile && eq < 64000 && !screen) {
    const pixels = [];
    for (let i = 0; i < 64000; i++) if (page[i] !== got[i]) pixels.push([i, page[i], got[i]]);
    misses.push({ flip: fi, vt, file, rec: cam.rec, time: cam.time, pixels });
  }
  s.n++; s.sum += eq; if (eq === 64000) s.exact++; s.worst = Math.min(s.worst, eq); s.unsupported += stats.unsupported ? 1 : 0;
  if (verbose || (dumpAt >= 0 && vt >= dumpAt)) console.log(`vt ${vt} ${cam.o}:${cam.r} ${file} rec ${cam.rec} rate ${cam.rate} time ${cam.time}: ${eq}/64000 unsupported ${stats.unsupported} ${stats.unsupported ? JSON.stringify(stats.entries) : ''}`);
  if (dumpAt >= 0 && vt >= dumpAt) {
    fs.writeFileSync(`${dumpDir}/ours.raw`, Buffer.from(page.buffer.slice(0)));
    fs.writeFileSync(`${dumpDir}/ref.raw`, ref);
    break;
  }
}
if (hashFile) fs.writeFileSync(hashFile, hashes.join('\n') + '\n');
if (missFile) fs.writeFileSync(missFile, JSON.stringify(misses));
let bad = 0;
for (const [f, s] of per) {
  bad += s.n - s.exact;
  console.log(`${f}: ${s.exact}/${s.n} frames 64000/64000, worst ${s.worst}, mean ${(s.sum / s.n).toFixed(1)}, frames with unsupported polygons ${s.unsupported}, ${(s.ms / s.n).toFixed(1)} ms/frame, slowest ${s.slowest.toFixed(1)}`);
}
if (!per.size) console.log('no frame compared: a capture without the flip counts per move (moves[].flips)?');
process.exit(bad || !per.size ? 1 : 0);
