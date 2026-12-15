// Headless Firefox check of the player (no Chrome on this machine; snap Firefox over WebDriver BiDi, the same plumbing
// as acme_303/web/tools/fftest.mjs).
//
//   cd web && python3 -m http.server 8123 &
//   node web/tools/fftest.mjs http://127.0.0.1:8123/index.html
//
// Checks: the page loads without console errors, the canvas backing store is the original's 320x200 while the element
// is laid out at 4:3 (the DOS pixel is not square), every frame in frames/manifest.json paints with exactly the pixels
// the port rendered in node (FNV-1a of the canvas' RGBA against the hash export-frames.mjs recorded), pause freezes the
// clock, play advances it.  Snap Firefox cannot read the host /tmp, so the profile goes under ~/snap/firefox/common.
import { spawn } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';

const url = process.argv[2];
if (!url) { console.error('usage: node web/tools/fftest.mjs URL'); process.exit(2); }
const port = 9900 + Math.floor(Math.random() * 90);
const snapDir = path.join(os.homedir(), 'snap/firefox/common');
const prof = fs.mkdtempSync(path.join(fs.existsSync(snapDir) ? snapDir : os.tmpdir(), 'ffprof-'));
fs.writeFileSync(path.join(prof, 'user.js'), 'user_pref("browser.shell.checkDefaultBrowser", false);\n');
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
await send('session.new', { capabilities: {} });
await send('session.subscribe', { events: ['log.entryAdded'] });
const ctx = (await send('browsingContext.getTree', {})).result.contexts[0].context;
const ev = async (e) => {
  const r = await send('script.evaluate', { expression: e, target: { context: ctx }, awaitPromise: true, resultOwnership: 'none' });
  if (r.error || r.result?.type === 'exception') return { err: r.message || r.result?.exceptionDetails?.text };
  const v = r.result.result;
  return v.type === 'undefined' || v.type === 'null' ? null : v.value;
};

let fails = 0;
const check = (ok, msg) => { console.log((ok ? 'ok   ' : 'FAIL ') + msg); if (!ok) fails++; };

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

const frames = JSON.parse(await ev('JSON.stringify(PLAYER.frames())'));
check(frames.length > 0, `${frames.length} verified frames in the manifest`);
const st0 = JSON.parse(await ev('JSON.stringify(PLAYER.state())'));
check(st0.liveFrames > 0 && !st0.liveError, `live renderer loaded: ${st0.liveFrames} measured scene-1 frames` + (st0.liveError ? ` (error: ${st0.liveError})` : ''));
// the live renderer at vt 22.10 must draw the same frame the port rendered in node for fb12 (record 5, t=59.04)
await ev('PLAYER.seek(22.10)');
await sleep(250);
const live22 = JSON.parse(await ev('JSON.stringify(PLAYER.state())'));
const liveHash = await ev('PLAYER.hash()');
check(live22.source === 'live' && live22.live && live22.live.record === 5 && Math.abs(live22.live.time - 59.04) < 1e-3,
      `22.10 s is drawn live by the port (record ${live22.live && live22.live.record}, t=${live22.live && live22.live.time}, ` +
      `credit step ${live22.live && live22.live.step}, fade level ${live22.live && live22.live.level})`);
check(liveHash === frames[0].hash, `live canvas pixels equal the port's node-rendered frame fb12 (${liveHash} vs ${frames[0].hash})`);
await ev('PLAYER.seek(24.0)');
await sleep(250);
const live24 = JSON.parse(await ev('JSON.stringify(PLAYER.state())'));
const hash24 = await ev('PLAYER.hash()');
check(live24.source === 'live' && hash24 !== liveHash, `24.0 s is a different live frame (record ${live24.live && live24.live.record}, t=${live24.live && live24.live.time})`);
let bad = 0, checked = 0;
for (const f of frames) {
  if (f.t >= 18.74 && f.t <= 35.40) continue;   // covered by the live renderer, checked above at 22.10
  await ev(`PLAYER.seek(${f.t})`);
  await sleep(150);
  const got = await ev('PLAYER.hash()');
  checked++;
  if (got !== f.hash) { bad++; console.log(`     t=${f.t}: canvas hash ${got} != port's ${f.hash}`); }
}
check(bad === 0, `still frames outside the live range paint what the port rendered in node (${checked - bad}/${checked})`);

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
// a time with no exact frame must show the emulator capture, and an exact frame must win where there is one
await ev('PLAYER.seek(35.60)');
const gs = JSON.parse(await ev('JSON.stringify(PLAYER.state())'));
check(gs.source === 'gold' && Math.abs(gs.sourceTime - 35.6) < 2,
      `35.60 s shows a captured frame (${gs.source} at ${gs.sourceTime} s)`);
await ev('PLAYER.seek(46.60)');
const xs = JSON.parse(await ev('JSON.stringify(PLAYER.state())'));
check(xs.source === 'gold' && Math.abs(xs.sourceTime - 46.6) < 2,
      `46.60 s (outside the live range) falls back to a captured frame (${xs.source} at ${xs.sourceTime} s)`);

await ev(`PLAYER.seek(${frames[0].t})`);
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

console.log(fails ? `FAILED: ${fails} check(s)` : 'ALL CHECKS PASSED');
ff.kill();
process.exit(fails ? 1 : 0);
