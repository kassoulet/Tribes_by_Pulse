// Whole-frame check of the span pixel loops: replay every writer the original executed, in order, and compare the
// resulting 320x200 image with the frame the flip copied out.
//
// The frame has more writers than the ones ported here (the palette pass 0x132e82 also paints pixels), so the check is
// per pixel ownership: the capture records every write with the EIP that made it, and the port is required to
// reproduce exactly the pixels whose *last* writer is one of the ported stores.  The rest are reported by writer, not
// excused silently.
//   node web/tools/test-frame.mjs [/tmp/tribes-agent/fb8.json]
import fs from 'fs';
import { inflateSync } from 'zlib';
import { paintFrame, mergeEvents } from '../js/render/frame.js';

const REF = process.argv[2] || '/tmp/tribes-agent/fb8.json';
const d = JSON.parse(fs.readFileSync(REF, 'utf8'));

// store EIPs of the ported writers:
//   hot loops            0x145276 -> 0x145282, 0x145308 -> 0x145314, 0x145364 -> 0x145370, 0x145eb7 -> 0x145ec8
//   flat runs (0x142876) 0x142c69 / 0x142c79 (dword) / 0x142c84,  0x142d58 / 0x142d68 (dword) / 0x142d73
//   byte-texture span (0x1438da)                      0x144365
const PORTED = new Set([
  0x145282, 0x145314, 0x145370, 0x145ec8,
  0x142c69, 0x142c79, 0x142c84, 0x142d58, 0x142d68, 0x142d73,
  0x144365,
]);

const tables = {};
for (const [k, v] of Object.entries(d.tables)) {
  const b = inflateSync(Buffer.from(v, 'base64'));
  const t = new Uint16Array(0x10000);
  for (let i = 0; i < 0x10000; i++) t[i] = b[2 * i] | (b[2 * i + 1] << 8);
  tables[k] = t;
}
const spanTable = d.spans.map(s => tables[s.tab.toString(16)]);

const tex = {}, pal = {};
for (const [k, v] of Object.entries(d.tex || {})) tex[k] = new Uint8Array(inflateSync(Buffer.from(v, 'base64')));
for (const [k, v] of Object.entries(d.pal || {})) {
  const b = inflateSync(Buffer.from(v, 'base64'));
  const p = new Uint32Array(256);
  for (let i = 0; i < 256; i++) p[i] = b.readUInt32LE(4 * i);
  pal[k] = p;
}

const frameHex = Buffer.from(d.frame.hex, 'hex');
const want = new Uint16Array(64000);
for (let i = 0; i < 64000; i++) want[i] = frameHex[2 * i] | (frameHex[2 * i + 1] << 8);

const events = mergeEvents(d.blocks, d.runs || []);
const out = new Uint16Array(64000);
const n = paintFrame(out, events, { tableForBlock: (b) => spanTable[b.sid], tex, pal, base: d.fb.lo });

// last writer of every pixel, from the capture's write log
// -1 = never written, -2 = written by a byte store (the capture splits 1- and 8-byte stores into bytes and has no
// EIP for them), otherwise the EIP of the last 2- or 4-byte store to that pixel
const owner = new Int32Array(64000).fill(-1);
let logged = 0, bytes = 0;
for (const w of d.writes) {
  const off = w[1], size = w[3], eip = w[4];
  const px = off >> 1;
  if (eip === undefined) { owner[px] = -2; bytes++; continue; }
  owner[px] = eip; logged++;
  if (size === 4) { owner[px + 1] = eip; logged++; }        // a dword store is two pixels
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

const byKind = {};
for (const ev of events) byKind[ev.kind] = (byKind[ev.kind] || 0) + 1;

console.log(`${d.blocks.length} block iterations over ${d.spans.length} spans, ` +
            `${Object.entries(byKind).map(([k, v]) => `${v} ${k}`).join(' + ')} -> ${n} pixels painted, ` +
            `${logged} 16/32-bit writes and ${bytes} byte writes logged`);
console.log(`${mine} pixels are owned by the ported writers, ${other} by other writers` +
            (Object.keys(byWriter).length ? ' (' + Object.entries(byWriter).map(([k, v]) => `${k}: ${v}`).join(', ') + ')' : '') +
            `, ${unowned} never written`);
for (const f of first) console.log(`   (${f[0]},${f[1]}) golden ${f[2]} port ${f[3]}`);
const pass = diff === 0 && mine > 50000;      // and not vacuous: the bulk of the frame has to be the ported writers'
console.log(diff === 0 ? `ALL EXACT on the ported writers (${mine}/${mine})` : `FAILED: ${diff} differ`);
process.exit(pass ? 0 : 1);
