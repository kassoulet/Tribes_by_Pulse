// Whole-frame check of the span pixel loops: replay every inner-loop iteration the original executed, in order, and
// compare the resulting 320x200 image with the frame the flip copied out.
//
// The frame has more writers than the four hot loops (the palette pass 0x132e82 and the two small variants
// 0x142876 / 0x1438da also paint pixels), so the check is per pixel ownership: the capture records every write with the
// EIP that made it, and the port is required to reproduce exactly the pixels whose *last* writer is one of the four
// loops.  The rest are reported by writer, not excused silently.
//   node web/tools/test-frame.mjs [/tmp/tribes-agent/fb7.json]
import fs from 'fs';
import { inflateSync } from 'zlib';
import { paintFrame } from '../js/render/frame.js';

const REF = process.argv[2] || '/tmp/tribes-agent/fb7.json';
const d = JSON.parse(fs.readFileSync(REF, 'utf8'));

// store EIP of each ported loop body: 0x145276 -> 0x145282, 0x145308 -> 0x145314, 0x145364 -> 0x145370, 0x145eb7 -> 0x145ec8
const PORTED = new Set([0x145282, 0x145314, 0x145370, 0x145ec8]);

const tables = {};
for (const [k, v] of Object.entries(d.tables)) {
  const b = inflateSync(Buffer.from(v, 'base64'));
  const t = new Uint16Array(0x10000);
  for (let i = 0; i < 0x10000; i++) t[i] = b[2 * i] | (b[2 * i + 1] << 8);
  tables[k] = t;
}
const spanTable = d.spans.map(s => tables[s.tab.toString(16)]);

const frameHex = Buffer.from(d.frame.hex, 'hex');
const want = new Uint16Array(64000);
for (let i = 0; i < 64000; i++) want[i] = frameHex[2 * i] | (frameHex[2 * i + 1] << 8);

const out = new Uint16Array(64000);
const n = paintFrame(out, d.blocks, (b) => spanTable[b.sid], d.fb.lo);

// last writer of every pixel, from the capture's write log
// -1 = never written, -2 = written by a byte store (the capture logs the EIP of the 16-bit stores only), otherwise the
// EIP of the last 16-bit store to that pixel
const owner = new Int32Array(64000).fill(-1);
let logged = 0, bytes = 0;
for (const w of d.writes) {
  const px = w[1] >> 1;
  if (w.length >= 5) { owner[px] = w[4]; logged++; }
  else { owner[px] = -2; bytes++; }
}

let mine = 0, diff = 0, other = 0, unowned = 0;
const byWriter = {};
const first = [];
for (let i = 0; i < 64000; i++) {
  const o = owner[i];
  if (o === -1) { unowned++; continue; }
  if (!PORTED.has(o)) {
    other++;
    const k = o === -2 ? 'byte stores' : '0x' + o.toString(16);
    byWriter[k] = (byWriter[k] || 0) + 1; continue;
  }
  mine++;
  if (out[i] !== want[i]) {
    diff++;
    if (first.length < 8) first.push([i % 320, Math.floor(i / 320), want[i].toString(16), out[i].toString(16)]);
  }
}

console.log(`${d.blocks.length} block iterations over ${d.spans.length} spans -> ${n} pixels painted, ` +
            `${logged} 16-bit writes and ${bytes} byte writes logged`);
console.log(`${mine} pixels are owned by the ported loops, ${other} by other writers` +
            (Object.keys(byWriter).length ? ' (' + Object.entries(byWriter).map(([k, v]) => `${k}: ${v}`).join(', ') + ')' : '') +
            `, ${unowned} never written`);
for (const f of first) console.log(`   (${f[0]},${f[1]}) golden ${f[2]} port ${f[3]}`);
const pass = diff === 0 && mine > 50000;      // and not vacuous: the bulk of the frame has to be the ported loops'
console.log(diff === 0 ? `ALL EXACT on the ported writers (${mine}/${mine})` : `FAILED: ${diff} differ`);
process.exit(pass ? 0 : 1);
