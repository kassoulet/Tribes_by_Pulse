// Check the ported scene setup's allocation arithmetic (web/js/render/scenearr.js) against what the original did.
//
// The capture (re/scenearr.py) records, for every 0x12b7a0 call: the scene struct's fields from +4, the counts it
// stored (0x1a1470 / 0x1a1474 / 0x1a1478 / 0x1a147c / 0x1a1480), and every 0x1136cc allocation it made (tag, size).
// The port derives the same counts and sizes from the same fields.
//
// usage: node web/tools/test-scenearr.mjs CAPTURE.json [...]

import fs from 'node:fs';
import { sceneArrays } from '../js/render/scenearr.js';

let n = 0, bad = 0;

for (const file of process.argv.slice(2)) {
  const cap = JSON.parse(fs.readFileSync(file, 'utf8'));
  console.log(`${file}: ${cap.calls.length} setup calls, vt up to ${cap.vt.toFixed(2)}`);
  for (const c of cap.calls) {
    if (!c.hdr || !c.counts || !c.allocs) continue;
    n++;
    const got = sceneArrays(c.hdr, c.hdrf);
    const want = {
      counts: [c.counts[0], c.counts[2], c.counts[1], c.counts[3], c.counts[4]],   // 1470, 1478, 1474, 147c, 1480
      sizes: c.allocs.map((a) => a.size),
      tags: c.allocs.map((a) => a.tag),
    };
    const counts = [got.counts.a1a1470, got.counts.a1a1478, got.counts.a1a1474,
                    got.counts.a1a147c, got.counts.a1a1480];
    const cmp = (label, a, b) => {
      const sa = JSON.stringify(a), sb = JSON.stringify(b);
      if (sa !== sb) {
        bad++;
        console.log(`  ${label}: port ${sa} != original ${sb}`);
      }
    };
    cmp('counts', counts, want.counts);
    cmp('sizes', got.allocs.map((a) => a.size), want.sizes);
    cmp('tags', got.allocs.map((a) => a.tag), want.tags);
    if (c.hdrf) cmp('scale', got.scale, c.hdrf[6]);
  }
}

console.log(`\nsetup calls checked: ${n}  differing: ${bad}`);
console.log(bad === 0 && n > 0 ? 'ALL EXACT' : (n ? 'DIFFERS' : 'NOTHING CHECKED'));
process.exit(bad === 0 && n > 0 ? 0 : 1);
