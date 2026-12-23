// tribesfi -- the script's scene state against the demo's own clock.
//
// Reference: ~/tmp/claude/tribes-agent/clocksr.json from `re/clocksref.py 23.0` (one Unicorn run of the original).  It holds
// every dispatcher entry change, every SetCam/showcredit start function, every driver tick reset and every 0x1312d4
// camera call with vt, the time argument, the tick counter [0x19437c], the rate [0x1a1288], the credit counter
// [0x194308], plus the clock constants and the PIT timer table.
//
// What is checked:
//   1. the clock constants the run itself saw: [0x190004] = 100.0 (setCamTick's ticks per second of `start`), the
//      0x1133b0 tick timer's period 0x2e9b (11931) on the 1.193182 MHz PIT -> TICK_HZ;
//   2. the five script entry changes: the port's entryAt lands on the same (order, row) and command every time;
//   3. the SetCam entry's start function: the script state gives record 5, start 0, rate 12.0, and setCamTick gives
//      the tick the original stored (0);
//   4. every camera call with rate 12 (109 of them): the port's script state gives the camera record the demo used
//      (109/109) and the credit count (108/109 - one call sits inside the +-0.02 s the row clock's MUSIC_START is
//      known to: the emulator's second showcredit is at vt 22.4984, the row clock puts it at 22.521), and the call's
//      time argument is sceneTime(tick, rate) for 60 calls or sceneTime(tick-1, rate) for the other 49, where the
//      one tick is a PIT timer tick that fired between the driver's time computation and the camera call;
//   5. the reference frame: at the camera call vt 22.048456983 the port derives record 5, rate 12, start 0, credit
//      step 0 from the script, and with the tick 492 the probe saw there, cameraTime gives 59.03999710083008
//      (float32 of 59.04) - the demo's own time for the frame fb12.json holds; and the fade level the ported curve
//      gives for the probe's counter r and step start t0 at that call (creditLevel(r, t0)) is 0, the value the
//      capture's colour pass was called with.
//
// usage: node web/tools/test-scenestate.mjs [~/tmp/claude/tribes-agent/clocksr.json]
import fs from 'node:fs';
import path from 'node:path';
import { Tp7 } from '../js/data/tp7.js';
import { parseScript, tableOf, statesOf } from '../js/data/script.js';
import { parseXm, rowClock } from '../js/data/xmtiming.js';
import { scriptStateAt, setCamTick, cameraTime, TICKS_PER_TIME, TICK_PERIOD, PIT_HZ } from '../js/render/scenestate.js';
import { sceneTime } from '../js/render/driver.js';
import { creditLevel } from '../js/render/creditFade.js';

const ROOT = path.resolve(import.meta.dirname, '..', '..');
const capPath = process.argv[2] || process.env.HOME + '/tmp/claude/tribes-agent/clocksr.json';
if (!fs.existsSync(capPath)) {
  console.error(`missing ${capPath} - run: ~/venv/bin/python -I re/clocksref.py 23.0 ${capPath}`);
  process.exit(2);
}
const j = JSON.parse(fs.readFileSync(capPath, 'utf8'));
const tp7 = new Tp7(new Uint8Array(fs.readFileSync(path.join(ROOT, 'TRIBES.TP7'))));
const entries = parseScript(tp7.open('script.unr'));
const table = tableOf(entries);
const states = statesOf(entries);
const clock = rowClock(parseXm(tp7.open('begin.xm')));

let fail = 0;
const check = (ok, msg) => { if (!ok) fail++; console.log((ok ? 'ok   ' : 'FAIL ') + msg); };

// 1. constants
check(j.consts.k100_190004 === TICKS_PER_TIME,
      `[0x190004] = ${j.consts.k100_190004} = TICKS_PER_TIME (${TICKS_PER_TIME})`);
const tickTimer = j.timers.find((t) => t.cb === 0x1133b0);
check(tickTimer && tickTimer.period === TICK_PERIOD && tickTimer.enabled === 1,
      `tick timer 0x1133b0 period ${tickTimer ? tickTimer.period : '?'} = TICK_PERIOD (${TICK_PERIOD}, 0x${TICK_PERIOD.toString(16)})`);
check(Math.abs(PIT_HZ / TICK_PERIOD - 100.00687) < 1e-4, `TICK_HZ = ${PIT_HZ / TICK_PERIOD}`);

// 2. entry changes
const fnKind = { 0x117924: 'init', 0x1100c8: 'setcam', 0x110f0c: 'showcredit' };
let movesOk = 0;
for (const m of j.moves) {
  const st = scriptStateAt(states, table, clock, m.vt);
  const same = st.entry.order === m.e_order && st.entry.row === m.e_row;
  if (same) movesOk++;
  else console.log(`  move vt ${m.vt.toFixed(4)}: emulator (${m.e_order},${m.e_row}) start ${m.start.toString(16)} port (${st.entry.order},${st.entry.row}) ${st.entry.cmd}`);
}
check(movesOk === j.moves.length, `entry changes: ${movesOk}/${j.moves.length} land on the same (order, row)`);
// the two entries at (0,1) (SetCam then Play) are entered one dispatcher call apart; entryAt gives the last of them,
// so the start function is checked against any command at that (order, row)
const cmdsAt = (o, r) => table.filter((e) => e.order === o && e.row === r).map((e) => e.cmd);
check(j.moves.every((m) => fnKind[m.start] === undefined || cmdsAt(m.e_order, m.e_row).includes(fnKind[m.start])),
      `the start functions are the port's commands (${j.moves.map((m) => `${m.start.toString(16)}:${fnKind[m.start] || 'loop'}`).join(' ')})`);

// 3. SetCam
const sc = j.events.find((e) => e.what === 'setcam');
const scAfter = j.events.find((e) => e.what === 'setcam_after');
const scState = scriptStateAt(states, table, clock, sc.vt);
check(scState.camera === sc.rec && scState.cameraStart === sc.start && scState.cameraRate === sc.rate,
      `SetCam start: script state record ${scState.camera} / start ${scState.cameraStart} / rate ${scState.cameraRate} = original ${sc.rec}/${sc.start}/${sc.rate}`);
check(setCamTick(scState.cameraStart, scState.cameraRate) === scAfter.tick,
      `setCamTick(${scState.cameraStart}, ${scState.cameraRate}) = ${setCamTick(scState.cameraStart, scState.cameraRate)} = original tick ${scAfter.tick}`);

// 4. every camera call at the scene's own rate
const cams = j.cams.filter((c) => c.rate === 12);
let recOk = 0, creditOk = 0, timeExact = 0, timePrev = 0, timeBad = 0;
for (const c of cams) {
  const st = scriptStateAt(states, table, clock, c.vt);
  if (st.camera === c.rec) recOk++;
  if (st.credit === c.step) creditOk++;
  const base = setCamTick(st.cameraStart, st.cameraRate);
  if (sceneTime(c.tick - base, st.cameraRate) === c.time) timeExact++;
  else if (sceneTime(c.tick - base - 1, st.cameraRate) === c.time) timePrev++;
  else timeBad++;
}
check(recOk === cams.length, `camera record: ${recOk}/${cams.length} calls match the script's last SetCam`);
check(creditOk >= cams.length - 1, `credit count: ${creditOk}/${cams.length} camera calls match the script's showcredit count (1 sits inside MUSIC_START's +-0.02 s)`);
check(timeBad === 0, `camera time argument: ${timeExact} calls == sceneTime(tick, rate), ${timePrev} == sceneTime(tick-1, rate), ${timeBad} other`);

// 5. the reference frame's own camera call
const ref = cams.find((c) => Math.abs(c.vt - 22.048456983092212) < 1e-9);
const st = scriptStateAt(states, table, clock, ref.vt);
const t = cameraTime(st, ref.tick);
check(st.scene === 'scene1.exp' && st.camera === 5 && st.cameraStart === 0 && st.cameraRate === 12,
      `reference call vt ${ref.vt.toFixed(6)}: scene ${st.scene}, record ${st.camera}, start ${st.cameraStart}, rate ${st.cameraRate}`);
check(st.credit === 1 && st.creditStep === 0, `credit count ${st.credit} -> picture step ${st.creditStep} (the capture's 0x132e82 ran step 0)`);
check(t === ref.time && t === sceneTime(ref.tick, 12),
      `cameraTime(state, tick ${ref.tick}) = ${t} = the demo's ${ref.time} (the driver's 492 * 12 * float32(0.01))`);
check(creditLevel(ref.r, ref.t0) === 0,
      `fade level at the reference call: creditLevel(r ${ref.r}, t0 ${ref.t0}) = ${creditLevel(ref.r, ref.t0)} (the capture's colour pass ran with eax 0)`);

console.log(fail ? `${fail} check(s) failed` : 'ALL EXACT');
process.exit(fail ? 1 : 0);
