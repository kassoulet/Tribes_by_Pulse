// node web/tools/test-exp.mjs [REFDIR] : decode every .EXP entry of TRIBES.TP7 with the readable UEXP parser and compare
// the header and the material records field by field with the original parser's own structures (re/uexpref2.py, default
// dir /tmp/tribes-agent/uexp or REF=).  Only what exp.js ports so far is compared; the mesh/object/scene records are
// counted by the reference but not yet parsed here, so a count mismatch is reported separately.
import fs from 'fs';
import { Tp7 } from '../js/data/tp7.js';
import { parseUexp } from '../js/data/exp.js';

const ROOT = new URL('../../', import.meta.url).pathname;
const REF = process.env.REF || process.argv[2] || '/tmp/tribes-agent/uexp';
const tp7 = new Tp7(new Uint8Array(fs.readFileSync(ROOT + 'TRIBES.TP7')));
const names = [...tp7.entries.values()].filter(e => e.name.toUpperCase().endsWith('.EXP'));
let bad = 0, exact = 0;
for (const e of names) {
  const ref = JSON.parse(fs.readFileSync(REF + '/' + e.name + '.json'));
  const mine = parseUexp(tp7.open(e.name));
  const diffs = [];
  if (mine.f !== ref.f) diffs.push('float ' + mine.f + ' vs ' + ref.f);
  const c = ref.counts;
  if (mine.counts.meshes !== c[0] || mine.counts.objects !== c[1] || mine.counts.scenes !== c[2] ||
      mine.counts.keys !== c[3] || mine.counts.extra !== c[4] || mine.counts.materials !== c[5])
    diffs.push('counts ' + JSON.stringify(mine.counts) + ' vs ' + JSON.stringify(c));
  if (mine.materials.length !== ref.materials.length) diffs.push('material count');
  for (let i = 0; i < Math.min(mine.materials.length, ref.materials.length); i++) {
    const a = mine.materials[i], b = ref.materials[i];
        // +0x6c is the file's second byte for most materials but the original leaves 2 instead of 3 for SCENE8's fourth
    // material (KID TORSE, the only PNG texture there), so it is a loader-computed field, not plain file data; the port
    // keeps the file byte and the comparison skips that one field until the texture path explains it.
    if (a.name !== b.name || a.tex.join('|') !== b.tex.join('|') || a.b94 !== b.b[4] ||
        a.b6b !== b.b[0] || a.floats.some((v, k) => v !== b.f[k]))
      diffs.push('material ' + i + ' ' + JSON.stringify(a) + ' vs ' + JSON.stringify(b));
  }
  // meshes: everything except the vertex/uv values, which the original transforms in place (matrix from the 15 floats)
  if (mine.meshes.length !== ref.meshes.length) diffs.push('mesh count');
  for (let i = 0; i < Math.min(mine.meshes.length, ref.meshes.length); i++) {
    const a = mine.meshes[i], b = ref.meshes[i];
    if (a.name !== b.name || a.alt !== b.alt) diffs.push('mesh ' + i + ' name');
    const bn = [b.n[0], b.n[1], b.n[2], b.n[3], b.n[4]];
    if (a.n[0] !== bn[0] || a.n[1] !== bn[1] || a.n[2] !== bn[2] || a.k1.length !== bn[3] || a.k2.length !== bn[4])
      diffs.push('mesh ' + i + ' counts ' + JSON.stringify([a.n[0], a.n[1], a.n[2], a.k1.length, a.k2.length]) + ' vs ' + JSON.stringify(bn));
    for (let j = 0; j < a.tri.length; j++) {
      const t = a.tri[j], r = b.tri[j];
      if (t[0] !== r[0] || t[1] !== r[1] || t[2] !== r[2] || t[3] !== r[6]) diffs.push('mesh ' + i + ' tri ' + j);
      const u = a.triuv[j];
      if (a.n[2] && (!u || u[0] !== r[3] || u[1] !== r[4] || u[2] !== r[5])) diffs.push('mesh ' + i + ' triuv ' + j);
    }
    if (a.floats.some((v, k) => v !== b.f[k])) diffs.push('mesh ' + i + ' floats');
    if (a.f3.some((v, k) => v !== b.f[15 + k])) diffs.push('mesh ' + i + ' f3');
    // keyframe quaternions are normalised/rotated in place by 0x134c70 after the read (compare k1/k2 once that stage is
    // ported); k1's time field is also zeroed by the loader for the first element.  Counts are compared above.
    if (a.k1.length !== b.k1.length || a.k2.length !== b.k2.length) diffs.push('mesh ' + i + ' keystore');
  }
  if (diffs.length) { bad++; console.log(e.name, 'DIFFERS', diffs.slice(0, 3).join(' ; ')); }
  else { exact++; console.log(e.name, mine.materials.length, 'materials exact'); }
}
console.log(names.length + ' EXP entries, exact ' + exact + ', differing ' + bad);
process.exit(bad ? 1 : 0);
