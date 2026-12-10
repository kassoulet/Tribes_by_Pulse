// node web/tools/test-tangents.mjs CAPTURE.json : the position keys' tangents, from the archive against the demo's own.
//
// re/tangentref.py hooks 0x12d85a - the instruction after the tangent pass 0x12d64c..0x12d858, before the quaternion
// chaining - and dumps the first slots of every object's position array (+0xa4) and every mesh's (+0x210).  This test
// rebuilds those arrays from the archive (data/scenefill.js) and compares the six floats the pass writes: the in
// tangent at +0x10..+0x18 and the out tangent at +0x1c..+0x24, slot by slot.
//
// usage: node web/tools/test-tangents.mjs CAPTURE.json
import fs from 'node:fs';
import { Tp7 } from '../js/data/tp7.js';
import { parseUexp } from '../js/data/exp.js';
import { fillScene } from '../js/data/scenefill.js';

const ROOT = new URL('../../', import.meta.url).pathname;
const cap = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
const dumps = cap.dumps || [];
if (!dumps.length) throw new Error('capture has no dumps - re-run re/tangentref.py');

const F32 = new Float32Array(1);
const U32 = new Uint32Array(F32.buffer);
const bits = (v) => { F32[0] = v; return U32[0]; };

let pass = 0, differ = 0, slots = 0, floats = 0;
const bad = [];

for (const d of dumps) {
  const [nm, no] = d.counts;
  // the scene the dump belongs to: the archive .EXP with the same mesh/object counts
  const tp7 = new Tp7(new Uint8Array(fs.readFileSync(ROOT + 'TRIBES.TP7')));
  let parsed = null;
  for (const e of tp7.entries.values()) {
    if (!/\.EXP$/i.test(e.name)) continue;
    try {
      const p = parseUexp(tp7.open(e.name));
      if (p.counts.meshes === nm && p.counts.objects === no) { parsed = p; break; }
    } catch { /* not a scene */ }
  }
  if (!parsed) { console.log(`vt ${d.vt}: no .EXP with ${nm} meshes / ${no} objects`); continue; }
  const fill = fillScene(parsed);

  const check = (what, i, keys, got) => {
    for (let s = 0; s < keys.length; s++) {
      const want = keys[s];
      for (let k = 0; k < 13; k++) {
        floats++;
        if (bits(want[k]) === bits(got[13 * (s + 1) + k])) { pass++; continue; }
        differ++;
        if (bad.length < 10) bad.push(`vt ${d.vt} ${what}${i} slot ${s + 1} field ${k}: want ${want[k]} got ${got[13 * (s + 1) + k]}`);
      }
      slots++;
    }
  };
  for (const o of d.objs || []) check('obj', o.i, o.keys, fill.objects[o.i].posKeys);
  for (const m of d.meshes || []) check('mesh', m.i, m.keys, fill.meshes[m.i].keys1);
}

console.log(`${dumps.length} dump(s): ${slots} key slots, ${floats} floats, ${pass} exact, ${differ} differ`);
for (const b of bad) console.log('  ' + b);
process.exit(differ ? 1 : 0);
