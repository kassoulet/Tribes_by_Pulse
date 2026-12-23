// Focused check of the colour pass 0x132e82: run web/js/render/colour.js from the state the capture dumped at the
// call (the page before the pass, the 24-bit source image, both fade tables, the fade level) and compare every store
// the original made - address and value - with the framebuffer write log.
//   node web/tools/test-fade.mjs [~/tmp/claude/tribes-agent/fb11.json]
import fs from 'fs';
import { inflateSync } from 'zlib';
import { fadePage, TRANSPARENT } from '../js/render/colour.js';
import { buildFadeBuffer } from '../js/render/fadeTables.js';

const REF = process.argv[2] || process.env.HOME + '/tmp/claude/tribes-agent/fb11.json';
const d = JSON.parse(fs.readFileSync(REF, 'utf8'));
const call = d.dith[0];
if (!call) { console.log('FAIL the capture has no dumped call of 0x132e82'); process.exit(1); }

const unz = (b64) => inflateSync(Buffer.from(b64, 'base64'));
const raw = unz(call.fb);                         // the page as it was before the pass
const page = new Uint16Array(64000);
for (let i = 0; i < 64000; i++) page[i] = raw[2 * i] | (raw[2 * i + 1] << 8);
const src = unz(call.src);

// the patched displacements, read out of the dumped body, name the three arrays
const code = Buffer.from(call.code, 'hex');
const disp = (a) => code.readUInt32LE(a - 0x132e82);
const FB = disp(0x132eed), SRC0 = disp(0x132eb7), T1 = disp(0x132ed0), T2 = disp(0x132ede);
console.log(`call ${call.n}: page ${FB.toString(16)}, source ${SRC0.toString(16)}, tables ${T1.toString(16)} / ${T2.toString(16)}, ` +
            `fade level ${call.regs.EAX}, ${call.regs.EBX} pixels, at write ${call.at}`);
if (FB !== call.fbA + 0xfa00 * 2 || SRC0 !== call.srcA || T2 !== call.tabA) {
  console.log('FAIL the dumped buffers do not line up with the patched displacements'); process.exit(1);
}

if (!call.tab) { console.log('FAIL this capture predates the table dump'); process.exit(1); }
const tab = buildFadeBuffer();                     // built here (fadeTables.js), not read from the capture:
                                                   // dither, the 32-byte gap, colour at 0x10020
if (process.env.TABLES_FROM_CAPTURE) tab.set(unz(call.tab));   // to tell a table bug from a pass bug

const before = page.slice();
fadePage(page, src, tab, call.t1Off, call.regs.EAX);

const cap = d.writes.filter((w) => w.length >= 5 && w[4] === 0x132f36);
let ok = 0, bad = 0, badOff = 0, skipped = 0, wrongSkip = 0;
const first = [];
const seen = new Uint8Array(64000);
for (const w of cap) {
  const i = w[1] >> 1;
  seen[i] = 1;
  if (page[i] === w[2]) ok++;
  else { bad++; if (first.length < 8) first.push([i, w[2], page[i]]); }
}
for (let i = 0; i < 64000; i++) {
  if (seen[i]) continue;
  skipped++;
  if (page[i] !== before[i]) { wrongSkip++; if (first.length < 8) first.push([i, before[i], page[i], 'should be untouched']); }
}
// and the transparency test must account for exactly the same pixels
for (let i = 0; i < 64000; i++) if ((src[3 * i + 1] === TRANSPARENT) !== (seen[i] === 0)) badOff++;

const rep = (label, a, b) => { console.log(`${a === b ? 'ok  ' : 'FAIL'} ${label} ${a}/${b}`); return a === b; };
let pass = true;
pass &= rep('stored pixels match', ok, cap.length);
pass &= rep('skipped pixels unchanged', skipped - wrongSkip, skipped);
pass &= rep('transparency test owns the same set', 64000 - badOff, 64000);
for (const f of first) console.log('   ', f.map((v) => typeof v === 'number' ? v.toString(16) : v).join(' '));
console.log(pass ? 'ALL EXACT' : 'FAILED');
process.exit(pass ? 0 : 1);
