// tribesfi -- the archive frame (render/sceneframe.js) against the demo's own frame.
//
// The reference is the frame fbwr.py captured in /tmp/tribes-agent/fb12.json: the first flip after vt 22.0, drawn by the
// camera call at vt 22.0485 whose time argument is 59.04 scene units (12.0 units/s from vt 17.1346, re/camwalk.py) on
// camera record 5 ([0x1a13e8] = 0x40fcbf8 = [0x1a144c] + 0x138*5, re/camref.py).  At record 5, time 59.04, that is the
// shot the demo drew.
//
// What the frame is built from:
//   * the archive alone: SCENE1.EXP (scenes, meshes, materials), TRIBES.TP7 (textures: JPEG IFAST/non-fancy and the
//     PNG indexed ones), the fill and the object list, the camera record evaluated at 59.04, the frame driver's
//     animation pass, the per-mesh stage, the object pass, the walk and the dispatch entries;
//   * the light chain from the EXP's own light records (render/scenelights.js: records with +0x2c == 0, key track
//     evaluated with the Hermite constants, +0x14/+0x18/+0x1c -> the mesh-space at20); the flat colours of the frame
//     depend on it;
//   * the colour pass 0x132e82 (render/colour.js) with the credit picture step the capture's call names (step 0 =
//     crdalx.rgb, decoded and keyed here) and the fade level that call passed (eax = 0).  The step and the level are
//     the capture's values: the script/timeline that picks the picture and the creditFade curve for this moment are
//     not wired into the scene frame yet (fbwr.py records neither `r` nor `t0`).
//
// History, kept because it was wrong: this tool used to draw at t = 5.351 with record 6 (an earlier frame), then at
// 58.2 with record 5 (the flip at 22.0056) where the port painted 288 pixels.  The per-record table is printed as a
// diagnostic; record 5 must match 64000/64000.
//
// usage: node web/tools/test-sceneframe.mjs [/tmp/tribes-agent/fb12.json]
import fs from 'node:fs';
import path from 'node:path';
import { inflateSync } from 'node:zlib';
import { Tp7 } from '../js/data/tp7.js';
import { parseUexp } from '../js/data/exp.js';
import { fillScene } from '../js/data/scenefill.js';
import { sceneCamera } from '../js/data/scenekeys.js';
import { TextureCache, bindMaterials } from '../js/data/mattex.js';
import { buildScene } from '../js/render/scenebuild.js';
import { CONSTS } from '../js/render/meshanim.js';
import { updateCamera } from '../js/render/camera.js';
import { renderSceneFrame } from '../js/render/sceneframe.js';
import { sceneLights } from '../js/render/scenelights.js';
import { buildFadeBuffer, T1_OFFSET } from '../js/render/fadeTables.js';
import { loadCreditImages, creditPictureFor } from '../js/render/creditImages.js';
import { creditLevel } from '../js/render/creditFade.js';

const ROOT = path.resolve(import.meta.dirname, '..', '..');
const capPath = process.argv[2] || '/tmp/tribes-agent/fb12.json';
const TIME = 59.04;                      // re/camwalk.py: the 0x1312d4 call at vt 22.0485 before this flip

if (!fs.existsSync(capPath)) {
  console.error(`missing ${capPath} - run: ~/venv/bin/python -I re/fbwr.py 24 ${capPath} 22`);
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

// the colour pass the capture's own call ran: its step picks the picture, its eax is the fade level
const dith = cap.dith && cap.dith[0];
const picture = dith ? creditPictureFor(loadCreditImages(tp7), dith.step || 0) : null;
const fade = picture ? { src: picture.bytes, tab: buildFadeBuffer(), t1Off: T1_OFFSET,
                         level: dith.r !== undefined && dith.t0 !== undefined
                           ? creditLevel(dith.r, dith.t0) : (dith.regs ? dith.regs.EAX : 0) } : null;
if (picture) console.log(`colour pass: step ${dith.step} -> ${picture.name}, level ${fade.level}`);

let fail = 0;
// the palette tables the capture dumped (PETBODY.PNG / PETFACE.PNG): each must equal a bound material palette
if (cap.pal) {
  const tables = Object.values(cap.pal).map((v) => inflateSync(Buffer.from(v, 'base64')));
  let matched = 0;
  for (const t of tables) {
    if (materials.some((b) => b.palette &&
        Buffer.compare(Buffer.from(b.palette.buffer, b.palette.byteOffset, 1024), t) === 0)) matched++;
  }
  console.log(`captured palette tables matched: ${matched}/${tables.length}`);
  if (matched !== tables.length) { console.log(`FAIL: ${tables.length - matched} captured palette tables differ`); fail++; }
}
const rows = [];
for (let i = 0; i < parsed.scenes.length; i++) {
  // a fresh scene per record: the animation state is per record and the frame advances it
  const scene = buildScene(fillScene(parsed), CONSTS, 0);
  const cam = sceneCamera(parsed.scenes[i]);
  updateCamera(cam, TIME);
  const out = new Uint16Array(64000);
  const s = renderSceneFrame(out, scene, cam, materials, { time: TIME, stamp: 4, normalScale: 127, normalBias: 128,
                                                           lights: sceneLights(parsed.lights, TIME), fade });
  let equal = 0, ours = 0, both = 0, oursOnly = 0, refOnly = 0;
  for (let k = 0; k < 64000; k++) {
    if (out[k] === ref[k]) equal++;
    if (out[k]) ours++;
    if (out[k] && ref[k]) both++; else if (out[k]) oursOnly++; else if (ref[k]) refOnly++;
  }
  rows.push({ rec: i, equal, ours, both, oursOnly, refOnly, unsupported: s.unsupported, entries: s.entries });
  console.log(`record ${i}: equal ${equal}/64000, ours ${ours}, covered ${both}/${refLit}, added ${oursOnly}, ` +
              `missed ${refOnly}, unported draws ${s.unsupported}`);
}

const best = rows.find((r) => r.rec === 5);
if (!best) { console.log('FAIL: no record 5'); fail++; }
else {
  if (best.unsupported !== 0) { console.log(`FAIL: record 5 had ${best.unsupported} draws with no ported rasteriser`); fail++; }
  if (best.equal !== 64000) { console.log(`FAIL: record 5: ${best.equal}/64000 pixels bit-identical, expected 64000`); fail++; }
  if (best.ours !== 64000) { console.log(`FAIL: record 5 paints ${best.ours} pixels, expected 64000`); fail++; }
}
console.log(fail ? `${fail} check(s) failed` : 'archive frame at record 5, t=59.04: 64000/64000 pixels bit-identical');
process.exit(fail ? 1 : 0);
