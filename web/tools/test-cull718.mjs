// Check walk.js's 0x14c718 (`project`) and the eleven begin-frame resets against re/cull718ref.py's capture.
//
//   * every captured call: the record's +0x18 / +0x1c / +0x28 and the five clip constants in, the six-bit mask +0x3c
//     and (in front) the screen position +0x20 / +0x24 out - compared bit for bit.  A call captured with a forced w (the
//     probe's fifth argument) is compared with that w, and must leave +0x20 / +0x24 untouched when it comes out behind
//   * every captured frame: the eleven globals the resets write, in call order, against `beginFrame`
//
// usage: node web/tools/test-cull718.mjs [~/tmp/claude/tribes-agent/cull718.json]
import fs from 'node:fs';
import { project, beginFrame, FRAME_RESETS } from '../js/render/walk.js';

const path = process.argv[2] || process.env.HOME + '/tmp/claude/tribes-agent/cull718.json';
if (!fs.existsSync(path)) {
  console.error(`missing ${path} - run: ~/venv/bin/python -I re/cull718ref.py 22.0 ${path} 400 4`);
  process.exit(2);
}
const { cases, frames } = JSON.parse(fs.readFileSync(path, 'utf8'));

const bits = (v) => {
  const b = new DataView(new ArrayBuffer(4));
  b.setFloat32(0, v);
  return b.getUint32(0);
};
const same = (a, b) => bits(a) === bits(b);
const f32 = Math.fround;

let maskOk = 0, sxOk = 0, syOk = 0, behind = 0, forced = 0, kept = 0, bad = [];
for (const c of cases) {
  const constants = { focalX: c.clip.focalX, focalY: c.clip.focalY, centreX: c.clip.x, centreY: c.clip.y };
  const w = c.forcedW !== undefined ? c.forcedW : c.w;
  const p = project({ vx: c.vx, vy: c.vy, w }, constants, c.clip.near);
  if (c.forcedW !== undefined) forced++;
  if (c.mask === undefined) { bad.push(`${c.vx},${c.vy},${w}: no mask captured`); continue; }
  if (p.mask === c.mask) maskOk++;
  else bad.push(`mask: got 0x${p.mask.toString(16)} want 0x${c.mask.toString(16)} (vx ${c.vx} vy ${c.vy} w ${w})`);
  if (c.mask & 0x10) {                                            // behind: +0x20 / +0x24 keep their old values
    behind++;
    if (c.wroteXY === false) kept++;
    else bad.push(`behind w ${w}: +0x20/+0x24 were rewritten`);
    continue;
  }
  if (same(p.sx, c.sx)) sxOk++;
  else bad.push(`sx: got ${p.sx} want ${c.sx} (vx ${c.vx} vy ${c.vy} w ${w})`);
  if (same(p.sy, c.sy)) syOk++;
  else bad.push(`sy: got ${p.sy} want ${c.sy}`);
}

let gOk = 0, gTot = 0;
for (const fr of frames) {
  const b = beginFrame({ stride: fr.stride });
  for (let i = 0; i < FRAME_RESETS.length; i++) {
    gTot++;
    const want = fr.globals[i] >>> 0;
    if ((b.globals[i] >>> 0) === want) gOk++;
    else bad.push(`frame ${fr.vt}: reset ${i} (0x${FRAME_RESETS[i].global.toString(16)}): ` +
      `got ${b.globals[i]} want ${want} (stride ${fr.stride})`);
  }
}

console.log(`0x14c718 calls            ${cases.length} captured (${behind} behind the eye, ${forced} with a forced w)`);
console.log(`  mask +0x3c              ${maskOk}/${cases.length} equal`);
console.log(`  behind leaves +0x20/24  ${kept}/${behind} untouched`);
console.log(`  screen +0x20/+0x24      ${sxOk}/${cases.length - behind}, ${syOk}/${cases.length - behind} floats bit-exact`);
console.log(`begin-frame resets        ${frames.length} frames, ${gOk}/${gTot} globals equal`);
if (bad.length) console.log(bad.slice(0, 10).join('\n'));
process.exit(bad.length ? 1 : 0);
