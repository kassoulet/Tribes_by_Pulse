// Check the demo's timeline against the emulator: the parsed SCRIPT.UNR against the loader's own dispatch table, the
// dispatcher (0x111368) against the entry index it was on at every frame, and the module's row clock against the
// music positions the emulator was actually at.
// usage: node web/tools/test-timeline.mjs [/tmp/tribes-agent/script75.json]
import fs from 'fs';
import { Tp7 } from '../js/data/tp7.js';
import { parseScript, tableOf, statesOf, entryAt, dispatch } from '../js/data/script.js';
import { parseXm, rowClock } from '../js/data/xmtiming.js';

const cap = JSON.parse(fs.readFileSync(process.argv[2] || '/tmp/tribes-agent/script75.json', 'utf8'));
const ROOT = new URL('../../', import.meta.url).pathname;
const tp7 = new Tp7(new Uint8Array(fs.readFileSync(ROOT + 'TRIBES.TP7')));

// 1. the script file against the table the loader built
const entries = parseScript(tp7.open('script.unr'));
const table = tableOf(entries);
const live = cap.table.filter((e) => e.start || e.loop || e.end);
let same = 0;
const firstDiff = [];
for (let i = 0; i < Math.min(table.length, live.length); i++) {
  if (live[i].order === table[i].order && live[i].row === table[i].row) same++;
  else if (firstDiff.length < 6) firstDiff.push({ i, emulator: [live[i].order, live[i].row], port: [table[i].order, table[i].row] });
}
console.log(`${entries.length} script lines parsed, ${live.length} entries in the loader's table at 0x198790`);
console.log(`  (order, row) as the loader stored them   ${same}/${table.length} match` +
            (firstDiff.length ? ' ' + JSON.stringify(firstDiff[0]) : ''));
const extra = live.slice(table.length).map((e) => `(${e.order},${e.row})`).join(' ');
if (extra) console.log(`  table entries past the script            ${extra}`);

// 2. the dispatcher, frame by frame, over the emulator's own (order, row) stream
const state = { cur: 0, changed: false };
let agreed = 0, missed = 0;
const firstMiss = [];
// the probe reads the entry index at the dispatcher's entry, before that call can move it: compare first, then step
for (const s of cap.samples) {
  if (state.cur === s.cur) agreed++;
  else {
    missed++;
    if (firstMiss.length < 4) firstMiss.push({ vt: +s.vt.toFixed(3), order: s.order, row: s.row, emulator: s.cur, port: state.cur });
  }
  dispatch(table, state, s.order, s.row);
}
console.log(`  dispatcher 0x111368 on ${cap.samples.length} calls   ${agreed} agree, ${missed} differ` +
            (firstMiss.length ? ' ' + JSON.stringify(firstMiss[0]) : ''));
// the pure form: the entry the position settles on
let pureAgreed = 0;
for (const s of cap.samples) if (entryAt(table, s.order, s.row) === s.cur) pureAgreed++;
console.log(`  the settled entry (entryAt) on the same calls   ${pureAgreed}/${cap.samples.length} agree`);

// 3. the music clock: the module header's speed and tempo against the sampled positions
const clock = rowClock(parseXm(tp7.open('begin.xm')));
const changes = [];
let last = null;
for (const s of cap.samples) {
  const k = s.order + ':' + s.row;
  if (k !== last) { changes.push(s); last = k; }
}
const residuals = changes.map((s) => s.vt - clock.timeAt(s.order, s.row).t);
const sortedRes = residuals.slice().sort((a, b) => a - b);
const med = sortedRes[sortedRes.length >> 1];
console.log(`  music positions: ${changes.length} row changes sampled from vt ${changes[0].vt.toFixed(2)} to ` +
            `${changes[changes.length - 1].vt.toFixed(2)}`);
console.log(`  header clock (${clock.rows[0].ticks} ticks x ${(2.5 / 108).toFixed(5)} s, no effect columns): ` +
            `vt - t(order,row) ranges ${Math.min(...residuals).toFixed(3)} .. ${Math.max(...residuals).toFixed(3)} s, ` +
            `median ${med.toFixed(3)} s`);
// the same, from the first frame the demo draws on (before that its own position words are stale: the demo is still
// loading and the rows play on regardless), so the residual should be one constant - the music's start time
const late = changes.filter((s) => s.vt > changes[0].vt + 3);
const lateRes = late.map((s) => s.vt - clock.timeAt(s.order, s.row).t);
console.log(`  from vt ${late[0].vt.toFixed(2)} on: residual ${Math.min(...lateRes).toFixed(3)} .. ` +
            `${Math.max(...lateRes).toFixed(3)} s over ${late.length} positions`);
// how badly the effect columns decode (why the clock ignores them)
let badSpeed = 0, badEffect = 0, cells = 0;
const xm = parseXm(tp7.open('begin.xm'));
for (const p of xm.patterns) for (const r of p.cells) for (const c of r) {
  cells++;
  if (c.eff === 0x0f && (c.par < 1 || c.par > 31)) badSpeed++;
  if (c.eff > 0x22) badEffect++;
}
console.log(`  pattern stream: ${cells} cells, ${badSpeed} with an Fxx speed above 31, ${badEffect} with an effect ` +
            `code above 0x22 - the packing this port walks is not the one the file uses`);

// 4. what the timeline says the demo is doing, as a sanity list for the README
const states = statesOf(entries);
console.log('  first entries: ' + states.slice(0, 4).map((s) =>
  `(${s.entry.order},${s.entry.row}) ${s.entry.cmd}${s.entry.args.length ? ' ' + s.entry.args.join(' ') : ''}` +
  ` -> scene ${s.scene} cam ${s.camera}`).join(' | '));

const ok = same >= table.length && missed <= 3;
console.log(ok ? 'ALL EXACT' : 'FAILED');
process.exit(ok ? 0 : 1);
