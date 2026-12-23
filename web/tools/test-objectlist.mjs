// Check render/objectlist.js - the 0x3c records built from the archive - against re/tailsref.py's dump of 0x15a824.
//
// The capture holds, for each object 0x15a824 read, the material's bytes (b6b, kind, the four floats), its face normal
// and the three vertex records with their position and normal.  This test builds SCENE1 from the archive, derives every
// mesh's list, finds each captured object by its three vertex positions (they are unique in scene 1) and compares:
//
//   * 3 vertex positions per object (xyz, +0/+4/+8)              -> 678 values
//   * 3 vertex normals per object (+0xc/+0x10/+0x14)             -> 678 values
//   * the face normal (+0x14/+0x18/+0x1c)                        -> 226 objects
//   * the material's +0x6b and the kind nibble of +0x6c
//
// usage: node web/tools/test-objectlist.mjs SCENE1_COUNTS_CAPTURE TAILS.json
//   e.g. node web/tools/test-objectlist.mjs ~/tmp/claude/tribes-agent/objframes.json ~/tmp/claude/tribes-agent/tails1.json
import fs from 'node:fs';
import { Tp7 } from '../js/data/tp7.js';
import { parseUexp } from '../js/data/exp.js';
import { fillScene } from '../js/data/scenefill.js';
import { sceneObjectLists } from '../js/render/objectlist.js';

const ROOT = new URL('../../', import.meta.url).pathname;
const framesFile = process.argv[2] || process.env.HOME + '/tmp/claude/tribes-agent/objframes.json';
const tailsFile = process.argv[3] || process.env.HOME + '/tmp/claude/tribes-agent/tails1.json';
if (!fs.existsSync(framesFile) || !fs.existsSync(tailsFile)) {
  console.error(`missing capture - run re/objphase.py FLIPS=1 and re/tailsref.py, or pass the paths`);
  process.exit(2);
}

const bits = (v) => {
  const b = new DataView(new ArrayBuffer(4));
  b.setFloat32(0, v);
  return b.getUint32(0);
};
const same = (a, b) => bits(a) === bits(b);
const keyOf = (v) => v.map(String).join(',');

// the scene the flips were captured from, by its two counts
const frames = JSON.parse(fs.readFileSync(framesFile, 'utf8'));
const [nm, no] = frames.flips[0].counts;
const tp7 = new Tp7(new Uint8Array(fs.readFileSync(ROOT + 'TRIBES.TP7')));
let parsed = null;
for (const e of tp7.entries.values()) {
  if (!/\.EXP$/i.test(e.name)) continue;
  try {
    const p = parseUexp(tp7.open(e.name));
    if (p.counts.meshes === nm && p.counts.objects === no) { parsed = p; break; }
  } catch { /* not a scene */ }
}
if (!parsed) throw new Error(`no .EXP with ${nm} meshes / ${no} objects`);
const fill = fillScene(parsed);
const lists = sceneObjectLists(fill);
const objects = lists.flat();

// an object's three vertex positions, in the record order scene.js takes (+0x38, +0x34, +0x30)
const index = new Map();
for (const o of objects) index.set(o.records.map((r) => keyOf(r.xyz)).join('|'), o);

const { rows } = JSON.parse(fs.readFileSync(tailsFile, 'utf8'));
const captured = rows.filter((r) => r.kind === 3 && r.recs && r.recs.length === 4);

let posOk = 0, posN = 0, nrmOk = 0, nrmN = 0, faceOk = 0, faceN = 0, matOk = 0, matN = 0, missing = 0;
const bad = [];
for (const r of captured) {
  const recs = r.recs.filter((x) => x.off >= 0x30).sort((a, b) => b.off - a.off);
  const o = index.get(recs.map((x) => keyOf(x.xyz)).join('|'));
  if (!o) { missing++; continue; }
  for (let j = 0; j < 3; j++) {
    for (let k = 0; k < 3; k++) {
      posN++;
      if (same(o.records[j].xyz[k], recs[j].xyz[k])) posOk++;
      else if (bad.length < 8) bad.push(`vt ${r.vt} xyz[${j}][${k}]: got ${o.records[j].xyz[k]} want ${recs[j].xyz[k]}`);
      nrmN++;
      if (same(o.records[j].normal[k], recs[j].nrm[k])) nrmOk++;
      else if (bad.length < 8) bad.push(`vt ${r.vt} nrm[${j}][${k}]: got ${o.records[j].normal[k]} want ${recs[j].nrm[k]}`);
    }
  }
  faceN++;
  if ([0, 1, 2].every((k) => same(o.normal[k], r.normal[k]))) faceOk++;
  else if (bad.length < 8) bad.push(`vt ${r.vt} face normal: got ${o.normal} want ${r.normal}`);
  if (r.b6b !== undefined) {
    matN++;
    if (o.b6b === r.b6b && o.kind === r.kind) matOk++;
    else if (bad.length < 8) bad.push(`vt ${r.vt} material: got ${o.b6b}/${o.kind} want ${r.b6b}/${r.kind}`);
  }
}

console.log(`${nm} meshes / ${no} objects from the archive: ${objects.length} triangle records`);
console.log(`captured kind-3 objects ${captured.length}, found by their vertices ${captured.length - missing} (` +
  `${missing} not found)`);
console.log(`  vertex positions   ${posOk}/${posN} bit-exact`);
console.log(`  vertex normals     ${nrmOk}/${nrmN} bit-exact`);
console.log(`  face normals       ${faceOk}/${faceN} objects bit-exact`);
console.log(`  material +0x6b/kind ${matOk}/${matN}${matN === 0 ? ' (the capture does not dump b6b)' : ''}`);
for (const b of bad) console.log('  ' + b);
process.exit(missing || posOk !== posN || nrmOk !== nrmN || faceOk !== faceN || matOk !== matN ? 1 : 0);
