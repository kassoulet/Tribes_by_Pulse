// Check the port's scanline walk (rowLoop.js) against the emulator's own, triangle by triangle and row by row.
//
// re/rowref.py records, at the four call sites that hand a row to the pixel loops (0x144e39 / 0x144e91 in the first
// half, 0x1450ea / 0x145142 in the second), exactly the state the loops start from:
//   the scanline counter   [0x196314]     -> the row the span is on
//   edi                                     -> the row's address plus 2 * the column the span starts at
//   edx                                     -> the span's width (negative: the loop counts up to 0)
//   [0x1963ac]                              -> the column it stops at
//   the x87 stack's st(4) / st(5)           -> U = u/w and V = v/w at the span's start (long spans) or at the
//                                             sixteenth pixel, u16/w16 (short ones, where the blocks' two ends are
//                                             what the walk leaves there)
// so every row the walk should emit can be compared field by field, and the number of rows too.
// usage: node web/tools/test-rows.mjs [ROWS.json]
import fs from 'fs';
import { vertex, edgeSetup } from '../js/render/edge.js';
import { walkRows, ROW_STRIDE, BLOCK_PIXELS } from '../js/render/rowLoop.js';

const f32 = Math.fround;

const REF = process.argv[2] || process.env.HOME + '/tmp/claude/tribes-agent/rows14.json';
const d = JSON.parse(fs.readFileSync(REF, 'utf8'));
const hex = (s) => new Uint8Array(Buffer.from(s, 'hex'));
const view = (r) => new DataView(hex(r.ws).buffer);
const word = (r, a) => view(r).getUint32(a - 0x1962c0, true);
const refF32 = (r, a) => view(r).getFloat32(a - 0x1962c0, true);

const tris = [];
for (const r of d.recs) {
  if (r.at === 'entry') tris.push({ e: r, rows: [] });
  else if (r.at !== 'done' && tris.length) tris[tris.length - 1].rows.push(r);
}

const bad = { count: 0, order: 0, row: 0, width: 0, left: 0, addr: 0, U: 0, V: 0 };
let rowsRef = 0, rowsPort = 0, firstDiff = null;
const bases = new Set();

for (const t of tris) {
  const V = (k) => vertex(hex(t.e.vhex[k]));
  const setup = edgeSetup(V('EAX'), V('EDX'), V('EBX'));
  const coef = setup.coef;
  // The row table is contiguous, so one row's edi fixes the drawing page's base for the whole triangle.  A long
  // span has already been moved to its left end by the time the pixel loop is called (0x144e7c `lea edi,[edi+edx*2]`),
  // a short one still points at the right end (0x144e39).
  const ref = t.rows;
  const r0 = ref[0];
  const long0 = r0 && r0.at.startsWith('emitlong');
  const base = r0 ? (r0.regs.EDI >>> 0) - word(r0, 0x196314) * ROW_STRIDE -
    2 * (long0 ? word(r0, 0x1963ac) : word(r0, 0x1963ac) - (r0.regs.EDX | 0)) : 0;
  if (r0) bases.add(base);
  const rows = walkRows(setup, (r) => base + r * ROW_STRIDE);
  rowsRef += ref.length;
  rowsPort += rows.length;
  if (rows.length !== ref.length) bad.count++;
  for (let i = 0; i < Math.min(rows.length, ref.length); i++) {
    const got = rows[i], w = ref[i];
    const fails = [];
    if (got.row !== word(w, 0x196314)) fails.push('row');
    if (got.width !== (w.regs.EDX | 0)) fails.push('width');
    if (got.left !== word(w, 0x1963ac)) fails.push('left');
    const long = w.at.startsWith('emitlong');
    if (got.addr + 2 * (long ? got.left : got.right) !== (w.regs.EDI >>> 0)) fails.push('addr');
    // the coordinate the walk leaves on the stack: the span's own for a long span, sixteen pixels along for a short one
    let u = got.u, v = got.v, ww = got.w;
    if (!long) {
      u += f32(coef.duPerPixel * BLOCK_PIXELS);
      v += f32(coef.dvPerPixel * BLOCK_PIXELS);
      ww += f32(coef.dwPerPixel * BLOCK_PIXELS);
    }
    if (!Object.is(u * (1 / ww), w.fp[4])) fails.push('U');
    if (!Object.is(v * (1 / ww), w.fp[5])) fails.push('V');
    for (const f of fails) bad[f]++;
    if (!firstDiff && fails.length) {
      firstDiff = { triangle: tris.indexOf(t), i, fails, at: w.at,
        want: { row: word(w, 0x196314), width: w.regs.EDX | 0, left: word(w, 0x1963ac), edi: w.regs.EDI >>> 0, U: w.fp[4], V: w.fp[5] },
        got: { row: got.row, width: got.width, left: got.left, addr: got.addr + 2 * (w.at.startsWith('emitlong') ? got.left : got.right), U: got.u * (1 / got.w), V: got.v * (1 / got.w) } };   // (long spans; see the u16 note above)
    }
  }
}

const ok = (x) => (x === 0 ? 'exact' : `${x} differ`);
console.log(`${tris.length} triangles, ${rowsRef} rows in the capture, ${rowsPort} walked (vt ${d.vt.toFixed(3)}, drawing page ${[...bases].map((b) => '0x' + (b >>> 0).toString(16)).join('/')})`);
console.log(`  rows per triangle          ${ok(bad.count)}`);
console.log(`  scanline counter           ${ok(bad.row)}`);
console.log(`  span width                 ${ok(bad.width)}`);
console.log(`  left column                ${ok(bad.left)}`);
console.log(`  row address                ${ok(bad.addr)}`);
console.log(`  u/w at the span start      ${ok(bad.U)}`);
console.log(`  v/w at the span start      ${ok(bad.V)}`);
if (firstDiff) console.log('first differing row:', JSON.stringify(firstDiff));
const all = Object.values(bad).reduce((a, b) => a + b, 0);
console.log(all === 0 && rowsRef === rowsPort ? 'ALL EXACT' : `${all} mismatches`);
process.exit(all === 0 && rowsRef === rowsPort ? 0 : 1);
