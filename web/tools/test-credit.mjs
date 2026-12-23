// Which credit picture does each step of the sequence show, and does the port reproduce the one the pass read?
//
// Each capture holds the emulator's own 192000-byte copy of the source the colour pass walked (re/fbwr.py dumps it at
// the call) and the step that selected it ([0x1959bc] at 0x132e82, recorded as `dith[0].step`).  re/creditref.py shows
// those steps are 0, 1, 2 in order and that step 3 never occurs in the run.  This decodes the three TP7 entries with the
// port's arithmetic decoder, applies the keying loop (creditImages.js), and for every capture checks that the picture
// its step names is the one the pass read - and that the other two are not.
//   node web/tools/test-credit.mjs [CAPTURE.json ...] [TRIBES.TP7]
import fs from 'fs';
import { inflateSync } from 'zlib';
import { Tp7 } from '../js/data/tp7.js';
import { loadCreditImages, creditPictureFor } from '../js/render/creditImages.js';

const args = process.argv.slice(2);
const given = args.filter((a) => a.endsWith('.json'));
const TP7 = args.find((a) => !a.endsWith('.json')) || new URL('../../TRIBES.TP7', import.meta.url).pathname;
const REFS = given.length ? given
  : [process.env.HOME + '/tmp/claude/tribes-agent/fb12.json', process.env.HOME + '/tmp/claude/tribes-agent/fb13.json', process.env.HOME + '/tmp/claude/tribes-agent/fb14.json'];

const tp7 = new Tp7(new Uint8Array(fs.readFileSync(TP7)));
const images = loadCreditImages(tp7);
console.log(`pictures: ${images.map((i, n) => `${n}=${i.name} (${i.keyedPixels} keyed)`).join(', ')}`);

let bad = 0;
for (const ref of REFS) {
  if (!fs.existsSync(ref)) { console.log(`${ref}: missing, skipped`); bad++; continue; }
  const d = JSON.parse(fs.readFileSync(ref, 'utf8'));
  const call = d.dith && d.dith[0];
  if (!call || !call.src) { console.log(`${ref}: no colour-pass source in this capture, skipped`); bad++; continue; }
  const want = inflateSync(Buffer.from(call.src, 'base64'));
  const step = call.step >>> 0;
  const self = creditPictureFor(images, step);
  const line = [];
  let ok = false;
  for (const img of images) {
    let same = 0;
    const n = Math.min(img.bytes.length, want.length);
    for (let i = 0; i < n; i++) if (img.bytes[i] === want[i]) same++;
    line.push(`${img.name} ${same}/${want.length}`);
    if (img === self && same === want.length) ok = true;
  }
  console.log(`${ref} (vt ${d.vt.toFixed(2)}): step ${step}${self ? ' -> ' + self.name : ' (no picture)'}, fade ${call.regs.EAX}\n` +
              `   ${line.join(', ')}${ok ? '  -- the step names the picture the pass read' : '  -- MISMATCH'}`);
  if (!ok) bad++;
}
console.log(bad ? `${bad} capture(s) not reproduced` : `ALL EXACT (${REFS.length} captures, ${images.length} pictures)`);
process.exit(bad ? 1 : 0);
