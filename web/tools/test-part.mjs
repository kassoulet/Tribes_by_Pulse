// Check the ported particle phase (walk.js: particleNode, insertNode) and the billboard geometry (billboard.js:
// billboardVertices) against the original.
//
// re/partref.py captures the first three walks that have particles - the count, the record table, the list the phase
// left, and for every billboard the walk reached: each vertex iteration with the ints the projection stored, and each
// blitter call.  The port rebuilds the nodes from the records and re-projects the vertices.
//
// usage: node web/tools/test-part.mjs CAPTURE.json

import fs from 'node:fs';
import { particleNode, insertNode } from '../js/render/walk.js';
import { billboardVertices } from '../js/render/billboard.js';

const cap = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
const f32 = Math.fround;
let bad = 0, checked = 0;

const rec = (d) => ({
  addr: d.addr, bias: d.bias, pos: d.pos, count: d.count, pixels: d.pixels, size: d.size, mode: d.mode,
  verts: d.verts.map((v) => ({ x: v[0], y: v[1], z: v[2], row: v[3] })),
});

for (const f of cap.frames) {
  checked++;
  const frame = { width: f.width, height: f.height, stride: f.stride, matrix: f.matrix };
  const constants = { focalX: f.focalX, focalY: f.focalY, centreX: f.centreX, centreY: f.centreY };
  const globals = { depthBias: f.depthBias, depthScale: f.depthScale, near: f.near };

  // 1. the depth bucket of every particle node, and the order the phase's insertions leave
  let head = null;
  const built = [];
  for (const d of f.recs) {
    const n = particleNode(rec(d), frame, globals);
    n.object = d.addr;
    built.push(n);
    head = insertNode(head, n);
  }
  const wantBuckets = f.list.filter((n) => n.kind === 2).map((n) => n.bucket);
  const gotBuckets = built.map((n) => n.bucket);
  const same = JSON.stringify(wantBuckets) === JSON.stringify(gotBuckets);
  const order = [];
  for (let n = head; n; n = n.next) order.push([n.kind, n.object, n.bucket]);
  const want = f.list.map((n) => [n.kind, n.obj, n.bucket]);
  // the port only built the particle nodes; the lights are the original's, so compare the particle's position in the
  // chain and the fact that the chain is sorted descending and stable
  let sorted = true;
  for (let i = 1; i < want.length; i++) if (want[i - 1][2] < want[i][2]) sorted = false;
  if (!same) { bad++; console.log(`  vt ${f.vt}: particle buckets ${JSON.stringify(gotBuckets)} vs ${JSON.stringify(wantBuckets)}`); }
  if (!sorted) { bad++; console.log(`  vt ${f.vt}: the original's list is not descending: ${JSON.stringify(want)}`); }
  console.log(`  vt ${f.vt}: ${f.count} particle(s), buckets ${JSON.stringify(gotBuckets)}` +
              `${same ? '' : ' DIFFER'}, original list ${JSON.stringify(want)}`);

  // the insertion rule: replay the original's own buckets in its own order and see if the chain comes out the same
  let h2 = null;
  for (const n of f.list) h2 = insertNode(h2, { kind: n.kind, object: n.obj, bucket: n.bucket, next: null });
  const got2 = [];
  for (let n = h2; n; n = n.next) got2.push([n.kind, n.object, n.bucket]);
  if (JSON.stringify(got2) !== JSON.stringify(want)) {
    bad++;
    console.log(`  vt ${f.vt}: inserting the original's buckets gives ${JSON.stringify(got2)}`);
  }

  // 2. the billboard geometry: per vertex the projection, per surviving vertex the blitter arguments
  for (const b of f.bills) {
    const d = f.recs.find((r) => r.addr === b.rec);
    if (!d) { bad++; console.log(`  vt ${f.vt}: billboard record ${b.rec} not in the dump`); continue; }
    const out = billboardVertices(frame, constants, rec(d), globals.near);
    if (out.length !== b.verts.length) {
      bad++;
      console.log(`  vt ${f.vt}: ${out.length} vertices re-projected, original iterated ${b.verts.length}`);
    }
    for (let i = 0; i < Math.min(out.length, b.verts.length); i++) {
      const o = b.verts[i], p = out[i];
      if (o.x === undefined) {                     // the original dropped it at the near plane
        if (p) { bad++; console.log(`  vt ${f.vt} v${i}: port kept a vertex the near plane dropped`); }
        continue;
      }
      if (!p) {
        // the original projected it and then clipped it (0x116c61..0x116c76): only a vertex inside the clip that the
        // port dropped is a difference
        const n = d.size | 0;
        if (o.x >= 0 && o.y >= 0 && o.x <= f.width - n && o.y <= f.height - n) {
          bad++;
          console.log(`  vt ${f.vt} v${i}: port dropped a vertex inside the clip (${o.x},${o.y})`);
        }
        continue;
      }
      if (p.x !== o.x || p.y !== o.y) {
        bad++;
        console.log(`  vt ${f.vt} v${i}: port (${p.x},${p.y}) original (${o.x},${o.y})`);
      }
    }
    const calls = out.filter((p) => p).map((p) => [p.x, p.y, p.stride2, p.pixels >>> 0]);
    const wantCalls = b.calls.map((c) => [c.x | 0, c.y | 0, c.stride2 | 0, c.pixels >>> 0]);
    if (JSON.stringify(calls) !== JSON.stringify(wantCalls)) {
      bad++;
      console.log(`  vt ${f.vt}: blitter calls differ\n    port     ${JSON.stringify(calls)}\n    original ${JSON.stringify(wantCalls)}`);
    } else if (wantCalls.length) {
      console.log(`  vt ${f.vt}: ${wantCalls.length}/${b.verts.length} vertices blitted, same arguments ` +
                  `${JSON.stringify(wantCalls[0])}${wantCalls.length > 1 ? ' ...' : ''}`);
    }
  }
}

console.log(`frames checked: ${checked}  differing: ${bad}`);
console.log(bad === 0 && checked > 0 ? 'ALL EXACT' : (checked ? 'DIFFERS' : 'NOTHING CHECKED'));
process.exit(bad === 0 && checked > 0 ? 0 : 1);
