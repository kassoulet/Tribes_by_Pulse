// tribesfi -- scene.js against the original: the object list 0x15a824 read in one call in, the 0x1c2c30 node table
// out, compared node for node.
//
// re/tailsref.py hooks 0x15a824 itself (one call = one object pass), every object at 0x15a82d with its material,
// records, lights and constants, the key at 0x15ad12, and the finished table at the routine's return (the 0x400 heads,
// the arena's base and next pointer, and every 16-byte node) - one table per call, up to 60.  This tool replays every
// call the capture holds through web/js/render/scene.js and compares:
//
//   * which objects survived (the original only dumps a key for an object that reaches the insert),
//   * every key, in the order the pass inserted them,
//   * the bucket chains: for each of the 0x400 heads the payload and depth of each node, and its arena address,
//   * the fields the pass wrote on the objects themselves (the tails' +0x2c / +0x30 / +0x44 / +0x48, the light sum at
//     +0x8) against what the original left there.
//
// usage: node web/tools/test-scene.mjs CAPTURE.json

import fs from 'node:fs';
import { buildObjectNodes } from '../js/render/scene.js';

const cap = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
if (!cap.tables || !cap.tables.length) throw new Error('capture has no table dump - re-run re/tailsref.py');

const f32 = Math.fround;
const bitsF32 = (u) => {
  const dv = new DataView(new ArrayBuffer(4));
  dv.setUint32(0, u >>> 0, true);
  return dv.getFloat32(0, true);
};
// the dumper writes the bytes in memory order (two hex chars each), so a float32 comes out little-endian
const hexF32 = (hex) => {
  const n = hex.length / 2;
  const bytes = new Uint8Array(n);
  for (let i = 0; i < n; i++) bytes[i] = parseInt(hex.substr(2 * i, 2), 16);
  return new Float32Array(bytes.buffer, 0, n / 4);
};

/** The records the tail loop visits: 0x38, 0x34, 0x30 (the 0x2c load of the last pass is discarded). */
const recordsOf = (r) => r.recs.filter((x) => x.off >= 0x30)
  .sort((a, b) => b.off - a.off)
  .map((x) => ({ off: x.off, xyz: x.xyz, normal: x.nrm, at2c: x.at2c, at30: x.at30, at44: x.at44, stamp48: x.at48 }));

const totals = { frames: 0, objects: 0, inserted: 0, keyDiff: 0, chainDiff: 0, chains: 0, nodes: 0,
                 fieldDiff: 0, fieldCmp: 0, arenaDiff: 0, oversized: 0 };
let worst = null;

for (const tab of cap.tables) {
  const rows = cap.rows.filter((r) => r.call === tab.call && r.recs);
  if (!rows.length) continue;
  const f0 = rows[0];
  // every row of a call shares the frame's state; take it from the first.  The constants are dumped as their dword
  // values, so read them as numbers and reinterpret the bits.
  const matrix = hexF32(f0.mat);
  const frame = {
    matrix, view: f0.view, camera: f0.cam, lights: f0.lights, stamp: f0.frame, arena: tab.base,
    depth: { base: bitsF32(Number(f0.consts['196c74'])), bias: bitsF32(Number(f0.consts['196c8c'])),
             scale: bitsF32(Number(f0.consts['1a149c'])) },
  };
  const objects = rows.map((r) => ({
    ptr: r.obj, b6b: r.b6b, kind: r.kind, normal: r.normal,
    config: { c99: r.c99, c9d: r.c9d, ca1: r.ca1, ca5: r.ca5,
              normalScale: bitsF32(Number(f0.consts['196c78'])),
              normalBias: bitsF32(Number(f0.consts['196c7c'])) },
    records: recordsOf(r), lights: r.lights, matrix, stamp: r.frame,
  }));

  const sink = buildObjectNodes(objects, frame);
  let keyDiff = 0, chainDiff = 0, nodes = 0, fieldDiff = 0, fieldCmp = 0, arenaDiff = 0;
  const origKeys = rows.filter((r) => r.key !== null).map((r) => r.key >>> 0);
  const ourKeys = sink.inserted.map((x) => x.key >>> 0);
  if (origKeys.length !== ourKeys.length) arenaDiff++;
  for (let i = 0; i < Math.max(origKeys.length, ourKeys.length); i++) if (origKeys[i] !== ourKeys[i]) keyDiff++;
  if (sink.next !== tab.next) arenaDiff++;

  const nodeAt = (p) => tab.nodes[(p - tab.base) / 16];
  const ourChain = (b) => {
    const out = [];
    for (let n = sink.heads[b]; n; n = n.next) out.push(n);
    return out;
  };
  for (let b = 0; b < 0x400; b++) {
    const o = ourChain(b);
    let p = tab.heads[b];
    let i = 0;
    for (; p; p = nodeAt(p)[2], i++) {
      const n = nodeAt(p);
      if (i >= o.length || o[i].addr !== p || o[i].payload !== n[0] || o[i].depth !== n[1]) { chainDiff++; break; }
    }
    if (i !== o.length) chainDiff++;
    nodes += i;
    totals.chains++;
  }
  // the builder writes the light sum onto the object (`obj.at8`) and the tails onto the record objects; a culled
  // object keeps whatever those fields held, which the dump's before-state carries.
  for (let k = 0; k < rows.length; k++) {
    const r = rows[k], obj = objects[k];
    const out = r.out.recs.filter((x) => x.off >= 0x30).sort((a, b) => b.off - a.off);
    fieldCmp++;
    if ((obj.at8 === undefined ? r.at8 : obj.at8) !== r.out.at8) fieldDiff++;
    for (let i = 0; i < obj.records.length && i < out.length; i++) {
      const rec = obj.records[i], want = out[i];
      fieldCmp++;
      if ((rec.at2c === undefined ? want.at2c : rec.at2c) !== want.at2c ||
          (rec.at30 === undefined ? want.at30 : rec.at30) !== want.at30 ||
          (rec.at44 === undefined ? want.at44 : rec.at44) !== want.at44 ||
          rec.stamp48 !== want.at48) fieldDiff++;
    }
  }

  totals.frames++;
  totals.objects += rows.length;
  totals.inserted += origKeys.length;
  totals.keyDiff += keyDiff;
  totals.chainDiff += chainDiff;
  totals.nodes += nodes;
  totals.fieldDiff += fieldDiff;
  totals.fieldCmp += fieldCmp;
  totals.arenaDiff += arenaDiff;
  if (!worst || rows.length > worst.rows) worst = { call: tab.call, vt: tab.vt, rows: rows.length, ins: origKeys.length,
                                                    ourIns: ourKeys.length, keyDiff, chainDiff, nodes, fieldCmp, fieldDiff };
}

if (!totals.frames) throw new Error('no call of this capture has both rows and a table - widen MAX/FROM_VT');
console.log(`largest call ${worst.call} at vt ${worst.vt}: ${worst.rows} objects, original inserted ${worst.ins}, port ` +
            `${worst.ourIns}, ${worst.nodes} nodes in the buckets, ${worst.chainDiff} chains differ, ` +
            `${worst.keyDiff} keys differ, ${worst.fieldDiff}/${worst.fieldCmp} object fields differ`);
console.log(`${totals.frames} calls, ${totals.objects} objects, ${totals.inserted} insertions: ` +
            `${totals.keyDiff} keys differ, ${totals.chainDiff}/${totals.chains} bucket chains differ, ` +
            `${totals.fieldDiff}/${totals.fieldCmp} object fields differ, ${totals.arenaDiff} arena/count mismatches`);
const ok = totals.keyDiff === 0 && totals.chainDiff === 0 && totals.fieldDiff === 0 && totals.arenaDiff === 0;
console.log(ok ? 'ALL EXACT' : 'DIFFERS');
process.exit(ok ? 0 : 1);
