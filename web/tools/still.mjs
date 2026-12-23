// node web/tools/still.mjs [OUT.ppm] : geometry preview of SCENE1.EXP from the port's own data.  It draws every mesh's
// triangles as wireframe lines in an orthographic top view (x right, z up, y as depth ordering) so the parsed scene and
// the vertex transform can be looked at before the renderer exists.  This is NOT a frame of the demo: the perspective
// camera, lighting, textures and clipping are not ported yet, and the vertex transform differ from the original's (see
// the k2/vertex lines that test-exp.mjs prints), so nothing here is pixel-checked against a golden.
import fs from 'fs';
import { Tp7 } from '../js/data/tp7.js';
import { parseUexp, meshVertex } from '../js/data/exp.js';

const ROOT = new URL('../../', import.meta.url).pathname;
const OUT = process.argv[2] || process.env.HOME + '/tmp/claude/tribes-agent/scene1-preview.ppm';
const W = 320, H = 200;
const tp7 = new Tp7(new Uint8Array(fs.readFileSync(ROOT + 'TRIBES.TP7')));
const exp = [...tp7.entries.values()].find(e => e.name.toUpperCase() === 'SCENE1.EXP');
const sc = parseUexp(tp7.open(exp.name));

const px = new Uint8Array(W * H * 3);
const line = (x0, y0, x1, y1) => {
  const n = Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0)) | 0;
  for (let i = 0; i <= n; i++) {
    const x = Math.round(x0 + (x1 - x0) * i / (n || 1)), y = Math.round(y0 + (y1 - y0) * i / (n || 1));
    if (x >= 0 && x < W && y >= 0 && y < H) { const o = (y * W + x) * 3; px[o] = px[o + 1] = px[o + 2] = 255; }
  }
};
// every mesh's vertices are already in its own frame; project x/z with a fixed scale around their mean
let sx = 0, sz = 0, nv = 0;
const all = [];
for (const m of sc.meshes) {
  const v = m.v.map(p => meshVertex(m.inv, p));
  for (const p of v) { sx += p[0]; sz += p[2]; nv++; }
  all.push({ m, v });
}
sx /= nv || 1; sz /= nv || 1;
let rad = 1;
for (const { v } of all) for (const p of v) rad = Math.max(rad, Math.hypot(p[0] - sx, p[2] - sz));
const s = (Math.min(W, H) * 0.45) / rad;
const proj = p => [(p[0] - sx) * s + W / 2, H / 2 - (p[2] - sz) * s];
for (const { m, v } of all)
  for (const t of m.tri) {
    const a = proj(v[t[0]]), b = proj(v[t[1]]), c = proj(v[t[2]]);
    line(a[0], a[1], b[0], b[1]); line(b[0], b[1], c[0], c[1]); line(c[0], c[1], a[0], a[1]);
  }
const head = Buffer.from(`P6\n${W} ${H}\n255\n`);
fs.writeFileSync(OUT, Buffer.concat([head, Buffer.from(px)]));
console.log(OUT, sc.meshes.length + ' meshes, ' + nv + ' vertices, ' + (sx.toFixed(2)) + ',' + (sz.toFixed(2)) + ' mean');
