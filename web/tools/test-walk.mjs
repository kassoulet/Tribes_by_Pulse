// Check the ported light loop of the frame walk 0x132606 (web/js/render/walk.js) against the original's own numbers.
//
// re/lightref.py hooks the loop's insert (0x13298f) and dumps, for every light of every frame it ran: the record's
// position (+0x14/+0x18/+0x1c), the four fields the loop writes (+0x44/+0x48/+0x4c/+0x50), the projection's stack work
// (the view-space x/y/w at +0x18/+0x1c/+0x28 and the projected x/y at +0x20/+0x24), the flags word, the node's kind
// and depth bucket, the frame's constants, and the 16 floats of the view matrix the loop transformed with.
//
// The port recomputes all of it from the scene file: the position is the light's key at time 0 (key 1, i.e. the
// record's own key list, whose first three values the animation copies into +0x14..+0x1c - the fill never writes them),
// and the matrix / constants / globals are the frame's (the camera 0x1312d4 is not ported yet, so they come from the
// capture).
//
// usage: node web/tools/test-walk.mjs CAPTURE.json [SCENE.EXP]

import fs from 'node:fs';
import { Tp7 } from '../js/data/tp7.js';
import { parseUexp, LIGHT } from '../js/data/exp.js';
import { frameConstants, lightNode, project, rowTable } from '../js/render/walk.js';

const ROOT = new URL('../../', import.meta.url).pathname;
const cap = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
const name = process.argv[3] || 'SCENE1.EXP';
const tp7 = new Tp7(new Uint8Array(fs.readFileSync(ROOT + 'TRIBES.TP7')));
const u = parseUexp(tp7.open(name));

const dumps = cap.lights || [];
console.log(`${process.argv[2]}: ${dumps.length} light records over ${new Set(dumps.map((l) => l.stamp)).size} frames, ` +
            `${cap.walks ? cap.walks.length : 0} walk dumps`);
console.log(`${name}: ${u.lights.length} light lists`);

let bad = 0, n = 0, projChecked = 0;
let maxDx = 0, maxDy = 0, maxDrx = 0, maxDry = 0;
const bads = {};

for (const l of dumps) {
  const idx = cap.arr ? (l.rec - cap.arr) / LIGHT : -1;
  if (!(idx >= 0 && idx < u.lights.length)) { bad++; continue; }
  const rec = u.lights[idx];
  const key = rec.keys[1];                              // the file's own key; the loader sets its time to 0
  const pos = [key[1], key[2], key[3]];                 // +0x14, +0x18, +0x1c as the scene code copies them
  const ctx = { width: 320, height: 200, focalX: l.globals.f4, focalY: l.globals.f8, matrix: l.mat };
  const constants = frameConstants(ctx);
  const globals = { near: l.globals.near ?? 0.5, lightScale: l.globals['1464'],
                    depthBias: l.globals['988'], depthScale: l.globals['99c'] };
  n++;
  const node = lightNode({ pos, bias: 0 }, ctx, constants, globals);
  const note = (what) => { bads[what] = (bads[what] || 0) + 1; bad++; };
  if (!node) { note('dropped'); continue; }

  // the projection's own numbers: the view-space x/y/w the loop stored, then the projected x/y
  const vx = Math.fround(l.stack['0x18'][1]), vy = Math.fround(l.stack['0x1c'][1]), w = Math.fround(l.stack['0x28'][1]);
  const p = project({ vx, vy, w }, constants, globals.near);
  projChecked++;
  if (p.sx !== l.stack['0x20'][1]) { note('sx'); maxDx = Math.max(maxDx, Math.abs(p.sx - l.stack['0x20'][1])); }
  if (p.sy !== l.stack['0x24'][1]) { note('sy'); maxDy = Math.max(maxDy, Math.abs(p.sy - l.stack['0x24'][1])); }

  if (node.x !== l.out[0]) { note('+0x44'); maxDx = Math.max(maxDx, Math.abs(node.x - l.out[0])); }
  if (node.y !== l.out[1]) { note('+0x48'); maxDy = Math.max(maxDy, Math.abs(node.y - l.out[1])); }
  if (node.rx !== l.out[2]) { note('+0x4c'); maxDrx = Math.max(maxDrx, Math.abs(node.rx - l.out[2])); }
  if (node.ry !== l.out[3]) { note('+0x50'); maxDry = Math.max(maxDry, Math.abs(node.ry - l.out[3])); }
  if (node.bucket !== l.bucket) note('bucket');
  if (node.kind !== l.kind) note('kind');
}

// the constants themselves, against the ones the frame had.  They are computed inside the walk (0x13274b), after the
// entry point, so they are only live at the light loop - the light dumps carry them.
const wg = (dumps[0] || {}).globals || ((cap.walks || [])[0] || {}).globals;
if (wg) {
  const c = frameConstants({ width: wg.w24, height: wg.h28, focalX: wg.f4, focalY: wg.f8 });
  const cmp = (label, got, want) => { if (got !== want) { bad++; console.log(`  ${label} ${got} != ${want}`); } };
  cmp('centreX', c.centreX, wg['100']);
  cmp('centreY', c.centreY, wg.fc);
  cmp('maxX', c.maxX, wg.e0);
  cmp('maxY', c.maxY, wg.dc);
  cmp('focalX', c.focalX, wg.f4);
  cmp('focalY', c.focalY, wg.f8);
  cmp('width', wg.w24, 320);
  cmp('height', wg.h28, 200);
  const rows = rowTable({ width: wg.w24, height: wg.h28, stride: wg.stride2c, buffer: wg.buf });
  cmp('row 0', rows[0], wg.buf);
  cmp('row 1 - row 0', rows[1] - rows[0], 2 * wg.stride2c);
  console.log(`  constants: centre (${c.centreX}, ${c.centreY}), clamps (${c.maxX}, ${c.maxY}), ` +
              `${rows.length} rows of ${2 * wg.stride2c} bytes from ${wg.buf.toString(16)}`);
} else console.log('  constants: no walk dump in this capture, not checked');

console.log(`light records checked: ${n}  differing: ${bad}`);
if (bad) console.log('  ' + Object.entries(bads).map(([k, v]) => `${k} ${v}`).join(', '));
console.log(`  projection: ${projChecked} records, max |dx| ${maxDx}, max |dy| ${maxDy}, ` +
            `max |d rx| ${maxDrx}, max |d ry| ${maxDry}`);
console.log(bad === 0 && n > 0 ? 'ALL EXACT' : (n ? 'DIFFERS' : 'NOTHING CHECKED'));
process.exit(bad === 0 && n > 0 ? 0 : 1);
