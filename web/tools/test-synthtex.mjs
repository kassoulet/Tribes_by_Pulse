// Check web/js/data/mattex.js's `bindMaterial` (0x12e40e) and data/ramp.js's flat table against the original routine
// running on synthetic texture records.
//
// re/synthtex.py installs its own records in the texture cache that 0x115de4 walks, calls 0x12e40e on four synthetic
// materials and dumps what the original wrote.  This side builds the same four materials and records in JS, runs
// `bindMaterial`, and compares:
//
//   flat material      the 256 shade words 0x140270 stored, plus +0x95 / +0x99 / +0xa5 and the zero size fields
//   16-bit 256x256     [mat+0] = the record's texel table, [mat+0x10] = the record's +0xc (never written), +0xa9/+0xad
//   8-bit 256x256      the 0x400 palette table 0x116148 built, and the texel table behind [mat+0]
//   type 7, no name    the routine writes nothing
//
// usage: node web/tools/test-synthtex.mjs [~/tmp/claude/tribes-agent/synthtex.json]
import fs from 'node:fs';
import { bindMaterial, paletteTable } from '../js/data/mattex.js';

const path = process.argv[2] || process.env.HOME + '/tmp/claude/tribes-agent/synthtex.json';
if (!fs.existsSync(path)) {
  console.error(`missing ${path} - run: ~/venv/bin/python -I re/synthtex.py ${path}`);
  process.exit(2);
}
const ref = JSON.parse(fs.readFileSync(path, 'utf8'));

// ---- the same synthetic inputs the probe wrote ----
const range = Uint8Array.from({ length: 256 }, (_, i) => i);
const tex16 = new Uint8Array(0x20000);            // bytes(range(256)) * 0x200
for (let i = 0; i < 0x20000; i++) tex16[i] = range[i & 0xff];
const tex8 = new Uint8Array(0x10000);
for (let i = 0; i < 0x10000; i++) tex8[i] = range[i & 0xff];
const colours = Uint8Array.from({ length: 0x300 }, (_, i) => (i * 7) & 0xff);

const records = {
  SYNTH1: { name: 'SYNTH1', width: 256, height: 256, format: 2, rgb: null,
            pixels: new Uint16Array(tex16.buffer), colours: null, palette: null },
  SYNTH2: { name: 'SYNTH2', width: 256, height: 256, format: 1, rgb: null,
            pixels: tex8, colours, palette: paletteTable(colours) },
};
const cache = { find: (name) => records[name] };

const FLAT = [0.25, 0.5, 0.75, 0.5, 0.25, 0.125, 1.0, 1.0, 1.0];
const mats = [
  { name: 'flat', tex: ['', '', ''], floats: FLAT, b94: 2, b6c: 1, b6b: 0 },
  { name: 'tex16', tex: ['SYNTH1', '', ''], floats: Array(9).fill(0), b94: 0, b6c: 3, b6b: 0 },
  { name: 'tex8', tex: ['SYNTH2', '', ''], floats: [0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 1, 1, 1], b94: 3, b6c: 3, b6b: 0 },
  { name: 'none', tex: ['', '', ''], floats: Array(9).fill(0), b94: 0, b6c: 7, b6b: 0 },
];

const bad = [];
let flatTables = 0, flatOk = 0, texOk = 0, palOk = 0, noneOk = 0;

mats.forEach((mat, i) => {
  const m = ref.materials[i];
  const got = bindMaterial(mat, cache);
  if (m.type !== mat.b6c) bad.push(`material ${i}: the probe saw type ${m.type}`);
  if (i === 0) {
    if (got.path !== 'flat') bad.push(`material 0: path ${got.path}`);
    flatTables++;
    const want = m.table;
    let ok = want.length === 256;
    for (let k = 0; ok && k < 256; k++) if (got.table[k] !== want[k]) {
      ok = false;
      if (bad.length < 12) bad.push(`flat table entry ${k}: got 0x${got.table[k].toString(16)} want 0x${want[k].toString(16)}`);
    }
    if (got.c95 !== 16 || got.c99 !== 224 || got.ca5 !== 254 || got.w !== 0 || got.h !== 0) {
      ok = false;
      bad.push(`flat fields: c95 ${got.c95} c99 ${got.c99} ca5 ${got.ca5} w ${got.w} h ${got.h}`);
    }
    if (got.scratch.length !== 0x200) { ok = false; bad.push(`flat scratch ${got.scratch.length} bytes`); }
    if (ok) flatOk++;
  } else if (i === 1 || i === 2) {
    const rec = records[mat.tex[0]];
    let ok = got.path === 'textured' && got.base === rec.pixels && got.w === 256 && got.h === 256 &&
             got.su === Math.fround(1) && got.sv === Math.fround(1) && m.w === 256 && m.h === 256;
    // [mat+0] is the record's own table: compare its first 16 bytes with the words the probe read back
    const bytes = rec.format === 2 ? new Uint8Array(rec.pixels.buffer) : rec.pixels;
    for (let k = 0; ok && k < 8; k++) {
      if (bytes[2 * k] !== (m.baseWords[k] & 0xff) || bytes[2 * k + 1] !== (m.baseWords[k] >> 8)) ok = false;
    }
    if (rec.format === 2) {
      // 0x11616c: a 16-bit record is returned untouched, so [mat+0x10] is the record's own (here zero) +0xc
      if (got.palette !== null) { ok = false; bad.push('material 1: expected no palette for a 16-bit record'); }
      else if (ok) texOk++;
    } else {
      const want = m.palwords;
      let pok = got.palette !== null && got.palette.length === 256;
      for (let k = 0; pok && k < 256; k++) if (got.palette[k] !== want[k]) {
        pok = false;
        if (bad.length < 12) bad.push(`palette entry ${k}: got 0x${got.palette[k].toString(16)} want 0x${want[k].toString(16)}`);
      }
      if (pok) palOk++; else { ok = false; }
      if (ok) texOk++;
    }
    if (!ok) bad.push(`material ${i}: ${JSON.stringify({ path: got.path, w: got.w, h: got.h, su: got.su, sv: got.sv })}`);
  } else {
    if (got.path === 'none' && got.base === null && got.w === 0 && got.h === 0 && m.w === 0) noneOk++;
    else bad.push(`material 3: path ${got.path}`);
  }
});

console.log(`0x12e40e on synthetic records (re/synthtex.py, ${mats.length} materials)`);
console.log(`  flat 0x140270 table      ${flatOk}/${flatTables} materials, 256 words each`);
console.log(`  textured 256x256         ${texOk}/2 materials (in-place base, +0xa9/+0xad/+0xb1/+0xb5)`);
if (bad.length) console.log(bad.slice(0, 12).join('\n'));
process.exit(bad.length ? 1 : 0);
