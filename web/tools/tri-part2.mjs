// tribesfi -- every polygon of a part 2 frame, ours against the original's (re/part2tri.py), and who drew each wrong pixel.
//
//   node web/tools/tri-part2.mjs CAPTURE MISSES.json TRI.bin [--flip N] [--all]
//
// The renderer calls globalThis.LOG(page, call, obj, bind) before each draw when it exists (a debugging hook that has to be
// added to sceneframe.js by hand: see re/NOTES.md Session 106); this tool collects those calls in the frames MISSES names.
// Matching: both lists are in drawing order; they are aligned by the raster address and the three screen points.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { Tp7 } from '../js/data/tp7.js';
import { createPart2, PART2_RNG } from '../js/render/part2.js';
import { V } from '../js/render/project.js';

const args = process.argv.slice(2), one = args.includes('--flip') ? +args[args.indexOf('--flip') + 1] : null, all = args.includes('--all');
const cap = JSON.parse(fs.readFileSync(args[0] + '.json', 'utf8'));
const misses = new Map(JSON.parse(fs.readFileSync(args[1], 'utf8')).map((m) => [m.flip, m]));
const logs = new Map();
{
  const b = fs.readFileSync(args[2]);
  for (let o = 0; o + 8 <= b.length;) {
    const h = b.readUInt32LE(o), n = b.readUInt32LE(o + 4); o += 8;
    if (o + h + n > b.length) break;
    const head = JSON.parse(zlib.inflateSync(b.subarray(o, o + h))), rec = zlib.inflateSync(b.subarray(o + h, o + h + n)); o += h + n;
    logs.set(head.flip, { ...head, rec: new Float32Array(rec.buffer.slice(rec.byteOffset, rec.byteOffset + rec.length)) });
  }
}
const rng = { ...PART2_RNG };
const part2 = createPart2(new Tp7(new Uint8Array(fs.readFileSync(path.resolve(import.meta.dirname, '../assets/tribes.tp7')))), { rng });
const girl = cap.events.find((e) => e.what === 'girl');
let girlSeen = false, ethnoT0 = null, lastBlends = 0, mi = 0, fi = -1;
const page = new Uint16Array(64000), LV = 0x44 >> 2;
const tally = {}, count = (k, n = 1) => { tally[k] = (tally[k] || 0) + n; };
const hex = (a) => a.toString(16);
for (const [vt, , , , len, n, , ncams, nblends] of cap.flips) {
  fi++;
  if (n !== 128000 || !len || !ncams) continue;
  const cam = { ...cap.cams[ncams - 1] }, blend = nblends > lastBlends ? cap.blends[nblends - 1] : null;
  lastBlends = nblends;
  while (mi < cap.moves.length && cap.moves[mi].flips - (cap.moves[mi].loop ? 1 : 0) <= fi) mi++;
  const index = mi - 1, file = part2.sceneOf(index);
  if (part2.endScreenOf(index) || !file) continue;
  if (blend && file === 'SCENE8.EXP') { ethnoT0 ??= blend.tick; cam.ethnoTicks = blend.tick - ethnoT0; }
  if (girl && !girlSeen && file === 'GIRL.EXP') { girlSeen = true; Object.assign(rng, { index: girl.index, seed: girl.seed }); }
  const miss = misses.get(fi), log = logs.get(fi);
  if (!miss || !log || (one !== null && one !== fi)) { part2.advance(file, cam, index); if (one !== null && fi > one) break; continue; }
  const ours = []; let prev = null; const writes = [];
  const scan = (out) => { if (prev) for (const [p] of miss.pixels) if (out[p] !== prev[p]) writes.push([p, ours.length - 1, out[p]]); prev = out.slice(); };
  globalThis.LOG = (out, call, obj, bind) => {
    scan(out);
    ours.push({ at: call.raster, mesh: obj && obj.mesh, mat: obj && obj.mat, kind: obj && obj.kind, lit: !!(bind && bind.litTable),
                v: call.tri ? call.tri.map((r) => [r[V.sx], r[V.sy], r[V.w], r[V.uvU], r[V.uvV], r[LV]]) : null });
  };
  part2.draw(page, file, cam, index);
  scan(page);
  globalThis.LOG = null;
  // the original's draws, in the same form
  const theirs = log.draws.map(([at, cw], k) => ({ at, cw, v: [0, 1, 2].map((j) => { const o = k * 48 + j * 16; return [log.rec[o], log.rec[o + 1], log.rec[o + 2], log.rec[o + 3], log.rec[o + 4], log.rec[o + 9]]; }) }));
  const same = (a, b) => a.at === b.at && (!a.v || a.v.every((p, j) => p[0] === b.v[j][0] && p[1] === b.v[j][1]));
  // align with a window: the lists are nearly identical
  const pair = new Array(ours.length).fill(-1), used = new Array(theirs.length).fill(false);
  for (let i = 0, j = 0; i < ours.length; i++) {
    let k = -1;
    for (let d = 0; d < 400 && k < 0; d++) for (const q of d ? [j + d, j - d] : [j]) if (q >= 0 && q < theirs.length && !used[q] && same(ours[i], theirs[q])) { k = q; break; }
    if (k >= 0) { pair[i] = k; used[k] = true; j = k + 1; }
  }
  const order = pair.filter((k) => k >= 0), swaps = order.filter((k, i) => i && k < order[i - 1]).length;
  const back = new Map(pair.map((k, i) => [k, i]));
  const lonelyOurs = pair.flatMap((k, i) => (k < 0 ? [i] : [])), lonelyTheirs = used.flatMap((u, k) => (u ? [] : [k]));
  const causes = {};
  for (const [p, a, b] of miss.pixels) {
    const w1 = writes.filter((w) => w[0] === p), w2 = log.writes.filter((w) => w[0] === p);
    // the first write that is not the same draw with the same value
    let i = 0; while (i < w1.length && i < w2.length && pair[w1[i][1]] === w2[i][1] && w1[i][2] === w2[i][2]) i++;
    const x = w1[i], y = w2[i];
    let why;
    if (x && y && pair[x[1]] === y[1]) why = `same triangle, other colour (${hex(ours[x[1]].at)})`;
    else if (!x && !y) why = 'all writes the same: the page before';
    else {
      const nx = x && ours[x[1]], ny = y && theirs[y[1]];
      const px = x && pair[x[1]] >= 0, py = y && back.has(y[1]);
      // which side has a write the other lacks?
      const skipO = x && (!y || !w2.some((w) => w[1] === pair[x[1]])), skipT = y && (!x || !w1.some((w) => pair[w[1]] === y[1]));
      why = skipO && !skipT ? `only ours covers it (${hex(nx.at)}${px ? '' : ', triangle not theirs'})` : skipT && !skipO ? `only theirs covers it (${hex(ny.at)}${py ? '' : ', triangle not ours'})`
        : skipO && skipT ? `different triangles (${hex(nx.at)}${px ? '' : '!'} / ${hex(ny.at)}${py ? '' : '!'})` : 'order';
    }
    causes[why] = (causes[why] || 0) + 1; count(why);
    if (one !== null) {
      const show = (w, list) => w.map((q) => `${q[1]}:${hex(q[2])}`).join(' ');
      console.log(`${p % 320},${p / 320 | 0} ours ${a.toString(16)} theirs ${b.toString(16)} | ${why}\n   ours ${show(w1)}\n   theirs ${show(w2)}`);
      if (x) console.log('   our draw', x[1], '->', pair[x[1]], JSON.stringify(ours[x[1]]));
      if (y) console.log('   their draw', y[1], '->', back.get(y[1]), JSON.stringify(theirs[y[1]]));
    }
  }
  console.log(`${file.slice(0, -4)} flip ${fi} vt ${vt.toFixed(3)}: ${miss.pixels.length} px; draws ${ours.length}/${theirs.length}, unmatched ${lonelyOurs.length}/${lonelyTheirs.length}, out of order ${swaps}; cw ${hex(theirs[0]?.cw ?? 0)}; ${JSON.stringify(causes)}`);
  if (all || one !== null) {
    for (const i of lonelyOurs.slice(0, 12)) console.log('   only ours', i, JSON.stringify(ours[i]));
    for (const k of lonelyTheirs.slice(0, 12)) console.log('   only theirs', k, hex(theirs[k].at), JSON.stringify(theirs[k].v));
  }
}
console.log(tally);
