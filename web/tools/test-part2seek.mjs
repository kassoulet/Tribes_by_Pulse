// tribesfi -- the second part as the player draws it: played through in order, then sought into at random.
//
//   node web/tools/test-part2seek.mjs [--targets N] [--every N] [--cold | --preload]
//
// 1. The random states the trail scenes start with (part2live.js TRAIL_STARTS) are what part 1's TitleParticles frames and then
//    scene7.exp's own frames leave behind.
// 2. The part is drawn in order and the CRCs are kept: every frame of travel, scene7 and scene8, which draw over the last
//    picture, and every --every-th frame of the others (default 1 = all).
// 3. N of those frames per scene are drawn again in a shuffled order, each into a page full of rubbish: same CRC, or it is
//    reported.  This covers jumps forward and back, inside a scene and between scenes, and that a frame does not depend
//    on what was on the screen.  The time of each jump is measured.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { Tp7 } from '../js/data/tp7.js';
import { parseUexp } from '../js/data/exp.js';
import { fillScene } from '../js/data/scenefill.js';
import { buildScene } from '../js/render/scenebuild.js';
import { CONSTS } from '../js/render/meshanim.js';
import { titleParticlesSetup, updateParticle } from '../js/render/particles.js';
import { createPart2Live, TRAIL_STARTS } from '../js/render/part2live.js';

const web = path.resolve(import.meta.dirname, '..');
const args = process.argv.slice(2);
const opt = (name, def) => { const i = args.indexOf(name); return i < 0 ? def : +args[i + 1]; };
const targets = opt('--targets', 60), every = opt('--every', 1);
const tp7 = new Tp7(new Uint8Array(fs.readFileSync(path.join(web, 'assets/tribes.tp7'))));
let fails = 0;
const check = (ok, msg) => { console.log((ok ? 'ok   ' : 'FAIL ') + msg); if (!ok) fails++; };
const same = (a, b) => a.index === b.index && (a.seed >>> 0) === (b.seed >>> 0);
const show = (r) => `index ${r.index}, seed 0x${(r.seed >>> 0).toString(16)}`;

{ // part 1's draws from the random table: one title particle update per TitleParticles frame (live.js advanceTitle)
  const table = JSON.parse(fs.readFileSync(path.join(web, 'assets/timeline/scene1-frames.json'), 'utf8'));
  const scene = buildScene(fillScene(parseUexp(tp7.open('SCENE1.EXP'))), CONSTS, 0);
  const { rec, rng } = titleParticlesSetup(tp7, scene, table.titleSetupTime ?? 342.239990234375);
  const title = table.frames.filter((f) => f.mode === 'title');
  for (const f of title) updateParticle(rec, Math.fround((f.time ?? 0) * 0.5), rng, { particlesOn: false });
  check(same(rng, TRAIL_STARTS['SCENE7.EXP']), `scene7.exp starts with what part 1's ${title.length} title frames leave: ${show(rng)}`);
}

const live = createPart2Live(tp7);
const page = new Uint16Array(64000), crcs = new Map(), stats = new Map();
const crc = () => zlib.crc32(new Uint8Array(page.buffer));
const stat = (mode) => stats.get(mode) || stats.set(mode, { n: 0, ms: 0, worst: 0, first: 0, seeks: 0, seekMs: 0, seekWorst: 0, bad: 0 }).get(mode);
let last = null;
live.frames.forEach((f, i) => {
  if (last && last.mode === 'scene7' && f.mode !== 'scene7')
    check(same(live.rng, TRAIL_STARTS['GIRL.EXP']), `girl.exp starts with what scene7.exp leaves: ${show(live.rng)}`);
  const s = stat(f.mode), fresh = !last || last.mode !== f.mode;
  if (i % every && !fresh && live.frames[i + 1]?.mode === f.mode && !['travel', 'scene7', 'scene8'].includes(f.mode)) return;
  const t0 = performance.now();
  live.draw(page, f);
  const ms = performance.now() - t0;
  if (fresh) s.first = ms; else { s.n++; s.ms += ms; s.worst = Math.max(s.worst, ms); }
  crcs.set(i, crc());
  last = f;
});

let seed = 1;
const random = (n) => { seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff; return (seed >>> 8) % n; };
const byMode = new Map();
for (const i of crcs.keys()) { const m = live.frames[i].mode; (byMode.get(m) || byMode.set(m, []).get(m)).push(i); }
const jumps = [];
for (const list of byMode.values()) {
  jumps.push(list[0], list.at(-1));
  for (let k = 0; k < targets; k++) jumps.push(list[random(list.length)]);
}
for (let k = jumps.length - 1; k > 0; k--) { const j = random(k + 1); [jumps[k], jumps[j]] = [jumps[j], jumps[k]]; }
// --cold: a new renderer per jump, with nothing saved yet; --preload: one new renderer, prepared as the player does while it is paused
let cold = args.includes('--cold') ? null : live;
if (args.includes('--preload')) {
  cold = createPart2Live(tp7);
  const t0 = performance.now();
  let slices = 0, longest = 0;
  for (let more = true; more; slices++) { const t = performance.now(); more = cold.preload(); longest = Math.max(longest, performance.now() - t); }
  console.log(`     preload: ${slices} slices, ${((performance.now() - t0) / 1000).toFixed(1)} s, longest ${longest.toFixed(0)} ms`);
}
for (const i of jumps) {
  const f = live.frames[i], s = stat(f.mode), target = cold || createPart2Live(tp7);
  if (!cold) while (target.loadNext());
  page.fill(0xf81f);
  const t0 = performance.now();
  target.drawAfterJump(page, f);
  const ms = performance.now() - t0;
  s.seeks++; s.seekMs += ms; s.seekWorst = Math.max(s.seekWorst, ms);
  if (crc() !== crcs.get(i)) { if (s.bad++ < 5) console.log(`     ${f.mode} frame ${i} (n ${f.n}, record ${f.rec}, time ${f.time}): the jump draws another picture`); }
}
for (const [mode, s] of stats) {
  check(!s.bad, `${mode}: ${s.seeks - s.bad}/${s.seeks} jumps equal the frame played in order`);
  console.log(`     in order: ${s.n} frames, mean ${(s.ms / s.n).toFixed(1)} ms, worst ${s.worst.toFixed(1)}, first (with the load) ${s.first.toFixed(0)}; jumps: mean ${(s.seekMs / s.seeks).toFixed(0)} ms, worst ${s.seekWorst.toFixed(0)}`);
}
console.log(fails ? `FAILED: ${fails}` : 'ALL PASSED');
process.exit(fails ? 1 : 0);
