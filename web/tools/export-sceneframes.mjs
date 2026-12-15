// tribesfi -- export the scene clock's measured per-frame phase for the web player (assets/timeline/scene1-frames.json).
//
// Input: the JSON of one run of the original (re/clocksref.py SECONDS OUT.json), which holds every 0x1312d4 camera call
// and every 0x119588 colour-pass call with vt, tick, r and t0.  For each colour-pass call the tool pairs the camera call
// of the same frame, then checks the port's own rules against it: the script state (SCRIPT.UNR + BEGIN.XM) at the camera
// call's vt must give the camera record, rate and credit count the probe saw, cameraTime(state, tick) must equal the
// camera call's time argument, and creditLevel(r, t0) must equal the level the colour pass ran with.  Only frames whose
// script scene is scene 1 are written, as {vt, tick, r, t0}; the player derives everything else from the script and the
// archive (web/js/live.js).
//
// usage: node web/tools/export-sceneframes.mjs CLOCKSR.json [OUT.json]
import fs from 'node:fs';
import path from 'node:path';
import { Tp7 } from '../js/data/tp7.js';
import { parseScript, tableOf, statesOf } from '../js/data/script.js';
import { parseXm, rowClock } from '../js/data/xmtiming.js';
import { scriptStateAt, cameraTime, setCamTick } from '../js/render/scenestate.js';
import { creditLevel } from '../js/render/creditFade.js';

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
for (const f of fades) {
  while (ci + 1 < cams.length && cams[ci + 1].vt <= f.vt) ci++;
  const cam = cams[ci];
  if (!cam || cam.vt > f.vt) continue;
  paired++;
  const st = scriptStateAt(states, table, clock, cam.vt);
  if (st.scene !== 'scene1.exp') { other++; continue; }
  scene1++;
  // cameraTime takes the ticks since the last reset; [0x19437c] holds the absolute counter (base + since)
  const since = cam.tick - setCamTick(st.cameraStart ?? 0, st.cameraRate ?? st.play ?? 0);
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
  frames.push({ vt: cam.vt, tick: timeTick - setCamTick(st.cameraStart ?? 0, st.cameraRate ?? st.play ?? 0), r: f.r, t0: f.t0 });
}

frames.sort((a, b) => a.vt - b.vt);
const out = {
  note: 'measured scene clock phase per frame: vt from the 0x1312d4 camera call, tick the ticks since the scene reset whose sceneTime gives the frame\'s camera time (one less than the call tick when a PIT tick fell in between), r and t0 from the 0x119588 colour pass (re/clocksref.py); the script state, camera time and fade level are derived in the player',
  source: path.basename(inPath),
  frames,
};
fs.mkdirSync(path.dirname(outPath), { recursive: true });
fs.writeFileSync(outPath, JSON.stringify(out));
console.log(`colour-pass calls ${fades.length}, paired ${paired}, scene 1 ${scene1}, kept ${frames.length} ` +
            `(skipped for state ${badState}, time ${badTime}, level ${badLevel}; other scenes ${other})`);
if (frames.length) console.log(`  vt ${frames[0].vt.toFixed(3)}..${frames[frames.length - 1].vt.toFixed(3)}, ` +
                               `records ${[...new Set(frames.map((f) => scriptStateAt(states, table, clock, f.vt).camera))].join(',')}, ` +
                               `credit steps ${[...new Set(frames.map((f) => scriptStateAt(states, table, clock, f.vt).creditStep))].join(',')}`);
console.log(`wrote ${outPath}`);
