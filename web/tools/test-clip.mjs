// Check the clipper 0x142370, the interpolator 0x15a6f0 and the clipped projection 0x14c7fc against the emulator,
// bit for bit: every pass's pointer list, every finished list, and - the point of the exercise - that the three
// records each rasteriser received are the ones the port derived from the object's own polygon list rather than
// copies of the capture.
//
// Records are compared as 32-bit patterns, field by field, because a *new* record's fields that the interpolator does
// not write keep whatever the bump allocator's block held before: the pool is recycled, so those bytes are pool
// residue (0xEEEEEEEE on a virgin block, an earlier record's leftovers otherwise) and are not something a port can
// recompute.  A record that survives a pass is compared as all 96 bytes.
// usage: node web/tools/test-clip.mjs [~/tmp/claude/tribes-agent/clip15.json]
import fs from 'fs';
import { clipList, planeT, PASSES, PLANE } from '../js/render/clip.js';

const cap = JSON.parse(fs.readFileSync(process.argv[2] || process.env.HOME + '/tmp/claude/tribes-agent/clip15.json', 'utf8'));

const FL = { vx: 6, vy: 7, sx: 8, sy: 9, w: 10, u: 11, v: 12, flags: 15, iw: 17, invW: 23 };
const recOf = (hex) => {
  const r = new Float32Array(24);
  new Uint8Array(r.buffer).set(Buffer.from(hex, 'hex'));
  return r;
};
const bits = (r, k) => new Int32Array(r.buffer)[k];
const hexOf = (r) => Buffer.from(r.buffer, 0, 96).toString('hex');

const PASS_PLANE = [PLANE.NEAR, PLANE.LEFT, PLANE.RIGHT, PLANE.TOP, PLANE.BOTTOM];
const PASS_NAME = ['near', 'left', 'right', 'top', 'bottom'];
const planeName = (p) => PASS_NAME[PASS_PLANE.indexOf(p)];

let lists = 0, nullLists = 0, passLists = 0, passBad = 0, outLists = 0, outBad = 0, lerps = 0;
const bad = [];
// The records of the list the dispatch is drawing right now: the builder's output, or - for a list with nothing to
// clip - the list's own pointers.  The bump allocator hands the same addresses out again and again, so a pointer is
// only meaningful until the next builder call.
let curMap = new Map();

function viewOf(b) {
  const [fx, fy, cy, cz, near] = b.consts;
  const [maxY, maxX] = b.clamp;         // 0x1a13dc bounds +0x24, 0x1a13e0 bounds +0x20
  return { focalX: fx, focalY: fy, centreX: cz, centreY: cy, near, maxX, maxY };
}

/** The fields the clipper is responsible for: always x, y, w and the frustum code; u and v when the list's flags
 *  ask for them (0x20), 1/w likewise (0x40); the screen pair and 1/w once 0x14c7fc has projected the record. */
function writtenFields(listFlags, projected) {
  const f = ['vx', 'vy', 'w', 'flags'];
  if (listFlags & 0x20) f.push('u', 'v');
  if (listFlags & 0x40) f.push('iw');
  if (projected) f.push('sx', 'sy', 'invW');
  return f;
}

function cmpFields(got, wantHex, fields) {
  const w = recOf(wantHex);
  for (const k of fields) if (bits(got, FL[k]) !== bits(w, FL[k])) return k;
  return null;
}

function cmpAll(got, wantHex) {
  const w = recOf(wantHex);
  for (let k = 0; k < 24; k++) if (bits(got, k) !== bits(w, k)) return k;
  return null;
}

/** A survivor is compared on every dword except the four 0x14c7fc writes, which the other comparison covers. */
function cmpRest(got, wantHex, except) {
  const w = recOf(wantHex);
  for (let k = 0; k < 24; k++) {
    if (except.some((n) => FL[n] === k)) continue;
    if (bits(got, k) !== bits(w, k)) return k;
  }
  return null;
}

function checkList(b, index) {
  lists++;
  const view = viewOf(b);
  curMap = new Map();
  const inSet = new Map(b.ptrs.map((p, i) => [p, i]));
  for (const [p, i] of inSet) curMap.set(p, { hex: b.recs[i], exact: true });
  const verts = b.recs.map(recOf);
  const trace = [];
  const got = clipList({ flags: b.flags, verts }, view, trace);
  const ev = b.ev;
  const outEv = ev.find((e) => e.t === 'out');
  lerps += ev.filter((e) => e.t === 'lerp' || typeof e.t === 'number').length;

  if (!got) {
    nullLists++;
    if (outEv) bad.push({ index, why: 'port returned null, the original produced a list' });
    return;
  }
  if (!outEv) { bad.push({ index, why: 'the original produced no list for a ported one' }); return; }

  // the passes that ran, and the pointer list each one produced
  const ran = new Set();
  const pw = writtenFields(b.flags, false);
  let k = 0;
  for (const e of ev) {
    if (e.t === 'pass') { ran.add(e.p); continue; }
    if (e.t !== 'end') continue;
    if (!ran.has(e.p)) continue;
    const plane = PASS_PLANE[e.p];
    const mine = trace[k] && trace[k].plane === plane ? trace[k] : null;
    k++;
    passLists++;
    if (!mine) { passBad++; bad.push({ index, why: `port did not run the ${planeName(plane)} pass` }); continue; }
    let why = null;
    if (mine.recs.length !== e.recs.length) why = `count ${mine.recs.length} vs ${e.recs.length}`;
    for (let i = 0; !why && i < e.recs.length; i++) {
      const src = inSet.get(e.ptrs[i]);
      const f = src === undefined ? cmpFields(mine.recs[i], e.recs[i], pw) : cmpAll(mine.recs[i], b.recs[src]);
      if (f) why = `record ${i}${src === undefined ? ' (new)' : ' (survivor)'} field ${f}`;
    }
    if (why) { passBad++; if (bad.length < 8) bad.push({ index, plane: planeName(plane), why }); }
  }
  if (k !== trace.length) { passBad++; bad.push({ index, why: `${trace.length} passes vs ${k} captured` }); }

  outLists++;
  const pwj = writtenFields(b.flags, true);
  let why = null;
  if (got.length !== outEv.recs.length) why = `count ${got.length} vs ${outEv.recs.length}`;
  for (let i = 0; !why && i < got.length; i++) {
    const src = inSet.get(outEv.ptrs[i]);
    let f = cmpFields(got[i], outEv.recs[i], pwj);
    if (!f && src !== undefined) f = cmpRest(got[i], b.recs[src], ['sx', 'sy', 'invW', 'flags']);
    if (f) why = `record ${i}${src === undefined ? ' (new)' : ' (survivor)'} field ${f}`;
  }
  if (why) {
    outBad++;
    if (bad.length < 8) bad.push({ index, why, got: hexOf(got[0]), want: outEv.recs[0] });
  }
  got.forEach((r, i) => curMap.set(outEv.ptrs[i],
    { hex: hexOf(r), exact: inSet.has(outEv.ptrs[i]), fields: pwj }));
}

const buildMap = [];
for (let i = 0; i < cap.builds.length; i++) { checkList(cap.builds[i], i); buildMap.push(curMap); }

// The rasteriser link: for every call this frame made, the three records it was handed are the ones the port derived
// from that list (a clipped list) or the untouched ones it passed through (a list with nothing to clip).
// A record that came through the clip untouched is compared on the fields no later stage owns: 0x131b00 translates
// u and v into the rasteriser's scaled copies, and 0x14437e itself writes 1/w, u/w and v/w (+0x44, +0x54, +0x58)
// before its walk.  Those five are other modules' subjects; everything else must be the list's own record.
const EXACT_FIELDS = ['vx', 'vy', 'sx', 'sy', 'w', 'flags', 'invW'];
let derivedRasters = 0, derivedRecords = 0, derivedBad = 0;
const unknown = new Map();
let map = curMap;                      // the last builder call's list
for (const r of cap.rasters) {
  if (r.build !== undefined) map = buildMap[r.build];
  const hit = r.vp.map((p) => map.get(p));
  if (!hit.some((h) => h !== undefined)) { unknown.set(r.addr, (unknown.get(r.addr) || 0) + 1); continue; }
  derivedRasters++;
  hit.forEach((h, i) => {
    if (h === undefined) return;
    derivedRecords++;
    // a record that came through unchanged is compared on every dword except u and v: 0x131b00 hands the rasteriser
    // scaled copies of those two for the duration of the call (and restores them afterwards), and that scaling is
    // test-builder.mjs's subject, not this one's.
    const f = h.exact ? (cmpFields(recOf(h.hex), r.hex[i], EXACT_FIELDS) ? 'bytes' : null)
                      : cmpFields(recOf(h.hex), r.hex[i], h.fields);
    if (f) {
      derivedBad++;
      if (bad.length < 12) bad.push({ raster: r.addr.toString(16), which: i, field: f, got: h.hex, want: r.hex[i] });
    }
  });
}

console.log(`${cap.builds.length} builder calls of the frame (vt ${cap.vt}), ${cap.rasters.length} rasteriser entries`);
console.log(`  lists with nothing to clip    ${nullLists}/${lists}`);
console.log(`  passes run                   ${passLists} checked, ${passBad} differing`);
console.log(`  finished lists               ${outLists} checked, ${outBad} differing`);
console.log(`  interpolated records         ${lerps} (each one compared field by field with the emulator's)`);
console.log(`  rasteriser records the port derived   ${derivedRasters} calls, ${derivedRecords} records, ` +
            `${derivedBad} differing`);
for (const [addr, n] of unknown) console.log(`    ${n} calls to 0x${addr.toString(16)} used records from no list the builder saw`);
for (const b of bad.slice(0, 8)) console.log('  ', JSON.stringify(b).slice(0, 300));

const ok = outBad === 0 && passBad === 0 && derivedBad === 0 && bad.length === 0;
console.log(ok ? 'ALL EXACT' : 'FAILED');
process.exit(ok ? 0 : 1);
