// node web/tools/test-fill.mjs CAPTURE : the object fill 0x12b900..0x12cac6 against the original's own records.
//
// The reference (re/fillref.py) hooks the instruction after the fill's object loop and dumps what the fill left: every
// material record raw, every mesh's raw 0x358 bytes plus the arrays it points at (the 0x60-stride vertices, the uvs, the
// triangles and the two key arrays at +0x210 / +0x214), and every 0x1c0 object record with its two key arrays.
// Dumping there rather than at the end of the run matters: the per-frame mesh animation later rewrites +0x1a8
// (identity by vt 18), the 0x2c..0x140 block and the class fields around +0x240, so a late snapshot is not the fill's
// output.
//
// A capture holds one dump per scene load (`{'dumps': [...]}`); each dump names its scene by its counts (materials,
// meshes, objects), which is what picks the .EXP to compare it with.  A single-dump capture (the older format with the
// counts at the top level) is accepted too.  The comparison covers every byte of the three records except the pointer
// fields (the mesh's +0x8 / +0x18 / +0x24 / +0x4c / +0x210 / +0x214, the material's +0x14 / +0x24, the object's +0x00 /
// +0xa4 / +0xa8), the triangles' and keys' links, and the vertex slots' last three floats, which the fill does not
// write; those are counted as skipped.
import fs from 'fs';
import { Tp7 } from '../js/data/tp7.js';
import { parseUexp } from '../js/data/exp.js';
import { fillScene, MATERIAL_SIZE, MESH_SIZE, OBJECT_SIZE } from '../js/data/scenefill.js';

const ROOT = new URL('../../', import.meta.url).pathname;
const CAP = process.argv[2] || process.env.HOME + '/tmp/claude/tribes-agent/fill4.json';
const ref = JSON.parse(fs.readFileSync(CAP, 'utf8'));
const tp7 = new Tp7(new Uint8Array(fs.readFileSync(ROOT + 'TRIBES.TP7')));

// every scene in the archive, keyed by the counts the fill leaves, so a dump can name its own .EXP
const scenes = new Map();
for (const entry of tp7.entries.values()) {
  const name = entry.name;
  if (!/\.EXP$/i.test(name)) continue;
  let parsed;
  try { parsed = parseUexp(tp7.open(name)); } catch { continue; }
  const c = parsed.counts;
  scenes.set(`${c.materials},${c.meshes},${c.objects}`, { name, parsed });
}

// pointer fields, 4 bytes each: not modelled (the fill gets them from the arena)
const MESH_PTRS = [0x8, 0x18, 0x24, 0x4c, 0x210, 0x214];
const MAT_PTRS = [0x14, 0x24];
const OBJ_PTRS = [0x00, 0xa4, 0xa8];
const ptrByte = (list, o) => list.some((p) => o >= p && o < p + 4);
const u32 = (b, o) => new DataView(b.buffer, b.byteOffset).getUint32(o, true);

let pass = 0, differ = 0, skipped = 0, dumps = 0;
const notes = [];
const seen = new Set();
const note = (s) => { if (!seen.has(s)) { seen.add(s); notes.push(s); } };
const eq = (what, want, got) => {
  if (Object.is(want, got)) pass++;
  else { differ++; note(`${what}: want ${want} got ${got}`); }
};

function compare(label, d) {
  const key = `${d.counts[4]},${d.counts[0]},${d.counts[1]}`;
  const scene = scenes.get(key);
  if (!scene) { note(`${label}: no .EXP with counts ${key}`); return; }
  const mine = fillScene(scene.parsed);
  const tag = (s) => `${label} ${s}`;
  dumps++;

  d.mats.forEach((m, i) => {
    const want = Buffer.from(m.raw, 'hex'), got = mine.materials[i].bytes;
    for (let o = 0; o < MATERIAL_SIZE; o++) {
      if (ptrByte(MAT_PTRS, o)) { skipped++; continue; }
      eq(tag(`mat${i}+${o.toString(16)}`), want[o], got[o]);
    }
  });

  const MAT_BASE = d.arrays[4];
  d.meshes.forEach((m, i) => {
    const want = Buffer.from(m.raw, 'hex'), got = mine.meshes[i].bytes;
    const vb = u32(want, 0x8);
    for (let o = 0; o < MESH_SIZE; o++) {
      if (ptrByte(MESH_PTRS, o)) { skipped++; continue; }
      eq(tag(`mesh${i}+${o.toString(16)}`), want[o], got[o]);
    }
    // the vertex slots are 0x60 bytes apart and the fill writes the first three floats of each
    if (m.verts) m.verts.forEach((slot, j) => {
      for (let k = 0; k < 3; k++) eq(tag(`mesh${i}.vert${j}[${k}]`), slot[k], mine.meshes[i].verts[6 * j + k]);
      for (let k = 3; k < 6; k++) skipped++;
    });
    if (m.uvs) for (let k = 0; k < m.uvs.length && k < mine.meshes[i].uvs.length; k++)
      eq(tag(`mesh${i}.uv[${k}]`), m.uvs[k], mine.meshes[i].uvs[k]);
    // The triangle records hold no indices at all - only pointers: the material's at +0, the three uv pointers at
    // +0x24..+0x2c and the three vertex pointers at +0x30..+0x38, with a 3 at +0x10.  The port's `tris` keeps the file's
    // four dwords (three vertex indices and the material's), so the capture's pointers are decoded back into indices
    // (pointer minus the array base, over the stride) and compared with them.
    if (m.tris) m.tris.forEach((h, j) => {
      const t = Buffer.from(h, 'hex');
      eq(tag(`mesh${i}.tri${j}+10`), t.readUInt32LE(0x10), 3);
      if (vb && MAT_BASE) {
        for (let k = 0; k < 3; k++) {
          const p = t.readUInt32LE(0x30 + 4 * k);
          eq(tag(`mesh${i}.tri${j}.v${k}`), p >= vb ? (p - vb) / 0x60 : -1, mine.meshes[i].tris[4 * j + k]);
        }
        const mp = t.readUInt32LE(0);
        eq(tag(`mesh${i}.tri${j}.mat`), mp >= MAT_BASE ? (mp - MAT_BASE) / 0xb9 : -1, mine.meshes[i].tris[4 * j + 3]);
      }
      skipped += 6;   // the two vertex/uv pointer tries and the rest of the record
    });
    // the capture is taken at 0x12cac6, before the tangent pass 0x12d64c, so it holds `keys1raw`
    if (m.keys1) for (let k = 0; k < m.keys1.length; k++) eq(tag(`mesh${i}.k1[${k}]`), m.keys1[k], mine.meshes[i].keys1raw[k]);
    // the capture is taken before the chaining pass, so it holds the relative keys (`keys2raw`), not the chained ones
    if (m.keys2) for (let k = 0; k < m.keys2.length; k++) eq(tag(`mesh${i}.k2[${k}]`), m.keys2[k], mine.meshes[i].keys2raw[k]);
  });

  // ---- objects (0x1c0): every byte except the three pointers, plus both key arrays
  (d.objs || []).forEach((o, i) => {
    const want = Buffer.from(o.raw, 'hex'), got = mine.objects[i].bytes;
    for (let b = 0; b < OBJECT_SIZE; b++) {
      if (ptrByte(OBJ_PTRS, b)) { skipped++; continue; }
      eq(tag(`obj${i}+${b.toString(16)}`), want[b], got[b]);
    }
    if (o.rotKeys) for (let k = 0; k < o.rotKeys.length; k++) eq(tag(`obj${i}.rot[${k}]`), o.rotKeys[k], mine.objects[i].rotKeysraw[k]);
    if (o.posKeys) for (let k = 0; k < o.posKeys.length; k++) eq(tag(`obj${i}.pos[${k}]`), o.posKeys[k], mine.objects[i].posKeysraw[k]);
  });

  console.log(`${label}: ${scene.name} - ${d.mats.length} materials, ${d.meshes.length} meshes, ` +
    `${(d.objs || []).length} objects`);
}

const list = ref.dumps ?? [ref];
for (const d of list) compare(`vt ${(d.vt ?? 0).toFixed ? d.vt.toFixed(3) : d.vt}`, d);

console.log(`${dumps} dump(s): ${pass} pass, ${differ} differ, ${skipped} pointer bytes skipped`);
for (const n of notes.slice(0, 25)) console.log('  ' + n);
process.exitCode = differ ? 1 : 0;
