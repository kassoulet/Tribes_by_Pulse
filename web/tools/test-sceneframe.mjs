// tribesfi -- the archive frame (render/sceneframe.js) against the demo's own frame.
//
// The reference is the frame fbwr.py captured in ~/tmp/claude/tribes-agent/fb12.json: the first flip after vt 22.0, drawn by the
// camera call at vt 22.0485 whose time argument is 59.04 scene units (12.0 units/s from vt 17.1346, re/camwalk.py) on
// camera record 5 ([0x1a13e8] = 0x40fcbf8 = [0x1a144c] + 0x138*5, re/camref.py).  At record 5, time 59.04, that is the
// shot the demo drew.
//
// What the frame is built from:
//   * the archive alone: SCENE1.EXP (scenes, meshes, materials), TRIBES.TP7 (textures: JPEG IFAST/non-fancy and the
//     PNG indexed ones), the fill and the object list, the camera record evaluated at the derived time, the frame
//     driver's animation pass, the per-mesh stage, the object pass, the walk and the dispatch entries;
//   * the script timeline (data/script.js + data/xmtiming.js + render/scenestate.js): at the frame's camera-call vt
//     22.048456983 (re/clocksref.py, the 0x1312d4 call its probe logged) the port derives from SCRIPT.UNR and
//     BEGIN.XM alone: scene scene1.exp, camera record 5, start 0, rate 12, credit step 0; with the tick count 492
//     the probe saw there, scenestate's cameraTime gives 59.03999710083008, the demo's own time argument
//     (492 * 12 * float32(0.01));
//   * the light chain from the EXP's own light records (render/scenelights.js: records with +0x2c == 0, key track
//     evaluated with the Hermite constants, +0x14/+0x18/+0x1c -> the mesh-space at20); the flat colours of the frame
//     depend on it;
//   * the colour pass 0x132e82 (render/colour.js) with the credit picture step the script derives (0 = crdalx.rgb,
//     decoded and keyed here; the capture's own 0x132e82 call ran step 0 too, asserted below) and the fade level
//     `creditLevel(r, t0)` (render/creditFade.js) at the scene clock's counter `r` and step start `t0` the probe
//     (re/clocksref.py) recorded at the reference call (717 and 389 -> 0); the level is checked equal to the
//     capture's own 0x132e82 eax (0).
//
// History, kept because it was wrong: this tool used to draw at t = 5.351 with record 6 (an earlier frame), then at
// 58.2 with record 5 (the flip at 22.0056) where the port painted 288 pixels.  The per-record table is printed as a
// diagnostic; the script's record (5) must match 64000/64000.
//
// usage: node web/tools/test-sceneframe.mjs [~/tmp/claude/tribes-agent/fb12.json] [~/tmp/claude/tribes-agent/clocksr.json]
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
import { parseScript, tableOf, statesOf } from '../js/data/script.js';
import { parseXm, rowClock } from '../js/data/xmtiming.js';
import { scriptStateAt, cameraTime } from '../js/render/scenestate.js';

const ROOT = path.resolve(import.meta.dirname, '..', '..');
const capPath = process.argv[2] || process.env.HOME + '/tmp/claude/tribes-agent/fb12.json';
const clockPath = process.argv[3] || process.env.HOME + '/tmp/claude/tribes-agent/clocksr.json';
// re/clocksref.py 23.0: the 0x1312d4 call that drew this flip (the frame's own shot) is at vt 22.048456983092212 with
// the tick counter [0x19437c] = 492.  Everything else about the shot is derived from the script below.
const REF_VT = 22.048456983092212;
const REF_TICK = 492;

if (!fs.existsSync(capPath)) {
  console.error(`missing ${capPath} - run: ~/venv/bin/python -I re/fbwr.py 24 ${capPath} 22`);
  process.exit(2);
}
if (!fs.existsSync(clockPath)) {
  console.error(`missing ${clockPath} - run: ~/venv/bin/python -I re/clocksref.py 23.0 ${clockPath}`);
  process.exit(2);
}
const cap = JSON.parse(fs.readFileSync(capPath, 'utf8'));
const clockCap = JSON.parse(fs.readFileSync(clockPath, 'utf8'));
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

// the shot from the script timeline: scene, camera record, scene clock and credit step
const scriptEntries = parseScript(tp7.open('script.unr'));
const scriptStates = statesOf(scriptEntries);
const scriptTable = tableOf(scriptEntries);
const scriptClock = rowClock(parseXm(tp7.open('begin.xm')));
const shot = scriptStateAt(scriptStates, scriptTable, scriptClock, REF_VT);
const TIME = cameraTime(shot, REF_TICK);
console.log(`script at vt ${REF_VT}: scene ${shot.scene}, camera record ${shot.camera}, start ${shot.cameraStart}, ` +
            `rate ${shot.cameraRate}, credit step ${shot.creditStep}; tick ${REF_TICK} -> time ${TIME}`);

// the colour pass: the script's credit step picks the picture; the fade level is the capture's eax (it records no r/t0)
let fail = 0;
const dith = cap.dith && cap.dith[0];
if (dith && dith.step !== undefined && dith.step !== shot.creditStep) {
  console.log(`FAIL: script credit step ${shot.creditStep} != capture's ${dith.step}`);
  fail++;
}
// the fade level from the ported curve at the probe's counter r and step start t0 for the reference camera call
const refCam = (clockCap.cams || []).find((c) => Math.abs(c.vt - REF_VT) < 1e-9);
if (!refCam) { console.log(`FAIL: no camera call at vt ${REF_VT} in ${clockPath}`); process.exit(1); }
if (refCam.tick !== REF_TICK) { console.log(`FAIL: probe tick ${refCam.tick} at vt ${REF_VT} != REF_TICK ${REF_TICK}`); fail++; }
const fadeLevel = creditLevel(refCam.r, refCam.t0);
if (dith && dith.regs && dith.regs.EAX !== fadeLevel) {
  console.log(`FAIL: creditLevel(r ${refCam.r}, t0 ${refCam.t0}) = ${fadeLevel} != capture's colour-pass eax ${dith.regs.EAX}`);
  fail++;
}
const picture = shot.creditStep >= 0 ? creditPictureFor(loadCreditImages(tp7), shot.creditStep) : null;
const fade = picture ? { src: picture.bytes, tab: buildFadeBuffer(), t1Off: T1_OFFSET, level: fadeLevel } : null;
if (picture) console.log(`colour pass: step ${shot.creditStep} -> ${picture.name}, level ${fadeLevel} = creditLevel(r ${refCam.r}, t0 ${refCam.t0}), capture eax ${dith && dith.regs ? dith.regs.EAX : '?'}`);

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

if (shot.scene !== 'scene1.exp' || shot.camera !== 5 || shot.cameraRate !== 12 || shot.cameraStart !== 0 ||
    shot.creditStep !== 0 || TIME !== 59.03999710083008) {
  console.log(`FAIL: script state at vt ${REF_VT} is not the measured shot (scene1, record 5, start 0, rate 12, step 0, ` +
              `time 59.03999710083008): got ${shot.scene}/${shot.camera}/${shot.cameraStart}/${shot.cameraRate}/` +
              `${shot.creditStep}/${TIME}`);
  fail++;
}
const best = rows.find((r) => r.rec === shot.camera);
if (!best) { console.log(`FAIL: no record ${shot.camera}`); fail++; }
else {
  if (best.unsupported !== 0) { console.log(`FAIL: record ${shot.camera} had ${best.unsupported} draws with no ported rasteriser`); fail++; }
  if (best.equal !== 64000) { console.log(`FAIL: record ${shot.camera}: ${best.equal}/64000 pixels bit-identical, expected 64000`); fail++; }
  if (best.ours !== 64000) { console.log(`FAIL: record ${shot.camera} paints ${best.ours} pixels, expected 64000`); fail++; }
}
console.log(fail ? `${fail} check(s) failed` :
  `archive frame at the script's record ${shot.camera}, t=${TIME} (vt ${REF_VT}): 64000/64000 pixels bit-identical`);
process.exit(fail ? 1 : 0);
