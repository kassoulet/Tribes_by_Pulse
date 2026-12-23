// Checks the loader's object->world stage and the smooth-normal pass against the original's own memory, per mesh:
//   * the object->world matrix at mesh+0x1a8 (0x13416c on the file's twelve floats) - 16 floats,
//   * every vertex record's +0x00/+0x04/+0x08 (the transform at 0x12bf13),
//   * every vertex record's +0x0c/+0x10/+0x14 (the normal pass at 0x13fa30).
// Reference: ~/venv/bin/python -I re/xfmref.py 16.5 ~/tmp/claude/tribes-agent/xfm.json 14.5  (hooks 0x12be8a / 0x12bf13 /
// 0x13fba5 / 0x13fdd2 during a real scene-1 load; the frame capture is not needed).
//   node web/tools/test-normals.mjs [~/tmp/claude/tribes-agent/xfm.json]
import fs from 'fs';
import { Tp7 } from '../js/data/tp7.js';
import { parseUexp, meshVertex } from '../js/data/exp.js';
import { computeVertexNormals } from '../js/render/normals.js';

const ROOT = new URL('../../', import.meta.url).pathname;
const REF = process.argv[2] || process.env.HOME + '/tmp/claude/tribes-agent/xfm.json';
const SCENE = process.env.SCENE || 'SCENE1.EXP';
const d = JSON.parse(fs.readFileSync(REF, 'utf8'));
const tp7 = new Tp7(new Uint8Array(fs.readFileSync(ROOT + 'TRIBES.TP7')));
const exp = parseUexp(tp7.open(SCENE));

const f32bits = (x) => new Uint32Array(Float32Array.of(x).buffer)[0];
const rd = (hex, o) => {
  const b = Buffer.from(hex, 'hex');
  return [b.readFloatLE(o), b.readFloatLE(o + 4), b.readFloatLE(o + 8)];
};
const pre = {};
for (const [k, v] of Object.entries(d.pre)) pre[+k] = v;
const meshes = d.meshes;

let matOk = 0, matN = 0, posOk = 0, posN = 0, nrmOk = 0, nrmN = 0;
const fails = [];
if (meshes.length !== exp.meshes.length)
  fails.push(`mesh count ${exp.meshes.length} (file) vs ${meshes.length} (traced)`);

for (let i = 0; i < Math.min(meshes.length, exp.meshes.length); i++) {
  const m = meshes[i], rec = exp.meshes[i], p = pre[i];
  const name = (rec.name || rec.alt).trim();
  if (name !== m.name.trim()) { fails.push(`mesh ${i}: name "${name}" vs "${m.name.trim()}"`); continue; }
  // the object->world matrix: the loader's inverse of the 4x4 built from the file's twelve floats
  matN += 16;
  for (let k = 0; k < 16; k++) {
    if (f32bits(rec.inv[k]) === f32bits(m.m1a8[k])) matOk++;
    else fails.push(`mesh ${i} ${name}: inv[${k}] ${rec.inv[k]} vs ${m.m1a8[k]}`);
  }
  // +0x00/+0x04/+0x08: the vertices through that matrix
  const world = rec.v.map(v => meshVertex(rec.inv, v));
  const nrm = computeVertexNormals(world, rec.tri);
  for (let j = 0; j < p.nv; j++) {
    const pos = rd(p.verts, j * 0x60);
    posN += 3;
    for (let k = 0; k < 3; k++) {
      if (f32bits(world[j][k]) === f32bits(pos[k])) posOk++;
      else if (fails.length < 12) fails.push(`mesh ${i} ${name} vertex ${j} +0x0${4 * k}: ${world[j][k]} vs ${pos[k]}`);
    }
    const got = rd(p.after, j * 0x60 + 0x0c);
    nrmN += 3;
    for (let k = 0; k < 3; k++) {
      if (f32bits(nrm[j][k]) === f32bits(got[k])) nrmOk++;
      else if (fails.length < 12) fails.push(`mesh ${i} ${name} normal ${j}.[${k}]: ${nrm[j][k]} vs ${got[k]}`);
    }
  }
}

const rep = (label, ok, tot) => {
  console.log(`${ok === tot && tot ? 'ok  ' : 'FAIL'} ${label} ${ok}/${tot}`);
  return ok === tot && tot > 0;
};
console.log(`${SCENE}: ${Math.min(meshes.length, exp.meshes.length)} meshes, ` +
            `${meshes.reduce((a, m) => a + m.nv, 0)} vertices, ${meshes.reduce((a, m) => a + m.nt, 0)} triangles`);
let pass = true;
pass &= rep('object->world matrix (mesh+0x1a8)', matOk, matN);
pass &= rep('vertex +0x00/+0x04/+0x08', posOk, posN);
pass &= rep('vertex normal +0x0c/+0x10/+0x14', nrmOk, nrmN);
for (const f of fails.slice(0, 12)) console.log('  ', f);
console.log(pass ? 'ALL EXACT' : 'FAILED');
process.exit(pass ? 0 : 1);
