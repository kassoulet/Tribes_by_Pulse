// Whole-triangle check: paint a triangle with the port -- edge walk (edge.js), scanline walk (rowLoop.js), pixel
// loops (span.js) -- and compare every pixel with the drawing the original made.
//
// re/rowref.py dumps the drawing page at the walk's entry (0x14437e) and at its exit (0x14519d / 0x1451a5), so the
// pixels that changed in between are exactly the ones that one triangle wrote, and the material's texel table comes
// with the entry (0x14437f patches the span loops with the material's first dword).
// usage: node web/tools/test-triangles.mjs [ROWS.json]      (needs ROWS.json.buf and ROWS.json.tab)
import fs from 'fs';
import { vertex } from '../js/render/edge.js';
import { drawTriangle, ROW_STRIDE } from '../js/render/rowLoop.js';

const REF = process.argv[2] || process.env.HOME + '/tmp/claude/tribes-agent/rows15.json';
const d = JSON.parse(fs.readFileSync(REF, 'utf8'));
const buf = fs.readFileSync(REF + '.buf');
const tabBytes = fs.readFileSync(REF + '.tab');
const W = 320, H = 200, PIXELS = W * H;
const hex = (s) => new Uint8Array(Buffer.from(s, 'hex'));
const page = (off) => {
  const b = buf.subarray(off, off + 2 * PIXELS);
  const out = new Uint16Array(PIXELS);
  for (let i = 0; i < PIXELS; i++) out[i] = b[2 * i] | (b[2 * i + 1] << 8);
  return out;
};
const table = (off) => {
  const b = tabBytes.subarray(off, off + 0x20000);
  const t = new Uint16Array(0x10000);
  for (let i = 0; i < 0x10000; i++) t[i] = b[2 * i] | (b[2 * i + 1] << 8);
  return t;
};

// group: entry, rows, done
const tris = [];
for (const r of d.recs) {
  if (r.at === 'entry') tris.push({ e: r, rows: [], done: null });
  else if (r.at === 'done') { if (tris.length) tris[tris.length - 1].done = r; }
  else if (tris.length) tris[tris.length - 1].rows.push(r);
}

let changed = 0, wrong = 0, extra = 0, missingPixels = 0, trisBad = 0;
const firstBad = [];
const V = (t, k) => vertex(hex(t.e.vhex[k]));

for (const t of tris) {
  if (!t.done) continue;
  const before = page(t.e.buf), after = page(t.done.buf);
  const out = before.slice();
  drawTriangle(out, V(t, 'EAX'), V(t, 'EDX'), V(t, 'EBX'), (r) => r * ROW_STRIDE, table(t.e.tabOff));
  let tBad = 0, tChanged = 0;
  for (let i = 0; i < PIXELS; i++) {
    const diff = before[i] !== after[i];
    if (diff) tChanged++;
    if (out[i] === after[i]) continue;
    if (diff) { wrong++; tBad++; }
    else { extra++; tBad++; }                       // the port wrote a pixel the original did not
    if (firstBad.length < 8) firstBad.push({ x: i % W, y: (i / W) | 0, want: after[i], got: out[i], originalChanged: diff });
  }
  changed += tChanged;
  if (out.length !== after.length) missingPixels++;
  if (tBad) trisBad++;
}

console.log(`${tris.length} triangles painted from their vertices, ${changed} pixels changed by the original`);
console.log(`  ${PIXELS * tris.length - wrong - extra}/${PIXELS * tris.length} pixels identical to the emulator's drawing`);
if (wrong) console.log(`  ${wrong} pixels differ`);
if (extra) console.log(`  ${extra} pixels written that the original left alone`);
for (const f of firstBad) console.log(`   (${f.x},${f.y}) original ${f.want.toString(16)} port ${f.got.toString(16)}` +
  (f.originalChanged ? '' : '  [original did not touch this pixel]'));
console.log(wrong === 0 && extra === 0 ? 'ALL EXACT' : `${trisBad} triangles differ`);
process.exit(wrong === 0 && extra === 0 ? 0 : 1);
