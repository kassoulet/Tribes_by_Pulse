// tribesfi -- whole frames from the no-fade driver 0x1187dc against emulator captures (re/fbwr2.py + re/clocksref.py):
// the TitleParticles frame (scene 1 + the one particle record created by 0x110adc/0x1165ec, updated once per measured
// camera frame and drawn by the kind-2 billboard path) and scene 2..6 frames (SCENE2..6.EXP under the same driver).
//
// The capture's flip interval selects the first 0x1312d4 camera call after the flip; the script state at that call
// gives the scene and camera record.  For TitleParticles the tool creates the scene and record from TRIBES.TP7 with
// titleParticlesSetup (lastTime = the measured time before the first TitleParticles camera call), replays every
// TitleParticles update through the target call at t * 0.5, then renders at the call's time with no fade.  For scene 2
// it builds SCENEN.EXP (N = 2..6) and renders at the call's time with no fade.  Every one of the 64000 pixels is
// compared.
//
// usage: node web/tools/test-driverframes.mjs CAPTURE.json CLOCKSR.json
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
import { sceneLights } from '../js/render/scenelights.js';
import { titleParticlesSetup, updateParticle } from '../js/render/particles.js';
import { parseScript, tableOf, statesOf } from '../js/data/script.js';
import { parseXm, rowClock } from '../js/data/xmtiming.js';
import { scriptStateAt } from '../js/render/scenestate.js';

const ROOT = path.resolve(import.meta.dirname, '..', '..');
const capPath = process.argv[2], clockPath = process.argv[3];
if (!capPath || !clockPath) {
  console.error('usage: node web/tools/test-driverframes.mjs CAPTURE.json CLOCKSR.json');
  process.exit(2);
}
for (const p of [capPath, clockPath]) if (!fs.existsSync(p)) { console.error(`missing ${p}`); process.exit(2); }
const cap = JSON.parse(fs.readFileSync(capPath, 'utf8'));
const clockCap = JSON.parse(fs.readFileSync(clockPath, 'utf8'));
const frames = cap.frames || [];
if (!frames.length) { console.error(`${capPath} has no frames`); process.exit(2); }

const tp7 = new Tp7(new Uint8Array(fs.readFileSync(path.join(ROOT, 'TRIBES.TP7'))));
const entries = parseScript(tp7.open('script.unr'));
const states = statesOf(entries), table = tableOf(entries), clock = rowClock(parseXm(tp7.open('begin.xm')));
const cams = (clockCap.cams || []).slice().sort((a, b) => a.vt - b.vt);
let fail = 0, n = 0;
const cached = new Map();
function loadScene(name) {
  if (!cached.has(name)) {
    const parsed = parseUexp(tp7.open(name));
    const materials = bindMaterials(parsed.materials, new TextureCache(tp7));
    for (const b of materials) b.mode6d = 0;
    cached.set(name, { parsed, materials, scene: null });
  }
  return cached.get(name);
}

for (let i = 0; i < frames.length; i++) {
  const f = frames[i];
  const raw = Buffer.from(f.frame.hex, 'hex');
  if (raw.length !== 128000) { console.log(`frame ${i}: FAIL expected 128000 bytes, got ${raw.length}`); fail++; continue; }
  const ref = new Uint16Array(64000);
  for (let k = 0; k < 64000; k++) ref[k] = raw.readUInt16LE(2 * k);
  let refLit = 0; for (const p of ref) if (p) refLit++;
  const from = f.vt, to = i + 1 < frames.length ? frames[i + 1].vt : cap.vt;
  const inFlip = cams.filter((c) => c.vt >= from && c.vt < to);
  if (!inFlip.length) { console.log(`frame ${i} (vt ${from.toFixed(3)}..${to.toFixed(3)}): FAIL no camera call in the probe log`); fail++; continue; }
  // The copied page belongs to the first driver frame in the flip interval (no fade pass to pair by).
  const cam = inFlip[0];
  const shot = scriptStateAt(states, table, clock, cam.vt);
  let mode, time, out = new Uint16Array(64000), stats;
  if (shot.scene === 'scene1.exp' && shot.entry.cmd === 'titleparticles') {
    mode = 'title';
    time = cam.time;
    if (shot.camera !== cam.rec || shot.cameraRate !== cam.rate || shot.credit !== cam.step) {
      console.log(`  FAIL script state record ${shot.camera}/rate ${shot.cameraRate}/count ${shot.credit} != original ${cam.rec}/${cam.rate}/${cam.step}`);
      fail++; continue;
    }
    const firstTitle = cams.find((c) => {
      const s = scriptStateAt(states, table, clock, c.vt);
      return s.scene === 'scene1.exp' && s.entry.cmd === 'titleparticles';
    });
    const before = cams.filter((c) => c.vt < firstTitle.vt);
    const setupCam = before[before.length - 1];
    const sc = loadScene('SCENE1.EXP');
    if (!sc.scene) sc.scene = buildScene(fillScene(sc.parsed), CONSTS, 0);
    const setup = titleParticlesSetup(tp7, sc.scene, setupCam.time);
    let updates = 0;
    const seq = cams.filter((c) => c.vt >= firstTitle.vt && c.rec === cam.rec && c.rate === cam.rate && c.vt <= cam.vt);
    for (const c of seq) {
      updateParticle(setup.rec, Math.fround(c.time * 0.5), setup.rng, { particlesOn: false });
      updates++;
    }
    const camRec = sceneCamera(sc.parsed.scenes[shot.camera]);
    updateCamera(camRec, time);
    stats = renderSceneFrame(out, sc.scene, camRec, sc.materials, {
      time, stamp: 4, normalScale: 127, normalBias: 128, clear: 0,
      lights: sceneLights(sc.parsed.lights, time), particles: [setup.rec],
    });
    console.log(`frame ${i}: TitleParticles camera call vt ${cam.vt.toFixed(6)} at ${time}; setup lastTime ${setupCam.time}, ` +
                `${updates} updates, count ${setup.rec.count}, billboard blits ${stats.billboardBlits}`);
  } else if (shot.scene && /^scene[2-6]\.exp$/.test(shot.scene)) {
    mode = shot.scene.replace(/\.exp$/, '');
    time = cam.time;
    const rate = shot.rate ?? shot.cameraRate;
    if (shot.camera !== cam.rec || rate !== cam.rate || shot.credit !== cam.step) {
      console.log(`  FAIL script state record ${shot.camera}/rate ${rate}/count ${shot.credit} != original ${cam.rec}/${cam.rate}/${cam.step}`);
      fail++; continue;
    }
    const sc = loadScene(shot.scene.toUpperCase());
    if (!sc.scene) sc.scene = buildScene(fillScene(sc.parsed), CONSTS, 0);
    const camRec = sceneCamera(sc.parsed.scenes[shot.camera]);
    updateCamera(camRec, time);
    stats = renderSceneFrame(out, sc.scene, camRec, sc.materials, {
      time, stamp: 4, normalScale: 127, normalBias: 128, clear: 0,
      lights: sceneLights(sc.parsed.lights, time),
    });
    console.log(`frame ${i}: ${mode} camera call vt ${cam.vt.toFixed(6)} at ${time}; ` +
                `${sc.parsed.meshes.length} meshes, ${sc.parsed.materials.length} materials, ${sc.parsed.lights.length} lights`);
  } else {
    console.log(`frame ${i}: FAIL unsupported script state scene ${shot.scene} cmd ${shot.entry.cmd}`);
    fail++; continue;
  }
  let equal = 0, ours = 0, both = 0, oursOnly = 0, refOnly = 0;
  for (let k = 0; k < 64000; k++) {
    if (out[k] === ref[k]) equal++;
    if (out[k]) ours++;
    if (out[k] && ref[k]) both++; else if (out[k]) oursOnly++; else if (ref[k]) refOnly++;
  }
  console.log(`  ${mode}: ${equal}/64000 pixels identical, ours ${ours}, covered ${both}/${refLit}, added ${oursOnly}, missed ${refOnly}, unported draws ${stats.unsupported}`);
  if (stats.unsupported !== 0 || equal !== 64000) { console.log(`  FAIL frame ${i} is not bit-exact`); fail++; } else n++;
}
console.log(fail ? `${fail} check(s) failed, ${n}/${frames.length} frames bit-exact` : `${n}/${frames.length} frames 64000/64000 bit-identical`);
process.exit(fail ? 1 : 0);
