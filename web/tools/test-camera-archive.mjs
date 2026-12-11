// Drive the camera 0x1312d4 from the EXP file: expand a scene record's four tracks with scenekeys.js and check both
// halves against the demo's own memory (re/scenetrackref.py).
//
//   1. the arrays: every distinct track array the captured calls read is compared slot by slot with the expansion of
//      the same record (the capture keys them by their heap pointer, the record's index is in the frame)
//   2. the calls: each one's time is fed to updateCamera with the record's expanded tracks - the position (+0x98), the
//      axis (+0x128), the view matrix (+0xa8), the focals (+0x38/+0x3c) and the roll (+0x40) are compared bit for bit,
//      and so is the key pair the search lands on ([0x1c3c98])
//
// The record's four cached key indexes (+0x74/+0x70/+0x78/+0x7c) are runtime state, not archive data: the loader never
// writes them, only the camera's own search does, so the capture's value at each call's entry is fed in (they are 1,1,0,0
// at these calls - with the first two slots both at time 0, the demo's search had already moved to the first real key).
//
// usage: node web/tools/test-camera-archive.mjs [/tmp/tribes-agent/scenetracks.json]
import fs from 'node:fs';
import { Tp7 } from '../js/data/tp7.js';
import { parseUexp } from '../js/data/exp.js';
import { sceneCamera } from '../js/data/scenekeys.js';
import { updateCamera } from '../js/render/camera.js';

const ROOT = new URL('../../', import.meta.url).pathname;
const path = process.argv[2] || '/tmp/tribes-agent/scenetracks.json';
if (!fs.existsSync(path)) {
  console.error(`missing ${path} - run: ~/venv/bin/python -I re/scenetrackref.py 22.0 ${path} 40`);
  process.exit(2);
}
const { frames, arrays, scene } = JSON.parse(fs.readFileSync(path, 'utf8').replace(/-?(Infinity|NaN)/g, 'null'));

const bits = (v) => {
  const b = new DataView(new ArrayBuffer(4));
  b.setFloat32(0, v);
  return b.getUint32(0);
};
const same = (a, b) => bits(a) === bits(b);
const pct = (a, b) => `${a}/${b}`;
const bad = [];

// the scene file the demo had loaded: the probe reads the name Init wrote to 0x1a03e0
const expName = (process.env.EXP || scene.name).toUpperCase().endsWith('.EXP')
  ? (process.env.EXP || scene.name).toUpperCase() : `${(process.env.EXP || scene.name).toUpperCase()}.EXP`;
const tp7 = new Tp7(new Uint8Array(fs.readFileSync(ROOT + 'TRIBES.TP7')));
const parsed = parseUexp(tp7.open(expName));
console.log(`scene                     ${expName}, ${parsed.scenes.length} records (demo says ${scene.records})`);

// ---- 1. the expanded arrays against the demo's own memory ------------------------------------------------------
const cams = parsed.scenes.map((rec) => sceneCamera(rec));
const seen = new Set();
let arrSlots = 0, arrSlotsOk = 0, arrCount = 0, arrBad = 0, arrWorst = 0, uninit = 0, arrClose = 0;
const ulp = (a, b) => {
  if (same(a, b)) return 0;
  const ia = bits(a), ib = bits(b);
  if ((ia & 0x80000000) !== (ib & 0x80000000)) return 2 ** 32;
  return Math.abs(ia - ib);
};
for (const fr of frames) {
  if (fr.index < 0 || fr.index >= cams.length) { bad.push(`record index ${fr.index} out of range`); continue; }
  const cam = cams[fr.index];
  const mine = [cam.pos.keys, cam.aim.keys, cam.fov.keys, cam.roll.keys];      // the probe's array order C, D, A, B
  const counts = [fr.counts[0], fr.counts[1], fr.counts[2], fr.counts[3]];
  const strides = [13, 13, 7, 7];
  for (let k = 0; k < 4; k++) {
    const key = fr.arrays[k];
    const want = arrays[key];
    if (!want) { bad.push(`${fr.vt}s track ${k}: the capture has no array ${key}`); continue; }
    if (want.count !== counts[k]) { bad.push(`${fr.vt}s track ${k}: count ${want.count} vs record's ${counts[k]}`); }
    if (want.stride !== strides[k]) { bad.push(`${fr.vt}s track ${k}: stride ${want.stride}`); }
    const tag = `${fr.index}:${k}`;
    if (seen.has(tag)) continue;
    seen.add(tag);
    arrCount++;
    let ok = 0, n = 0;
    // slots 0 and count+2 are the two the tangent pass does not visit: their tangent fields are whatever the allocator
    // left there (the loader never writes them), so they are not comparable - the probe captured 0 for the 13-float
    // tracks and -3.7e28 for one 7-float array.
    const tangentAt = strides[k] === 13 ? [4, 5, 6, 7, 8, 9] : [2, 3];
    for (let i = 0; i < want.slots.length; i++) {
      for (let j = 0; j < strides[k]; j++) {
        if ((i === 0 || i === want.count + 2) && tangentAt.includes(j)) { uninit++; continue; }
        n++;
        const got = mine[k][i * strides[k] + j];
        if (same(got, want.slots[i][j])) ok++;
        else {
          const d = ulp(got, want.slots[i][j]);
          arrWorst = Math.max(arrWorst, d);
          // one tangent float of the 1085 is 1 ulp out (the x87's chain rounds it the other way); anything wider is a
          // regression, and every time, position and value float must still be exact.
          const tangent = (strides[k] === 13 ? j >= 4 && j <= 9 : j === 2 || j === 3);
          if (d > 1 || !tangent) {
            if (arrBad < 8) { arrBad++; bad.push(`${fr.vt}s record ${fr.index} track ${k} slot ${i} float ${j}: ` +
              `got ${got} want ${want.slots[i][j]} (${d} ulp)`); }
          } else arrClose++;
        }
      }
    }
    arrSlots += n; arrSlotsOk += ok;
  }
}

// ---- 2. the calls, driven by the expanded tracks ----------------------------------------------------------------
let n = 0, skipped = 0, posOk = 0, axisOk = 0, matCells = 0, matCellsOk = 0, fovN = 0, fovOk = 0;
let rollN = 0, rollOk = 0, idxOk = 0;
for (const fr of frames) {
  if (same(fr.before.stamp, fr.time)) { skipped++; continue; }                // 0x1312e7
  const cam = cams[fr.index];
  if (!cam) continue;
  n++;
  cam.pos.index = fr.cached[0]; cam.aim.index = fr.cached[1];   // the record's state at entry
  cam.fov.index = fr.cached[2]; cam.roll.index = fr.cached[3];
  updateCamera(cam, fr.time);
  const o = fr.out;
  const same3 = (a, b) => a.every((v, i) => same(v, b[i]));
  if (same3(cam.position, o.pos)) posOk++; else bad.push(`position ${fr.vt}s: got ${cam.position} want ${o.pos}`);
  if (same3(cam.axis, o.axis)) axisOk++; else bad.push(`axis ${fr.vt}s: got ${cam.axis} want ${o.axis}`);
  let ok = 0;
  for (let i = 0; i < 16; i++) { matCells++; if (same(cam.matrix[i], o.mat[i])) { ok++; matCellsOk++; } }
  if (ok !== 16 && bad.length < 24) bad.push(`matrix ${fr.vt}s: ${16 - ok} cells differ`);
  if (cam.focalX !== undefined) {
    fovN++;
    if (same(cam.focalX, o.f38) && same(cam.focalY, o.f3c)) fovOk++;
    else bad.push(`focals ${fr.vt}s: got ${cam.focalX}/${cam.focalY} want ${o.f38}/${o.f3c}`);
  }
  if (cam.rollAngle !== undefined) {
    rollN++;
    if (same(cam.rollAngle, o.f40)) rollOk++; else bad.push(`roll ${fr.vt}s: got ${cam.rollAngle} want ${o.f40}`);
  }
  // the cached index the routine leaves in the record ([0x78] A, [0x7c] B, [0x74] C, [0x70] D).  A one-key track's
  // search (count == 1) returns before it writes [0x1c3c98], so the global is stale for those and only the record's
  // own field says what happened.
  const want = fr.out.index;
  const got = [cam.fov.index, cam.roll.index, cam.pos.index, cam.aim.index];
  if (got.every((v, i) => v === want[i])) idxOk++;
  else bad.push(`key search ${fr.vt}s: got ${got} want ${want}`);
}

console.log(`arrays                    ${arrCount} expanded records, ${pct(arrSlotsOk, arrSlots)} floats bit-exact, ` +
  `${arrClose} within 1 ulp (worst ${arrWorst}), ${uninit} uninitialised slots skipped`);
console.log(`calls                     ${n} computed, ${skipped} skipped (stamp == time, 0x1312e7)`);
console.log(`key search                ${pct(idxOk, n)}`);
console.log(`position (+0x98)          ${pct(posOk, n)} bit-exact`);
console.log(`axis (+0x128)             ${pct(axisOk, n)} bit-exact`);
console.log(`matrix (+0xa8)            ${pct(matCellsOk, matCells)} floats bit-exact`);
console.log(`focals (+0x38/+0x3c)      ${pct(fovOk, fovN)} on the calls that run the block (${n - fovN} skip it)`);
console.log(`roll (+0x40)              ${pct(rollOk, rollN)} on the calls that run the block`);
if (bad.length) console.log(bad.slice(0, 12).join('\n'));
const okAll = arrBad === 0 && arrWorst <= 1 && posOk === n && axisOk === n && matCellsOk === matCells &&
  fovOk === fovN && rollOk === rollN && idxOk === n;
process.exit(okAll ? 0 : 1);
