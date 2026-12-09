// Check the ported drawing dispatch (web/js/render/dispatch.js) against the emulator's own entry calls.
//
// re/dispref.py dumps, for every dispatch entry call of one frame: the entry address, the list header, the u/v pairs,
// every vertex record at the moment of the call, and the calls the entry made (the rasteriser it chose and the three
// vertex records 0x131b00 - or 0x14ac82 - was handed).  This replays each captured list through the port and compares.
//
// The compared fields are the ones the pipeline owns up to the rasteriser: the clipper's (view-space x, y, w and the
// projected screen x, y, 1/w, 1/w again) and the frustum code; u and v are compared too but reported separately,
// because 0x131b00 mutates them (wrap at 255, the equal-u nudge) and those are test-builder.mjs's business.
//
// usage: node web/tools/test-dispatch.mjs CAPTURE.json [CAPTURE2.json ...]
import fs from 'fs';
import { dispatch, ENTRIES } from '../js/render/dispatch.js';
import { R } from '../js/render/clip.js';

const CLIP_FIELDS = ['vx', 'vy', 'sx', 'sy', 'w', 'invW', 'flags'];
const UV_FIELDS = ['u', 'v'];          // owned when the list asks for interpolation (flag 0x20)
const IW_FIELD = 'iw';                 // owned only when the list asks for it (flag 0x40); otherwise a new record
                                       // keeps whatever the bump allocator's recycled block held, which no port can
                                       // recompute (the clipper's own check documents the same caveat)

const recOf = (hex) => {
  const ab = new ArrayBuffer(96);
  const b = new Uint8Array(ab);
  for (let i = 0; i < 96; i++) b[i] = parseInt(hex.slice(2 * i, 2 * i + 2), 16);
  return new Float32Array(ab);
};
const ints = (rec) => {
  if (!rec._ints) rec._ints = new Int32Array(rec.buffer);
  return rec._ints;
};
const fields = (rec) => ({
  vx: rec[R.vx], vy: rec[R.vy], sx: rec[R.sx], sy: rec[R.sy], w: rec[R.w],
  u: rec[R.u], v: rec[R.v], iw: rec[R.iw], invW: rec[R.invW], flags: ints(rec)[R.flags],
});
const same = (a, b) => Object.is(a, b) || (a === b);

let total = 0, bad = 0, uvBad = 0, calls = 0;
const byKind = new Map();

for (const path of process.argv.slice(2)) {
  const cap = JSON.parse(fs.readFileSync(path, 'utf8'));
  console.log(`${path}: vt ${cap.vt.toFixed(2)}, ${cap.calls.length} entry calls`);
  for (const c of cap.calls) {
    const kind = ENTRIES.find((e) => e.addr === c.entry)?.name ?? `0x${c.entry.toString(16)}`;
    byKind.set(kind, (byKind.get(kind) ?? 0) + 1);
    // 0x1325b4 is the display-list insert, not a draw: it is exercised on one call and has no calls to compare.
    if (c.kind === 'depth' || !c.hdr || !c.recs || c.recs.some((r) => !r)) continue;
    total++;
    // A fresh copy of every record as the entry saw it: the port mutates what it is given.
    const list = {
      flags: c.hdr.flags,
      level: c.hdr.level,
      verts: c.recs.map(recOf),
      // a null in the capture was a NaN in the machine's memory (an uninitialised slot); put a NaN back
      uv: c.uvpairs.map((p) => (p ? [p[0] ?? NaN, p[1] ?? NaN] : null)),
    };
    // the frame's own projection constants (the clipper reads them from 0x1a13f4.., not the 320x200 canvas view)
    const ctx = { flags6b: c.ctx.f6b, mode6d: c.ctx.f6d, depth: c.depth, colourTable: new Uint16Array(256),
                  view: c.view };
    let got;
    try {
      got = dispatch(c.entry, list, ctx);
    } catch (e) {
      bad++;
      console.log(`  entry ${kind} (list ${c.list.toString(16)}): ${e.message}`);
      continue;
    }
    if (got.length !== c.calls.length) {
      bad++;
      console.log(`  entry ${kind} (list ${c.list.toString(16)}, n ${c.hdr.n}, flags ${c.hdr.flags.toString(16)}):` +
                  ` ${got.length} calls, emulator made ${c.calls.length}`);
      continue;
    }
    for (let i = 0; i < got.length; i++) {
      const g = got[i], e = c.calls[i];
      calls++;
      if (g.raster !== e.raster) {
        bad++;
        console.log(`  entry ${kind} call ${i}: raster 0x${g.raster.toString(16)} != 0x${e.raster.toString(16)}`);
        continue;
      }
      const owned = c.hdr.flags | (ENTRIES.find((x) => x.addr === c.entry)?.flag ?? 0);
      const names = CLIP_FIELDS.concat(owned & 0x40 ? [IW_FIELD] : []);
      for (let k = 0; k < 3; k++) {
        const gf = fields(g.tri[k]);
        const ef = e.f[k];
        if (!ef) continue;
        for (const name of names) {
          if (!same(gf[name], ef[name])) {
            bad++;
            console.log(`  entry ${kind} call ${i} record ${k} ${name}: ${gf[name]} != ${ef[name]}` +
                        ` (list 0x${c.list.toString(16)})`);
            break;
          }
        }
        if (owned & 0x20) for (const name of UV_FIELDS) if (!same(gf[name], ef[name])) { uvBad++; break; }
      }
    }
  }
}

console.log(`\nentries exercised: ${[...byKind].map(([k, n]) => `${k} ${n}`).join(', ')}`);
console.log(`entry calls replayed: ${total}, draw calls compared: ${calls}`);
console.log(`differing: ${bad}  (u/v differing: ${uvBad}, 0x131b00's wrap/nudge - test-builder.mjs)`);
console.log(bad === 0 ? 'ALL EXACT' : 'DIFFERS');
process.exit(bad === 0 ? 0 : 1);
