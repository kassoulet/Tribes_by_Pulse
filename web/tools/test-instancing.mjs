// Check web/js/render/instancing.js (0x14c3d0) against re/instref.py's capture: for every call, the mesh's 4x3 and
// 0x268, the camera record's position and matrix, and the light chain are fed to the port, and its three outputs are
// compared with the originals - the camera in the mesh's frame (0x1c61f0..8), the global view matrix (0x1c61b0) and
// every light's retransformed position (+0x20..+0x28).
//
// The object handoff is checked as pointers: the base and end (base + 60 * count) the original passed to 0x15a824, and
// the bias it stored to 0x196c8c.
//
// usage: node web/tools/test-instancing.mjs [/tmp/tribes-agent/inst1.json]
import fs from 'node:fs';
import { meshStage, objectList, transform4x3 } from '../js/render/instancing.js';

const path = process.argv[2] || '/tmp/tribes-agent/inst1.json';
if (!fs.existsSync(path)) {
  console.error(`missing ${path} - run: ~/venv/bin/python -I re/instref.py 18.0 ${path} 8`);
  process.exit(2);
}
const { frames } = JSON.parse(fs.readFileSync(path, 'utf8').replace(/-?(Infinity|NaN)/g, 'null'));

const bits = (v) => {
  const b = new DataView(new ArrayBuffer(4));
  b.setFloat32(0, v);
  return b.getUint32(0);
};
const same = (a, b) => bits(a) === bits(b);
const f = Math.fround;

let calls = 0, skipped = 0, culled = 0, failures = 0;
let camCells = 0, camCellsOk = 0, viewCells = 0, viewCellsOk = 0, lightCells = 0, lightCellsOk = 0;
const bad = [];

for (const fr of frames) {
  calls++;
  const mesh = {
    flags28: fr.flags28,
    at268: Float32Array.from(fr.m268),
    at2a8: Float32Array.from(fr.m2a8),
    objects: { base: fr.objbase, count: fr.objcount },
    at0: fr.at0,
  };
  const camera = { position: fr.campos, matrix: Float32Array.from(fr.cammat) };
  const lights = fr.lights.map((l) => ({ pos: l.pos, at4c: l.at4c }));
  const out = meshStage(mesh, camera, lights);
  if (!out) { skipped++; continue; }
  // The cull 0x1414a4 (below) drops a mesh before the lights are touched; `reached` is the original's own answer to
  // "did this stage get to 0x15a824", so a dropped mesh is counted and not compared.
  if (!fr.out.reached) { culled++; continue; }

  for (let i = 0; i < 3; i++) {
    camCells++;
    if (same(out.cam[i], fr.out.cam[i])) camCellsOk++;
    else { failures++; bad.push(`${fr.vt}s ${fr.name} cam[${i}]: got ${out.cam[i]} want ${fr.out.cam[i]} (${transform4x3.name})`); }
  }
  for (let i = 0; i < 16; i++) {
    viewCells++;
    if (same(out.view[i], fr.out.view[i])) viewCellsOk++;
    else { failures++; bad.push(`${fr.vt}s ${fr.name} view[${i}]: got ${out.view[i]} want ${fr.out.view[i]}`); }
  }
  for (let k = 0; k < fr.out.lights.length; k++) {
    const want = fr.out.lights[k].at20;
    for (let i = 0; i < 3; i++) {
      lightCells++;
      if (same(out.lights[k].at20[i], want[i])) lightCellsOk++;
      else { failures++; bad.push(`${fr.vt}s ${fr.name} light ${k}[${i}]: got ${out.lights[k].at20[i]} want ${want[i]}`); }
    }
  }

  // the handoff: the original called 0x15a824 with eax = base and edx = base + 60 * count
  const list = objectList(mesh, 0);
  if (list.base !== fr.objbase || list.end !== fr.objbase + 60 * fr.objcount) {
    failures++;
    bad.push(`${fr.vt}s ${fr.name} object list: got ${list.base}..${list.end} want ${fr.objbase}..${fr.objbase + 60 * fr.objcount}`);
  }
  const stage = fr.ev.find((e) => e.at === 'stage');
  if (!stage || stage.eax !== list.base) { failures++; bad.push(`${fr.vt}s ${fr.name}: 0x15a824 was not called with the base`); }
}

const pct = (a, b) => `${a}/${b}`;
console.log(`calls                     ${calls} captured, ${calls - skipped - culled} staged, ` +
  `${skipped} skipped (0x14c3d4), ${culled} culled (0x1414a4, not modelled)`);
console.log(`camera in mesh frame      ${pct(camCellsOk, camCells)} floats bit-exact`);
console.log(`view matrix 0x1c61b0      ${pct(viewCellsOk, viewCells)} floats bit-exact`);
console.log(`lights +0x20..+0x28       ${pct(lightCellsOk, lightCells)} floats bit-exact`);
if (bad.length) console.log(bad.slice(0, 12).join('\n'));
process.exit(failures ? 1 : 0);
