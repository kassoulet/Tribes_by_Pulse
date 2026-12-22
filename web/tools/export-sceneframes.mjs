// tribesfi -- export the scene clock's measured per-frame phase for the web player (assets/timeline/scene1-frames.json).
//
// Input: the JSON of one run of the original (re/clocksref.py SECONDS OUT.json), which holds every 0x1312d4 camera call
// and every 0x119588 colour-pass call with vt, tick, r and t0.  For scene 1's fade frames the tool pairs each colour-pass
// call with its camera call and checks the script state (camera record, rate, credit count), cameraTime(state, tick)
// and creditLevel(r, t0); it writes {vt, tick, r, t0, mode:'fade'}.  TitleParticles and scene 2 run under the no-fade
// driver 0x1187dc, so their frames are the camera calls themselves: for each camera call in that script state the tool
// checks the script state and finds the measured tick whose sceneTime gives the call's time argument (the probe's tick
// can be a few ahead when PIT ticks fell during the slow particle update), and writes {vt, tick, mode:'title'|'scene2'}
// plus the measured `time` (and titleSetupTime = the time passed to the TitleParticles setup, from the last scene-1
// frame before it).  The player derives the rest from the script and the archive (web/js/live.js).
//
// With EYEREF=re/eyeref.py's JSON in the environment, the eyetun / eyepeop frames (their camera calls plus the tick
// of each frame's 0x1159c0 call, `lt`, which the fade levels are computed from), ShowHandy1's still and TheEnd are
// added, and eyetun's B block is checked to be all zero (live.js uses a zero block).  Scene 6's tatoomorph stretch is kept as
// `unported: 'tatoomorph'` frames (geometry exact, the morphing texture not ported).
//
// usage: node web/tools/export-sceneframes.mjs CLOCKSR.json [OUT.json]
import fs from 'node:fs';
import path from 'node:path';
import { Tp7 } from '../js/data/tp7.js';
import { parseScript, tableOf, statesOf } from '../js/data/script.js';
import { parseXm, rowClock } from '../js/data/xmtiming.js';
import { scriptStateAt, cameraTime, setCamTick } from '../js/render/scenestate.js';
import { creditLevel } from '../js/render/creditFade.js';
import zlib from 'node:zlib';

const ROOT = path.resolve(import.meta.dirname, '..', '..');
const inPath = process.argv[2];
const outPath = process.argv[3] || path.join(ROOT, 'web/assets/timeline/scene1-frames.json');
if (!inPath) { console.error('usage: node web/tools/export-sceneframes.mjs CLOCKSR.json [OUT.json]'); process.exit(2); }
if (!fs.existsSync(inPath)) { console.error(`missing ${inPath} - run: ~/venv/bin/python -I re/clocksref.py 47.0 ${inPath}`); process.exit(2); }
const cap = JSON.parse(fs.readFileSync(inPath, 'utf8'));
const cams = (cap.cams || []).slice().sort((a, b) => a.vt - b.vt);
const fades = (cap.fades || []).slice().sort((a, b) => a.vt - b.vt);
if (!fades.length) { console.error(`${inPath} has no 0x119588 calls (an older clocksref.py run?)`); process.exit(2); }

const tp7 = new Tp7(new Uint8Array(fs.readFileSync(path.join(ROOT, 'TRIBES.TP7'))));
const entries = parseScript(tp7.open('script.unr'));
const states = statesOf(entries);
const table = tableOf(entries);
const clock = rowClock(parseXm(tp7.open('begin.xm')));

const frames = [];
let ci = 0, paired = 0, scene1 = 0, badState = 0, badTime = 0, badLevel = 0, other = 0;
let lastScene1Time = null;
// Scene 6 is live only where the readable port draws it exactly: through the last camera call before tatoomorph takes
// effect (152.773 s) and again from the SetCam 6 / Play 32 entry at 188.22 s to the eyetun handoff at 196.97 s.  The
// tatoomorph and depth-of-field frames in between are not ported yet, so they stay on the captured fallback.
const SCENE6_LIVE = [[0, 152.773], [188.22, 196.97]];
const SCENE6_TATOO = [152.773, 170.44];   // tatoomorph until InitDof1 (order 23 row 0)
const scene6Live = (vt) => SCENE6_LIVE.some(([a, b]) => vt >= a && vt < b);

/** The measured tick relative to the scene reset whose sceneTime is the call's time argument.  The probe reads
 * [0x19437c] at the camera call, which can be 1-2 ahead of the tick the driver computed time with when PIT ticks
 * fell during the frame; search a small window around the probe's tick for the exact float32 sceneTime. */
function measuredTick(cam, st) {
  const rate = st.rate ?? st.cameraRate ?? st.play ?? 0;
  const base = setCamTick(st.cameraStart ?? 0, rate);
  for (let d = 0; d <= 16; d++) {
    for (const off of d === 0 ? [0] : [1, -1]) {
      const rel = cam.tick - base + off * d;
      if (cameraTime(st, rel) === cam.time) return { rel, time: cam.time };
    }
  }
  return null;
}

/** Validate the script state against a probe camera call. */
function stateMatches(st, cam) {
  return st.camera === cam.rec && (st.rate ?? st.cameraRate) === cam.rate && st.credit === cam.step;
}
for (const f of fades) {
  while (ci + 1 < cams.length && cams[ci + 1].vt <= f.vt) ci++;
  const cam = cams[ci];
  if (!cam || cam.vt > f.vt) continue;
  paired++;
  const st = scriptStateAt(states, table, clock, cam.vt);
  if (st.scene !== 'scene1.exp') { other++; continue; }
  scene1++;
  // cameraTime takes the ticks since the last reset; [0x19437c] holds the absolute counter (base + since)
  const since = cam.tick - setCamTick(st.cameraStart ?? 0, st.rate ?? st.cameraRate ?? st.play ?? 0);
  const time = cameraTime(st, since);
  const timePrev = cameraTime(st, since - 1);
  const level = creditLevel(f.r, f.t0);
  const okState = st.camera === cam.rec && st.cameraRate === cam.rate && st.credit === cam.step &&
                  st.creditStep === f.step;
  if (!okState) {
    badState++;
    if (badState <= 5) console.log(`  skip vt ${cam.vt.toFixed(4)}: script ${st.camera}/${st.cameraRate}/count ${st.credit}/step ${st.creditStep} != probe ${cam.rec}/${cam.rate}/${cam.step}/${f.step}`);
    continue;
  }
  // the camera call's tick [0x19437c] is either the tick the driver computed time with or one more (a PIT tick
  // fired between the two, test-scenestate's 60/49 case); store the tick whose sceneTime gives the frame's time
  const timeTick = time === cam.time ? cam.tick : timePrev === cam.time ? cam.tick - 1 : null;
  if (timeTick === null) {
    badTime++;
    if (badTime <= 5) console.log(`  skip vt ${cam.vt.toFixed(4)}: cameraTime(tick ${cam.tick}) ${time}, (tick-1) ${timePrev} != probe ${cam.time}`);
    continue;
  }
  if (f.level !== level) {
    badLevel++;
    if (badLevel <= 5) console.log(`  skip vt ${f.vt.toFixed(4)}: creditLevel(r ${f.r}, t0 ${f.t0}) = ${level} != probe ${f.level}`);
    continue;
  }
  const relTick = timeTick - setCamTick(st.cameraStart ?? 0, st.rate ?? st.cameraRate ?? st.play ?? 0);
  frames.push({ vt: cam.vt, tick: relTick, r: f.r, t0: f.t0, mode: 'fade' });
  lastScene1Time = cameraTime(st, relTick);
}

// TitleParticles (scene 1, script command titleparticles) and scenes 2..6 frames: no 0x132e82 fade, one camera call
// per frame under the 0x1187dc driver.  The TitleParticles driver keeps drawing until the scene-2 load's first driver
// frame (the last 10 camera calls come after the script has already moved to scene2's lines while scene 2 loads), so
// its range runs from its first camera call to scene 2's first rec 0 / rate 27 call; the odd rec 0 / rate 31 call at
// vt 45.2608 is the deinit/load handoff, not a frame.  Scene 2..6 frames are every camera call whose script state names
// sceneN.exp and matches the probe's record, rate and credit step.
const firstTitleCam = cams.find((c) => {
  const s = scriptStateAt(states, table, clock, c.vt);
  return s.scene === 'scene1.exp' && s.entry.cmd === 'titleparticles';
});
const firstScene2Cam = cams.find((c) => {
  const s = scriptStateAt(states, table, clock, c.vt);
  return s.scene === 'scene2.exp' && c.rec === 0 && c.rate === 27;
});
const titleSt = firstTitleCam ? scriptStateAt(states, table, clock, firstTitleCam.vt) : null;
const sceneCounts = {};
let titleFrames = 0, badOtherState = 0, badOtherTime = 0;
for (const cam of cams) {
  const isTitle = firstTitleCam && titleSt && cam.vt >= firstTitleCam.vt &&
                  (!firstScene2Cam || cam.vt < firstScene2Cam.vt);
  const st = isTitle ? titleSt : scriptStateAt(states, table, clock, cam.vt);
  const playScene = !isTitle && firstScene2Cam && cam.vt >= firstScene2Cam.vt &&
                    st.scene && /^scene[2-6]\.exp$/.test(st.scene);
  if (!isTitle && !playScene) continue;
  if (!stateMatches(st, cam)) {
    // At a SetCam/effect boundary the script state has already moved to the next line while the probe's camera call
    // still belongs to the previous camera (one frame).  Keep scene-6 frames with the probe's own record and time.
    // Session 103: also inside the tatoomorph stretch (the SetCam 2 at 161.549 s: camera calls 161.565 and 161.665
    // still drew record 4, and the 161.65 s capture is the first of them)
    const inTatoo = cam.vt >= SCENE6_TATOO[0] && cam.vt < SCENE6_TATOO[1];
    if (!isTitle && st.scene === 'scene6.exp' && (scene6Live(cam.vt) || inTatoo)) {
      frames.push(inTatoo ? { vt: cam.vt, time: cam.time, rec: cam.rec, mode: 'scene6', unported: 'tatoomorph' }
                          : { vt: cam.vt, time: cam.time, rec: cam.rec, mode: 'scene6' });
      sceneCounts.scene6 = (sceneCounts.scene6 || 0) + 1;
      continue;
    }
    badOtherState++;
    if (badOtherState <= 5) console.log(`  skip ${isTitle ? 'title' : st.scene} cam vt ${cam.vt.toFixed(4)}: script ${st.camera}/${st.rate ?? st.cameraRate}/count ${st.credit} != probe ${cam.rec}/${cam.rate}/${cam.step}`);
    continue;
  }
  const mt = measuredTick(cam, st);
  if (!mt) {
    badOtherTime++;
    if (badOtherTime <= 5) console.log(`  skip ${isTitle ? 'title' : st.scene} cam vt ${cam.vt.toFixed(4)}: no tick gives time ${cam.time} (probe tick ${cam.tick})`);
    continue;
  }
  const mode = isTitle ? 'title' : st.scene.replace(/\.exp$/, '');
  if (mode === 'scene6' && !scene6Live(cam.vt)) {
    if (cam.vt >= SCENE6_TATOO[0] && cam.vt < SCENE6_TATOO[1]) {
      frames.push({ vt: cam.vt, tick: mt.rel, time: mt.time, mode, unported: 'tatoomorph' });
      sceneCounts.tatoomorph = (sceneCounts.tatoomorph || 0) + 1;
    }
    continue;
  }
  frames.push({ vt: cam.vt, tick: mt.rel, time: mt.time, mode });
  if (isTitle) titleFrames++;
  else sceneCounts[mode] = (sceneCounts[mode] || 0) + 1;
}

if (process.env.EYEREF) {
  const ey = JSON.parse(fs.readFileSync(process.env.EYEREF, 'utf8'));
  const ecams = ey.cams.slice().sort((a, b) => a.vt - b.vt);
  const blends = ey.blends.slice().sort((a, b) => a.vt - b.vt);
  const ih = ey.events.find((e) => e.what === 'inithandy0');
  const sh = ey.events.find((e) => e.what === 'showhandy1');
  const te = ey.events.find((e) => e.what === 'theend');
  const handEv = ey.events.filter((e) => e.what === 'hand_on' || e.what === 'hand_off').sort((a, b) => a.vt - b.vt);
  let bi = 0, ne = 0, np = 0;
  for (let k = 0; k < ecams.length; k++) {
    const cam = ecams[k], next = k + 1 < ecams.length ? ecams[k + 1].vt : Infinity;
    if (sh && cam.vt > sh.vt) break;
    const st = scriptStateAt(states, table, clock, cam.vt);
    if (st.scene !== 'eyetun.exp' && st.scene !== 'eyepeop.exp') continue;
    while (bi < blends.length && blends[bi].vt < cam.vt) bi++;
    const b = bi < blends.length && blends[bi].vt < next ? blends[bi] : null;
    const f = { vt: cam.vt, rec: cam.rec, time: cam.time, rate: cam.rate, mode: st.scene.replace(/\.exp$/, '') };
    if (b) f.lt = b.tick;
    if (f.mode === 'eyetun') { if (!b) continue; ne++; }
    else {
      np++; if (ih && cam.vt > ih.vt) f.handy = true;
      // the hand state ([0x1959ac], meshes 11..25 hidden) measured by the 0x118de8 / 0x118e20 hooks: the last sync
      // handler call at or before this camera call (same pass = same vt).  Only when the capture has the hooks.
      if (handEv.length) { let h = 0; for (const e of handEv) if (e.vt <= cam.vt) h = e.what === 'hand_on' ? 1 : 0; f.hand = h; }
    }
    frames.push(f);
  }
  if (sh) frames.push({ vt: sh.vt, mode: 'handy1' });
  if (te) frames.push({ vt: te.vt, mode: 'end' });
  const eyetunSetup = ey.setups.filter((s) => s.b_zhex).find((s) => ecams.some((c) => c.vt > s.vt &&
    scriptStateAt(states, table, clock, c.vt).scene === 'eyetun.exp'));
  const lastBefore = ey.setups.filter((s) => s.b_zhex && s.vt < (ecams.find((c) => scriptStateAt(states, table, clock, c.vt).scene === 'eyetun.exp') || {}).vt).pop();
  const bs = lastBefore || eyetunSetup;
  // the player takes B as all zero bytes (what this run measured): check that it still is
  if (bs) { const B = zlib.inflateSync(Buffer.from(bs.b_zhex, 'hex')); const nz = B.reduce((n, v) => n + (v !== 0), 0);
            console.log(`eyetun B block: ${B.length} bytes, ${nz} non-zero${nz ? ' - live.js assumes zero, fix it' : ''}`); }
  sceneCounts.eyetun = ne; sceneCounts.eyepeop = np;
  console.log(`eyeref: ${ne} eyetun, ${np} eyepeop frames, inithandy0 ${ih && ih.vt.toFixed(3)}, showhandy1 ${sh && sh.vt.toFixed(3)}, theend ${te && te.vt.toFixed(3)}, B from setup vt ${bs && bs.vt.toFixed(3)}`);
}

frames.sort((a, b) => a.vt - b.vt);
const out = {
  note: 'measured scene clock phase per frame: vt from the 0x1312d4 camera call, tick the ticks since the scene reset whose sceneTime gives the frame\'s camera time (for fade frames also r and t0 from the 0x119588 colour pass; title and scene2..6 frames are the 0x1187dc driver\'s camera calls, with their measured time), mode is fade/title/scene2..scene6; titleSetupTime is the time passed to the TitleParticles setup (last scene-1 frame before it); the script state, camera time and fade level are derived in the player',
  source: path.basename(inPath),
  titleSetupTime: lastScene1Time,
  frames,
};
fs.mkdirSync(path.dirname(outPath), { recursive: true });
fs.writeFileSync(outPath, JSON.stringify(out));
console.log(`colour-pass calls ${fades.length}, paired ${paired}, scene 1 ${scene1}, kept ${frames.length} ` +
            `(skipped for state ${badState}, time ${badTime}, level ${badLevel}; other scenes ${other}); ` +
            `title frames ${titleFrames}, play-scene frames ${JSON.stringify(sceneCounts)} ` +
            `(skipped for state ${badOtherState}, time ${badOtherTime}); titleSetupTime ${out.titleSetupTime}`);
if (frames.length) console.log(`  vt ${frames[0].vt.toFixed(3)}..${frames[frames.length - 1].vt.toFixed(3)}, ` +
                               `records ${[...new Set(frames.map((f) => scriptStateAt(states, table, clock, f.vt).camera))].join(',')}, ` +
                               `credit steps ${[...new Set(frames.map((f) => scriptStateAt(states, table, clock, f.vt).creditStep))].join(',')}`);
console.log(`wrote ${outPath}`);
