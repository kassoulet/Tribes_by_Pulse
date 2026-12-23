// node web/tools/test-exp.mjs [REFDIR] : decode every .EXP entry of TRIBES.TP7 with the readable UEXP parser and compare
// it field by field with the original parser's own structures (re/uexpref2.py, default dir ~/tmp/claude/tribes-agent/uexp2).
// Header, materials, meshes, objects, scenes and key lists are all compared; the mesh vertex/UV transforms and the
// keyframe arrays are compared numerically because the dumps hold the post-transform memory.
import fs from 'fs';
import { Tp7 } from '../js/data/tp7.js';
import { parseUexp, matrixIdentity, matrixCopy, meshVertex, meshUV, meshMatrix, matrixInverse } from '../js/data/exp.js';

const ROOT = new URL('../../', import.meta.url).pathname;
const REF = process.env.REF || process.argv[2] || process.env.HOME + '/tmp/claude/tribes-agent/uexp2';
const tp7 = new Tp7(new Uint8Array(fs.readFileSync(ROOT + 'TRIBES.TP7')));
const names = [...tp7.entries.values()].filter(e => e.name.toUpperCase().endsWith('.EXP'));
const gf = (b, o) => new DataView(b.buffer, b.byteOffset + o, 4).getFloat32(0, true);
const gu = (b, o) => new DataView(b.buffer, b.byteOffset + o, 4).getUint32(0, true);
const gu16 = (b, o) => new DataView(b.buffer, b.byteOffset + o, 2).getUint16(0, true);
const cstr = (b, o, n) => { let s = ''; for (let i = 0; i < n && b[o + i]; i++) s += String.fromCharCode(b[o + i]); return s; };

let bad = 0, exact = 0, vDiff = 0, vCount = 0, uvDiff = 0, uvCount = 0, k2Bad = 0, k2Count = 0;
let mBad = 0, mCount = 0, orotDiff = 0, orotCount = 0, oposDiff = 0, oposCount = 0, oposTangent = 0;
let maxVDiff = 0, maxUvDiff = 0, maxMDiff = 0;
let k2diffs = [];
const identity = matrixIdentity();
const copy = matrixIdentity();

for (const e of names) {
  const ref = JSON.parse(fs.readFileSync(REF + '/' + e.name + '.json'));
  const mine = parseUexp(tp7.open(e.name));
  const diffs = [];
  k2diffs = [];
  if (mine.f !== ref.f) diffs.push('float ' + mine.f + ' vs ' + ref.f);
  const c = ref.counts;
  if (mine.counts.meshes !== c[0] || mine.counts.objects !== c[1] || mine.counts.scenes !== c[2] ||
      mine.counts.keys !== c[3] || mine.counts.extra !== c[4] || mine.counts.materials !== c[5])
    diffs.push('counts ' + JSON.stringify(mine.counts) + ' vs ' + JSON.stringify(c));
  // materials: +0x6c is loader-computed (it stays 2 for SCENE8's PNG material), compared through b6b/b94 only
  if (mine.materials.length !== ref.materials.length) diffs.push('material count');
  for (let i = 0; i < Math.min(mine.materials.length, ref.materials.length); i++) {
    const a = mine.materials[i], b = ref.materials[i];
    if (a.name !== b.name || a.tex.join('|') !== b.tex.join('|') || a.b94 !== b.b[4] ||
        a.b6b !== b.b[0] || a.floats.some((v, k) => v !== b.f[k]))
      diffs.push('material ' + i);
  }
  // meshes: names, counts, triangles, the fifteen floats, then the loader's transforms
  if (mine.meshes.length !== ref.meshes.length) diffs.push('mesh count');
  for (let i = 0; i < Math.min(mine.meshes.length, ref.meshes.length); i++) {
    const a = mine.meshes[i], b = ref.meshes[i];
    if (a.name !== b.name || a.alt !== b.alt) diffs.push('mesh ' + i + ' name');
    if (a.n[0] !== b.n[0] || a.n[1] !== b.n[1] || a.n[2] !== b.n[2] ||
        a.k1.length !== b.n[3] || a.k2.length !== b.n[4])
      diffs.push('mesh ' + i + ' counts ' + JSON.stringify([a.n[0], a.n[1], a.n[2], a.k1.length, a.k2.length]) + ' vs ' + JSON.stringify(b.n));
    for (let j = 0; j < a.tri.length; j++) {
      const t = a.tri[j], r = b.tri[j];
      if (t[0] !== r[0] || t[1] !== r[1] || t[2] !== r[2] || t[3] !== r[6]) diffs.push('mesh ' + i + ' tri ' + j);
      const u = a.triuv[j];
      if (a.n[2] && (!u || u[0] !== r[3] || u[1] !== r[4] || u[2] !== r[5])) diffs.push('mesh ' + i + ' triuv ' + j);
    }
    if (a.floats.some((v, k) => v !== b.f[k])) diffs.push('mesh ' + i + ' floats');
    if (a.f3.some((v, k) => v !== b.f[15 + k])) diffs.push('mesh ' + i + ' f3');
    // the inverse matrix at +0x1a8 (0x13416c), caught at the call's return because the loader resets it to the identity
    // after the vertex loop
    if (ref.mat && ref.mat[i]) for (let k = 0; k < 16; k++) {
      const d = Math.abs(a.inv[k] - ref.mat[i][k]);
      mCount++; if (d > 0) mBad++; if (d > maxMDiff) maxMDiff = d;
    }
    // vertices: the dot of (x, y, z, 1) with the inverse's columns
    for (let j = 0; j < a.v.length && j < b.v.length; j++) {
      const w = meshVertex(a.inv, a.v[j]);
      for (let k = 0; k < 3; k++) {
        const d = Math.abs(w[k] - b.v[j][k]);
        vCount++; if (d > 0) vDiff++; if (d > maxVDiff) maxVDiff = d;
      }
    }
    // UVs: the loader multiplies them by 256.0 / -256.0 and stores float32
    for (let j = 0; j < a.uv.length && j < b.uv.length; j++) {
      const w = meshUV(a.uv[j]);
      for (let k = 0; k < 2; k++) {
        const d = Math.abs(w[k] - b.uv[j][k]);
        uvCount++; if (d > 0) uvDiff++; if (d > maxUvDiff) maxUvDiff = d;
      }
    }
    // k2: element i at (i+1)*0x40, the quaternion at +4..+0x10 normalised by 0x134c70 (already done by the parser)
    for (let j = 0; j < a.k2.length && j < b.n[4]; j++)
      for (let k = 0; k < 8; k++) {
        k2Count++;
        // the loader's quaternion stage is not ported exactly yet (see re/NOTES.md session 16): measured, not gated
        if (a.k2[j][k] !== b.k2[j][k]) { k2Bad++; if (k2diffs.length < 3) k2diffs.push('mesh ' + i + ' k2 ' + j + '.' + k); }
      }
  }
  // objects: the 0x1c0-byte records, matrix / vectors / u16 / counts
  if (mine.objects.length !== ref.objects.length) diffs.push('object count');
  for (let i = 0; i < Math.min(mine.objects.length, ref.objects.length); i++) {
    const a = mine.objects[i], b = Uint8Array.from(Buffer.from(ref.objects[i], 'hex'));
    const mat = [0x04, 0x08, 0x0c, 0x14, 0x18, 0x1c, 0x24, 0x28, 0x2c, 0x34, 0x38, 0x3c].map(o => gf(b, o));
    if (a.m.some((v, k) => v !== mat[k])) diffs.push('object ' + i + ' matrix');
    if (a.v1.some((v, k) => v !== gf(b, 0x84 + 4 * k)) || a.v2.some((v, k) => v !== gf(b, 0x90 + 4 * k)))
      diffs.push('object ' + i + ' vectors');
    if (a.u16 !== gu16(b, 0x1be)) diffs.push('object ' + i + ' u16');
    if (a.posCount !== gu(b, 0x9c) || a.rotCount !== gu(b, 0xa0)) diffs.push('object ' + i + ' counts');
    // the object key arrays live outside the record (+0xa8 rotation, +0xa4 position): the rotation keys go through the
    // same normalise-then-compose pass as the mesh turn keys
    const ok = ref.objkeys && ref.objkeys[i];
    if (ok) {
      if (a.rot.length !== ok.rot.length) diffs.push('object ' + i + ' rot count');
      if (a.pos.length !== ok.pos.length) diffs.push('object ' + i + ' pos count');
      for (let j = 0; j < a.rot.length && j < ok.rot.length; j++)
        for (let k = 0; k < 8; k++) { orotCount++; if (a.rot[j][k] !== ok.rot[j][k]) orotDiff++; }
      // position keys: the file's six floats land at +0x04..+0x0c and +0x28..+0x30 of the 0x34-byte record; the three
      // fields at +0x10..+0x18 are a pass the port does not reproduce yet (see re/NOTES.md session 17)
      for (let j = 0; j < a.pos.length && j < ok.pos.length; j++) {
        const raw = ok.posraw && ok.posraw[j] ? Uint8Array.from(Buffer.from(ok.posraw[j], 'hex')) : null;
        for (let k = 0; k < 4; k++) { oposCount++; if (a.pos[j][k] !== ok.pos[j][k]) oposDiff++; }
        if (raw) for (let k = 0; k < 3; k++) { oposCount++; if (a.pos[j][4 + k] !== gf(raw, 0x28 + 4 * k)) oposDiff++; }
        for (let k = 0; k < 3; k++) if (ok.pos[j][4 + k] !== 0) oposTangent++;
      }
    }
  }
  // scenes: only the four track counts are in the raw dump (the arrays live outside the record)
  if (mine.scenes.length !== ref.scenes.length) diffs.push('scene count');
  for (let i = 0; i < Math.min(mine.scenes.length, ref.scenes.length); i++) {
    const b = Uint8Array.from(Buffer.from(ref.scenes[i], 'hex'));
    const cnt = [0x60, 0x64, 0x68, 0x6c].map(o => gu(b, o));
    for (let k = 0; k < 4; k++)
      if (mine.scenes[i].tracks[k].length !== cnt[k])
        diffs.push('scene ' + i + ' track ' + k + ' ' + mine.scenes[i].tracks[k].length + ' vs ' + cnt[k]);
  }
  // key lists: name, colour, the middle value (+0x34 is the file's 320) and the key count
  if (mine.keys.length !== ref.keys.length) diffs.push('key count');
  for (let i = 0; i < Math.min(mine.keys.length, ref.keys.length); i++) {
    const a = mine.keys[i], b = Uint8Array.from(Buffer.from(ref.keys[i], 'hex'));
    if (!cstr(b, 0x04, 16).startsWith(a.name)) diffs.push('key ' + i + ' name');
    if (a.rgb.some((v, k) => v !== gf(b, 0x38 + 4 * k))) diffs.push('key ' + i + ' colour');
    if (a.v[1] !== gf(b, 0x34)) diffs.push('key ' + i + ' v1');
    if (a.keys.length !== gu(b, 0x58)) diffs.push('key ' + i + ' count');
  }
  if (diffs.length) { bad++; console.log(e.name, 'DIFFERS', diffs.slice(0, 4).join(' ; ')); }
  else if (k2diffs.length) { exact++; console.log(e.name, 'records exact, k2 differs (' + k2diffs[0] + ')'); }
  else { exact++; console.log(e.name, mine.materials.length + ' materials, ' + mine.meshes.length + ' meshes, ' +
    mine.objects.length + ' objects, ' + mine.scenes.length + ' scenes, ' + mine.keys.length + ' keys exact'); }
}
// the two loader matrix helpers, checked on a known record so an accidental edit shows up
copy[3] = 7; matrixCopy(identity, copy);
if (identity[3] !== 7) { console.log('matrixCopy broken'); bad++; }
{ // matrixInverse on a known case: a 90-degree turn about z plus a translation must invert exactly
  const m = [0, -1, 0, 0, 1, 0, 0, 0, 0, 0, 1, 0, 5, 7, -2, 1];
  const d = matrixInverse(m);
  if (d.join() !== [0, 1, 0, 0, -1, 0, 0, 0, 0, 0, 1, 0, 7, -5, 2, 1].join()) {
    console.log('matrixInverse broken: ' + d.join()); bad++;
  }
  if (meshMatrix([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]).join() !== '1,2,3,0,4,5,6,0,7,8,9,0,10,11,12,1') {
    console.log('meshMatrix broken'); bad++;
  }
}
console.log(names.length + ' EXP entries, exact ' + exact + ', differing ' + bad);
console.log('inverse matrix floats ' + (mCount - mBad) + '/' + mCount + ' equal, max |diff| ' + maxMDiff.toExponential(2));
console.log('vertices ' + (vCount - vDiff) + '/' + vCount + ' equal, max |diff| ' + maxVDiff.toExponential(2));
console.log('uvs ' + (uvCount - uvDiff) + '/' + uvCount + ' equal, max |diff| ' + maxUvDiff.toExponential(2));
console.log('mesh k2 floats ' + (k2Count - k2Bad) + '/' + k2Count + ' equal');
console.log('object rotation keys ' + (orotCount - orotDiff) + '/' + orotCount + ' equal, position keys ' +
  (oposCount - oposDiff) + '/' + oposCount + ' equal');
if (oposTangent) console.log('  (' + oposTangent + ' tangent floats at +0x10..+0x18 are not ported, not compared)');
// the record parse is the gate; the transform stage is measured and reported above (it is not exact yet)
process.exit(bad ? 1 : 0);
