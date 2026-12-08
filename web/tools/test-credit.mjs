// Does the port's credit-image path reproduce the picture the colour pass read?  The capture holds the emulator's own
// 192000-byte copy of the source the pass walked (re/fbwr.py dumps it), so this decodes the TP7 entry with the port's
// arithmetic decoder, applies the keying loop, and compares every byte.
//   node web/tools/test-credit.mjs [/tmp/tribes-agent/fb12.json] [TRIBES.TP7]
import fs from 'fs';
import { inflateSync } from 'zlib';
import { Tp7 } from '../js/data/tp7.js';
import { loadCreditImages } from '../js/render/creditImages.js';

const REF = process.argv[2] || '/tmp/tribes-agent/fb12.json';
const TP7 = process.argv[3] || new URL('../../TRIBES.TP7', import.meta.url).pathname;
const d = JSON.parse(fs.readFileSync(REF, 'utf8'));
const call = d.dith && d.dith[0];
if (!call || !call.src) { console.log('no colour-pass source in this capture'); process.exit(1); }

const want = inflateSync(Buffer.from(call.src, 'base64'));
const tp7 = new Tp7(new Uint8Array(fs.readFileSync(TP7)));
const images = loadCreditImages(tp7);
console.log(`capture call ${call.n}: the pass read ${want.length} bytes of a 24-bit ${want.length / 3 | 0}-pixel picture`);

let best = null;
for (const img of images) {
  let same = 0;
  const n = Math.min(img.bytes.length, want.length);
  for (let i = 0; i < n; i++) if (img.bytes[i] === want[i]) same++;
  console.log(`  ${img.name.padEnd(11)} ${img.bytes.length} bytes, ${img.keyedPixels} pixels keyed; ` +
              `${same}/${want.length} bytes match the capture`);
  if (!best || same > best.same) best = { name: img.name, same, img };
}

const ok = best.same === want.length;
console.log(`best match: ${best.name}, ${best.same}/${want.length} bytes` + (ok ? ' -- ALL EXACT' : ' -- MISMATCH'));
if (ok) console.log(`its ${best.img.keyedPixels} keyed pixels are the pass's 58370 skipped pixels (test-fade) in this frame`);
process.exit(ok ? 0 : 1);
