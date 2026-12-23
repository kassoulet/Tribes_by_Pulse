// Whole-frame check: replay every writer the original executed, in order, and compare the resulting 320x200 image with
// the frame the flip copied out - all 64000 pixels, none sampled.
//
// The perspective family (entry 0x14437e) is painted the way the port now does it: each of those spans is handed to
// edge.js + rowLoop.js as three vertex records and the material's texel table, so its pixels come from the triangle,
// not from the capture (NO_TRIANGLES=1 replays its captured blocks instead, for comparison).  The flat filler
// 0x142876 is painted the same way since flatsetup.js: its span's three records go to flatRuns() and the runs it
// returns are what get filled - only the first run of each call is kept in the event list, for its place in the frame.
// The other two writers are still replayed from the capture's starting states: the byte-texture span of 0x1438da and
// the second perspective walk 0x145386.  Ordered by the number of framebuffer writes each writer had made
// when it started, then the colour pass 0x132e82, which is the frame's last writer.
//   node web/tools/test-frame.mjs [~/tmp/claude/tribes-agent/fb12.json]
import fs from 'fs';
import { inflateSync } from 'zlib';
import { paintFrame, mergeEvents } from '../js/render/frame.js';
import { vertex, edgeSetup } from '../js/render/edge.js';
import { affineVertex, affineMaterial, affineSetup, affineRows } from '../js/render/affine.js';
import { walkRows, ROW_STRIDE } from '../js/render/rowLoop.js';
import { fadePage } from '../js/render/colour.js';
import { buildFadeBuffer } from '../js/render/fadeTables.js';
import { flatRuns } from '../js/render/flatsetup.js';
import { Tp7 } from '../js/data/tp7.js';
import { loadCreditImages, creditPictureFor } from '../js/render/creditImages.js';
import { creditLevel } from '../js/render/creditFade.js';
import { encodePng, fnv1a } from './png.mjs';

const REF = process.argv[2] || process.env.HOME + '/tmp/claude/tribes-agent/fb11.json';
const d = JSON.parse(fs.readFileSync(REF, 'utf8'));
const unz = (b64) => inflateSync(Buffer.from(b64, 'base64'));

// store EIPs, for the per-writer breakdown of a failure
const NAMES = {
  0x145282: 'loop 0x145276', 0x145314: 'loop 0x145308', 0x145370: 'loop 0x145364', 0x145ec8: 'loop 0x145eb7',
  0x142c69: 'run fill', 0x142c79: 'run fill', 0x142c84: 'run fill',
  0x142d58: 'run fill', 0x142d68: 'run fill', 0x142d73: 'run fill',
  0x144365: 'byte-texture span', 0x132f36: 'colour pass 0x132e82',
};

const tables = {};
for (const [k, v] of Object.entries(d.tables)) {
  const b = unz(v);
  const t = new Uint16Array(0x10000);
  for (let i = 0; i < 0x10000; i++) t[i] = b[2 * i] | (b[2 * i + 1] << 8);
  tables[k] = t;
}
const spanTable = d.spans.map(s => tables[s.tab.toString(16)]);

const tex = {}, pal = {};
for (const [k, v] of Object.entries(d.tex || {})) tex[k] = new Uint8Array(unz(v));
for (const [k, v] of Object.entries(d.pal || {})) {
  const b = unz(v);
  const p = new Uint32Array(256);
  for (let i = 0; i < 256; i++) p[i] = b.readUInt32LE(4 * i);
  pal[k] = p;
}

const frameHex = Buffer.from(d.frame.hex, 'hex');
const want = new Uint16Array(64000);
for (let i = 0; i < 64000; i++) want[i] = frameHex[2 * i] | (frameHex[2 * i + 1] << 8);

// the perspective family, painted from the vertices: its block events (one per pixel) are replaced by one event per
// scanline, each placed where that row's first pixel was written
const TRI_ENTRY = 0x14437e;
const hexBytes = (s) => { const b = new Uint8Array(s.length >> 1); for (let i = 0; i < b.length; i++) b[i] = parseInt(s.slice(2 * i, 2 * i + 2), 16); return b; };
const triSid = new Set();
const rowEvents = [];
if (!process.env.NO_TRIANGLES) {
  d.spans.forEach((s, i) => {
    if (s.entry !== TRI_ENTRY || !s.verts) return;
    const blocks = d.blocks.filter((b) => b.sid === i);
    if (!blocks.length) return;
    const V = (k) => vertex(hexBytes(s.verts[k].hex));
    const setup = edgeSetup(V(0), V(1), V(2));
    const rowAt = new Map();
    for (const b of blocks) {
      const row = (((b.edi - d.fb.lo) + 2 * (b.edx | 0)) / ROW_STRIDE) | 0;
      const prev = rowAt.get(row);
      if (prev === undefined || b.at < prev) rowAt.set(row, b.at);
    }
    for (const row of walkRows(setup, (r) => r * ROW_STRIDE)) {
      const at = rowAt.get(row.row);
      if (at === undefined) continue;
      rowEvents.push({ at, row, coef: setup.coef, table: spanTable[i] });
    }
    triSid.add(i);
  });
}

// the affine family 0x145386, likewise painted from its vertex records (NO_AFFINE=1 replays its captured blocks)
const AFF_ENTRY = 0x145386;
const affSid = new Set();
const affEvents = [];
if (!process.env.NO_AFFINE) {
  d.spans.forEach((s, i) => {
    if (s.entry !== AFF_ENTRY || !s.verts || !s.mat) return;
    const blocks = d.blocks.filter((b) => b.sid === i);
    if (!blocks.length) return;
    const V = (k) => affineVertex(hexBytes(s.verts[k].hex));
    const setup = affineSetup(V(0), V(1), V(2), affineMaterial(hexBytes(s.mat)));
    if (setup.path !== 'rows') return;                    // flat / edge-on: replayed instead
    const rowAt = new Map();
    for (const b of blocks) {
      const row = (((b.edi - d.fb.lo) + 2 * (b.edx | 0)) / ROW_STRIDE) | 0;
      const prev = rowAt.get(row);
      if (prev === undefined || b.at < prev) rowAt.set(row, b.at);
    }
    let used = 0;
    for (const row of affineRows(setup, (r) => r * ROW_STRIDE)) {
      const at = rowAt.get(row.row);
      if (at === undefined) continue;
      affEvents.push({ at, ...row, ...setup.steps, table: spanTable[i] });
      used++;
    }
    if (used) affSid.add(i);          // a span that derives no row keeps its captured blocks
  });
}

// the byte-texture affine family 0x1438da: the same routine with its globals 0x19c lower, no mip block and the span
// loop 0x144346.  Its rows are derived too; the run records only supply the table and palette addresses and where the
// row's first pixel was written (NO_AFFINE=1 replays the captured starting states)
if (!process.env.NO_AFFINE) {
  d.spans.forEach((s, i) => {
    if (s.entry !== 0x1438da || !s.verts || !s.mat) return;
    const runs = (d.runs || []).filter((r) => r.kind === 'affine8' && r.sid === i);
    if (!runs.length) return;
    const V = (k) => affineVertex(hexBytes(s.verts[k].hex));
    const setup = affineSetup(V(0), V(1), V(2), affineMaterial(hexBytes(s.mat)), { mipmapped: false });
    if (setup.path !== 'rows') return;
    const runAt = new Map();
    for (const r of runs) {
      const px = (r.edi - d.fb.lo) >> 1;
      runAt.set(px, r);
    }
    let used = 0;
    for (const row of affineRows(setup, (r) => r * ROW_STRIDE)) {
      // the byte-texture loop counts x0 up to 0, so the captured edi is the row's *last* pixel
      const r = runAt.get(row.addr / 2 + row.left + row.width);
      if (!r) continue;
      affEvents.push({ at: r.at, ...row, ...setup.steps, byteTex: true, tex: r.tex, pal: r.pal });
      used++;
    }
    if (used) affSid.add(i);
  });
}

// the flat fillers 0x142876: their runs are computed from the call's three vertex records (flatsetup.js), so only the
// first run of each call goes into the event list and the whole polygon is painted there.
const flatVerts = new Map();
for (const r of d.runs || []) {
  if (r.kind !== 'flat' || flatVerts.has(r.sid)) continue;
  const sp = d.spans[r.sid];
  if (!sp || sp.entry !== 0x142876) continue;
  flatVerts.set(r.sid, sp.verts.map((v) => {
    const b = Buffer.from(v.hex, 'hex');
    return { x: b.readFloatLE(0x20), y: b.readFloatLE(0x24) };
  }));
}
const FLAT_BIAS = 1.5 * 2 ** 36;          // [0x196154]
const flatCache = new Map();
const flatRunsOf = (r) => {
  const verts = flatVerts.get(r.sid);
  if (!verts) return null;
  if (!flatCache.has(r.sid)) {
    flatCache.set(r.sid, flatRuns(verts, { rowTable: (s) => d.fb.tbl[s], stride: 640, colour: r.colour,
                                             bias: FLAT_BIAS }));
  }
  return flatCache.get(r.sid);
};
const seenFlat = new Set();

// the rasteriser's writers, in the order the original ran them
const events = mergeEvents(d.blocks.filter((b) => !triSid.has(b.sid) && !affSid.has(b.sid)),
                           (d.runs || []).filter((r) => !(r.kind === 'affine8' && affSid.has(r.sid)))
                             .filter((r) => r.kind !== 'flat' || (!seenFlat.has(r.sid) && !!seenFlat.add(r.sid))),
                           rowEvents, affEvents);
const out = new Uint16Array(64000);
const painted = paintFrame(out, events, { tableForBlock: (b) => spanTable[b.sid], tex, pal, base: d.fb.lo,
                                          flatRunsOf });

// then the colour pass, which converts the page in place from the 24-bit source with its two fade tables
const call = d.dith && d.dith[0];
let _credit = null;
function creditSource() {   // the picture this frame composites: the one the capture's step names (creditImages.js)
  if (_credit) return _credit;
  const tp7 = new Tp7(new Uint8Array(fs.readFileSync(new URL('../../TRIBES.TP7', import.meta.url).pathname)));
  const img = creditPictureFor(loadCreditImages(tp7), call.step || 0);
  _credit = img.bytes;
  console.error(`credit step ${call.step}: ${img.name}`);
  return _credit;
}
// the fade level: computed from the ported curve (creditFade.js) out of the capture's counter `r` and the step's `t0`,
// then compared with the eax the original passed.  Older captures (fbwr.py) carry no r/t0, so they fall back to eax.
let level = call ? call.regs.EAX : 0;
if (call && call.r !== undefined && call.t0 !== undefined) {
  level = creditLevel(call.r, call.t0);
  if (level !== call.regs.EAX) console.error(`fade level: computed ${level} from r=${call.r} t0=${call.t0}, original used ${call.regs.EAX}`);
  else console.error(`fade level ${level} computed from r=${call.r} t0=${call.t0} = original's eax`);
}
if (call) {
  const tab = buildFadeBuffer();     // the fade tables are built from their two ramps here (fadeTables.js),
  if (process.env.TABLES_FROM_CAPTURE) tab.set(unz(call.tab));   // not read from the capture
  const src = process.env.SRC_FROM_CAPTURE ? unz(call.src) : creditSource();   // the picture, decoded+keyed here
  fadePage(out, src, tab, call.t1Off, level);
}

// last writer of every pixel, for reporting
const owner = new Int32Array(64000).fill(-1);
for (const w of d.writes) {
  const px = w[1] >> 1;
  owner[px] = w.length >= 5 ? w[4] : -2;
  if (w.length >= 5 && w[3] === 4) owner[px + 1] = w[4];
}

let diff = 0, unowned = 0;
const byWriter = {};
const first = [];
for (let i = 0; i < 64000; i++) {
  const o = owner[i];
  if (o === -1) unowned++;
  if (out[i] === want[i]) continue;
  diff++;
  const k = o === -1 ? 'never written' : o === -2 ? 'byte store' : NAMES[o] || '0x' + o.toString(16);
  byWriter[k] = (byWriter[k] || 0) + 1;
  if (first.length < 8) first.push([i % 320, Math.floor(i / 320), want[i].toString(16), out[i].toString(16), k]);
}

const rowsDiff = new Map();
for (let i = 0; i < 64000; i++) if (out[i] !== want[i]) { const r = (i / 320) | 0; rowsDiff.set(r, (rowsDiff.get(r) || 0) + 1); }

// EXPORT=<dir>: write the port's own frame as a PNG (the player paints these) plus a sidecar the player test hashes
if (process.env.EXPORT) {
  const dir = process.env.EXPORT;
  const rgba = new Uint8Array(64000 * 4);
  for (let i = 0; i < 64000; i++) {
    const p = out[i];
    rgba[4 * i] = ((p >> 11) & 0x1f) << 3 | ((p >> 11) & 0x1f) >> 2;
    rgba[4 * i + 1] = ((p >> 5) & 0x3f) << 2 | ((p >> 5) & 0x3f) >> 4;
    rgba[4 * i + 2] = (p & 0x1f) << 3 | (p & 0x1f) >> 2;
    rgba[4 * i + 3] = 255;
  }
  fs.mkdirSync(dir, { recursive: true });
  const name = process.env.EXPORT_NAME || `f${Math.round((d.vt || 0) * 1000)}`;
  fs.writeFileSync(`${dir}/${name}.png`, encodePng(320, 200, rgba));
  fs.writeFileSync(`${dir}/${name}.json`, JSON.stringify({ t: d.vt, file: `${name}.png`, hash: fnv1a(rgba), exact: diff === 0 }) + '\n');
  console.log(`wrote ${dir}/${name}.png (t=${d.vt}, ${diff === 0 ? 'exact' : `${diff} differ`})`);
}

const byKind = {};
for (const ev of events) byKind[ev.kind] = (byKind[ev.kind] || 0) + 1;
console.log(`${triSid.size} of ${d.spans.length} spans painted from their vertices (${rowEvents.length} rows), ` +
            `${d.blocks.length - d.blocks.filter((b) => triSid.has(b.sid)).length} block iterations replayed, ` +
            `${Object.entries(byKind).map(([k, v]) => `${v} ${k}`).join(' + ')}, ` +
            `colour pass fade ${call ? level : '-'} -> ${painted} pixels painted, then converted`);
console.log(`${64000 - diff}/64000 pixels exact` + (diff ? `, ${diff} differ` : '') + (unowned ? `, ${unowned} never written` : ''));
for (const f of first) console.log(`   (${f[0]},${f[1]}) golden ${f[2]} port ${f[3]}  [${f[4]}]`);
if (diff) console.log('rows with differences: ' + [...rowsDiff].slice(0, 12).map(([r, n]) => `row ${r}: ${n}`).join(', ') + (rowsDiff.size > 12 ? `, ... ${rowsDiff.size} rows` : ''));
if (diff) console.log('differing pixels by last writer: ' +
                      Object.entries(byWriter).map(([k, v]) => `${k}: ${v}`).join(', '));
console.log(diff === 0 ? 'ALL EXACT (64000/64000)' : `FAILED: ${diff} differ`);
process.exit(diff === 0 ? 0 : 1);
