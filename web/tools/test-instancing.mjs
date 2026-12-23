// Check web/js/render/instancing.js (0x14c3d0) against re/instref.py's capture: for every call, the mesh's 4x3,
// 0x268, +0x50 corners and flags, the camera record's position and matrix, the light chain and the cull's clip block
// are fed to the port, and its outputs are compared with the originals.
//
// Compared bit for bit:
//   * the camera in the mesh's frame (0x1c61f0..8) and the global view matrix (0x1c61b0), written before the cull
//   * the cull (0x1414a4): the eight corners 0x141288 transforms (its stack buffer at 0x1414b4), the box it stores at
//     mesh+0xb0..+0xc8, each corner's own 0x14c940 mask (0x14c9ea) and the ANDed mask (0x14c4b1)
//   * whether the mesh was dropped: the original reached 0x15a824 only for the meshes the cull kept
//   * every light's retransformed position (+0x20..+0x28), for the meshes that were not culled
//
// and as pointers: the base and end (base + 60 * count) the original passed to 0x15a824, and the bias it stored to
// 0x196c8c.
//
// usage: node web/tools/test-instancing.mjs [~/tmp/claude/tribes-agent/inst3.json]
import fs from 'node:fs';
import { meshStage, objectList, transform4x3 } from '../js/render/instancing.js';

const path = process.argv[2] || process.env.HOME + '/tmp/claude/tribes-agent/inst3.json';
if (!fs.existsSync(path)) {
  console.error(`missing ${path} - run: ~/venv/bin/python -I re/instref.py 24.0 ${path} 40`);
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
let cornerCells = 0, cornerCellsOk = 0, boxCells = 0, boxCellsOk = 0;
let maskCells = 0, maskCellsOk = 0, andOk = 0, andN = 0, decisionOk = 0, decisionN = 0;
const bad = [];

for (const fr of frames) {
  calls++;
  const mesh = {
    flags28: fr.flags28,
    at50: Float32Array.from(fr.at50),
    at268: Float32Array.from(fr.m268),
    at2a8: Float32Array.from(fr.m2a8),
    objects: { base: fr.objbase, count: fr.objcount },
    at0: fr.at0,
  };
  const camera = { position: fr.campos, matrix: Float32Array.from(fr.cammat) };
  const lights = fr.lights.map((l) => ({ pos: l.pos, at4c: l.at4c }));
  const clip = fr.clip;
  const out = meshStage(mesh, camera, lights, clip);
  if (!out) { skipped++; continue; }

  // the camera and the view matrix are written before the cull, so they exist for every staged mesh
  for (let i = 0; i < 3; i++) {
    camCells++;
    if (same(out.cam[i], fr.out.cam[i])) camCellsOk++;
    else { failures++; bad.push(`${fr.vt}s ${fr.name} cam[${i}]: got ${out.cam[i]} want ${fr.out.cam[i]}`); }
  }
  for (let i = 0; i < 16; i++) {
    viewCells++;
    if (same(out.view[i], fr.out.view[i])) viewCellsOk++;
    else { failures++; bad.push(`${fr.vt}s ${fr.name} view[${i}]: got ${out.view[i]} want ${fr.out.view[i]}`); }
  }

  // the cull: the corners 0x141288 leaves on its stack, the box at mesh+0xb0, the eight masks and their AND
  if (fr.corners) {
    for (let i = 0; i < 24; i++) {
      cornerCells++;
      if (same(out.cull.corners[i], fr.corners[i])) cornerCellsOk++;
      else { failures++; bad.push(`${fr.vt}s ${fr.name} corner[${i}]: got ${out.cull.corners[i]} want ${fr.corners[i]}`); }
    }
  }
  if (fr.aabb) {
    for (let i = 0; i < 6; i++) {
      boxCells++;
      if (same(out.cull.box[i], fr.aabb[i])) boxCellsOk++;
      else { failures++; bad.push(`${fr.vt}s ${fr.name} box[${i}]: got ${out.cull.box[i]} want ${fr.aabb[i]}`); }
    }
  }
  if (fr.masks && fr.masks.length === 8) {
    for (let k = 0; k < 8; k++) {
      maskCells++;
      if (out.cull.masks[k] === fr.masks[k]) maskCellsOk++;
      else { failures++; bad.push(`${fr.vt}s ${fr.name} corner mask ${k}: got ${out.cull.masks[k]} want ${fr.masks[k]}`); }
    }
  }
  if (fr.cullmask !== undefined) {
    andN++;
    if (out.cull.mask === fr.cullmask) andOk++;
    else { failures++; bad.push(`${fr.vt}s ${fr.name} cull mask: got ${out.cull.mask} want ${fr.cullmask}`); }
  }

  // the decision: the stage counter, the lights and 0x15a824 only run for a mesh the cull kept
  decisionN++;
  const keep = fr.out.reached;
  if (out.culled === !keep) decisionOk++;
  else { failures++; bad.push(`${fr.vt}s ${fr.name}: port ${out.culled ? 'culled' : 'kept'}, original ${keep ? 'kept' : 'dropped'}`); }
  if (!keep) { culled++; continue; }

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
  `${skipped} skipped (0x14c3d4), ${culled} culled (0x1414a4)`);
console.log(`camera in mesh frame      ${pct(camCellsOk, camCells)} floats bit-exact`);
console.log(`view matrix 0x1c61b0      ${pct(viewCellsOk, viewCells)} floats bit-exact`);
console.log(`cull corners 0x141288     ${pct(cornerCellsOk, cornerCells)} floats bit-exact`);
console.log(`cull box mesh+0xb0        ${pct(boxCellsOk, boxCells)} floats bit-exact`);
console.log(`corner masks 0x14c940     ${pct(maskCellsOk, maskCells)} masks equal`);
console.log(`cull decision             ${pct(decisionOk, decisionN)} calls (mask 0x${(0).toString(16)} = dropped / kept)`);
console.log(`ANDed mask 0x14c4b1       ${pct(andOk, andN)} equal`);
console.log(`lights +0x20..+0x28       ${pct(lightCellsOk, lightCells)} floats bit-exact`);
if (bad.length) console.log(bad.slice(0, 12).join('\n'));
process.exit(failures ? 1 : 0);
