// tribesfi -- the archive frame (render/sceneframe.js) against the demo's own frame.
//
// re/frameprobe.py's capture at vt 22.0056 holds the 320x200 drawing buffer the demo flipped.  Scene 1 starts at
// vt 16.6546 (the camera probe's own frame at vt 17.1346 is scene time 0), so that flip is scene time 5.351 and the
// whole scene can be rebuilt at the same instant from SCENE1.EXP alone.
//
// The camera record is the one thing the archive cannot say on its own: the scene carries seven records and the
// demo's current-shot state (0x1154d7) is not ported.  This tool therefore draws the frame with every record and
// reports, for each, how many pixels of the reference it covers, how many it adds, and how many of the 64000 pixels
// are bit-identical.  Record 6 is the one that leaves no reference pixel unpainted; that is the evidence the frame is
// the same shot, and it is the record the tool defaults to.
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
const TIME = 5.351;                      // vt 22.0056 - 16.6546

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

const best = rows.find((r) => r.rec === 6);
if (!best) { console.log('FAIL: no record 6'); fail++; }
else {
  if (best.both !== refLit) { console.log(`FAIL: record 6 covers ${best.both} of the reference's ${refLit} lit pixels`); fail++; }
  if (best.refOnly !== 0) { console.log(`FAIL: record 6 leaves ${best.refOnly} reference pixels unpainted`); fail++; }
  if (best.unsupported !== 0) { console.log(`FAIL: record 6 had ${best.unsupported} draws with no ported rasteriser`); fail++; }
  // the exact number the port reproduces; a change here is a change in what this frame is
  if (best.equal !== 5282) { console.log(`FAIL: ${best.equal} pixels bit-identical, the port measured 5282`); fail++; }
}
console.log(fail ? `${fail} check(s) failed` : 'archive frame: coverage and the 5282 identical pixels reproduce');
process.exit(fail ? 1 : 0);
