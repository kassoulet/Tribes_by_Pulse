// Check web/js/render/classanim.js against re/classref.py captures.
//
//   node web/tools/test-classseek.mjs ~/tmp/claude/tribes-agent/cl_3.7.json ...
//
// For every captured class animation the capture holds the block's state at entry (the key array, the index, the cached
// span/times/quaternions, the flags byte) and again right after 0x1300f8 returned (`seek`), so the port is re-run from
// the pre-state and compared field by field on the original's own numbers.
import fs from 'node:fs';
import { classSeek, trackSearch, f32bits } from '../js/render/classanim.js';

const F32 = new Float32Array(1);
const U32 = new Uint32Array(F32.buffer);
const fromBits = (u) => { U32[0] = u >>> 0; return F32[0]; };
const hex = (v) => '0x' + (v >>> 0).toString(16);

let pass = 0, fail = 0, rows = 0, skipped = 0, tracks = 0;
const bad = [];
const note = (m) => { if (bad.length < 20) bad.push(m); };

for (const file of process.argv.slice(2)) {
  const cap = JSON.parse(fs.readFileSync(file, 'utf8'));
  for (const row of cap.rows) {
    const seek = row.stages.find((s) => s.at === 'seek');
    if (!seek) { skipped++; continue; }
    const f = row.fields;
    const count = f['0x204'] | 0;
    if (!row.keys || row.keys.length < count + 1) { skipped++; continue; }

    const cls = {
      flag4: (row.flag29 & 4) !== 0,
      count,
      keys: row.keys.map((k) => (k ? Float32Array.from(k.f) : new Float32Array(16))),
      index: f['0x248'] | 0,
      span: fromBits(f['0x250']),
      t0: f['0x258'] | 0,               // +0x254/+0x258 are ints written by fistp, not floats
      t1: f['0x254'] | 0,
      frac: fromBits(f['0x25c']),
      quatA: Float32Array.from(row.quats[0]),
      quatB: Float32Array.from(row.quats[1]),
    };
    rows++;
    const frac = classSeek(cls, row.time);

    const g = seek.fields;                      // the original's state right after 0x1300f8 returned
    const checks = [
      ['index', g['0x248'] | 0, cls.index | 0],
      ['span', f32bits(fromBits(g['0x250'])), f32bits(cls.span)],
      ['t0', g['0x258'] >>> 0, cls.t0 >>> 0],
      ['t1', g['0x254'] >>> 0, cls.t1 >>> 0],
      ['frac', f32bits(fromBits(g['0x25c'])), f32bits(frac)],
      ['quatA', JSON.stringify(seek.quats[0]), JSON.stringify(Array.from(cls.quatA))],
      ['quatB', JSON.stringify(seek.quats[1]), JSON.stringify(Array.from(cls.quatB))],
    ];
    for (const [what, want, got] of checks) {
      if (want === got) pass++;
      else {
        fail++;
        note(`${file.split('/').pop()} vt ${row.vt} this ${hex(row.this)} t ${row.time} ${what}: want ${typeof want === 'number' ? hex(want) : want} got ${typeof got === 'number' ? hex(got) : got}`);
      }
    }
  }

  for (const tr of cap.tracks || []) {
    tracks++;
    const recs = (tr.recs || []).map((r) => Float32Array.from(r));
    const track = { count: tr.n, recs, index: tr.index, flag8: (tr.flag29 & 8) !== 0 };
    const got = trackSearch(track, tr.time);
    if (f32bits(got) === f32bits(tr.result) && (track.index | 0) === (tr.index_after | 0)) pass++;
    else {
      fail++;
      note(`${file.split('/').pop()} vt ${tr.vt} track n ${tr.n} t ${tr.time}: want ${tr.result} got ${got}`);
    }
  }
  console.log(`${file.split('/').pop()}: rows ${cap.rows.length}, tracks ${(cap.tracks || []).length}, ctime ${cap.ctime}`);
}

for (const b of bad) console.log('  ' + b);
console.log(`\n${rows} class animations, ${tracks} track searches: ${pass} pass, ${fail} differ` +
  (skipped ? ` (${skipped} rows skipped: no seek stage or no key array)` : ''));
process.exit(fail ? 1 : 0);
