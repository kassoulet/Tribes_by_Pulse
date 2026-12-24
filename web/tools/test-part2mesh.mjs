// tribesfi -- the mesh animation (meshanim.js) of a part 2 scene against the original's own matrices (re/part2mesh.py).
//   node web/tools/test-part2mesh.mjs LOG.json SCENE7.EXP [-v]
// For every logged call of 0x130434: the position, the class matrix, the mesh's world matrix and its inverse, bit for bit.
import fs from 'node:fs';
import path from 'node:path';
import { Tp7 } from '../js/data/tp7.js';
import { parseUexp } from '../js/data/exp.js';
import { fillScene } from '../js/data/scenefill.js';
import { buildScene, DEPTH_BIASES } from '../js/render/scenebuild.js';
import { animateRecord, CONSTS } from '../js/render/meshanim.js';

const [logFile, sceneName] = process.argv.slice(2), verbose = process.argv.includes('-v');
const log = JSON.parse(fs.readFileSync(logFile, 'utf8'));
const tp7 = new Tp7(new Uint8Array(fs.readFileSync(path.resolve(import.meta.dirname, '../assets/tribes.tp7'))));
const parsed = parseUexp(tp7.open(sceneName));
const scene = buildScene(fillScene(parsed), CONSTS, 0, DEPTH_BIASES);
const byName = new Map();
const nameOf = (m) => { const b = m.bytes || new Uint8Array(m.buffer, m.byteOffset, 0x358); let e = 0x344; while (e < 0x354 && b[e]) e++; return String.fromCharCode(...b.subarray(0x344, e)); };
scene.meshes.forEach((m) => { const n = nameOf(m); byName.set(n, byName.has(n) ? null : m); });
const bits = new Int32Array(1), fl = new Float32Array(bits.buffer), key = (v) => { fl[0] = v; return bits[0]; };
const stats = {}, bad = {};
for (const e of log) {
  if (e[0] !== 'anim') continue;
  const [, , t, name, frac, pos, basis, world, inv] = e, m = byName.get(name);
  if (!m) { (stats.skipped ||= [0, 0])[0]++; continue; }
  animateRecord(m, t);
  for (const [what, got, want] of [['frac', [m.frac], [frac]], ['position', m.at318, pos], ['class matrix', m.basis, basis], ['world', m.at268, world], ['inverse', m.at2a8, inv]]) {
    const s = (stats[what] ||= [0, 0]);
    const off = want.map((v, i) => key(got[i]) - key(v));
    if (off.every((d) => d === 0)) s[0]++;
    else { s[1]++; const b = (bad[`${name} ${what}`] ||= { n: 0, first: null }); b.n++; b.first ||= `t ${t} off ${off.join()}`; }
  }
}
for (const [k, [ok, no]] of Object.entries(stats)) console.log(`${no ? 'FAIL' : 'ok  '} ${k}: ${ok} equal, ${no} differ`);
if (verbose) for (const [k, b] of Object.entries(bad)) console.log('   ', k, b.n, b.first);
process.exit(Object.values(bad).length ? 1 : 0);
