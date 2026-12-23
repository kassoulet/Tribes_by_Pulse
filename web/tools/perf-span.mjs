// How long the ported span paths take for one scene-1 frame, against the 25 fps budget (40 ms).
//
// The work is the frame re/fbwr.py captured: 92750 iterations of the four hot span loops, 121 flat runs, 11 byte-texture
// spans, and the colour pass over 64000 pixels.  Each path is timed on its own by replaying the captured events through
// the same ported code test-frame.mjs checks, and the whole rasteriser pass is timed too.
//
// What is measured and what is not: node on this machine, one core, no browser, no canvas, no DOM - the frame buffer is
// a plain Uint16Array reused across runs, so this is the cost of the ported pixel code alone.  It does not include
// presentation, and it does not include the parts of the frame that are still unported (the edge walk's scanline
// coefficients, the fade-table builder, the image loader).
//   node web/tools/perf-span.mjs [~/tmp/claude/tribes-agent/fb12.json] [TRIALS] [REPEATS]
import fs from 'fs';
import { inflateSync } from 'zlib';
import { performance } from 'perf_hooks';
import { paintFrame, mergeEvents, blockState, affineState } from '../js/render/frame.js';
import { drawBlockTexelFold, drawBlockImmediate } from '../js/render/span.js';
import { fadePage } from '../js/render/colour.js';
import { vertex, edgeSetup } from '../js/render/edge.js';

const REF = process.argv[2] || process.env.HOME + '/tmp/claude/tribes-agent/fb12.json';
const TRIALS = +(process.argv[3] || 21);
const REPEATS = +(process.argv[4] || 5);          // frames per trial, to get past the timer's resolution
const d = JSON.parse(fs.readFileSync(REF, 'utf8'));
const unz = (b) => inflateSync(Buffer.from(b, 'base64'));

const tables = {};
for (const [k, v] of Object.entries(d.tables)) {
  const b = unz(v), t = new Uint16Array(0x10000);
  for (let i = 0; i < 0x10000; i++) t[i] = b[2 * i] | (b[2 * i + 1] << 8);
  tables[k] = t;
}
const spanTable = d.spans.map((s) => tables[s.tab.toString(16)]);
const tex = {}, pal = {};
for (const [k, v] of Object.entries(d.tex || {})) tex[k] = new Uint8Array(unz(v));
for (const [k, v] of Object.entries(d.pal || {})) {
  const b = unz(v), p = new Uint32Array(256);
  for (let i = 0; i < 256; i++) p[i] = b.readUInt32LE(4 * i);
  pal[k] = p;
}

const events = mergeEvents(d.blocks, d.runs || []);
const kindCount = {};
for (const ev of events) kindCount[ev.kind] = (kindCount[ev.kind] || 0) + 1;
const only = (k) => events.filter((e) => e.kind === k);
const ctx = { tableForBlock: (b) => spanTable[b.sid], tex, pal, base: d.fb.lo };
const call = d.dith && d.dith[0];
const src = call && unz(call.src), tab = call && unz(call.tab);
const out = new Uint16Array(64000);                 // reused: no allocation inside the timed loops

// re/edgeref.py's walks, if that capture is on disk
const EDGE = process.env.EDGE || process.env.HOME + '/tmp/claude/tribes-agent/edge12.json';
const edgeRecs = fs.existsSync(EDGE) ? JSON.parse(fs.readFileSync(EDGE, 'utf8')).recs.filter((r) => r.at === 'entry') : null;
const edgeVerts = edgeRecs && edgeRecs.map((r) => ['EAX', 'EDX', 'EBX'].map((k) => vertex(Uint8Array.from(Buffer.from(r.verts[k].hex, 'hex')))));

const loops = only('block'), runs = only('flat'), affines = only('affine8');

// the same iteration records, grouped into the runs of consecutive pixels one span draws, so the loops can be timed the
// way a player drives them (one call per span, count = its pixels) instead of one call per pixel
const groups = [];
for (const ev of loops) {
  const b = ev.b;
  const last = groups[groups.length - 1];
  if (last && last.sid === b.sid && last.edi === b.edi && last.n === (b.edx | 0) - last.x0) { last.n++; continue; }
  groups.push({ sid: b.sid, edi: b.edi, x0: b.edx | 0, n: 1, b });
}
const spansShape = groups.map((g) => {
  const b = g.b;
  return {
    inst: { base: (b.edi - d.fb.lo) >> 1, x: g.x0 },
    table: spanTable[b.sid],
    acc: blockState(b),
    n: g.n,
    immediate: b.loop === 0x145eb7,
  };
});
const spanPixels = groups.reduce((a, g) => a + g.n, 0);
const paths = [
  ['hot loops, per span', () => {
    for (const s2 of spansShape) s2.immediate ? drawBlockImmediate(out, s2.inst, s2.acc, s2.table, s2.n)
                                             : drawBlockTexelFold(out, s2.inst, s2.acc, s2.table, s2.n);
  }],
  ['hot loops, per pixel (test-frame shape)', () => paintFrame(out, loops, ctx)],
  ['flat run fill', () => paintFrame(out, runs, ctx)],
  ['byte-texture span', () => paintFrame(out, affines, ctx)],
  ['rasteriser, whole frame', () => paintFrame(out, events, ctx)],
  ['colour pass 0x132e82', () => { if (call) fadePage(out, src, tab, call.t1Off, call.regs.EAX); }],
  ['edge setup, one frame', () => { if (edgeVerts) for (const v of edgeVerts) edgeSetup(v[0], v[1], v[2]); }],
];
if (!edgeVerts) paths.pop();

// the grouped replay must paint exactly what the per-pixel replay paints, or the grouping above is wrong
const a1 = new Uint16Array(64000), a2 = new Uint16Array(64000);
paintFrame(a1, loops, ctx);
for (const s2 of spansShape) s2.immediate ? drawBlockImmediate(a2, s2.inst, s2.acc, s2.table, s2.n)
                                         : drawBlockTexelFold(a2, s2.inst, s2.acc, s2.table, s2.n);
let gdiff = 0;
for (let i = 0; i < 64000; i++) if (a1[i] !== a2[i]) gdiff++;

const res = [];
for (const [name, fn] of paths) {
  for (let i = 0; i < 200; i++) fn();                        // warm the JIT on the real data
  const t = [];
  for (let i = 0; i < TRIALS; i++) {
    const t0 = performance.now();
    for (let j = 0; j < REPEATS; j++) fn();
    t.push((performance.now() - t0) / REPEATS);
  }
  const s = [...t].sort((a, b) => a - b);
  res.push({ name, min: s[0], median: s[s.length >> 1], max: s[s.length - 1], trials: t });
}

const ms = (x) => x.toFixed(3).padStart(7);
console.log(`one scene-1 frame (capture at vt ${d.vt.toFixed(3)}), node ${process.version}, ${TRIALS} trials x ${REPEATS} frames after warm-up`);
console.log(`  work: ${d.blocks.length} span-loop iterations in ${groups.length} spans (${spanPixels} of them painted), ${kindCount.flat | 0} flat runs, ${kindCount.affine8 | 0} byte-texture spans, ` +
            `colour pass over ${call ? call.regs.EBX >>> 0 : 0} pixels${edgeVerts ? `, ${edgeVerts.length} edge-walk setups` : ''}`);
console.log('  path                                 min       median         max');
for (const r of res) console.log(`  ${r.name.padEnd(27)} ${ms(r.min)} ms  ${ms(r.median)} ms  ${ms(r.max)} ms`);

const get = (n) => res.find((r) => r.name === n).median;
const perSpan = get('hot loops, per span'), pass = get('colour pass 0x132e82');
const perPixel = get('hot loops, per pixel (test-frame shape)');
const raster = get('rasteriser, whole frame');
const total = perSpan + pass, painted = 92964;
console.log('');
console.log(`  per span + colour pass       ${total.toFixed(3)} ms of the 40 ms budget (${(100 * total / 40).toFixed(1)} %), ${(40 - total).toFixed(1)} ms left`);
console.log(`  per painted pixel            ${(1e6 * perSpan / painted).toFixed(1)} ns (${painted} pixels painted in this frame)`);
console.log(`  all writers + colour pass    ${(get('flat run fill') + get('byte-texture span') + total).toFixed(3)} ms (adding the flat runs and byte spans)`);
console.log(`  per-pixel replay (test only) ${perPixel.toFixed(3)} ms - frame.js builds one state object per pixel there, so this`);
console.log(`                               is the check harness, not the player: ${(perPixel / perSpan).toFixed(1)}x the per-span figure`);
if (edgeVerts) console.log(`  edge setup (50 walks)        ${get('edge setup, one frame').toFixed(3)} ms for the whole frame`);
console.log(`  grouped replay vs per-pixel replay: ${64000 - gdiff}/64000 words identical` + (gdiff ? ` (${gdiff} differ - grouping wrong)` : ''));
console.log('');
console.log('  spread matters: min-to-median on the whole rasteriser is ' +
            `${(get('rasteriser, whole frame') / res.find((r) => r.name === 'rasteriser, whole frame').min).toFixed(2)}x, ` +
            'the min is the steady-state figure and the median carries the GC pauses of a node process.');
