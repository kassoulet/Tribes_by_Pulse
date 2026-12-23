// Compares web/js/render/project.js against re/projref.py's dump of the original's own vertex stage.
//   node web/tools/test-proj.mjs [dump.json]      (default ~/tmp/claude/tribes-agent/proj.json)
import { readFileSync } from 'node:fs';
import { projectVertex, V, VERTEX_FLOATS, VIEW_320x200 } from '../js/render/project.js';

const path = process.argv[2] || process.env.HOME + '/tmp/claude/tribes-agent/proj.json';
const d = JSON.parse(readFileSync(path, 'utf8'));
const f32 = Math.fround;
const asF = v => { const b = new DataView(new ArrayBuffer(4)); b.setUint32(0, v >>> 0, true); return b.getFloat32(0, true); };
const NAME = { [V.vx]: '+0x18 view x', [V.vy]: '+0x1c view y', [V.w]: '+0x28 w', [V.sx]: '+0x20 screen x',
               [V.sy]: '+0x24 screen y', [V.invW]: '+0x5c 1/w', [V.flags]: '+0x3c flags', [V.stamp]: '+0x40 stamp' };
const bits = v => { const b = new DataView(new ArrayBuffer(4)); b.setFloat32(0, v, true); return b.getUint32(0, true); };

let cases = 0, behind = 0, perturbed = 0, bad = 0, viewChecked = 0;
const fieldOk = {}, fieldTot = {};
let skipped = 0;
for (const c of d.cases) {
  // keep only vertices whose recorded writes are the transform of the state dumped with them: a record can be visited
  // again by a later pass (the stamp moves on), and those writes belong to another input.
  if (!c.writes.length || c.writes[0][0] !== 0x40 || c.writes[0][2] !== c.stamp) { skipped++; continue; }
  const rec = new Float32Array(VERTEX_FLOATS);
  const pre = Buffer.from(c.pre, 'hex');
  for (let i = 0; i < VERTEX_FLOATS; i++) rec[i] = pre.readFloatLE(4 * i);
  const mat = new Float32Array(16);
  const mb = Buffer.from(c.mat, 'hex');
  for (let i = 0; i < 16; i++) mat[i] = mb.readFloatLE(4 * i);
  // the view state is part of the dump, not an assumption: the constants the original used for this frame
  const k = c.consts;
  const VIEW = { focalX: asF(k['1a13f4']), focalY: asF(k['1a13f8']), centreX: asF(k['1a1400']),
                 centreY: asF(k['1a13fc']), near: asF(k['1a1404']) };
  if (cases === 0) {
    const same = VIEW.focalX === VIEW_320x200.focalX && VIEW.focalY === VIEW_320x200.focalY &&
                 VIEW.centreX === VIEW_320x200.centreX && VIEW.centreY === VIEW_320x200.centreY &&
                 VIEW.near === VIEW_320x200.near;
    console.log(`${same ? 'ok  ' : 'FAIL'} the scene's constants equal VIEW_320x200`);
    if (!same) bad++;
  }
  viewChecked++;
  projectVertex(rec, 0, mat, VIEW, c.stamp);

  cases++;
  const isBehind = !c.writes.some(w => w[0] === 0x20);   // +0x20 is only written by the projecting branch
  if (isBehind) behind++;
  if (c.perturbed && isBehind) perturbed++;
  if (c.perturbed) console.log(`       forced case ${c.rec.toString(16)}: w ${rec[V.w].toFixed(4)}, flags 0x${(bits(rec[V.flags]) >>> 0).toString(16)}`);
  for (const [off, size, val] of c.writes) {
    if (!(off / 4 in NAME)) continue;                 // +0x2c/+0x30 are the drawer's uv copy, not this stage's
    const field = off / 4;
    const want = new DataView(new ArrayBuffer(4)); want.setUint32(0, val, true);
    const wantF = want.getFloat32(0, true);
    fieldTot[field] = (fieldTot[field] || 0) + 1;
    const got = rec[field];
    const ok = bits(got) === val;                 // flags and stamp are integer dwords stored as raw bits
    if (ok) fieldOk[field] = (fieldOk[field] || 0) + 1;
    else {
      bad++;
      if (bad <= 8) console.log(`FAIL case ${c.rec.toString(16)} ${NAME[field] || '+0x' + off.toString(16)}: got ${got}${field === V.flags || field === V.stamp ? ' (0x' + (bits(got) >>> 0).toString(16) + ')' : ''} want (0x${val.toString(16)})`);
    }
  }
}
for (const k of Object.keys(fieldTot).sort((a, b) => a - b))
  console.log(`${(fieldOk[k] || 0) === fieldTot[k] ? 'ok  ' : 'FAIL'} ${(NAME[k] || k).padEnd(12)} ${fieldOk[k] || 0}/${fieldTot[k]} exact`);
console.log(`${cases} vertices (${skipped} cases dropped as belonging to a later pass), ${behind} behind the eye ` +
            `(${perturbed} forced through that branch on purpose), ${bad} differing value(s)`);
console.log(bad ? 'NOT EXACT' : 'ALL EXACT');
process.exit(bad ? 1 : 0);
