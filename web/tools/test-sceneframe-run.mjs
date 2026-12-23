// tribesfi -- whole archive frames against a multi-frame emulator capture (re/fbwr2.py) at the shots the script
// derives from the scene clock.
//
// For each captured frame the tool takes the frame's own drawing camera call from the probe log re/clocksref.py (the
// 0x1312d4 call whose vt lies between the flip that starts the frame and the flip that copies it out), derives the shot
// from SCRIPT.UNR + BEGIN.XM at that vt (render/scenestate.js): scene, camera record, start, rate, credit step; the
// camera time is cameraTime(state, tick) with the tick the probe saw at the call; the fade level is creditLevel(r, t0)
// at the frame's own 0x132e82 call (render/creditFade.js).  The script's credit step must equal the capture's own step
// (0x1959bc), the probe's count and the curve's level must equal the capture's pass level, and then the frame is drawn
// from TRIBES.TP7 + the script alone and every one of the 64000 pixels is compared.
//
// usage: node web/tools/test-sceneframe-run.mjs CAPTURE.json CLOCKSR.json [~/tmp/claude/tribes-agent/fb12.json ...]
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
import { buildFadeBuffer, T1_OFFSET } from '../js/render/fadeTables.js';
import { loadCreditImages, creditPictureFor } from '../js/render/creditImages.js';
import { creditLevel } from '../js/render/creditFade.js';
import { parseScript, tableOf, statesOf } from '../js/data/script.js';
import { parseXm, rowClock } from '../js/data/xmtiming.js';
import { scriptStateAt, cameraTime, setCamTick } from '../js/render/scenestate.js';

const ROOT = path.resolve(import.meta.dirname, '..', '..');
const capPath = process.argv[2];
const clockPath = process.argv[3];
if (!capPath || !clockPath) {
  console.error('usage: node web/tools/test-sceneframe-run.mjs CAPTURE.json CLOCKSR.json');
  process.exit(2);
}
if (!fs.existsSync(capPath)) { console.error(`missing ${capPath}`); process.exit(2); }
if (!fs.existsSync(clockPath)) {
  console.error(`missing ${clockPath} - run: ~/venv/bin/python -I re/clocksref.py 23.0 ${clockPath}`);
  process.exit(2);
}
const cap = JSON.parse(fs.readFileSync(capPath, 'utf8'));
const clockCap = JSON.parse(fs.readFileSync(clockPath, 'utf8'));
const frames = cap.frames || [];
if (!frames.length) { console.error(`${capPath} has no frames (fbwr2.py multi-frame format expected)`); process.exit(2); }

const tp7 = new Tp7(new Uint8Array(fs.readFileSync(path.join(ROOT, 'TRIBES.TP7'))));
const parsed = parseUexp(tp7.open('SCENE1.EXP'));
const materials = bindMaterials(parsed.materials, new TextureCache(tp7));
for (const b of materials) b.mode6d = 0;
const entries = parseScript(tp7.open('script.unr'));
const states = statesOf(entries);
const table = tableOf(entries);
const clock = rowClock(parseXm(tp7.open('begin.xm')));
const creditImages = loadCreditImages(tp7);
const fadeTab = buildFadeBuffer();

let fail = 0;
let n = 0;
for (let i = 0; i < frames.length; i++) {
  const f = frames[i];
  const raw = Buffer.from(f.frame.hex, 'hex');
  if (raw.length !== 128000) { console.log(`frame ${i}: FAIL expected 128000 bytes, got ${raw.length}`); fail++; continue; }
  const ref = new Uint16Array(64000);
  for (let k = 0; k < 64000; k++) ref[k] = raw.readUInt16LE(2 * k);
  let refLit = 0;
  for (const p of ref) if (p) refLit++;
  const from = f.vt;
  const to = i + 1 < frames.length ? frames[i + 1].vt : cap.vt;
  const calls = (clockCap.cams || []).filter((c) => c.vt >= from && c.vt < to);
  if (!calls.length) { console.log(`frame ${i} (vt ${from.toFixed(3)}..${to.toFixed(3)}): FAIL no camera call in the probe log`); fail++; continue; }
  const dith = (f.dith || [])[0];
  // A flip interval holds several driver frames (several 0x1312d4 calls).  The page copied out belongs to the one
  // driver frame whose colour pass 0x132e82 ran inside it: pair that pass by its counter (r, t0), credit step and
  // level (the capture's eax), then take the last camera call at or before that pass.  The clock log must carry the
  // 0x132e82 entries (re/clocksref.py 47.0); without them fall back to the last camera call in the interval.
  let cam = calls[calls.length - 1];
  const fades = clockCap.fades || [];
  if (dith && fades.length) {
    const fadeCall = fades.find((c) => c.vt >= from && c.vt < to && c.r === dith.r && c.t0 === dith.t0 &&
                                    c.step === dith.step && c.level === (dith.regs ? dith.regs.EAX : c.level));
    if (!fadeCall) { console.log(`frame ${i} (vt ${from.toFixed(3)}..${to.toFixed(3)}): FAIL no matching colour pass (r ${dith.r}, t0 ${dith.t0}, step ${dith.step}, level ${dith.regs && dith.regs.EAX}) in the probe log`); fail++; continue; }
    const before = calls.filter((c) => c.vt <= fadeCall.vt);
    if (!before.length) { console.log(`frame ${i}: FAIL colour pass vt ${fadeCall.vt.toFixed(3)} has no camera call before it`); fail++; continue; }
    cam = before[before.length - 1];
  }
  const shot = scriptStateAt(states, table, clock, cam.vt);
  // [0x19437c] holds the absolute counter SetCam primed with trunc(start*100/rate); cameraTime takes the ticks since
  // that reset (the same rule as export-sceneframes.mjs).  The probe reads the counter at the camera call itself,
  // while the argument was computed by the driver before the draw: when a tick arrives in between (measured on
  // fb17/fb18) the counter is one ahead.  Accept exactly that one-tick race, checked against the call's own time.
  const baseTick = setCamTick(shot.cameraStart ?? 0, shot.cameraRate ?? shot.play ?? 0);
  let tickUsed = cam.tick;
  let TIME = cameraTime(shot, tickUsed - baseTick);
  if (TIME !== cam.time && cameraTime(shot, tickUsed - 1 - baseTick) === cam.time) {
    tickUsed -= 1;
    TIME = cameraTime(shot, tickUsed - baseTick);
  }
  const level = dith ? creditLevel(dith.r, dith.t0) : null;
  console.log(`frame ${i} (vt ${from.toFixed(3)}..${to.toFixed(3)}): camera call vt ${cam.vt.toFixed(6)} -> script ${shot.scene} ` +
              `record ${shot.camera} start ${shot.cameraStart} rate ${shot.cameraRate} step ${shot.creditStep}; ` +
              `tick ${tickUsed} (probe read ${cam.tick}) -> time ${TIME}; fade r ${dith && dith.r} t0 ${dith && dith.t0} -> level ${level}`);
  if (shot.scene !== 'scene1.exp') { console.log(`  FAIL scene ${shot.scene}`); fail++; continue; }
  if (shot.camera !== cam.rec || shot.cameraRate !== cam.rate || shot.credit !== cam.step) {
    console.log(`  FAIL script state record ${shot.camera}/rate ${shot.cameraRate}/count ${shot.credit} != original ${cam.rec}/${cam.rate}/${cam.step}`);
    fail++;
  }
  if (TIME !== cam.time) { console.log(`  FAIL cameraTime ${TIME} != the call's ${cam.time}`); fail++; }
  if (!dith) { console.log('  FAIL no 0x132e82 call in the frame'); fail++; continue; }
  if (shot.creditStep !== dith.step) { console.log(`  FAIL script step ${shot.creditStep} != capture's ${dith.step}`); fail++; }
  if (dith.regs && dith.regs.EAX !== level) {
    console.log(`  FAIL creditLevel(r ${dith.r}, t0 ${dith.t0}) = ${level} != capture's pass eax ${dith.regs.EAX}`); fail++;
  }
  const picture = shot.creditStep >= 0 ? creditPictureFor(creditImages, shot.creditStep) : null;
  const fade = picture ? { src: picture.bytes, tab: fadeTab, t1Off: T1_OFFSET, level } : null;
  const scene = buildScene(fillScene(parsed), CONSTS, 0);
  const camRec = sceneCamera(parsed.scenes[shot.camera]);
  updateCamera(camRec, TIME);
  const out = new Uint16Array(64000);
  const s = renderSceneFrame(out, scene, camRec, materials, { time: TIME, stamp: 4, normalScale: 127, normalBias: 128,
                                                               clear: 0, lights: sceneLights(parsed.lights, TIME), fade });
  let equal = 0, ours = 0, both = 0, oursOnly = 0, refOnly = 0;
  for (let k = 0; k < 64000; k++) {
    if (out[k] === ref[k]) equal++;
    if (out[k]) ours++;
    if (out[k] && ref[k]) both++; else if (out[k]) oursOnly++; else if (ref[k]) refOnly++;
  }
  console.log(`  colour pass: step ${shot.creditStep} -> ${picture ? picture.name : 'none'}, level ${level} (capture eax ${dith.regs ? dith.regs.EAX : '?'})`);
  console.log(`  record ${shot.camera}: ${equal}/64000 pixels identical, ours ${ours}, covered ${both}/${refLit}, added ${oursOnly}, missed ${refOnly}, unported draws ${s.unsupported}`);
  // The reference itself can leave a few black pixels (record 0 at vt 27.2/29.0 has 5/8 background holes); compare
  // equal, not ours: a black reference pixel reproduced as black is a match.
  if (s.unsupported !== 0 || equal !== 64000) {
    console.log(`  FAIL frame ${i} is not bit-exact`); fail++;
  } else n++;
}
console.log(fail ? `${fail} check(s) failed, ${n}/${frames.length} frames bit-exact` : `${n}/${frames.length} frames 64000/64000 bit-identical at the script-derived shots`);
process.exit(fail ? 1 : 0);
