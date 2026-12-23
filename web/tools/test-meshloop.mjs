// Check walk.js's meshLoop (0x1327ce..0x13282d) against re/meshloopref.py's capture.
//
//   * every frame: the mesh count the original read ([0x1a1470]) against the number of records the loop called the stage on
//   * every mesh, in order: the three globals 0x1c5d00 / 0x1c5d04 / 0x1c5d08 the loop stored, bit for bit, against the
//     corner `meshLoop` builds from the record's +0x1e8 / +0x1ec / +0x1f0
//
// usage: node web/tools/test-meshloop.mjs [~/tmp/claude/tribes-agent/meshloop.json]
import fs from 'node:fs';
import { meshLoop } from '../js/render/walk.js';

const path = process.argv[2] || process.env.HOME + '/tmp/claude/tribes-agent/meshloop.json';
if (!fs.existsSync(path)) {
  console.error(`missing ${path} - run: ~/venv/bin/python -I re/meshloopref.py 24.0 ${path} 4`);
  process.exit(2);
}
const { frames } = JSON.parse(fs.readFileSync(path, 'utf8'));

const bits = (v) => {
  const b = new DataView(new ArrayBuffer(4));
  b.setFloat32(0, v);
  return b.getUint32(0);
};

let meshes = 0, cornerOk = 0, countOk = 0;
const bad = [];
for (const fr of frames) {
  const calls = [];
  meshLoop(fr.meshes.map((m) => ({ at1e8: m.at1e8 })), (mesh, corner) => calls.push(corner));
  if (calls.length === fr.count) countOk++;
  else bad.push(`frame ${fr.vt}: ${calls.length} stage calls, [0x1a1470] = ${fr.count}`);
  for (let i = 0; i < fr.meshes.length; i++) {
    const want = fr.meshes[i].globals, got = calls[i] || [];
    meshes++;
    if (want.length === 3 && want.every((w, k) => bits(got[k]) === (w >>> 0))) cornerOk++;
    else bad.push(`frame ${fr.vt} mesh ${i}: got ${got.map(bits).join(',')} want ${want.join(',')}`);
  }
}

console.log(`0x1327ce mesh loop         ${frames.length} frames, ${meshes} meshes`);
console.log(`  [0x1a1470] count         ${countOk}/${frames.length} frames equal`);
console.log(`  0x1c5d00/04/08 corner    ${cornerOk}/${meshes} triples bit-exact`);
if (bad.length) console.log(bad.slice(0, 10).join('\n'));
process.exit(bad.length ? 1 : 0);
