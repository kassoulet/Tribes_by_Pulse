// node web/tools/test-fillkeys.mjs CAPTURE : the fill's quaternion chaining (0x134894 + 0x12f2f0) against the
// original's own key arrays.
//
// `re/fillkeys.py` hooks 0x12db5f - after the fill has chained the mesh quaternion keys (0x12d8d2 / 0x12d92f) and the
// objects' turn keys (0x12da56 / 0x12dae1), before it builds the class table - and dumps every mesh's quaternion keys
// (16 floats per slot) and every object's turn keys.  This test rebuilds the same arrays from the archive through
// `fillScene` and compares all 16 floats of every captured slot, so the cumulative product, both control quaternions
// and their float32 roundings are all covered.
//
// usage: node web/tools/test-fillkeys.mjs CAPTURE.json
import fs from 'fs';
import { Tp7 } from '../js/data/tp7.js';
import { parseUexp } from '../js/data/exp.js';
import { fillScene } from '../js/data/scenefill.js';

const ROOT = new URL('../../', import.meta.url).pathname;
const cap = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
const tp7 = new Tp7(new Uint8Array(fs.readFileSync(ROOT + 'TRIBES.TP7')));

const scenes = new Map();
for (const entry of tp7.entries.values()) {
  if (!/\.EXP$/i.test(entry.name)) continue;
  let parsed;
  try { parsed = parseUexp(tp7.open(entry.name)); } catch { continue; }
  const c = parsed.counts;
  scenes.set(`${c.materials},${c.meshes},${c.objects}`, { name: entry.name, parsed });
}

const bits = (v) => {
  const b = new DataView(new ArrayBuffer(4));
  b.setFloat32(0, v, true);
  return b.getUint32(0, true);
};

let pass = 0, differ = 0;
const notes = [];
const note = (s) => { if (!notes.includes(s) && notes.length < 40) notes.push(s); };
const eq = (what, want, got) => {
  if (bits(want) === bits(got)) pass++;
  else { differ++; note(`${what}: want ${want} got ${got} (${bits(want).toString(16)} vs ${bits(got).toString(16)})`); }
};

let dumps = 0;
for (const d of cap.scenes) {
  const meshCount = d.meshes.length, objectCount = d.objects.length;
  const key = [...scenes.keys()].find((k) => {
    const [mat, me, ob] = k.split(',').map(Number);
    return me === meshCount && ob === objectCount;
  });
  if (!key) { note(`no .EXP for ${meshCount} meshes / ${objectCount} objects`); continue; }
  const scene = scenes.get(key);
  const mine = fillScene(scene.parsed);
  dumps++;
  const tag = (s) => `vt ${d.vt.toFixed(2)} ${scene.name} ${s}`;

  const check = (label, ref, got, count) => {
    const slots = Math.min(ref.length / 16, count + 3);
    for (let i = 0; i < slots; i++) {
      for (let k = 0; k < 16; k++) {
        // slot 0 is a copy made at load time; its two control pairs are never written (the chaining loop starts at
        // key 1), so they are compared too - they are zero in both.
        eq(tag(`${label}[${i}].f${k}`), ref[16 * i + k], got[16 * i + k]);
      }
    }
  };

  d.meshes.forEach((m, i) => { if (m.keys) check(`mesh${i}`, m.keys, mine.meshes[i].keys2, m.k2); });
  d.objects.forEach((o, i) => { if (o.keys) check(`object${i}`, o.keys, mine.objects[i].rotKeys, o.n); });
}

for (const n of notes) console.log('  ' + n);
console.log(`\n${dumps} scene dump(s): ${pass} pass, ${differ} differ`);
process.exit(differ ? 1 : 0);
