// tribesfi -- the archive frame (render/sceneframe.js) against the demo's own frame.
//
// re/frameprobe.py's capture at vt 22.0056 holds the 320x200 drawing buffer the demo flipped, and re/camref.py /
// re/camwalk.py say what the demo itself drew it with: the camera pointer [0x1a13e8] is 0x40fcbf8 = [0x1a144c] +
// 0x138 * 5 (record 5, the pointer the SetCam at vt 17.142 installed), and the last camera call before the flip
// (vt 21.9842) received time 58.2.  That time is the scene clock, 12.0 units per second from vt 17.1346, not seconds:
// 12 * (21.9842 - 17.1346) = 58.2.  The two rows the tool asserts on are therefore record 5 at t = 58.2.
//
// History, kept because it was wrong: this tool used to draw at t = 5.351 and pick record 6 because that frame covered
// all 62950 lit pixels of the reference.  The camera probe showed the demo used neither that record nor that time, and
// record 6's key track starts at t = 290, so at 58.2 it clamps to its first key -- a different, wider shot that paints
// the whole screen.  The per-record table below is still printed as a diagnostic.
//
// usage: node web/tools/test-sceneframe.mjs [/tmp/tribes-agent/fb12.json]
import fs from 'node:fs';
import path from 'node:path';
import { Tp7 } from '../js/data/tp7.js';
import { parseUexp } from '../js/data/exp.js';
import { fillScene } from '../js/data/scenefill.js';
import { sceneCamera } from '../js/data/scenekeys.js';
import { TextureCache, bindMaterials } from '../js/data/mattex.js';
import { buildScene } from '../js/render/scenebuild.js';
import { CONSTS } from '../js/render/meshanim.js';
import { updateCamera } from '../js/render/camera.js';
import { renderSceneFrame } from '../js/render/sceneframe.js';

const ROOT = path.resolve(import.meta.dirname, '..', '..');
const capPath = process.argv[2] || '/tmp/tribes-agent/fb12.json';
const TIME = 58.2;                       // 12 * (21.9842 - 17.1346): the demo's own camera time for the flip

if (!fs.existsSync(capPath)) {
  console.error(`missing ${capPath} - run: ~/venv/bin/python -I re/frameprobe.py 22.0 ${capPath}`);
  process.exit(2);
}
const cap = JSON.parse(fs.readFileSync(capPath, 'utf8'));
const raw = Buffer.from(cap.frame.hex || cap.frame, 'hex');
if (raw.length !== 128000) throw new Error(`expected a 320x200 16-bit frame, got ${raw.length} bytes`);
const ref = new Uint16Array(64000);
for (let i = 0; i < 64000; i++) ref[i] = raw.readUInt16LE(2 * i);
let refLit = 0;
for (const p of ref) if (p) refLit++;

const tp7 = new Tp7(new Uint8Array(fs.readFileSync(path.join(ROOT, 'TRIBES.TP7'))));
const parsed = parseUexp(tp7.open('SCENE1.EXP'));
const materials = bindMaterials(parsed.materials, new TextureCache(tp7));
for (const b of materials) b.mode6d = 0;

let fail = 0;
const rows = [];
for (let i = 0; i < parsed.scenes.length; i++) {
  // a fresh scene per record: the animation state is per record and the frame advances it
  const scene = buildScene(fillScene(parsed), CONSTS, 0);
  const cam = sceneCamera(parsed.scenes[i]);
  updateCamera(cam, TIME);
  const out = new Uint16Array(64000);
  const s = renderSceneFrame(out, scene, cam, materials, { time: TIME, stamp: 4, normalScale: 127, normalBias: 128 });
  let equal = 0, ours = 0, both = 0, oursOnly = 0, refOnly = 0;
  for (let k = 0; k < 64000; k++) {
    if (out[k] === ref[k]) equal++;
    if (out[k]) ours++;
    if (out[k] && ref[k]) both++; else if (out[k]) oursOnly++; else if (ref[k]) refOnly++;
  }
  rows.push({ rec: i, equal, ours, both, oursOnly, refOnly, unsupported: s.unsupported });
  console.log(`record ${i}: equal ${equal}/64000, ours ${ours}, covered ${both}/${refLit}, added ${oursOnly}, ` +
              `missed ${refOnly}, unported draws ${s.unsupported}`);
}

const best = rows.find((r) => r.rec === 5);
if (!best) { console.log('FAIL: no record 5'); fail++; }
else {
  if (best.unsupported !== 0) { console.log(`FAIL: record 5 had ${best.unsupported} draws with no ported rasteriser`); fail++; }
  // the demo's shot under the port: a 288-pixel island against the reference's 62950 lit pixels.  These numbers are
  // the baseline, not a pass mark - the frame the demo drew is mostly not being drawn yet.
  if (best.ours !== 288) { console.log(`FAIL: record 5 paints ${best.ours} pixels, the port measured 288`); fail++; }
  if (best.equal !== 1172) { console.log(`FAIL: ${best.equal} pixels bit-identical, the port measured 1172`); fail++; }
  if (best.both !== 288) { console.log(`FAIL: record 5 covers ${best.both} of the reference's ${refLit} lit pixels, the port measured 288`); fail++; }
}
console.log(fail ? `${fail} check(s) failed` : 'archive frame at the demo\'s own shot: 288 painted, 1172 identical (the baseline, not a match)');
process.exit(fail ? 1 : 0);
