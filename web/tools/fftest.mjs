// Headless Firefox check of the player (no Chrome on this machine; snap Firefox over WebDriver BiDi, the same plumbing
// as acme_303/web/tools/fftest.mjs).
//
//   cd web && python3 -m http.server 8123 &
//   node web/tools/fftest.mjs http://127.0.0.1:8123/index.html
//
// Checks: the page loads without console errors, the canvas backing store is the original's 320x200 while the element
// is laid out at 4:3 (the DOS pixel is not square), the live renderer's canvas at fixed times equals the node-rendered
// frames (FNV-1a of the canvas' RGBA; all those frames are 64000/64000 against the emulator), load gaps hold the last
// live frame (no captured frames are shipped), pause freezes the clock, play advances it.  Snap Firefox cannot read the host /tmp, so the profile goes under ~/snap/firefox/common.
import { spawn } from 'child_process';
import fs from 'fs';
import net from 'net';
import os from 'os';
import path from 'path';
import { part2Checks, part2MusicChecks } from './ff-part2.mjs';
import { clockChecks, AUDIO_HOOK } from './ff-clock.mjs';
import { makeLive, drawAt } from './live-node.mjs';

const url = process.argv[2], QUICK = process.argv.includes('--quick');       // --quick: part 1's jumps and playing only
const CLOCK = process.argv.includes('--clock');            // --clock: only the picture clock (ff-clock.mjs)
const HZ = Number((process.argv.find((a) => a.startsWith('--hz=')) || '').slice(5));      // --hz=144: a screen of another refresh rate
if (!url) { console.error('usage: node web/tools/fftest.mjs URL'); process.exit(2); }
// a port nobody listens on: another headless Firefox there would answer in place of ours
let port;
do port = 9900 + Math.floor(Math.random() * 90);
while (await new Promise((r) => { const c = net.connect(port, '127.0.0.1', () => { c.destroy(); r(true); }).on('error', () => r(false)); }));
const snapDir = path.join(os.homedir(), 'snap/firefox/common');
const prof = fs.mkdtempSync(path.join(fs.existsSync(snapDir) ? snapDir : os.tmpdir(), 'ffprof-'));
// autoplay allowed, so the script-called play() can start the AudioContext (the music clock is checked below)
fs.writeFileSync(path.join(prof, 'user.js'), 'user_pref("browser.shell.checkDefaultBrowser", false);\n' +
  'user_pref("media.autoplay.default", 0);\nuser_pref("media.volume_scale", "0.0");\nuser_pref("media.autoplay.blocking_policy", 0);\n' + (HZ ? `user_pref("layout.frame_rate", ${HZ});\n` : ''));
const ff = spawn('firefox', ['--headless', '--no-remote', '--profile', prof, `--remote-debugging-port=${port}`, '--width=1100', '--height=900'], { stdio: 'ignore' });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let ws;
for (let i = 0; i < 100 && !ws; i++) {
  await sleep(300);
  try {
    const w = new WebSocket(`ws://127.0.0.1:${port}/session`);
    await new Promise((ok, ko) => { w.onopen = ok; w.onerror = ko; });
    ws = w;
  } catch {}
}
if (!ws) { console.log('could not connect to firefox'); ff.kill(); process.exit(1); }

let id = 0;
const pend = new Map(), logs = [];
ws.onmessage = (m) => {
  const d = JSON.parse(m.data);
  if (d.id && pend.has(d.id)) { pend.get(d.id)(d); pend.delete(d.id); }
  else if (d.method === 'log.entryAdded' && d.params.level === 'error') logs.push(d.params.text);
};
const send = (method, params = {}) => new Promise((r) => { const i = ++id; pend.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
let ctx = null, answer = null;
for (let i = 0; i < 20 && !ctx; i++) {          // the port answers a little before the browser has its first window
  if (i) await sleep(300);
  if (i === 0 || answer.error === 'invalid session id') answer = await send('session.new', { capabilities: {} });
  answer = await send('browsingContext.getTree', {});
  ctx = answer.result?.contexts?.[0]?.context ?? null;
}
if (!ctx) { console.log('no page in firefox: ' + JSON.stringify(answer)); ff.kill(); process.exit(1); }
await send('session.subscribe', { events: ['log.entryAdded'] });
await send('script.addPreloadScript', { functionDeclaration: AUDIO_HOOK });
const ev = async (e) => {
  const r = await send('script.evaluate', { expression: e, target: { context: ctx }, awaitPromise: true, resultOwnership: 'none' });
  if (r.error || r.result?.type === 'exception') console.log('     page error: ' + (r.message || r.result?.exceptionDetails?.text) + ' in ' + e.slice(0, 80));
  if (r.error || r.result?.type === 'exception') return { err: r.message || r.result?.exceptionDetails?.text };
  const v = r.result.result;
  return v.type === 'undefined' || v.type === 'null' ? null : v.value;
};

let fails = 0;
async function finish() {
  console.log(fails ? `FAILED: ${fails} check(s)` : 'ALL CHECKS PASSED');
  ff.kill();
  await sleep(1500);
  fs.rmSync(prof, { recursive: true, force: true });
  process.exit(fails ? 1 : 0);
}
const check = (ok, msg) => { console.log((ok ? 'ok   ' : 'FAIL ') + msg); if (!ok) fails++; };

const withQ = (u, q) => u + (u.includes('?') ? '&' : '?') + q;
await send('browsingContext.navigate', { context: ctx, url, wait: 'complete' });
let up = false;
for (let i = 0; i < 60; i++) { await sleep(250); if (await ev('window.PLAYER && window.PLAYER.ready') === true) { up = true; break; } }
const err = await ev('window.PLAYER && window.PLAYER.error');
check(up, `player ready${err ? '' : ''}` + (err ? ` (error: ${err})` : ''));
check(logs.length === 0, `no console errors${logs.length ? ': ' + logs.join(' | ') : ''}`);
if (!up) { ff.kill(); process.exit(1); }

const box = JSON.parse(await ev(`(() => { const c = document.getElementById('screen');
  const r = c.getBoundingClientRect();
  return JSON.stringify({ w: r.width, h: r.height, cw: c.width, ch: c.height }); })()`));
check(box.cw === 320 && box.ch === 200, `canvas backing store ${box.cw}x${box.ch} (the original's 320x200)`);
const aspect = box.w / box.h;
check(Math.abs(aspect - 4 / 3) < 0.005, `displayed box ${box.w.toFixed(1)}x${box.h.toFixed(1)} = ${aspect.toFixed(4)} (4:3 = 1.3333, DOS pixels are 1.2x taller than wide)`);

const st0 = JSON.parse(await ev('JSON.stringify(PLAYER.state())'));
check(st0.liveFrames > 0 && !st0.liveError, `live renderer loaded: ${st0.liveFrames} frames` + (st0.liveError ? ` (error: ${st0.liveError})` : ''));

// Jumps all over part 1, back and forth: the page must show what the same modules draw in node, where they are compared with the
// original (test-loadmodel.mjs, test-measured.mjs, test-fastref.mjs).
const node = await makeLive();
if (CLOCK) { await clockChecks({ ev, send, ctx, url, check, sleep, logs, node }); await finish(); }
const spots1 = [15.2, 18.7, 22.1, 27.0, 27.2, 30, 33, 35.29, 35.31, 36, 38.2, 41, 44.1, 44.2, 49.4, 55, 61, 62, 66, 70.7, 70.9, 74.04, 74.06, 77, 81, 85,
  88, 93.3, 97, 101, 106.7, 110, 115, 119, 123, 128, 130.5, 135, 141, 143.8, 148, 152.7, 153.6, 155, 158, 161.6, 165, 172, 182, 188.3, 193, 197.2, 199,
  201.6, 203, 215, 227.3, 230, 241, 244.7, 246];
spots1.sort((a, b) => (a * 7919) % 101 - (b * 7919) % 101);
let equal1 = 0;
for (const t of spots1) {
  const want = drawAt(node, t).hash;
  await ev(`PLAYER.seek(${t})`);
  const h = await ev('PLAYER.hash()');
  if (h === want) equal1++; else check(false, `${t} s: ${h}, node draws ${want}`);
}
check(equal1 === spots1.length, `part 1: ${equal1}/${spots1.length} seeks, shuffled, equal node's pictures`);

// the timeline: the script line the demo was on, from the module's row clock (measured against the emulator in
// test-timeline.mjs; vt 35.60 was order 2 row 34 - the `2 32 TitleParticles` line)
const tl = JSON.parse(await ev('JSON.stringify(PLAYER.timeline())'));
check(tl && tl.entries.length === 63, `timeline: ${tl ? tl.entries.length : 0} script lines, ends at ` +
      `${tl ? tl.end.toFixed(2) : '-'} s`);
await ev('PLAYER.seek(35.60)');
await sleep(150);
const at = JSON.parse(await ev('JSON.stringify(PLAYER.state())'));
check(at.entry && at.entry.cmd === 'titleparticles' && at.entry.scene === 'scene1.exp',
      `timeline at 35.60 s: (${at.entry ? at.entry.order : '?'},${at.entry ? at.entry.row : '?'}) ` +
      `${at.entry ? at.entry.cmd : '-'} in ${at.entry ? at.entry.scene : '-'}`);

// pause and play
await ev('PLAYER.seek(10.0)');
const intro = JSON.parse(await ev('JSON.stringify(PLAYER.state())'));
check(intro.source === 'intro', `10.00 s shows the intro picture (${intro.source})`);
await ev('PLAYER.seek(248.0)');
const hs = JSON.parse(await ev('JSON.stringify(PLAYER.state())'));
check(hs.source === 'live' && hs.live && hs.live.mode === 'handy1', `248.00 s shows ShowHandy1's still (${hs.live && hs.live.mode})`);

await ev('PLAYER.seek(22.10)');
await ev('PLAYER.pause()');
const a1 = (await ev('JSON.stringify(PLAYER.state())'));
await sleep(700);
const a2 = (await ev('JSON.stringify(PLAYER.state())'));
check(JSON.parse(a1).position === JSON.parse(a2).position && JSON.parse(a2).playing === false,
      `pause: clock frozen at ${JSON.parse(a2).position.toFixed(3)} s`);
await ev('PLAYER.play()');
await sleep(600);
const a3 = JSON.parse(await ev('JSON.stringify(PLAYER.state())'));
check(a3.position > JSON.parse(a2).position && a3.playing === true, `play: clock advanced to ${a3.position.toFixed(3)} s`);
await ev('PLAYER.pause()');
await ev(`PLAYER.seek(1000)`);
const end = JSON.parse(await ev('JSON.stringify(PLAYER.state())'));
check(Math.abs(end.position - end.duration) < 1e-9, `seek clamps to the end (${end.position.toFixed(2)} s)`);

// the music (Session 102): BEGIN.XM through libopenmpt from MUSIC_START.  Before it the clock is the wall clock; while it
// plays the picture follows the music, and libopenmpt's (order,row) equals the port's row clock at the mapped time.
async function musicChecks(wantRate) {
  await ev('PLAYER.seek(5.0)');
  await ev('PLAYER.play()');
  await sleep(2500);
  let cs = JSON.parse(await ev('JSON.stringify(clockSource())'));
  check(cs.audio === 'ready' && cs.source === 'wall', `5.0 s + play (before the music): audio ${cs.audio} ${cs.error || ''}, clock ${cs.source}`);
  await ev('PLAYER.seek(14.2)');
  await sleep(2500);
  cs = JSON.parse(await ev('JSON.stringify(clockSource())'));
  check(cs.source === 'music' && cs.picture > 15.0, `crossing MUSIC_START while playing starts the module: clock ${cs.source}, picture ${cs.picture.toFixed(3)} s, music ${cs.musicPos.toFixed(3)} s`);
  console.log(`     ctx ${cs.ctx} at ${cs.rate} Hz, latency ${(cs.latency * 1000).toFixed(1)} ms, libopenmpt duration ${cs.libopenmptDuration}, row model's song end ${cs.songEnd}`);
  // libopenmpt's duration is its own estimate at 48 kHz whatever the output rate (237.40775 s at 44.1 kHz too, Session
  // 102), so it can only be compared with the model at 48 kHz; at 44.1 kHz the rows themselves are the check
  if (cs.rate === 48000) check(Math.abs(cs.libopenmptDuration - cs.songEnd) < 0.002, `libopenmpt's duration equals the row model's (whole-sample ticks) song end: ${cs.libopenmptDuration} vs ${cs.songEnd}`);
  else check(cs.rate === wantRate, `context rate ${cs.rate} Hz as asked; row model's song end ${cs.songEnd} s (libopenmpt's 48 kHz estimate ${cs.libopenmptDuration})`);
  for (const t of [30.0, 90.0, 150.0, 200.0, 240.0]) {
    await ev(`PLAYER.seek(${t})`);
    await sleep(1500);
    const c = JSON.parse(await ev('JSON.stringify(clockSource())'));
    const mapped = JSON.parse(await ev(`JSON.stringify(PLAYER.rowAt(${c.renderedTime}))`));
    const atPic = JSON.parse(await ev(`JSON.stringify(PLAYER.rowAt(${c.picture}))`));
    const st = JSON.parse(await ev('JSON.stringify(PLAYER.state())'));
    check(c.source === 'music' && c.picture > t && c.picture < t + 2.5 && st.playing,
          `seek ${t.toFixed(1)} s while playing: clock ${c.source}, picture ${c.picture.toFixed(3)} s`);
    check(mapped && mapped.order === c.order && mapped.row === c.row,
          `  libopenmpt at ${(c.musicPos || 0).toFixed(3)} s is on ${c.order}:${c.row}, the port's row clock at the last block's demo time ${c.renderedTime === null ? '-' : c.renderedTime.toFixed(3)} s is ${mapped && mapped.order}:${mapped && mapped.row}` +
          ` (picture's row ${atPic.order}:${atPic.row})`);
  }
  // the end of part 1 (TheEnd, the original stops the music there): the module changes to part 2's.  (The stop at the end of the
  // demo, which this check covered while part 1 was all there was, is in ff-part2.mjs.)
  const part2Start = await ev('PLAYER.parts()[1].start');
  await ev('PLAYER.seek(251.6)');
  await sleep(2500);
  const e1 = JSON.parse(await ev('JSON.stringify(clockSource())'));
  const es = JSON.parse(await ev('JSON.stringify(PLAYER.state())'));
  await sleep(400);
  const e2 = JSON.parse(await ev('JSON.stringify(clockSource())'));
  check(es.playing && es.position > part2Start && es.position < part2Start + 2.5 && e1.module === 'ALEX.XM' && e1.source === 'music' && e2.musicPos > e1.musicPos,
        `playing over part 1's end goes on in ${e1.module} (${es.position.toFixed(3)} s, music ${e1.musicPos.toFixed(3)} -> ${e2.musicPos.toFixed(3)} s)`);
  await ev('PLAYER.seek(240.0)');
  await ev('PLAYER.play()');
  await sleep(1000);
  // sustained play (no seek): 8 s from 100 s, sampled every 0.5 s; the picture must advance with the wall clock and
  // sit on the music: picture = last block's demo time - one block - latency + context time since that block's message,
  // so it stays within a block + latency + message delay of the last rendered block, either side (|d| < 0.1 s + the
  // context's reported output latency: Session 103 saw 105-159 ms latencies and lags up to 0.159 s, on HEAD too)
  await ev('PLAYER.seek(100.0)');
  await sleep(800);
  const smp = [];
  for (let i = 0; i < 16; i++) {
    smp.push(JSON.parse(await ev('JSON.stringify({w: performance.now() / 1000, c: clockSource()})')));
    await sleep(500);
  }
  const dw = smp.at(-1).w - smp[0].w, dp = smp.at(-1).c.picture - smp[0].c.picture;
  const lags = smp.map((x) => x.c.renderedTime - x.c.picture);
  const mono = smp.every((x, i) => !i || x.c.picture >= smp[i - 1].c.picture);
  check(smp.every((x) => x.c.source === 'music') && mono && Math.abs(dp / dw - 1) < 0.02 && Math.max(...lags.map(Math.abs)) < 0.1 + (cs.latency || 0),
        `8 s of play from 100 s: picture advanced ${dp.toFixed(3)} s in ${dw.toFixed(3)} s wall (rate ${(dp / dw).toFixed(4)}), monotonic ${mono}, ` +
        `last rendered block minus picture ${Math.min(...lags).toFixed(3)}..${Math.max(...lags).toFixed(3)} s`);
  const rs = JSON.parse(await ev('JSON.stringify(clockSource())'));
  check(rs.resyncs === 0, `every libopenmpt row change fell where the whole-sample tick model puts it (+-1 ms): ${rs.resyncs} resyncs`);
  await ev('PLAYER.pause()');
  await sleep(300);   // pause is a message to the audio thread: blocks rendered before it arrives still report their position
  const p1 = JSON.parse(await ev('JSON.stringify(clockSource())'));
  await sleep(600);
  const p2 = JSON.parse(await ev('JSON.stringify(clockSource())'));
  check(p1.source === 'paused' && p1.musicPos === p2.musicPos, `pause stops the module (music ${p1.musicPos.toFixed(3)} -> ${p2.musicPos.toFixed(3)} s)`);
}
if (!QUICK) await musicChecks(48000);

// Every scene of part 1 played: pictures a second, and the pictures seen while playing against jumps to the same times.
async function playChecks() {
  await ev('PLAYER.seek(16)');
  await ev('PLAYER.play()');
  await sleep(2500);
  for (const [mode, t] of [['fade', 16], ['fade', 28], ['title', 35.4], ['title', 40], ['scene2', 50], ['scene3', 63], ['scene4', 74.3], ['scene4', 84], ['scene5', 95], ['scene5', 106],
                           ['scene5', 122], ['scene6', 136], ['scene6', 153], ['scene6', 190], ['eyetun', 197.1], ['eyepeop', 206], ['eyepeop', 230], ['eyepeop', 239]]) {
    const secs = mode === 'eyetun' ? 1.6 : 3;
    await ev(`PLAYER.seek(${t})`);
    await sleep(700);
    const a = JSON.parse(await ev('(() => { PLAYER.played(true); return JSON.stringify({ w: performance.now(), p: PLAYER.state().position }); })()'));
    await sleep(secs * 1000);
    const b = JSON.parse(await ev('JSON.stringify({ w: performance.now(), p: PLAYER.state().position, all: PLAYER.played() })'));
    const s = b.all[mode] || { painted: 0, late: 0, ms: 0, worst: 0, gap: 0 }, wall = (b.w - a.w) / 1000, rate = (b.p - a.p) / wall;
    // the same place again, noting what is on the screen at every refresh
    const seen = JSON.parse(await ev(`new Promise((done) => { PLAYER.seek(${t}); const seen = []; let last = null; const end = performance.now() + 900;
      (function look() { const s = PLAYER.state(); if (s.picture !== last && s.live) { last = s.picture; seen.push([s.position, PLAYER.hash()]); }
        if (performance.now() < end) requestAnimationFrame(look); else done(JSON.stringify(seen)); })(); })`));
    await ev('PLAYER.pause()');
    seen.sort((x, y) => (x[0] * 7919) % 13 - (y[0] * 7919) % 13);
    const again = JSON.parse(await ev(`JSON.stringify(${JSON.stringify(seen.map((x) => x[0]))}.map((t) => { PLAYER.seek(t); return PLAYER.hash(); }))`));
    const equal = seen.filter((x, i) => x[1] === again[i]).length;
    check(Math.abs(rate - 1) < 0.03 && s.painted / wall > 30 && s.late <= s.painted * 0.05 && equal === seen.length && seen.length > 15,
          `${mode} from ${t} s: ${(s.painted / wall).toFixed(1)} pictures/s, ${s.late} of ${s.painted} later than 50 ms (longest gap ${s.gap.toFixed(0)}), ` +
          `${(s.ms / s.painted).toFixed(1)} ms each (worst ${s.worst.toFixed(0)}), clock rate ${rate.toFixed(3)}; ${equal}/${seen.length} played pictures equal a jump to their time`);
    await ev('PLAYER.play()');
  }
  await ev('PLAYER.pause()');
}
await playChecks();
if (QUICK) await finish();

// The frames derived from the script (js/render/loadmodel.js) carry the same (record, time) values as captured ones where both exist, so
// those captures must come out again at their new times.
for (const [mode, rec, time, want, label] of [['scene2', 0, 112.31999969482422, 1973706742, 'fbS2a'],
                                               ['scene3', 0, 2.3999998569488525, 1654902647, 'fbS3a'],
                                               ['scene4', 0, 0.11999999731779099, 1170452517, 'fbS4a'],
                                               ['scene5', 0, 16.279998779296875, 1821956291, 'fbS5a'],
                                               ['scene6', 0, 5.87999963760376, 1795606875, 'fbS6a']]) {
  const vts = JSON.parse(await ev(`JSON.stringify(PLAYER.findLive('${mode}', ${rec}, ${time}))`));
  if (!vts.length) { check(false, `fast table has a ${mode} frame at record ${rec}, t=${time}`); continue; }
  await ev(`PLAYER.seek(${vts[0] + 0.002})`);
  await sleep(300);
  const st = JSON.parse(await ev('JSON.stringify(PLAYER.state())'));
  const h = await ev('PLAYER.hash()');
  check(st.source === 'live' && st.live && st.live.mode === mode && st.live.model === 'fast' && st.live.time === time,
        `fast: ${mode} record ${rec} t=${time} is a derived frame at ${vts[0].toFixed(3)} s (${st.live && st.live.model})`);
  check(h === want, `fast: that frame's pixels equal the node-rendered ${label} (${h} vs ${want})`);
}
// each scene starts at its Play row at scene time 0; between Init and Play the picture before it stays (scenes 3, 5, 6)
for (const [t, mode, first] of [[14.935, 'fade', true], [16.0, 'fade'], [44.195, 'scene2', true], [61.90, 'scene2'], [61.973, 'scene3', true], [62.50, 'scene3'],
                                [70.862, 'scene4', true], [87.90, 'scene4'], [87.945, 'scene5', true], [130.35, 'scene5'], [130.445, 'scene6', true], [132.0, 'scene6']]) {
  await ev(`PLAYER.seek(${t})`);
  const st = JSON.parse(await ev('JSON.stringify(PLAYER.state())')), L = st.live || {};
  const held = L.mode !== undefined && [61.90, 87.90, 130.35].includes(t);
  check(st.source === 'live' && L.mode === mode && L.held === held && (held || L.model === 'fast') && (!first || L.time === 0),
        `fast: ${t.toFixed(3)} s ${held ? 'still shows' : 'is drawn as'} ${mode} (record ${L.record}, t=${L.time})`);
}
await ev('PLAYER.seek(14.85)');
check(JSON.parse(await ev('JSON.stringify(PLAYER.state())')).source === 'intro', 'fast: 14.85 s still shows the intro picture');
await ev('PLAYER.seek(197.0)');
check(JSON.parse(await ev('JSON.stringify(PLAYER.state())')).live.mode === 'cleared' && await ev('PLAYER.hash()') === 4117114309, 'fast: 197.00 s is black, as the loader of eyetun leaves it');
// eyetun from its Play row (Session 107): derived frames against the hashes node gives for them, twice, after jumps from other
// pictures (they must not show through); then its last frame stays up until eyepeop's first
for (const [t, time, want] of [[197.11, 0, 2323371874], [199.22, 211, 1903394785], [61.74, null, null], [198.11, 100, 1995737542], [201.50, 249, 3412785453]]) {
  await ev(`PLAYER.seek(${t})`);
  const st = JSON.parse(await ev('JSON.stringify(PLAYER.state())')), h = await ev('PLAYER.hash()');
  if (time !== null) check(st.live && st.live.mode === 'eyetun' && st.live.time === time && st.live.held === t > 199.8 && h === want,
        `fast: ${t.toFixed(2)} s is eyetun t=${st.live && st.live.time}${st.live && st.live.held ? ', held' : ''} (${h} vs ${want})`);
}
await ev('PLAYER.seek(201.560)');
check(JSON.parse(await ev('JSON.stringify(PLAYER.state())')).live.mode === 'eyepeop', 'fast: 201.560 s is eyepeop');
// the depth-of-field stretch (js/render/dof.js): kidtogirldof1's first frame (level 0) is the 179.45 s fbcap capture
// (flip 179.4707), hash of the capture's own pixels 3119656091
// Session 103 capture run fbDof.json: every captured cross-fade frame is exact at one level (test-dof.mjs); here the
// player's frames at those levels against the captures' own hashes
for (const [phase, level, want] of [['kid', 11, 4217755091], ['kid', 144, 2424861869], ['kid', 243, 2720600265],
                                    ['girl', 15, 1213130767], ['girl', 205, 316174066]]) {
  const vts = JSON.parse(await ev(`JSON.stringify(PLAYER.findDof('${phase}', ${level}))`));
  if (!vts.length) { check(false, `fast: a DOF ${phase} frame at level ${level}`); continue; }
  await ev(`PLAYER.seek(${vts[0] + 0.002})`);
  await sleep(300);
  const st = JSON.parse(await ev('JSON.stringify(PLAYER.state())'));
  const h = await ev('PLAYER.hash()');
  check(st.live && st.live.mode === 'dof' && st.live.time === level && h === want,
        `fast: DOF ${phase} level ${level} at ${vts[0].toFixed(3)} s equals the fbcap capture (${h} vs ${want})`);
}
for (const [t, phase, want] of [[179.33, 'girl', 3119656091], [172.00, 'kid', null]]) {
  await ev(`PLAYER.seek(${t})`);
  await sleep(300);
  const st = JSON.parse(await ev('JSON.stringify(PLAYER.state())'));
  const h = await ev('PLAYER.hash()');
  check(st.source === 'live' && st.live && st.live.mode === 'dof' && (want === null || h === want),
        `fast: ${t.toFixed(2)} s drawn as the DOF ${phase} cross-fade (level ${st.live && st.live.time}${want === null ? '' : `, hash ${h} vs ${want}`})`);
}
await ev('PLAYER.seek(10.0)');
await sleep(150);
check(JSON.parse(await ev('JSON.stringify(PLAYER.state())')).source === 'intro', 'fast: 10.00 s still shows the intro picture');
check(logs.length === 0, `no console errors on the default page (${logs.length})`);
await part2Checks({ ev, check, sleep, logs, part1: { t: 143.80, hash: drawAt(node, 143.80).hash } });
await part2MusicChecks({ ev, check, sleep, logs });
// The music clock once more, both parts, at the sample rates the page may meet (the whole-sample ticks differ: at 44.1 kHz BEGIN.XM runs
// 237.264 s instead of 237.408 s).  Each page is fresh, so the first jump into eyepeop has to replay its trail (seconds), and the
// module must still start at the time asked for.  That was the "clock jump at 44.1 kHz" of Session 102: the module used to be
// started before the replay.  It happened at 48 kHz too, but the 48 kHz checks above come after jumps that had warmed the trail up.
for (const rate of [44100, 48000]) {
  await send('browsingContext.navigate', { context: ctx, url: withQ(url, `rate=${rate}`), wait: 'complete' });
  for (let i = 0; i < 60; i++) { await sleep(250); if (await ev('window.PLAYER && window.PLAYER.ready') === true) break; }
  await ev('PLAYER.seek(20)');
  await ev('PLAYER.play()');
  await sleep(2500);
  const cold = JSON.parse(await ev(`(() => { const t0 = performance.now(); PLAYER.seek(240); const w = performance.now();
    return new Promise((r) => setTimeout(() => { const c = clockSource(); r(JSON.stringify({ c, seek: w - t0, since: (performance.now() - w) / 1000 })); }, 700)); })()`));
  const gone = cold.c.picture - 240;
  check(cold.c.rate === rate && cold.c.source === 'music' && gone > 0.2 && gone < cold.since + 0.05,
        `${rate} Hz, first jump into eyepeop while playing: drawing took ${cold.seek.toFixed(0)} ms, ${cold.since.toFixed(2)} s later the clock is at ${cold.c.picture.toFixed(3)} s (asked: 240)`);
  if (rate === 44100) {
    await musicChecks(rate);
    await part2MusicChecks({ ev, check, sleep, logs });
  }
  check(logs.length === 0, `no console errors after the ${rate} Hz page (${logs.length})`);
}

// First jumps.  A page that has had no time to prepare anything: into eyepeop at once (its trail comes from up to 64 frames), against
// the emulator's captures; then one first jump per scene, each on a fresh page, and again on a page that was left paused until it had
// everything prepared.
const jumpTo = async (t) => JSON.parse(await ev(`(() => { const t0 = performance.now(); PLAYER.seek(${t}); return JSON.stringify({ ms: performance.now() - t0, hash: PLAYER.hash(), mode: PLAYER.state().live.mode }); })()`));
const fresh = async () => {
  await send('browsingContext.navigate', { context: ctx, url, wait: 'complete' });
  for (let i = 0; i < 300; i++) { await sleep(20); if (await ev('window.PLAYER && window.PLAYER.ready') === true) break; }
};
for (const t of [241, 230]) {
  const want = drawAt(node, t).hash;
  await fresh();
  const j = await jumpTo(t);
  check(j.hash === want && j.ms < 1500, `fresh page, first jump to ${t} s (eyepeop): ${j.ms.toFixed(0)} ms, node's picture (${j.hash} vs ${want})`);
}
const spots = [20, 43, 60, 65, 75, 110, 132, 172, 198, 243, 300, 390, 400.5, 420, 455, 500, 560], cold = [], warm = [];
for (const t of spots) { await fresh(); cold.push(await jumpTo(t)); }
await fresh();
let waited = 0;
for (; waited < 120 && await ev('PLAYER.preloaded()') !== true; waited += 0.5) await sleep(500);
check(await ev('PLAYER.preloaded()') === true, `a paused page has everything prepared after about ${waited.toFixed(0)} s`);
for (const t of spots) warm.push(await jumpTo(t));
console.log('     first jump, ms, fresh page -> prepared page: ' + spots.map((t, i) => `${t} s ${cold[i].mode} ${cold[i].ms.toFixed(0)} -> ${warm[i].ms.toFixed(0)}`).join(', '));
check(spots.every((_, i) => cold[i].hash === warm[i].hash), `the same ${spots.length} pictures on both`);
check(logs.length === 0, `no console errors during the jumps (${logs.length})`);

await clockChecks({ ev, send, ctx, url, check, sleep, logs, node });
await finish();
