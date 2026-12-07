// node web/tools/test-data.mjs [REFDIR] : decode TRIBES.TP7 with the readable port (web/js/data) and compare every LZSS entry
// ('2') byte for byte with the original decoder's own output (re/lzref.py, default dir /tmp/tribes-agent/lzref or REF=).
// '0' entries are stored, so they must come out as the archive bytes themselves. '3' entries (arithmetic coded) are not ported
// yet and are counted as skipped. Prints one line per entry and a summary; exits 1 if anything differs.
import fs from 'fs';
import { Tp7 } from '../js/data/tp7.js';

const ROOT = new URL('../../', import.meta.url).pathname;
const REF = process.env.REF || process.argv[2] || '/tmp/tribes-agent/lzref';
const bytes = new Uint8Array(fs.readFileSync(ROOT + 'TRIBES.TP7'));
const tp7 = new Tp7(bytes);
let exact = 0, bad = 0, skipped = 0;
const t0 = Date.now();
for (const [key, e] of tp7.entries) {
  if (e.type !== '0' && e.type !== '2') { skipped++; continue; }
  const mine = tp7.open(key);
  if (e.type === '0') {
    const raw = bytes.subarray(e.start, e.end);
    let d = 0; for (let i = 0; i < raw.length; i++) if (raw[i] !== mine[i]) d++;
    if (d || mine.length !== raw.length) { bad++; console.log(e.name, 'stored: differs'); }
    else exact++;
    continue;
  }
  const ref = new Uint8Array(fs.readFileSync(REF + '/' + e.name + '.bin'));
  let d = 0;
  const n = Math.min(ref.length, mine.length);
  for (let i = 0; i < n; i++) if (ref[i] !== mine[i]) d++;
  d += Math.abs(ref.length - mine.length);
  if (d) { bad++; console.log(e.name, 'packed', mine.length, 'vs original', ref.length, 'differing bytes', d); }
  else { exact++; console.log(e.name, mine.length, 'bytes exact'); }
}
console.log('entries', tp7.entries.size, 'exact', exact, 'differing', bad, 'skipped (type 3 / textures)', skipped, (Date.now() - t0) + ' ms');
if (tp7.entries.size !== 95) console.log('WARNING: expected 95 entries');
process.exit(bad || tp7.entries.size !== 95 ? 1 : 0);
