// tribesfi -- the player's renderer (js/live.js) in node, for the tests: `makeLive(options)` is createLive with the files read from
// web/, `timeline` the script and row clock the player hands it, `drawAt(live, t)` the picture the player shows after a jump to t.
import fs from 'node:fs';
import path from 'node:path';
import { parseScript, tableOf, statesOf } from '../js/data/script.js';
import { parseXm, rowClock } from '../js/data/xmtiming.js';

export const WEB = path.resolve(import.meta.dirname, '..');
globalThis.fetch = async (url) => {
  const b = fs.readFileSync(path.join(WEB, url));
  return { ok: true, arrayBuffer: async () => b.buffer.slice(b.byteOffset, b.byteOffset + b.length), json: async () => JSON.parse(b) };
};
const { createLive } = await import('../js/live.js');
const asset = (n) => new Uint8Array(fs.readFileSync(path.join(WEB, 'assets/timeline', n)));
const entries = parseScript(asset('script.unr'));
export const timeline = { table: tableOf(entries), states: statesOf(entries), clock: rowClock(parseXm(asset('begin.xm'))) };
/** The frames of the 50 MIPS emulator run, for makeLive's `table`. */
export const measuredTable = () => JSON.parse(fs.readFileSync(path.join(WEB, '../re/timeline/scene1-frames.json'), 'utf8')).frames;
export const makeLive = (options) => createLive('.', options);

export const image = { data: new Uint8ClampedArray(256000) };
const canvas = { putImageData() {} };
export const draw = (live, f, jump = true) => live.render(f, timeline, canvas, image, jump);
export function drawAt(live, t) {
  const f = live.frameAt(t);
  return f && { f, info: draw(live, f), hash: fnv(image.data) };
}

/** FNV-1a, as player.js's hash(). */
export function fnv(d) {
  let h = 0x811c9dc5;
  for (let i = 0; i < d.length; i++) h = Math.imul(h ^ d[i], 0x01000193) >>> 0;
  return h;
}
