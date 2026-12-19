// tribesfi -- the last two scenes (eyetun.exp under 0x1195a0, eyepeop.exp under 0x118a30) and the hand pictures,
// replayed frame by frame from re/eyeref.py's run and compared with its flip captures.
//
// Every camera call from the first eyetun frame on is replayed in order (the eyepeop feedback trail makes a frame
// depend on the frames before it).  Per frame: render the scene at the probe's record and time, then
//   eyetun:  crossfadePage(page, page, B, tables, colour on A, dither on B, level) with B the heap block [0x1a1290]
//            (from the capture's setup dump) and level = eyetunLevel(tick of the 0x1159c0 call);
//   eyepeop: the InitHandy0 fade (handy0.jpg, dither on A, colour on B, level = handyLevel) while it runs, then the
//            zoom feedback blend while [0x1959a4] is set.
// The measured levels and ticks come from the capture's 0x1159c0 calls; the tool reports whether the port's level
// rule gives the same level, and renders with the port's own level.
//
// usage: node web/tools/test-eyes.mjs EYEREF.json [--measured-level]
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { Tp7 } from '../js/data/tp7.js';
import { parseUexp } from '../js/data/exp.js';
import { fillScene } from '../js/data/scenefill.js';
import { sceneCamera } from '../js/data/scenekeys.js';
import { TextureCache, bindMaterials, loadTexture } from '../js/data/mattex.js';
import { buildScene } from '../js/render/scenebuild.js';
import { CONSTS } from '../js/render/meshanim.js';
import { updateCamera } from '../js/render/camera.js';
import { renderSceneFrame } from '../js/render/sceneframe.js';
import { sceneLights } from '../js/render/scenelights.js';
import { buildFadeBuffer, T1_OFFSET } from '../js/render/fadeTables.js';
import { parseScript, tableOf, statesOf } from '../js/data/script.js';
import { parseXm, rowClock } from '../js/data/xmtiming.js';
import { scriptStateAt } from '../js/render/scenestate.js';
import { MUSIC_START } from '../js/data/xmtiming.js';
import { syncEvents, handAt, HAND_MESHES } from '../js/data/xmsync.js';
import { crossfadePage, rgbFrom565, zoomMap, freshFeedback, feedbackBlend, eyetunLevel, handyLevel }
  from '../js/render/pageblend.js';

const ROOT = path.resolve(import.meta.dirname, '..', '..');
const refPath = process.argv[2];
const useMeasured = process.argv.includes('--measured-level');
if (!refPath || !fs.existsSync(refPath)) { console.error('usage: node web/tools/test-eyes.mjs EYEREF.json'); process.exit(2); }
const ref = JSON.parse(fs.readFileSync(refPath, 'utf8'));
const tp7 = new Tp7(new Uint8Array(fs.readFileSync(path.join(ROOT, 'TRIBES.TP7'))));
const entries = parseScript(tp7.open('script.unr'));
const xm = parseXm(tp7.open('begin.xm'));
const states = statesOf(entries), table = tableOf(entries), clock = rowClock(xm);
const syncs = syncEvents(xm, clock);
const yellohnd = loadTexture(tp7, 'yellohnd.jpg').pixels;
const tab = buildFadeBuffer();
const DITHER = 0, COLOUR = T1_OFFSET;

const scenes = {};
function sceneOf(file) {
  if (!scenes[file]) {
    const parsed = parseUexp(tp7.open(file.toUpperCase()));
    const materials = bindMaterials(parsed.materials, new TextureCache(tp7));
    for (const b of materials) b.mode6d = 0;
    scenes[file] = { parsed, materials, scene: buildScene(fillScene(parsed), CONSTS, 0) };
  }
  return scenes[file];
}

const cams = ref.cams.slice().sort((a, b) => a.vt - b.vt);
const blends = ref.blends.slice().sort((a, b) => a.vt - b.vt);
const feedbacks = ref.feedbacks.slice().sort((a, b) => a.vt - b.vt);
const setups = ref.setups;
const events = ref.events;
console.log(`cams ${cams.length}, setups ${setups.length}, blends ${blends.length}, feedbacks ${feedbacks.length}, ` +
            `events ${events.map((e) => `${e.what}@${e.vt.toFixed(3)}`).join(' ')}, frames ${ref.frames.length}`);
for (const s of setups) console.log(`  setup vt ${s.vt.toFixed(4)} A ${s.eax.toString(16)} B ${s.edx.toString(16)} ` +
  `ebx ${s.ebx === s.t1254 ? 'dither' : s.ebx === s.t1258 ? 'colour' : s.ebx.toString(16)} ` +
  `ecx ${s.ecx === s.t1254 ? 'dither' : s.ecx === s.t1258 ? 'colour' : s.ecx.toString(16)}` +
  (s.b_crc !== undefined ? ` B crc ${s.b_crc.toString(16)}` : ''));

// B of the eyetun load (the setup whose B dump is the last one before the first eyetun frame)
const bufs = new Map();
for (const s of setups) if (s.b_zhex) bufs.set(s.edx, new Uint8Array(zlib.inflateSync(Buffer.from(s.b_zhex, 'hex'))));

const handy0 = rgbFrom565(loadTexture(tp7, 'handy0.jpg').pixels);
const handy1 = loadTexture(tp7, 'handy1.jpg').pixels;
const map = zoomMap(Number(process.env.ZOOMPC || 53));
let prev = freshFeedback();
const page = new Uint16Array(64000);
const inithandy = events.find((e) => e.what === 'inithandy0');
const showhandy = events.find((e) => e.what === 'showhandy1');
let handyT0 = null, handyOn = false, feedbackOn = true, curScene = null, eyetunB = null;

let levelOk = 0, levelBad = 0, fbOk = 0, fbBad = 0;
const rendered = [];   // { vt, page copy }
let bi = 0, fi = 0;
for (let k = 0; k < cams.length; k++) {
  const cam = cams[k];
  const next = k + 1 < cams.length ? cams[k + 1].vt : Infinity;
  const st = scriptStateAt(states, table, clock, cam.vt);
  // the scene being drawn: the script's scene, except across a load handoff the camera call still belongs to the
  // previous scene's driver; take the scene from the last Init passed by more than the load gap
  const file = st.scene;
  if (file !== 'eyetun.exp' && file !== 'eyepeop.exp') continue;
  if (file !== curScene) {
    curScene = file;
    if (file === 'eyepeop.exp') prev = freshFeedback();
    if (file === 'eyetun.exp') {
      const s = setups.filter((x) => x.vt <= cam.vt).pop();
      eyetunB = s ? bufs.get(s.edx) : null;
    }
  }
  if (inithandy && cam.vt > inithandy.vt && !handyOn && handyT0 === null) { handyOn = true; }
  const sc = sceneOf(file);
  const camRec = sceneCamera(sc.parsed.scenes[cam.rec]);
  updateCamera(camRec, cam.time);
  const handVt = process.env.HANDPREV ? (k > 0 ? cams[k - 1].vt : cam.vt) : cam.vt - Number(process.env.HANDD || 0);
  // HANDREF=1: the hand state measured by the capture's 0x118de8 / 0x118e20 hooks (last one at or before the camera call: the hook and the camera call of a pass share the vt)
  let hand = file === "eyepeop.exp" ? handAt(syncs, handVt - MUSIC_START) : 0;
  if (process.env.HANDREF && file === 'eyepeop.exp') {
    hand = 0;
    for (const e of events) if (e.vt <= cam.vt && (e.what === 'hand_on' || e.what === 'hand_off')) hand = e.what === 'hand_on' ? 1 : 0;
  }
  if (file === 'eyepeop.exp')
    for (let m = HAND_MESHES[0]; m < HAND_MESHES[1] && m < sc.scene.meshes.length; m++)
      sc.scene.meshes[m].flags28 = hand ? sc.scene.meshes[m].flags28 | 0x10 : sc.scene.meshes[m].flags28 & ~0x10;
  renderSceneFrame(page, sc.scene, camRec, sc.materials, {
    time: cam.time, stamp: 4, normalScale: 127, normalBias: 128,
    clear: file === 'eyetun.exp' ? null : 0, background: hand ? yellohnd : null,
    lights: sceneLights(sc.parsed.lights, cam.time),
  });
  while (bi < blends.length && blends[bi].vt < cam.vt) bi++;
  const myBlends = [];
  while (bi < blends.length && blends[bi].vt < next) myBlends.push(blends[bi++]);
  while (fi < feedbacks.length && feedbacks[fi].vt < cam.vt) fi++;
  let myFb = 0;
  while (fi < feedbacks.length && feedbacks[fi].vt < next) { myFb++; fi++; }
  if (file === 'eyetun.exp') {
    const b = myBlends[0];
    if (b) {
      const lv = eyetunLevel(b.tick);
      if (lv === b.level) levelOk++; else { levelBad++; if (levelBad <= 5) console.log(`  eyetun level vt ${b.vt.toFixed(4)} tick ${b.tick}: port ${lv}, measured ${b.level}`); }
      if (!process.env.NOBLEND) crossfadePage(page, page, eyetunB, tab, COLOUR, DITHER, useMeasured ? b.level : lv);
    }
  } else {
    if (handyOn) {
      const b = myBlends[0];
      if (handyT0 === null && b) handyT0 = b.t0;
      if (b) {
        const lv = handyLevel(b.tick, b.t0, cam.rate);
        if (lv === b.level) levelOk++; else { levelBad++; if (levelBad <= 5) console.log(`  handy level vt ${b.vt.toFixed(4)} tick ${b.tick} t0 ${b.t0}: port ${lv}, measured ${b.level}`); }
        crossfadePage(page, page, handy0, tab, DITHER, COLOUR, useMeasured ? b.level : lv);
      } else if (handyT0 !== null) { handyOn = false; feedbackOn = false; }
    }
    if (myFb && feedbackOn) fbOk++; else if (myFb || feedbackOn) { fbBad++; if (fbBad <= 5) console.log(`  feedback mismatch vt ${cam.vt.toFixed(4)}: capture ${myFb}, port ${feedbackOn}`); }
    if (myFb) feedbackBlend(page, prev, map);
  }
  rendered.push({ vt: cam.vt, file, rec: cam.rec, time: cam.time, page: page.slice() });
}
console.log(`levels: ${levelOk} equal, ${levelBad} differ; feedback presence: ${fbOk} agree, ${fbBad} differ`);

let fail = 0, n = 0;
for (const f of ref.frames) {
  const raw = Buffer.from(f.hex, 'hex');
  const cap = new Uint16Array(64000);
  for (let i = 0; i < 64000; i++) cap[i] = raw.readUInt16LE(2 * i);
  let mine = null;
  if (showhandy && f.vt > showhandy.vt) mine = { vt: showhandy.vt, file: 'handy1', rec: -1, time: 0, page: handy1 };
  else for (const r of rendered) if (r.vt < f.vt) mine = r;
  if (!mine || (mine.file !== 'handy1' && f.vt - mine.vt > 0.25)) { console.log(`target ${f.target} flip vt ${f.vt.toFixed(4)}: no frame (skipped)`); continue; }
  let eq = 0, minx = 320, maxx = -1, miny = 200, maxy = -1;
  for (let i = 0; i < 64000; i++) {
    if (mine.page[i] === cap[i]) eq++;
    else { const x = i % 320, y = (i / 320) | 0; minx = Math.min(minx, x); maxx = Math.max(maxx, x); miny = Math.min(miny, y); maxy = Math.max(maxy, y); }
  }
  n++; if (eq !== 64000) fail++;
  if (process.env.DUMP) {
    fs.writeFileSync(`${process.env.DUMP}/ours_${f.target}.raw`, Buffer.from(mine.page.buffer.slice(0)));
    const ri = rendered.indexOf(mine);
    if (ri > 0) fs.writeFileSync(`${process.env.DUMP}/prev_${f.target}.raw`, Buffer.from(rendered[ri - 1].page.buffer.slice(0)));
  }
  console.log(`target ${f.target} flip vt ${f.vt.toFixed(4)} -> ${mine.file} cam vt ${mine.vt.toFixed(4)} rec ${mine.rec} time ${mine.time}: ` +
              `${eq}/64000` + (eq === 64000 ? '' : ` bbox x ${minx}..${maxx} y ${miny}..${maxy}`));
}
console.log(fail ? `${fail} of ${n} frames differ` : `${n}/${n} frames 64000/64000`);
process.exit(fail ? 1 : 0);
