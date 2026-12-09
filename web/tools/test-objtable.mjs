// Check the ported object table (web/js/render/objtable.js) and, on top of it, the whole object path's order:
// the inserts 0x12e07c build the table, 0x14c5b8 splits it by bucket, and chainWalk 0x132a73 walks it.
//
// re/fillref.py dumps a frame's insert sequence (key, payload) at 0x12e07c and the table 0x14c5b8 then reads, i.e. the
// 0x400 heads with each node's payload / depth / next.  The test replays the port on the same keys and payloads.
//
// usage: node web/tools/test-objtable.mjs CAPTURE.json

import fs from 'node:fs';
import { clearObjectTable, insertObjectNode } from '../js/render/objtable.js';

const cap = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
let bad = 0, checked = 0;
const hex = (a) => '0x' + (a >>> 0).toString(16);

for (const f of cap.frames) {
  checked++;
  const t = f.table;
  if (!t) { bad++; console.log(`  vt ${f.vt}: no table dumped`); continue; }
  // 0x12e058 clears the heads first and only then copies [0x1c3c34] into [0x1c3c30], so the arena base is what the
  // end implies: 16 bytes per insert
  const base = (t.arena_end - 0x10 * f.ins.length) >>> 0;
  const sink = clearObjectTable(base);
  for (const [key, payload] of f.ins) insertObjectNode(sink, key >>> 0, payload >>> 0);

  let headDiff = 0, nodeDiff = 0, missing = 0;
  for (let i = 0; i < 0x400; i++) {
    const got = sink.heads[i] ? hex(sink.heads[i].addr) : null;
    const want = t.heads[i] ? hex(t.heads[i]) : null;
    if (got !== want) { headDiff++; continue; }
    for (let n = sink.heads[i]; n; n = n.next) {           // the port's chain vs the dump's, by address
      const d = t.nodes[hex(n.addr)];
      if (!d) { missing++; continue; }
      if (d.ctx !== n.payload || d.depth !== (n.depth >>> 0) || d.next !== (n.next ? n.next.addr : 0)) nodeDiff++;
    }
  }
  const nodes = Object.keys(t.nodes).length;
  if (headDiff || nodeDiff || missing) {
    bad++;
    console.log(`  vt ${f.vt}: ${f.ins.length} inserts - ${headDiff} head(s), ${nodeDiff} field(s), ` +
                `${missing} node(s) differ (of ${nodes})`);
  } else {
    console.log(`  vt ${f.vt}: ${f.ins.length} inserts reproduce all 1024 heads and ${nodes} nodes exactly, ` +
                `frame depths ${sink.frameMin}..${sink.frameMax} (the original's globals read ${t.min}..${t.max}), ` +
                `arena ${hex(sink.next)} vs ${hex(t.arena_end)}`);
  }
  if (sink.next !== t.arena_end) {
    bad++;
    console.log(`  vt ${f.vt}: arena end ${hex(sink.next)} vs ${hex(t.arena_end)}`);
  }
}

console.log(`frames checked: ${checked}  differing: ${bad}`);
console.log(bad === 0 && checked > 0 ? 'ALL EXACT' : (checked ? 'DIFFERS' : 'NOTHING CHECKED'));
process.exit(bad === 0 && checked > 0 ? 0 : 1);
