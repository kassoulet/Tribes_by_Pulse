// node web/tools/test-data.mjs [REFDIR] : decode TRIBES.TP7 with the readable port (web/js/data) and compare every packed entry
// byte for byte with the original decoder's own output: LZSS ('2') against re/lzref.py and arithmetic-coded ('3') against
// re/acref.py (default dirs ~/tmp/claude/tribes-agent/lzref and ~/tmp/claude/tribes-agent/acref, override with REF= / ACREF=).
// '0' entries are stored, so they must come out as the archive bytes themselves. Prints one line per entry and a summary;
// exits 1 if anything differs.
import fs from 'fs';
import { Tp7 } from '../js/data/tp7.js';

const ROOT = new URL('../../', import.meta.url).pathname;
const REF = process.env.REF || process.argv[2] || process.env.HOME + '/tmp/claude/tribes-agent/lzref';
const ACREF = process.env.ACREF || process.env.HOME + '/tmp/claude/tribes-agent/acref';
const bytes = new Uint8Array(fs.readFileSync(ROOT + 'TRIBES.TP7'));
const tp7 = new Tp7(bytes);
let exact = 0, bad = 0, skipped = 0;
const t0 = Date.now();
for (const [key, e] of tp7.entries) {
  if (e.type !== '0' && e.type !== '2' && e.type !== '3') { skipped++; continue; }
  const mine = tp7.open(key);
  if (e.type === '0') {
    const raw = bytes.subarray(e.start, e.end);
    let d = 0; for (let i = 0; i < raw.length; i++) if (raw[i] !== mine[i]) d++;
    if (d || mine.length !== raw.length) { bad++; console.log(e.name, 'stored: differs'); }
    else exact++;
    continue;
  }
  const ref = new Uint8Array(fs.readFileSync((e.type === '3' ? ACREF : REF) + '/' + e.name + '.bin'));
  let d = 0;
  const n = Math.min(ref.length, mine.length);
  for (let i = 0; i < n; i++) if (ref[i] !== mine[i]) d++;
  d += Math.abs(ref.length - mine.length);
  if (d) { bad++; console.log(e.name, 'type ' + e.type, mine.length, 'vs original', ref.length, 'differing bytes', d); }
  else { exact++; console.log(e.name, mine.length, 'bytes exact'); }
}
console.log('entries', tp7.entries.size, 'exact', exact, 'differing', bad, 'skipped (textures, see test-tex.mjs)', skipped, (Date.now() - t0) + ' ms');
if (tp7.entries.size !== 95) console.log('WARNING: expected 95 entries');
process.exit(bad || tp7.entries.size !== 95 ? 1 : 0);
