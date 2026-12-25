// tribesfi -- the port's row clock against the rows libopenmpt plays, for either module.
//
//   python3 ../moralhardcandy-patched/tools/mptrows.py MODULE.XM > ROWS.json      (system libopenmpt, 48 kHz, 1 ms blocks)
//   node web/tools/cmp-rows.mjs ALEX.XM ROWS.json [RATE]   (the module's name inside web/assets/tribes.tp7; RATE: the output rate
//                                                           ROWS.json was made at, default 48000)
//
// Same (order, row) sequence, and each row's start against the whole-sample tick model player.js uses to follow libopenmpt.
import fs from 'node:fs';
import path from 'node:path';
import { Tp7 } from '../js/data/tp7.js';
import { parseXm, rowClock } from '../js/data/xmtiming.js';

const [name, file, rate = 48000] = process.argv.slice(2);
const tp7 = new Tp7(new Uint8Array(fs.readFileSync(path.resolve(import.meta.dirname, '../assets/tribes.tp7'))));
const { rows } = rowClock(parseXm(tp7.open(name)));
const mpt = JSON.parse(fs.readFileSync(file, 'utf8'));
let same = 0;
while (same < rows.length && mpt.rows[same] && mpt.rows[same][0] === rows[same].order && mpt.rows[same][1] === rows[same].row) same++;
let start = 0, worst = 0, drift = 0;
for (let k = 0; k < same; k++) {
  worst = Math.max(worst, Math.abs(mpt.rows[k][2] - start));
  drift = Math.max(drift, Math.abs(rows[k].t - start));
  start += rows[k].speed * Math.floor(rate * 2.5 / rows[k].bpm) / rate;
}
console.log(`${name}: ${same}/${rows.length} rows in libopenmpt's sequence (it reports ${mpt.rows.length}, then ${JSON.stringify(mpt.rows[same] ?? null)}); ` +
  `row starts within ${worst.toFixed(4)} s of the whole-sample tick model, which is up to ${drift.toFixed(4)} s off the nominal tempo; ` +
  `end ${start.toFixed(4)} s, libopenmpt's duration ${mpt.duration}`);
process.exit(same === rows.length ? 0 : 1);
