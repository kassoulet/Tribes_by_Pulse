// tribesfi -- fftest.mjs's checks of the clock the pictures follow (js/smoothclock.js): at every refresh of a stretch of play, the
// picture on the canvas, that clock and the audio clock.
import { drawAt } from './live-node.mjs';

const REFRESH = 70.086;                                    // the player's highest picture rate, whatever the screen
// one place per scene where the picture moves all the time
const SPOTS = [['fade', 28], ['title', 38], ['scene2', 50], ['scene3', 63], ['scene4', 80], ['scene5', 95], ['scene6', 136], ['scene6', 190], ['eyetun', 197.2],
  ['eyepeop', 206], ['eyepeop', 230], ['travel', 254.3], ['scene7', 352], ['scene8', 400], ['girl', 457], ['scene9', 492], ['creds', 550]];

/** In the page: note every refresh for `secs` seconds.  Rows of [refresh time, smooth clock, audio clock, position, picture's hash] (s). */
const watch = (secs) => `new Promise((done) => { const rows = [], end = performance.now() + ${secs * 1000};
  (function look(stamp) { const c = clockSource(); if (stamp) rows.push([stamp / 1000, c.smooth, c.heard, c.picture, PLAYER.hash()]);
    if (performance.now() < end) requestAnimationFrame(look); else done(rows); })(); })`;

/** What the rows say: refreshes and new pictures a second, distance between the clocks (ms), steps backwards. */
function summary(rows) {
  const wall = rows.at(-1)[0] - rows[0][0], off = rows.filter((r) => r[1] !== null).map((r) => Math.abs(r[1] - r[2]) * 1000);
  let fresh = 0, back = 0;
  for (let i = 1; i < rows.length; i++) { if (rows[i][4] !== rows[i - 1][4]) fresh++; if ((rows[i][1] !== null && rows[i][1] < rows[i - 1][1]) || rows[i][3] < rows[i - 1][3]) back++; }
  return { refresh: (rows.length - 1) / wall, fresh: fresh / wall, mean: off.reduce((a, b) => a + b, 0) / off.length, worst: Math.max(...off), back };
}
const text = (s) => `clock ${s.mean.toFixed(1)} ms from the audio clock (worst ${s.worst.toFixed(1)}), ${s.back} steps back`;

export async function clockChecks({ ev, send, ctx, url, check, sleep, logs, node }) {
  const json = async (e) => JSON.parse(await ev(`(async () => JSON.stringify(await ${e}))()`));
  const open = async () => {
    await send('browsingContext.navigate', { context: ctx, url, wait: 'complete' });
    for (let i = 0; i < 100 && await ev('window.PLAYER && window.PLAYER.ready') !== true; i++) await sleep(200);
  };
  await open();
  for (let i = 0; i < 600 && await ev('PLAYER.preloaded()') !== true; i++) await sleep(200);
  await ev('PLAYER.seek(16)'); await ev('PLAYER.play()'); await sleep(3000);

  // every scene: a new picture at every refresh (at most 70 a second); some of them again as jumps
  let worst = 0, sum = 0;
  for (const [mode, t] of SPOTS) {
    await ev(`PLAYER.seek(${t})`);
    await sleep(mode === 'eyetun' ? 150 : 700);
    const rows = await json(watch(mode === 'eyetun' ? 1.5 : 3)), s = summary(rows), want = Math.min(s.refresh, REFRESH);
    await ev('PLAYER.pause()');
    const some = rows.filter((r, i) => i % 12 === 5);
    const again = await json(JSON.stringify(some.map((r) => r[3])) + '.map((t) => { PLAYER.seek(t); return PLAYER.hash(); })');
    const equal = some.filter((r, i) => r[4] === again[i]).length;
    await ev('PLAYER.play()');
    worst = Math.max(worst, s.worst); sum += s.mean;
    check(s.fresh > want * 0.95 && s.back === 0 && s.worst < 60 && equal === some.length,
          `${mode} at ${t} s: ${s.fresh.toFixed(1)} new pictures/s at ${s.refresh.toFixed(1)} refreshes/s, ${text(s)}; ${equal}/${some.length} equal a jump to their time`);
  }
  console.log(`     all scenes: ${(sum / SPOTS.length).toFixed(1)} ms from the audio clock on average, worst ${worst.toFixed(1)} ms`);

  // no drift: the signed distance at the start and at the end of 40 s
  await ev('PLAYER.seek(90)'); await sleep(1500);
  const long = await json(watch(40)), n = Math.round(long.length / 8), signed = (rows) => rows.reduce((a, r) => a + r[1] - r[2], 0) / rows.length * 1000;
  const from = signed(long.slice(0, n)), to = signed(long.slice(-n));
  check(Math.abs(from) < 10 && Math.abs(to) < 10 && Math.abs(to - from) < 5, `40 s of play: ${from.toFixed(1)} ms from the audio clock at first, ${to.toFixed(1)} ms at the end; ${text(summary(long))}`);

  // pause shows the picture of the time it stops at (node's), play goes on, a jump lands
  await ev('PLAYER.pause()');
  const p = await json('({ t: PLAYER.state().position, h: PLAYER.hash() })');
  check(drawAt(node, p.t).hash === p.h, `pause at ${p.t.toFixed(3)} s: node's picture of that time`);
  await sleep(1500);
  for (const [what, act] of [['after play', 'PLAYER.play()'], ['after a jump to part 2', 'PLAYER.seek(400)'], ['after a jump to before the music', 'PLAYER.seek(5)'], ['after a jump back', 'PLAYER.seek(50)']]) {
    const rows = await json(`(() => { ${act}; return ${watch(1.5)}; })()`), s = summary(rows), from = rows[0][3], gone = rows.at(-1)[3] - from, wall = rows.at(-1)[0] - rows[0][0];
    check(s.back === 0 && s.worst < 60 && gone > wall - 0.35 && gone < wall + 0.05 && (!what.endsWith('music') || from < 6), `${what}: from ${from.toFixed(2)} s, ${gone.toFixed(2)} s in ${wall.toFixed(2)} s, ${text(s)}`);
  }

  // a page nobody looks at gets hardly any refreshes; on return the picture must be where the sound is
  const other = (await send('browsingContext.create', { type: 'tab' })).result.context;
  await send('browsingContext.activate', { context: other });
  await sleep(4000);
  const hidden = await ev('document.hidden');
  await send('browsingContext.activate', { context: ctx });
  let s = summary(await json(watch(1.5)));
  await send('browsingContext.close', { context: other });
  check(hidden === true && s.worst < 60 && s.back === 0, `4 s behind another tab (hidden: ${hidden}): ${text(s)}`);

  // a page that blocks for a second
  s = summary(await json(`(() => { const t = performance.now(); while (performance.now() - t < 1000); return ${watch(1)}; })()`));
  check(s.worst < 1100 && s.back === 0, `after a second without a refresh: ${text(s)}`);

  // the sound stops and comes back: the picture waits
  let rows = await json(`(async () => { const w = ${watch(4)}; await window.__audio.suspend(); setTimeout(() => window.__audio.resume(), 1500); return w; })()`);
  s = summary(rows);
  check(s.back === 0 && s.worst < 130 && Math.abs(signed(rows.slice(-30))) < 25, `the sound stops for 1.5 s: ${text(s)}; at the end ${signed(rows.slice(-30)).toFixed(1)} ms`);

  // the sound starts late: 3 s on the wall clock, then the module from where the picture is
  await open();
  await ev('window.__holdAudio = true');
  await ev('PLAYER.seek(30)'); await ev('PLAYER.play()');
  await sleep(3000);
  const before = await json('clockSource()');
  rows = await json(`(() => { window.__holdAudio = false; window.__audio.resume(); return ${watch(2.5)}; })()`);
  s = summary(rows);
  const after = await json('clockSource()'), row = await json(`PLAYER.rowAt(${after.renderedTime - 0.5 / after.rate})`);
  check(before.source === 'wall (no audio)' && after.source === 'music' && rows[0][3] > 31 && s.back === 0 && row.order === after.order && row.row === after.row && Math.abs(signed(rows.slice(-30))) < 25,
        `the sound starts late: ${before.source} to ${rows[0][3].toFixed(2)} s, then ${after.source}, picture ${rows.at(-1)[3].toFixed(2)} s 2.5 s later, ${s.back} steps back; at the end ${signed(rows.slice(-30)).toFixed(1)} ms`);
  await ev('PLAYER.pause()');
  check(logs.length === 0, `no console errors in the clock's checks (${logs.length})`);
}

/** Runs before the page's own code: the AudioContext as window.__audio, and one that stays silent while window.__holdAudio is set. */
export const AUDIO_HOOK = `() => { const Real = window.AudioContext;
  window.AudioContext = class extends Real {
    constructor(...a) { super(...a); window.__audio = this; if (window.__holdAudio) super.suspend(); }
    resume() { return window.__holdAudio ? Promise.resolve() : super.resume(); } }; }`;
