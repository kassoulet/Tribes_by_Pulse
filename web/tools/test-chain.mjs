// Check the ported chain walk (web/js/render/walk.js, chainWalk) against the order the original drew a frame's nodes in.
//
// re/chainref.py hooks the walk's chain phase (0x132a73) and dumps, for the first three walks: the 0x1c3cf0 bucket
// table, the 0x1c2c30 source table, every node's fields (kind / context / bucket / next), the sorted list's head, and
// the visit order - each bucket the walk drains (0x132ad9), each object node it looks at (0x132ae7) and each list node
// it takes (0x132aa7).  The port rebuilds the same two streams from that dump and replays the merge.
//
// usage: node web/tools/test-chain.mjs CAPTURE.json

import fs from 'node:fs';
import { chainWalk, bucketSplit } from '../js/render/walk.js';

const cap = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
let bad = 0, checked = 0;
const hex = (a) => '0x' + (a >>> 0).toString(16);

for (const w of cap.walks) {
  const objs = new Map();
  const missing = new Set();
  const get = (a) => {
    if (!a) return null;
    if (objs.has(a)) return objs.get(a);
    const d = w.nodes[hex(a)];
    if (!d) { missing.add(a); return null; }
    const o = d.t === 'o'
      ? { addr: a, context: { stamp: d.stamp, kind: 0, at0: d.a0, at10: d.a10 }, chain: null }
      : { addr: a, kind: d.kind, object: d.obj, bucket: d.bucket, next: null };
    objs.set(a, o);
    if (d.t === 'o') o.chain = get(d.next);                // 0x14c5b8's output chain (+0xc)
    else o.next = get(d.next);
    return o;
  };
  const buckets = w.buckets.map(get);
  const head = get(w.head);

  const got = [];
  chainWalk(buckets, head, w.stamp, (v) =>
    got.push(v.kind === 'bucket' ? ['bucket', v.bucket] : [v.kind, v.node ? v.node.addr : 0]));
  checked++;
  if (missing.size) { bad++; console.log(`  vt ${w.vt}: ${missing.size} node addresses missing from the dump`); }

  // the bucket table itself: rebuild the 0x1c2c30 chains and run 0x14c5b8 over them (fresh node objects, because the
  // split overwrites +0xc)
  const src = new Map();
  const getSrc = (a) => {
    if (!a) return null;
    if (src.has(a)) return src.get(a);
    const d = w.nodes[hex(a)];
    if (!d) { missing.add(a); return null; }
    const o = { addr: a, depth: d.bucket, next: null, chain: null };   // the dump's `bucket` is +0x4 = key >> 10
    src.set(a, o);
    o.next = getSrc(d.srcnext);
    return o;
  };
  const split = bucketSplit(w.src.map(getSrc));
  let splitDiff = 0;
  for (let i = 0; i < 0x400; i++) {
    let a = split[i], b = w.buckets[i] ? w.buckets[i] : null;
    for (;;) {
      const aa = a ? a.addr : 0, bb = b >>> 0;
      if (aa !== bb) { splitDiff++; break; }
      if (!a) break;
      a = a.chain;
      b = w.nodes[hex(bb)] ? w.nodes[hex(bb)].next : 0;
    }
  }
  if (splitDiff) { bad++; console.log(`  vt ${w.vt}: bucket split differs in ${splitDiff} of 1024 chains`); }
  else console.log(`  vt ${w.vt}: bucket split exact (1024 chains, ` +
                   `${w.nodes ? Object.values(w.nodes).filter((d) => d.t === 'o').length : 0} object nodes)`);

  const want = w.visits;
  let firstDiff = -1;
  for (let i = 0; i < Math.max(got.length, want.length); i++) {
    const a = JSON.stringify(got[i]), b = JSON.stringify(want[i]);
    if (a !== b) { firstDiff = i; break; }
  }
  if (firstDiff >= 0) {
    bad++;
    console.log(`  vt ${w.vt}: visit ${firstDiff} differs - port ${JSON.stringify(got[firstDiff])} vs original ` +
                `${JSON.stringify(want[firstDiff])} (${got.length} vs ${want.length} visits)`);
  } else {
    const objects = want.filter((v) => v[0] === 'object').length;
    const lists = want.filter((v) => v[0] === 'list').length;
    const bucketsDrawn = want.filter((v) => v[0] === 'bucket').length;
    console.log(`  vt ${w.vt}: ${want.length} visits in the same order (${bucketsDrawn} buckets, ` +
                `${objects} object nodes of ${Object.keys(w.nodes).length}, ${lists} list nodes)`);
  }
}

console.log(`walks checked: ${checked}  differing: ${bad}`);
console.log(bad === 0 && checked > 0 ? 'ALL EXACT' : (checked ? 'DIFFERS' : 'NOTHING CHECKED'));
process.exit(bad === 0 && checked > 0 ? 0 : 1);
