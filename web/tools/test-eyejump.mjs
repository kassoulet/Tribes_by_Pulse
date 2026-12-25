// tribesfi -- jumps into eyepeop: its picture carries a trail of the frames before it (0x118d17), so a jump has to give the
// picture that playing the scene from its first frame gives.
//
// Draws all frames of the scene in order, then again as jumps: with nothing known of the trail (pageblend.js feedbackFromUnknown),
// shuffled with the trail kept, and after `preload` has walked the scene as the player does while it is paused.
//
// usage: node web/tools/test-eyejump.mjs [--every N]     (N: every Nth frame as a cold jump, default 5)
import fs from 'node:fs';
import path from 'node:path';
import { parseScript, tableOf, statesOf } from '../js/data/script.js';
import { parseXm, rowClock } from '../js/data/xmtiming.js';
import { crc32 } from 'node:zlib';

const WEB = path.resolve(import.meta.dirname, '..');
globalThis.fetch = async (url) => {
  const b = fs.readFileSync(path.join(WEB, url));
  return { ok: true, arrayBuffer: async () => b.buffer.slice(b.byteOffset, b.byteOffset + b.length), json: async () => JSON.parse(b) };
};
const { createLive } = await import('../js/live.js');
const asset = (n) => new Uint8Array(fs.readFileSync(path.join(WEB, 'assets/timeline', n)));
const entries = parseScript(asset('script.unr'));
const timeline = { table: tableOf(entries), states: statesOf(entries), clock: rowClock(parseXm(asset('begin.xm'))) };
const every = process.argv[2] === '--every' ? Number(process.argv[3]) : 5;

const image = { data: new Uint8ClampedArray(256000) }, ctx = { putImageData() {} };
const live = await createLive('.');
const eye = live.frames.map((f, index) => ({ index, ...f })).filter((f) => f.mode === 'eyepeop');
const draw = (f) => { live.render(f, timeline, ctx, image, true); return crc32(image.data); };
const want = eye.map(draw);

let fails = 0;
function jumps(name, list, before = () => {}) {
  let wrong = 0, sum = 0, worst = 0;
  for (const k of list) {
    before();
    const t = performance.now(), got = draw(eye[k]), ms = performance.now() - t;
    sum += ms; worst = Math.max(worst, ms);
    if (got !== want[k]) wrong++;
  }
  fails += wrong;
  console.log(`${name}: ${list.length - wrong}/${list.length} as in sequence, ${(sum / list.length).toFixed(0)} ms each (worst ${worst.toFixed(0)})`);
}
const shuffled = [];
for (let i = 0, r = 1; i < 120; i++) { r = (r * 48271) % 2147483647; shuffled.push(r % eye.length); }
const spread = eye.map((_, k) => k).filter((k) => k % every === 0);
jumps('nothing known of the trail', spread, live.forgetTrail);
live.forgetTrail();
jumps('shuffled', shuffled);
live.forgetTrail();
let slices = 0, longest = 0, total = 0;
for (let more = true; more;) {
  const t = performance.now();
  more = live.preload(timeline);
  const ms = performance.now() - t;
  slices++; total += ms; longest = Math.max(longest, ms);
}
console.log(`preload: ${slices} slices, ${(total / 1000).toFixed(1)} s, longest ${longest.toFixed(0)} ms, heap + buffers ${((process.memoryUsage().rss) / 1e6).toFixed(0)} MB`);
jumps('after preload', shuffled);
console.log(fails ? `FAILED: ${fails}` : 'all passed');
process.exit(fails ? 1 : 0);
