// Check the affine rasteriser port (affine.js, 0x145386) against the emulator's own walk, row by row and pixel by pixel.
//
// The capture records every iteration of the span loops; the loop 0x145eb7 fires once per pixel, so the first pixel of
// each row carries the row's starting state.  A row is identified by its edi (the row's address plus twice the column
// the span is painted from, which is constant across a row) and its width by that first pixel's edx (negative).
//   the scanline     (edi - page) / 640
//   the right column ((edi - page) % 640) / 2      <- where the span loop starts, painted leftwards
//   the left column  right + edx
//   u / v            esi / ebx with the integer bytes in cl / ch, i.e. the 40-bit walker state (span.js's layout)
// so the whole start state of every row is derived here from the three vertex records and the material, and compared
// with what the original computed.
// The byte-texture variant 0x1438da is the same walk: its capture records one *run* per row of the span loop 0x144346
// instead of one block per pixel, and the run's edi is the pixel just past the row's end (the loop counts x0 up to 0),
// so its right column is (edi - page)/2 - row*320.  It has no mip block, so the setup is asked for mipmapped: false.
// usage: node web/tools/test-affine.mjs [CAPTURE.json] [ENTRY]
import fs from 'fs';
import { affineVertex, affineMaterial, affineSetup, affineRows } from '../js/render/affine.js';

const REF = process.argv[2] || process.env.HOME + '/tmp/claude/tribes-agent/fb15.json';
const ENTRY = Number(process.argv[3] || 0x145386);
const FROM_RUNS = ENTRY === 0x1438da;
const d = JSON.parse(fs.readFileSync(REF, 'utf8'));
const hex = (s) => new Uint8Array(Buffer.from(s, 'hex'));
const lo = d.fb.lo;
// the captured `imm` is the four patched payloads in code order as memory bytes: du (4), duc (1), dv (4), dvc (1)
const le32 = (s, i) => parseInt(s.slice(i, i + 8).match(/../g).reverse().join(''), 16) >>> 0;
const immSteps = (imm) => ({ du: le32(imm, 0), duc: parseInt(imm.slice(8, 10), 16), dv: le32(imm, 10), dvc: parseInt(imm.slice(18, 20), 16) });

// The captured rows of one span.  The loop 0x145eb7 runs 16 pixels at a time, so a row longer than that is several
// blocks with different edi; the *first* block of a row is the one whose edi is the row's right end and whose edx is
// the whole row's width, so rows are grouped by scanline and the first block of each is the row's start state.
function capturedRows(blocks) {
  const rows = [];
  let lastRow = null;
  for (const b of blocks) {
    const width = -(b.edx | 0);
    const endPx = (b.edi - lo) >> 1;              // linear pixel index, not (row, column): a row that runs off one
    const startPx = endPx - width;                // side of the page is the same memory as the row above it
    const row = (startPx / 320) | 0;              // the row is the one the span *starts* in: a span that ends on a
    if (row === lastRow) continue;                // row boundary ends at the next row's column 0, not in it
    lastRow = row;
    rows.push({ row, startPx, endPx, width, u: b.esi >>> 0, uc: b.ecx & 0xff,
                v: b.ebx >>> 0, vc: (b.ecx >>> 8) & 0xff, imm: b.imm });
  }
  return rows;
}

// the captured rows of one span of the byte-texture variant: one run per row
function capturedRuns(runs) {
  return runs.map((r) => {
    const width = -(r.x0 | 0);
    const px = (r.edi - lo) >> 1;
    const startPx = px - width;
    return { row: (startPx / 320) | 0, startPx, endPx: px, width, u: r.u >>> 0, uc: r.ecx & 0xff,
             v: r.ebx >>> 0, vc: (r.ecx >>> 8) & 0xff, imm: r.step };
  });
}

let spans = 0, spansFlat = 0, spansMips = 0, spansOther = 0;
let rowsRef = 0, rowsPort = 0, rowsCaptured = 0;
const bad = { spans: 0, count: 0, 'start column': 0, 'end column': 0, u: 0, v: 0, step: 0 };
const byConfig = { 1: { ref: 0, bad: 0 }, 2: { ref: 0, bad: 0 } };
let first = null;
const spansByIndex = new Map(d.spans.map((s, i) => [i, s]));

for (const [sid, s] of spansByIndex) {
  if (s.entry !== ENTRY) continue;
  const blocks = FROM_RUNS ? null : d.blocks.filter((b) => b.sid === sid);
  const runs = FROM_RUNS ? (d.runs || []).filter((r) => r.kind === 'affine8' && r.sid === sid) : null;
  if (FROM_RUNS ? !runs.length : !blocks.length) continue;
  spans++;
  const V = (k) => affineVertex(hex(s.verts[k].hex));
  const setup = affineSetup(V(0), V(1), V(2), affineMaterial(hex(s.mat || '')), { mipmapped: !FROM_RUNS });
  if (setup.path !== 'rows') { spansFlat++; continue; }
  if (setup.scale !== 1) spansMips++;
  const rows = affineRows(setup, (r) => lo + r * 640);
  const ref = FROM_RUNS ? capturedRuns(runs) : capturedRows(blocks);
  rowsCaptured += ref.length;
  rowsRef += ref.length;
  rowsPort += rows.length;
  const cfg = byConfig[setup.config];
  cfg.ref += ref.length;
  let spanBad = 0;
  if (rows.length !== ref.length) { bad.count++; spanBad++; }
  for (let i = 0; i < Math.min(rows.length, ref.length); i++) {
    const got = rows[i], w = ref[i];
    const fails = [];
    const startPx = (got.addr - lo) / 2 + got.left, endPx = startPx + got.width;
    if (startPx !== w.startPx) fails.push('start column');
    if (endPx !== w.endPx) fails.push('end column');
    if (got.u.step !== w.u || got.u.integer !== w.uc) fails.push('u');
    if (got.v.step !== w.v || got.v.integer !== w.vc) fails.push('v');
    const st = w.imm ? immSteps(w.imm) : null;
    if (st && (setup.steps.du !== st.du || setup.steps.duc !== st.duc || setup.steps.dv !== st.dv || setup.steps.dvc !== st.dvc)) fails.push('step');
    for (const f of fails) bad[f]++;
    if (fails.length) {
      spanBad++;
      if (!first) first = { span: sid, config: setup.config, i, fails, want: w, got: { row: got.row, startPx, endPx, u: [got.u.step, got.u.integer], v: [got.v.step, got.v.integer] } };
    }
  }
  if (spanBad) { bad.spans++; cfg.bad += spanBad; }
}

const ok = (x) => (x === 0 ? 'exact' : `${x} differ`);
console.log(`${spans} spans at entry 0x${ENTRY.toString(16)} (${spansFlat} flat/edge-on, ${spansMips} with a mip), ` +
            `${rowsCaptured} rows in the capture, ${rowsPort} walked`);
console.log(`  spans whose row count differs  ${ok(bad.count)}`);
console.log(`  start column                   ${ok(bad['start column'])}`);
console.log(`  end column                     ${ok(bad['end column'])}`);
console.log(`  u at the row start             ${ok(bad.u)}`);
console.log(`  v at the row start             ${ok(bad.v)}`);
console.log(`  per-pixel step immediate       ${ok(bad.step)}`);
console.log(`  config 1: ${byConfig[1].ref} rows, ${byConfig[1].bad} differing;  config 2: ${byConfig[2].ref} rows, ${byConfig[2].bad} differing`);
if (first) console.log('first differing row:', JSON.stringify(first));
const all = bad.count + bad['start column'] + bad['end column'] + bad.u + bad.v + bad.step;
console.log(all === 0 && rowsRef === rowsPort ? 'ALL EXACT' : `${all} mismatches, ${bad.spans} of ${spans} spans`);
process.exit(all === 0 && rowsRef === rowsPort ? 0 : 1);
