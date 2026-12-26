// tribesfi -- fftest.mjs's checks of the second part, on the default page.
//
// The expected pictures are drawn here, in node, by the same modules the page loads (so another JavaScript engine must give the
// same 64000 pixels), and for some frames they are the emulator's own page flips.
import fs from 'node:fs';
import path from 'node:path';
import { Tp7 } from '../js/data/tp7.js';
import { createPart2Live } from '../js/render/part2live.js';
import { rgbaHash } from './png.mjs';

/** Flips of re/part2ref.py's captures p2 and p3 that are also frames of the player (test-part2live.mjs --pick 3):
 *  [seconds into part 2, scene, camera record or script line, scene time or fade tick, hash of the flip]. */
const EMULATOR_FLIPS = [
  [2.35, 'travel', 0, 96.29999542236328, 1982102100],
  [5.86, 'travel', 0, 254.25, 3652720343],
  [9.2, 'travel', 0, 404.54998779296875, 3874907409],
  [19.43, 'scene7', 4, 215.0399932861328, 2749275421],
  [45.328, 'scene7', 1, 164.39999389648438, 1473162775],
  [67.949, 'scene7', 5, 1583.4000244140625, 1002243856],
  [157.391, 'scene8', 2, 521.3999633789062, 4042654792],
  [167.125, 'scene8', 7, 1267.5, 3883404314],
  [179.326, 'scene8', 6, 2776.199951171875, 1493180794],
  [237.305, 'scene9', 1, 150.8000030517578, 1121390330],
  [251.991, 'scene9', 0, 778.25, 2552233566],
  [263.937, 'scene9', 3, 956.0999755859375, 2208385908],
  [276.43, 'creds', 0, 102.33999633789062, 3961722947],
  [289.955, 'creds', 1, 70.6199951171875, 968913357],
  [303.329, 'creds', 2, 71.05999755859375, 1009784746],
  [315.267, 'endscreen', 62, 194, 101593657],
  [327.001, 'endscreen', 70, 34, 2921375011],
  [336.876, 'endscreen', 76, 84, 2876884842],
];
const SCENES = ['travel', 'scene7', 'scene8', 'girl', 'scene9', 'creds', 'endscreen'];

/** The module that sounds, its row, and the row the port's clock gives for the last sample rendered.  renderedTime is the end of the
 *  block, so half a sample back: ALEX.XM has blocks that end exactly on a row's start. */
const musicOf = (json) => async () => {
  const c = await json('clockSource()');
  const row = c.renderedTime === null ? null : await json(`PLAYER.rowAt(${c.renderedTime - 0.5 / c.rate})`);
  return { c, match: !!row && row.order === c.order && row.row === c.row };
};

export async function part2Checks({ ev, check, sleep, logs, part1 }) {
  const json = async (e) => JSON.parse(await ev(`JSON.stringify(${e})`));
  const node = createPart2Live(new Tp7(new Uint8Array(fs.readFileSync(path.resolve(import.meta.dirname, '../assets/tribes.tp7')))));
  const page = new Uint16Array(64000);
  const [one, two] = await json('PLAYER.parts()');
  const st = await json('PLAYER.state()');
  check(two.module === 'ALEX.XM' && one.end === two.start && st.duration === two.end && Math.abs(two.end - two.start - node.end) < 1e-9,
        `two parts on one time bar: ${one.module} ${one.start.toFixed(2)}-${one.end.toFixed(2)} s, ${two.module} ${two.start.toFixed(2)}-${two.end.toFixed(2)} s`);
  for (let i = 0; i < 300 && await ev('PLAYER.preloaded()') !== true; i++) await sleep(200);
  check(await ev('PLAYER.preloaded()') === true, 'the scenes are loaded and the jumps prepared while the page is paused');

  /** Seek and wait for the picture; returns { state, hash, ms } (ms: the seek itself, in the page). */
  const seek = async (t) => {
    const ms = await ev(`(() => { const t0 = performance.now(); PLAYER.seek(${t}); return performance.now() - t0; })()`);
    return { state: await json('PLAYER.state()'), hash: await ev('PLAYER.hash()'), ms };
  };

  // the emulator's own pictures
  for (const [t, mode, rec, time, want] of EMULATOR_FLIPS) {
    const { state: s, hash } = await seek(two.start + t);
    check(s.live && s.live.mode === mode && (mode === 'endscreen' || s.live.record === rec) && s.live.time === time && hash === want,
          `part 2: ${(two.start + t).toFixed(2)} s, ${mode} t=${time}, equals the emulator's flip (${hash} vs ${want})`);
  }

  // jumps all over part 2, in an order that goes back and forth, with visits to part 1 in between
  const targets = [];
  for (const [k, mode] of SCENES.entries()) {
    const list = node.frames.filter((f) => f.mode === mode);
    for (const at of [0, 0.13, 0.37, 0.61, 0.86, 1]) targets.push({ f: list[Math.round(at * (list.length - 1))], order: (k * 29 + at * 1000 * 7) % 101 });
  }
  targets.sort((a, b) => a.order - b.order);
  const cost = new Map();
  let same = 0, visits = 0;
  for (const [k, { f }] of targets.entries()) {
    if (k % 7 === 3) {
      const { hash } = await seek(part1.t);
      if (hash === part1.hash) visits++; else check(false, `back in part 1 at ${part1.t} s: ${hash} vs ${part1.hash}`);
    }
    node.drawAfterJump(page, f);
    const next = node.frames[f.i + 1], middle = next ? (f.t + Math.min(next.t, f.t + 0.01)) / 2 : f.t + 0.002;   // scene7's last frame lasts 0.7 ms
    const want = rgbaHash(page), { state: s, hash, ms } = await seek(two.start + middle);
    const c = cost.get(f.mode) || cost.set(f.mode, []).get(f.mode);
    c.push(ms);
    if (s.live && s.live.mode === f.mode && hash === want) same++;
    else check(false, `part 2: ${f.mode} frame ${f.i} at ${(two.start + f.t).toFixed(3)} s: ${s.live && s.live.mode}, ${hash} vs node's ${want}`);
  }
  check(same === targets.length && visits > 0, `part 2: ${same}/${targets.length} seeks (6 per scene, shuffled, ${visits} visits to part 1 between them) equal node's frames`);
  console.log('     seek cost in the page: ' + [...cost].map(([m, c]) => `${m} ${(c.reduce((a, b) => a + b) / c.length).toFixed(0)} (worst ${Math.max(...c).toFixed(0)}) ms`).join(', '));

  const box = await json(`(() => { const r = document.getElementById('screen').getBoundingClientRect(); return { w: r.width, h: r.height }; })()`);
  check(Math.abs(box.w / box.h - 4 / 3) < 0.005, `part 2 is shown at ${(box.w / box.h).toFixed(4)} (4:3)`);

  const music = musicOf(json);
  await ev('PLAYER.play()');
  await sleep(2500);                                     // the first Play loads libopenmpt
  // every scene plays in real time: the music leads, the picture keeps up
  for (const [mode, t] of [['travel', 2], ['scene7', 30], ['scene7', 100], ['scene7', 131], ['scene8', 148], ['scene8', 187], ['girl', 205], ['scene9', 240],
                           ['scene9', 259], ['creds', 298], ['endscreen', 310.3]]) {
    await ev(`PLAYER.seek(${two.start + t})`);
    await sleep(700);
    await ev('PLAYER.played(true)');
    const a = await json('({ w: performance.now(), p: PLAYER.state().position })');
    await sleep(mode === 'endscreen' ? 1200 : 4000);
    const b = await json('({ w: performance.now(), p: PLAYER.state().position, all: PLAYER.played() })');
    const s = b.all[mode] || { painted: 0, late: 0, ms: 0, worst: 0, gap: 0 }, wall = (b.w - a.w) / 1000, rate = (b.p - a.p) / wall;
    const m = await music();
    check(m.c.module === 'ALEX.XM' && m.match && Math.abs(rate - 1) < 0.03 && s.painted / wall > 25 && s.late <= s.painted * 0.05,
          `${mode} from ${(two.start + t).toFixed(1)} s: ${(s.painted / wall).toFixed(1)} pictures/s, ${s.late} of ${s.painted} later than 50 ms (longest gap ${s.gap.toFixed(0)}), ` +
          `${(s.ms / s.painted).toFixed(1)} ms each (worst ${s.worst.toFixed(0)}), clock rate ${rate.toFixed(3)}, ${m.c.order}:${m.c.row} ${m.match ? 'as' : 'NOT as'} the row clock`);
  }
  await ev('PLAYER.pause()');
}

/** The music clock in and around part 2, at whatever rate the page's AudioContext runs; `ev`, `check`, `sleep`, `logs` as above. */
export async function part2MusicChecks({ ev, check, sleep, logs }) {
  const json = async (e) => JSON.parse(await ev(`JSON.stringify(${e})`));
  const music = musicOf(json);
  const [, two] = await json('PLAYER.parts()');

  // from part 1 into part 2, playing
  await ev(`PLAYER.seek(${two.start - 2.5})`);
  await ev('PLAYER.play()');
  await sleep(1200);
  let m = await music();
  check(m.c.module === 'BEGIN.XM' && m.c.source === 'music' && m.match, `before the change of part: ${m.c.module} at ${m.c.order}:${m.c.row}, clock ${m.c.source}`);
  const w0 = await ev('performance.now()'), p0 = m.c.picture;
  await sleep(4300);
  m = await music();
  const w1 = await ev('performance.now()'), now = await json('PLAYER.state()');
  const lost = (w1 - w0) / 1000 - (now.position - p0);
  check(m.c.module === 'ALEX.XM' && m.c.source === 'music' && m.match && now.playing && now.live.mode === 'travel' && lost > -0.05 && lost < 0.35,
        `playing on into part 2: ${m.c.module} at ${m.c.order}:${m.c.row}, picture ${now.live.mode} at ${now.position.toFixed(2)} s; the change cost ${(lost * 1000).toFixed(0)} ms`);

  // jumps while playing change the module with the part, both ways
  for (const [t, module] of [[90, 'BEGIN.XM'], [two.start + 150, 'ALEX.XM'], [200, 'BEGIN.XM'], [two.start + 20, 'ALEX.XM'], [two.start + 280, 'ALEX.XM']]) {
    await ev(`PLAYER.seek(${t})`);
    await sleep(1500);
    m = await music();
    check(m.c.module === module && m.c.source === 'music' && m.match && m.c.picture > t && m.c.picture < t + 2.5,
          `seek to ${t.toFixed(1)} s while playing: ${m.c.module} at ${m.c.order}:${m.c.row}, picture ${m.c.picture.toFixed(2)} s`);
  }
  check(m.c.resyncs === 0, `every row change of ALEX.XM fell where the tick model puts it: ${m.c.resyncs} resyncs`);

  // pause
  await ev('PLAYER.pause()');
  const h1 = await ev('PLAYER.hash()'), c1 = await json('clockSource()');
  await sleep(700);
  const h2 = await ev('PLAYER.hash()'), c2 = await json('clockSource()');
  check(c1.source === 'paused' && h1 === h2 && c1.picture === c2.picture && c1.musicPos === c2.musicPos, `pause in part 2 stops picture and music (${c2.picture.toFixed(2)} s, music ${c2.musicPos.toFixed(3)} s)`);

  // the end of the demo
  await ev(`PLAYER.seek(${two.end - 1.5})`);
  await ev('PLAYER.play()');
  await sleep(3500);
  const e1 = await json('PLAYER.state()'), x1 = await json('clockSource()');
  await sleep(400);
  const x2 = await json('clockSource()');
  check(!e1.playing && e1.position === e1.duration && x1.musicPos === x2.musicPos, `the demo ends at ${e1.position.toFixed(2)} s with the module paused`);
  check(logs.length === 0, `no console errors in part 2 (${logs.length}${logs.length ? ': ' + logs.join(' | ') : ''})`);
}
