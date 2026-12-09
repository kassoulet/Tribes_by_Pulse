// Check the ported flat filler's setup (web/js/render/flatsetup.js) against the runs the original's 0x142876 wrote.
//
// The capture (re/flatref.py) holds, per 0x142876 call, the three vertex records, the colour, the 16.16 bias, the row
// stride and the first sixteen row-table entries, plus every run the routine painted: the destination byte address,
// the pixel count and the scanline.  The port gets the same three records and must produce the same runs, in order.
//
// usage: node web/tools/test-flat.mjs CAPTURE.json [...]

import fs from 'node:fs';
import { flatRuns } from '../js/render/flatsetup.js';

let tot = 0, bad = 0, calls = 0, badCalls = 0;
let shown = 0;

for (const file of process.argv.slice(2)) {
  const cap = JSON.parse(fs.readFileSync(file, 'utf8'));
  const callsArr = cap.calls;
  if (!callsArr.length) { console.log(`${file}: no flat fills`); continue; }
  const c0 = callsArr[0];
  // the row table is a dword per scanline, 640 apart: table[k] is the address of row k
  const stride = c0.stride;
  const base = c0.table[0];
  const rowTable = new Proxy({}, { get: (_, k) => base + stride * Number(k) });
  // confirm the captured table is the linear one the port assumes
  for (let k = 0; k < c0.table.length; k++) {
    if (c0.table[k] !== base + stride * k) {
      console.log(`  row table not linear at ${k}: ${c0.table[k]} != ${base + stride * k}`);
    }
  }
  for (const c of callsArr) {
    calls++;
    const recs = c.recs.map((r) => ({ x: r.sx, y: r.sy }));
    const got = flatRuns(recs, { rowTable, stride, colour: c.colour, bias: c.bias });
    const want = c.runs;
    tot += want.length;
    if (got.length !== want.length) {
      badCalls++;
      if (shown++ < 6) {
        console.log(`  call: ${got.length} runs, expected ${want.length}` +
                    `  (y ${recs.map((r) => r.y.toFixed(3)).join(' ')})`);
      }
      bad += Math.abs(got.length - want.length);
      continue;
    }
    for (let i = 0; i < want.length; i++) {
      const g = got[i], w = want[i];
      if (g.dst !== w.dst || g.count !== w.count || g.scan !== w.scan) {
        bad++;
        if (shown++ < 6) {
          console.log(`  run ${i}: dst ${g.dst} count ${g.count} scan ${g.scan}` +
                      `  expected dst ${w.dst} count ${w.count} scan ${w.scan}`);
        }
      }
    }
  }
  console.log(`${file}: vt ${cap.vt}, ${callsArr.length} flat fills`);
}

console.log(`\nruns: ${tot}  differing: ${bad}  (${badCalls} calls with the wrong run count)`);
console.log(bad === 0 ? 'ALL EXACT' : 'DIFFERS');
process.exit(bad === 0 ? 0 : 1);
