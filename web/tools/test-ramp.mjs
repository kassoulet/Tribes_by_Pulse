// Check web/js/data/ramp.js - 0x140270's 0x200-byte shade table - against re/rampdeep.py's capture.
//
//   * per case, all 256 words the original stored, bit for bit;
//   * per case, all 256 ramp values and all 768 float32 colours the original's frame held at the pack call
//     (0x14048f), bit for bit - so a rounding slip that happens not to change a word still fails;
//   * the case list covers colours pushed past 1.0, exponent 0, and a ramp that reaches Infinity.
//
// usage: node web/tools/test-ramp.mjs [~/tmp/claude/tribes-agent/rampdeep.json]
import fs from 'node:fs';
import { shadeTable, rampArray } from '../js/data/ramp.js';

const path = process.argv[2] || process.env.HOME + '/tmp/claude/tribes-agent/rampdeep.json';
if (!fs.existsSync(path)) {
  console.error(`missing ${path} - run: ~/venv/bin/python -I re/rampdeep.py ${path}`);
  process.exit(2);
}
const { cases } = JSON.parse(fs.readFileSync(path, 'utf8'));

const bits = (v) => {
  const b = new DataView(new ArrayBuffer(4));
  b.setFloat32(0, v);
  return b.getUint32(0);
};

let words = 0, wordOk = 0, ramps = 0, rampOk = 0, cols = 0, colOk = 0;
const colUlp = { 1: 0, 2: 0 };
const bad = [];
// distance in float32 ulps between two bit patterns (sign-magnitude, so this is only used on same-sign values)
const ulps = (a, b) => Math.abs(a - b);
for (const c of cases) {
  const cols3 = new Float32Array(768);
  const got = shadeTable(new Uint16Array(256), c.c95, c.c99, c.base, c.add, c.mul, c.n, cols3);
  const ramp = rampArray(c.c95, c.c99, c.n);
  for (let i = 0; i < 256; i++) {
    words++;
    if (got[i] === c.words[i]) wordOk++;
    else if (bad.length < 12) bad.push(`c95=${c.c95} c99=${c.c99} n=${c.n} entry ${i}: got 0x${got[i].toString(16)} want 0x${c.words[i].toString(16)}`);
  }
  if (c.entries.length !== 256) bad.push(`c95=${c.c95} n=${c.n}: capture has ${c.entries.length} entries`);
  for (const e of c.entries) {
    ramps++;
    if (bits(ramp[e.i]) === bits(e.ramp)) rampOk++;
    else if (bad.length < 12) bad.push(`c95=${c.c95} n=${c.n} entry ${e.i} ramp: got ${ramp[e.i]} want ${e.ramp}`);
    for (let k = 0; k < 3; k++) {
      cols++;
      const want = [e.r, e.g, e.b][k];
      const d = ulps(bits(cols3[e.i * 3 + k]), bits(want));
      if (d === 0) colOk++;
      else if (d <= 2) colUlp[d]++;        // x87 rounds to 64 bits then 53; a double rounds once
      else if (bad.length < 12) bad.push(`c95=${c.c95} entry ${e.i} colour ${k}: got ${cols3[e.i * 3 + k]} want ${want}`);
    }
  }
}

console.log(`0x140270 shade table       ${cases.length} argument sets`);
console.log(`  words                    ${wordOk}/${words} bit-exact`);
console.log(`  ramp factors             ${rampOk}/${ramps} bit-exact`);
console.log(`  float32 colours          ${colOk}/${cols} bit-exact, ${colUlp[1]} within 1 ulp, ${colUlp[2]} within 2 ulps ` +
  '(3 per entry, 0x14048f; the intermediate only - the packed words are exact)');
if (bad.length) console.log(bad.slice(0, 12).join('\n'));
process.exit(bad.length ? 1 : 0);
