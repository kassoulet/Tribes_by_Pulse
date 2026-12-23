// Drive the material binding over the demo's own scenes and compare the flat shade tables with the ones the original
// built while running.
//
// re/flatref.py hooks 0x140270 in a real run: it keeps the twelve arguments (c95, c99, the nine material floats and the
// +0x94 exponent) and the 0x200 bytes it wrote.  This side parses every scene in TRIBES.TP7 with data/exp.js, binds the
// materials with data/mattex.js, and matches each captured call to the material with the same nine float bit patterns
// and the same exponent - so the table is compared without trusting the probe's bookkeeping.
//
// usage: node web/tools/test-flat.mjs [~/tmp/claude/tribes-agent/flat.json] [ROOT]
import fs from 'node:fs';
import path from 'node:path';
import { Tp7 } from '../js/data/tp7.js';
import { parseUexp } from '../js/data/exp.js';
import { TextureCache, bindMaterials } from '../js/data/mattex.js';

const refPath = process.argv[2] || process.env.HOME + '/tmp/claude/tribes-agent/flat.json';
const root = path.resolve(import.meta.dirname, '..', '..');
if (!fs.existsSync(refPath)) {
  console.error(`missing ${refPath} - run: ~/venv/bin/python -I re/flatref.py 24 ${refPath} 200`);
  process.exit(2);
}
const { calls } = JSON.parse(fs.readFileSync(refPath, 'utf8'));

const tp7 = new Tp7(fs.readFileSync(path.join(root, 'TRIBES.TP7')));
const cache = new TextureCache(tp7);
const flat = [];
for (const ent of tp7.entries.values()) {
  if (!/\.EXP$/i.test(ent.name)) continue;
  const parsed = parseUexp(tp7.open(ent.name));
  const bound = bindMaterials(parsed.materials, cache);
  parsed.materials.forEach((m, i) => {
    if (bound[i].path !== 'flat') return;
    flat.push({ scene: ent.name, index: i, floats: m.floats, b94: m.b94, table: bound[i].table });
  });
}

const bits = (v) => {
  const d = new DataView(new ArrayBuffer(4));
  d.setFloat32(0, v);
  return d.getUint32(0);
};

let matched = 0, unmatched = 0, words = 0, wordOk = 0;
const bad = [];
for (const c of calls) {
  const want = c.floats.slice(2, 11).map(bits);
  const n = c.args[11] & 0xff;
  const hit = flat.find((m) => m.b94 === n && m.floats.every((v, k) => bits(v) === want[k]));
  if (!hit) { unmatched++; if (bad.length < 10) bad.push(`no material with floats ${want.join(',')} n=${n}`); continue; }
  matched++;
  for (let i = 0; i < 256; i++) {
    words++;
    if (hit.table[i] === c.words[i]) wordOk++;
    else if (bad.length < 10) bad.push(`${hit.scene} material ${hit.index} entry ${i}: got 0x${hit.table[i].toString(16)} want 0x${c.words[i].toString(16)}`);
  }
}

console.log(`0x140270 on the archive       ${flat.length} flat materials in 14 scenes, ${calls.length} captured calls`);
console.log(`  matched by arguments      ${matched}/${calls.length} (${unmatched} unmatched)`);
console.log(`  shade table words         ${wordOk}/${words} bit-exact`);
if (bad.length) console.log(bad.slice(0, 10).join('\n'));
process.exit(bad.length ? 1 : 0);
