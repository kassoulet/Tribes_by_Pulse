// Check web/js/render/morph.js against re/morphref.py captures (the original's own 0x12fbb8 output on forced inputs).
//
//   node web/tools/test-morph.mjs ~/tmp/claude/tribes-agent/morph.json
import fs from 'node:fs';
import { morphMesh, MORPH_STRIDE } from '../js/render/morph.js';

const F32 = new Float32Array(1);
const U32 = new Uint32Array(F32.buffer);
const bits = (v) => { F32[0] = v; return U32[0]; };
const hex = (v) => '0x' + (v >>> 0).toString(16);

let pass = 0, fail = 0, verts = 0, calls = 0;
const bad = [];

for (const file of process.argv.slice(2)) {
  const cap = JSON.parse(fs.readFileSync(file, 'utf8'));
  for (const tr of cap.trials) {
    calls++;
    const dst = new Float32Array(tr.count * MORPH_STRIDE);
    morphMesh(dst, 0, Float32Array.from(tr.srcA), Float32Array.from(tr.srcB), tr.count, tr.t, tr.tr);
    verts += tr.count;
    for (let v = 0; v < tr.count; v++) {
      for (let k = 0; k < 6; k++) {
        const want = tr.dst[v * MORPH_STRIDE + k];
        const got = dst[v * MORPH_STRIDE + k];
        if (bits(want) === bits(got)) pass++;
        else {
          fail++;
          if (bad.length < 12) bad.push(`mesh ${tr.a}->${tr.b} t ${tr.t} vtx ${v} slot ${k}: want ${want} (${hex(bits(want))}) got ${got} (${hex(bits(got))})`);
        }
      }
      // the original leaves slots 6..23 alone; the port must too
      for (let k = 6; k < MORPH_STRIDE; k++) {
        if (bits(tr.dst[v * MORPH_STRIDE + k]) === 0 && bits(dst[v * MORPH_STRIDE + k]) === 0) pass++;
        else { fail++; if (bad.length < 12) bad.push(`vtx ${v} slot ${k} outside the six was written`); }
      }
    }
  }
  console.log(`${file.split('/').pop()}: ${cap.trials.length} trials, ${cap.n} meshes`);
}

for (const b of bad) console.log('  ' + b);
console.log(`\n${calls} morph calls, ${verts} vertices: ${pass} pass, ${fail} differ`);
process.exit(fail ? 1 : 0);
