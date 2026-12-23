// node web/tools/test-inv.mjs CAPTURE : exp.js `matrixInverse` against 0x13416c itself.
//
// re/invref.py records every (source matrix, stored inverse) pair the original produces in a run, so the port is checked
// on the routine alone - the mesh animation test (test-meshanim.mjs) could only see its effect on 3 captured rows.
import fs from 'fs';
import { matrixInverse } from '../js/data/exp.js';

const CAP = process.argv[2] || process.env.HOME + '/tmp/claude/tribes-agent/inv.json';
const ref = JSON.parse(fs.readFileSync(CAP, 'utf8'));
console.log(`0x13416c: ${ref.pairs.length} pairs, x87 control word ${ref.fpcw === null ? 'unknown' : '0x' + ref.fpcw.toString(16)}` +
  ` (PC ${ref.fpcw === null ? '?' : [24, 53, 64][(ref.fpcw >> 8) & 3]})`);

let pass = 0, differ = 0;
const bad = [];
for (const { in: m, out: want } of ref.pairs) {
  const got = matrixInverse(m);
  for (let k = 0; k < 16; k++) {
    if (Object.is(want[k], got[k])) pass++;
    else { differ++; if (bad.length < 8) bad.push(`[${k}] want ${want[k]} got ${got[k]} (matrix ${m.map(x => +x.toFixed(4))})`); }
  }
}
console.log(`${pass} pass, ${differ} differ`);
for (const b of bad) console.log('  ' + b);
process.exitCode = differ ? 1 : 0;
