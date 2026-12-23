// Check web/js/data/mattex.js - the material texture binding 0x12e40e - two ways:
//
//   1. the 24-bit -> 16-bit converter (`rgb555`, 0x136728) against re/tex555ref.py's direct calls of the original routine,
//      bit for bit;
//   2. the binding itself over every scene in TRIBES.TP7: the branches the demo takes, the resolved names, the fields
//      each branch writes, and the two bases ([material+0] / [material+0x10]).  The original 0x12e40e itself is *not*
//      run for this half (its texture path still cannot decode under the oracle harness - see re/NOTES.md), so these are
//      archive and code-reading checks, not a byte comparison with the binary.
//
// usage: node web/tools/test-mattex.mjs [~/tmp/claude/tribes-agent/tex555.json] [ROOT]
import fs from 'node:fs';
import path from 'node:path';
import { Tp7 } from '../js/data/tp7.js';
import { parseUexp } from '../js/data/exp.js';
import { TextureCache, bindMaterials, rgb555, paletteTable } from '../js/data/mattex.js';

const refPath = process.argv[2] || process.env.HOME + '/tmp/claude/tribes-agent/tex555.json';
const root = path.resolve(import.meta.dirname, '..', '..');
const bad = [];
const f32 = (v) => Math.fround(v);

// ---- 1. 0x136728 against the original routine ----
let convOk = 0, convTot = 0;
if (fs.existsSync(refPath)) {
  const { cases } = JSON.parse(fs.readFileSync(refPath, 'utf8'));
  for (const c of cases) {
    const got = rgb555(Uint8Array.from(c.src));
    convTot += c.n;
    for (let i = 0; i < c.n; i++) {
      if (got[i] === c.out[i]) convOk++;
      else bad.push(`0x136728 case n=${c.n} pixel ${i}: got 0x${got[i].toString(16)} want 0x${c.out[i].toString(16)}`);
    }
  }
  console.log(`0x136728 rgb555            ${convOk}/${convTot} pixels bit-exact (${cases.length} rows, re/tex555ref.py)`);
} else {
  console.log(`0x136728 rgb555            SKIPPED - no ${refPath} (run re/tex555ref.py)`);
}

// ---- 2. the binding over the demo's scenes ----
const tp7 = new Tp7(fs.readFileSync(path.join(root, 'TRIBES.TP7')));
const cache = new TextureCache(tp7);
const exps = [...tp7.entries.values()].filter((e) => /\.EXP$/i.test(e.name));
const paths = {}, types = {}, names = new Set();
let materials = 0, palettes = 0, palEntries = 0, direct = 0, flatOk = 0, texOk = 0;
for (const ent of exps) {
  const parsed = parseUexp(tp7.open(ent.name));
  for (const b of bindMaterials(parsed.materials, cache)) {
    materials++;
    paths[b.path] = (paths[b.path] || 0) + 1;
    types[b.type] = (types[b.type] || 0) + 1;
    if (b.extra || b.pack || b.mips) bad.push(`${ent.name}: unexpected branch ${b.extra || b.pack || b.mips}`);
    if (b.path === 'flat') {
      // 0x12e90e..0x12e9d8: no texture base, the three colour keys and the 0x200-byte table
      if (b.base === null && b.c95 === 16 && b.c99 === 224 && b.ca5 === 254 && b.w === 0 && b.h === 0 &&
          b.scratch && b.scratch.length === 0x200) flatOk++;
      else bad.push(`${ent.name}: flat material fields ${JSON.stringify({ ...b, scratch: !!b.scratch, record: undefined })}`);
    } else if (b.path === 'textured') {
      names.add(b.record.name);
      // 0x12e614..0x12e720 for a 256x256 texture: [mat+0] is the record's own texel table, [mat+0xa9..] the size
      const rec = b.record;
      const wantPal = rec.palette;          // a 16-bit record's +0xc is never initialised: null here
      const ok = rec.width === 256 && rec.height === 256 &&
        b.base === rec.pixels && b.palette === wantPal &&
        b.w === 256 && b.h === 256 && b.su === f32(256 * (1 / 256)) && b.sv === f32(256 * (1 / 256)) &&
        (rec.format === 2 ? rec.pixels instanceof Uint16Array : rec.pixels instanceof Uint8Array);
      if (ok) texOk++;
      else bad.push(`${ent.name}: textured ${rec.name} fields ${JSON.stringify({ w: b.w, h: b.h, su: b.su, sv: b.sv, fmt: rec.format })}`);
      if (wantPal) { palettes++; palEntries += wantPal.length; }
      else direct++;
    }
  }
}

// the palette table's own formula, recomputed here from the record's colours
for (const rec of cache.map.values()) {
  if (!rec.palette) continue;
  const again = paletteTable(rec.colours);
  for (let i = 0; i < 256; i++) if (again[i] !== rec.palette[i]) {
    bad.push(`${rec.name}: palette entry ${i} ${rec.palette[i].toString(16)} != ${again[i].toString(16)}`);
    break;
  }
}

console.log(`0x12e40e bindMaterials     ${materials} materials in ${exps.length} scenes, ${cache.loads} textures loaded`);
console.log(`  branches                 ${JSON.stringify(paths)}`);
console.log(`  type bytes               ${JSON.stringify(types)}`);
console.log(`  flat path fields         ${flatOk}/${paths.flat || 0} exact (0x12e90e..0x12e9d8)`);
console.log(`  textured path fields     ${texOk}/${paths.textured || 0} exact (0x12e614..0x12e720)`);
console.log(`  bases                    ${direct} 16-bit texel tables, ${palettes} palette tables (${palEntries} entries), ` +
  `${names.size} distinct texture names`);
if (bad.length) console.log(bad.slice(0, 10).join('\n'));
process.exit(bad.length ? 1 : 0);
