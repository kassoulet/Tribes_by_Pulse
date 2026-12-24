// tribesfi -- the triangle rasterisers against the original's own, called one triangle at a time (re/triref.py).
//
//   node web/tools/test-tri.mjs make IN.json [TRI.bin] [N]     triangles: from a re/part2tri.py log (every one that is a sliver, and N of
//                                                              the others) or, without a log, N random ones, most of them thin
//   ~/venv/bin/python -I re/triref.py IN.json OUT.json
//   node web/tools/test-tri.mjs check IN.json OUT.json [-v]
import fs from 'node:fs';
import zlib from 'node:zlib';
import { affineSetup, affineRows } from '../js/render/affine.js';
import { flatRuns, BIAS_16 } from '../js/render/flatsetup.js';
import { drawTriangle } from '../js/render/rowLoop.js';
import { drawLitTriangle, drawGouraudTriangle } from '../js/render/littexture.js';
import { drawAffineByteSpan, drawBlockImmediate, fillRun } from '../js/render/span.js';

const [mode, IN, OUT, last] = process.argv.slice(2), F = Math.fround;
const AT = { FLAT: 0x142876, BYTE: 0x1438da, PERSP: 0x14437e, WORD: 0x145386, LIT: 0x149fa6, GOURAUD: 0x14ac82 };
const thin = (v) => { const [a, d, b] = v; return Math.abs((d[0] - a[0]) * (b[1] - a[1]) - (b[0] - a[0]) * (d[1] - a[1])) < 1.5
  || [[a, d], [a, b], [d, b]].some(([p, q]) => Math.abs(p[1] - q[1]) < 0.03); };
if (mode === 'make') {
  const list = [], log = OUT && fs.existsSync(OUT) ? OUT : null, N = +(last ?? (log ? 2000 : OUT ?? 5000));
  if (log) {
    const b = fs.readFileSync(log), rest = [];
    for (let o = 0; o + 8 <= b.length;) {
      const h = b.readUInt32LE(o), n = b.readUInt32LE(o + 4); o += 8;
      if (o + h + n > b.length) break;
      const { draws } = JSON.parse(zlib.inflateSync(b.subarray(o, o + h))), z = zlib.inflateSync(b.subarray(o + h, o + h + n)); o += h + n;
      const r = new Float32Array(z.buffer.slice(z.byteOffset, z.byteOffset + z.length));
      draws.forEach(([at], k) => {
        if (!Object.values(AT).includes(at)) return;
        const v = [0, 1, 2].map((j) => { const q = k * 48 + j * 16, lv = r[q + 9]; return [r[q], r[q + 1], r[q + 2], r[q + 3], r[q + 4], Math.abs(lv) < 1e6 ? lv : 0]; });
        (thin(v) ? list : rest).push({ at, v });
      });
    }
    let seed = 1; const rnd = (n) => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) % n;
    console.log('slivers', list.length, 'others', rest.length);
    const cap = 12000; while (list.length > cap) { list[rnd(list.length)] = list.at(-1); list.pop(); }
    for (let i = 0; i < N && rest.length; i++) list.push(rest[rnd(rest.length)]);
  } else {
    let s = 7; const R = () => (s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 2 ** 32;
    for (let i = 0; i < N; i++) {
      const x = R() * 300, y = R() * 180, size = [3, 40, 150][i % 18 / 6 | 0], flat = R() < 0.6;
      const v = [0, 1, 2].map(() => [F(Math.max(0, x + (R() - 0.5) * size)), F(Math.max(0, y + (flat ? (R() - 0.5) * 0.05 : (R() - 0.5) * size))), F(1000 + R() * 9000), F(R() * 255), F(R() * 255), F(R() * 255)]);
      if (R() < 0.2) v[1][1] = v[0][1];
      list.push({ at: Object.values(AT)[i % 6], v });
    }
  }
  fs.writeFileSync(IN, JSON.stringify(list)); console.log(list.length, 'triangles'); process.exit(0);
}
const list = JSON.parse(fs.readFileSync(IN)), want = JSON.parse(fs.readFileSync(OUT));
const M = 156, page = new Uint16Array(320 * 512), rows = (r) => 2 * 320 * (r + M);
const words = Uint16Array.from({ length: 65536 }, (_, i) => i ^ 0x5a5a);
const bytes = new Uint8Array(words.buffer), palette = Uint32Array.from({ length: 256 }, (_, i) => (i * 0x101) ^ 0x5a5a);   // triref.py points the byte routines at the same memory
const res = {};
list.forEach(({ at, v }, k) => {
  const name = Object.keys(AT).find((n) => AT[n] === at), s = (res[name] ||= { n: 0, same: 0, faults: 0, bad: [] });
  if (!want[k]) { s.faults++; return; }
  page.fill(0);
  const p = v.map(([x, y, w, u, tv, level]) => ({ x, y, w, u, v: tv, level }));
  if (at === AT.FLAT) for (const r of flatRuns(p, { rowTable: rows, stride: 640, bias: BIAS_16 })) fillRun(page, { px: r.dst >>> 1, align2: (r.dst & 2) !== 0 }, r.count, 0xffff);
  else if (at === AT.PERSP) drawTriangle(page, p[0], p[1], p[2], rows, words);
  else if (at === AT.LIT) drawLitTriangle(page, p, bytes.subarray(0, 65536), words, rows);
  else if (at === AT.GOURAUD) drawGouraudTriangle(page, p, words, rows);
  else {
    const set = affineSetup(p[0], p[1], p[2], { tables: [words], mips: false }, { mipmapped: false });
    if (set.path === 'rows') for (const r of affineRows(set, rows)) {
      const px = (r.addr >>> 1) + r.left, st = set.steps, acc = { u: r.u.step, uc: r.u.integer, v: r.v.step, vc: r.v.integer, du: st.du, duc: st.duc, dv: st.dv, dvc: st.dvc };
      if (at === AT.BYTE) drawAffineByteSpan(page, { px: px + r.width }, { ...acc, x0: -r.width }, bytes, palette);
      else drawBlockImmediate(page, { base: px, x: 0 }, acc, words, r.width);
    }
  }
  // the flat colour is whatever the original's global holds, so only the shape is compared there
  const w = new Map(want[k].map(([i, p]) => [i + 320 * M, p])); let cover = 0, value = 0;
  for (let i = 0; i < page.length; i++) if (page[i] || w.has(i)) { if (!page[i] !== !w.has(i)) cover++; else if (at !== AT.FLAT && page[i] !== w.get(i)) value++; }
  s.n++;
  if (!cover && !value) s.same++; else s.bad.push({ k, cover, value, drawn: w.size, v });
});
let bad = 0;
for (const [n, s] of Object.entries(res)) {
  bad += s.bad.length;
  console.log(`${s.bad.length ? 'FAIL' : 'ok  '} ${n}: ${s.same}/${s.n} triangles identical, ${s.faults} the original could not draw${s.bad.length ? `; ${s.bad.filter((b) => b.cover).length} differ in shape` : ''}`);
  if (process.argv.includes('-v')) for (const b of s.bad.slice(0, 6)) console.log('   ', JSON.stringify(b));
}
process.exit(bad ? 1 : 0);
