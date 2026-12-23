// Does the port's fade-table builder reproduce the tables the colour pass reads?  re/fbwr.py dumps the pair the pass
// addresses (dither, 32-byte gap, colour) straight out of the emulator's memory; this builds the same layout from the
// two ramps and compares every byte.
//   node web/tools/test-tables.mjs [~/tmp/claude/tribes-agent/fb12.json]
import fs from 'fs';
import { inflateSync } from 'zlib';
import { buildFadeBuffer, T1_OFFSET, TABLE_BYTES } from '../js/render/fadeTables.js';

const REF = process.argv[2] || process.env.HOME + '/tmp/claude/tribes-agent/fb12.json';
const d = JSON.parse(fs.readFileSync(REF, 'utf8'));
const call = d.dith && d.dith[0];
if (!call) { console.log('no colour-pass dump in this capture'); process.exit(1); }

const want = inflateSync(Buffer.from(call.tab, 'base64'));
const got = buildFadeBuffer();
console.log(`capture vt ${d.vt}: dumped ${want.length} bytes, built ${got.length} (colour table at 0x${call.t1Off.toString(16)})`);

const parts = [['dither', 0, TABLE_BYTES], ['gap', TABLE_BYTES, T1_OFFSET], ['colour', T1_OFFSET, T1_OFFSET + TABLE_BYTES]];
let bad = 0;
for (const [name, lo, hi] of parts) {
  let n = 0;
  for (let i = lo; i < hi; i++) if (want[i] !== got[i]) n++;
  console.log(`  ${name.padEnd(7)} ${hi - lo} bytes: ${hi - lo - n}/${hi - lo} identical` + (n ? `, ${n} differ` : ''));
  bad += n;
}
if (call.t1Off !== T1_OFFSET) console.log(`  note: the capture's colour table starts at 0x${call.t1Off.toString(16)}, not 0x${T1_OFFSET.toString(16)}`);
console.log(bad === 0 ? 'ALL EXACT' : `${bad} bytes differ`);
process.exit(bad === 0 ? 0 : 1);
