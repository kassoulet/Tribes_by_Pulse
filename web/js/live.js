// tribesfi -- the readable port's own renderer, running in the web player.
//
// The player ships the demo's data file as assets/tribes.tp7 (copied from the original TRIBES.TP7, which stays
// untracked in the repo root) and the scene clock's measured per-frame phase as assets/timeline/scene1-frames.json
// (web/tools/export-sceneframes.mjs, from re/clocksref.py's run of the original).  For a demo time whose script state
// is scene 1, the player asks this module for the frame: the camera record, start, rate and credit step come from
// SCRIPT.UNR + BEGIN.XM (render/scenestate.js), the camera time from the scene clock's tick count, the fade level from
// creditLevel(r, t0), and the pixels from render/sceneframe.js - the same modules the node tools check against the
// emulator's frames (web/tools/test-sceneframe.mjs, test-sceneframe-run.mjs).  Nothing here is captured footage.
//
// Four modes are drawn live, matching the two drivers:
//   * mode 'fade'   - scene 1 under 0x119338, with the 0x132e82 colour pass (credit picture + palette fade);
//   * mode 'title'  - scene 1's TitleParticles under the no-fade driver 0x1187dc: the particle record is created from
//                     SCRIPT.UNR's setup call + tribes.pic (titleParticlesSetup 0x110adc/0x1165ec) and updated once
//                     per measured camera frame (updateParticle 0x1167d8 at t * 0.5), then drawn with its 3x3 sprites
//                     through the chain walk's kind-2 node;
//   * mode 'scene2'..'scene6' - SCENE2..6.EXP under the same 0x1187dc driver (no fade, no particle; camera at the
//                     measured time).  Scenes 4, 5 and 6 are verified against emulator flips (fbS4a 4/4, fbS5a 4/4,
//                     fbS6a 4/4, 64000/64000 each, web/tools/test-driverframes.mjs); scene 6's later camera 3, 2 and 6
//                     frames were sampled against re/fbcap.py captures (143.86, 152.76 and 188.42 s, 64000/64000 each).
//                     Scene 6 is live through 152.77 s and again from 188.22 to 196.97 s; the tatoomorph and
//                     depth-of-field frames between them are not ported yet and fall back to the captures.  The other
//                     measured camera frames run the same ported path but were not each compared with the emulator.

import { Tp7 } from './data/tp7.js';
import { parseUexp } from './data/exp.js';
import { fillScene } from './data/scenefill.js';
import { sceneCamera } from './data/scenekeys.js';
import { TextureCache, bindMaterials } from './data/mattex.js';
import { buildScene } from './render/scenebuild.js';
import { CONSTS } from './render/meshanim.js';
import { updateCamera } from './render/camera.js';
import { renderSceneFrame } from './render/sceneframe.js';
import { sceneLights } from './render/scenelights.js';
import { buildFadeBuffer, T1_OFFSET } from './render/fadeTables.js';
import { loadCreditImages, creditPictureFor } from './render/creditImages.js';
import { creditLevel } from './render/creditFade.js';
import { scriptStateAt, cameraTime } from './render/scenestate.js';
import { titleParticlesSetup, updateParticle } from './render/particles.js';
import { loadTexture } from './data/mattex.js';
import { parseXm, rowClock, MUSIC_START } from './data/xmtiming.js';
import { parseScript, tableOf, statesOf } from './data/script.js';
import { fastLoadFrames } from './render/loadmodel.js';
import { loadDof, dofFrame, dofText, dofFrames } from './render/dof.js';
import { TICK_HZ } from './render/scenestate.js';
import { createPart2Live } from './render/part2live.js';
import { syncEvents, handAt, HAND_MESHES } from './data/xmsync.js';
import { crossfadePage, rgbFrom565, zoomMap, freshFeedback, feedbackBlend, feedbackFromUnknown, eyetunLevel, handyLevel }
  from './render/pageblend.js';

/** A deep copy of a particle record good enough to restore the setup state (the vertices are the only mutable array). */
function cloneRec(rec) {
  return {
    ...rec,
    localPos: rec.localPos.slice(), localA: rec.localA.slice(), localB: rec.localB.slice(),
    pos: rec.pos.slice(), dirA: rec.dirA.slice(), dirB: rec.dirB.slice(),
    velBase: rec.velBase.slice(), velRandom: rec.velRandom.slice(), accel: rec.accel.slice(),
    verts: rec.verts.map((v) => ({ ...v })),
  };
}

/** Load the archive asset and the per-frame clock table, and set up the ported scenes once.  `loads` = 'fast' (default)
 *  takes the frames of scenes 1-6 and eyetun from render/loadmodel.js, as the page does; 'measured' (node tests) keeps the table of an
 *  emulator run as it is.  `table`: another such table; `titleT`: see fastLoadFrames. */
export async function createLive(base = '.', { loads = 'fast', titleT = null, table = null } = {}) {
  const [tp7buf, clockJson] = await Promise.all([
    fetch(`${base}/assets/tribes.tp7`).then((r) => { if (!r.ok) throw new Error(`assets/tribes.tp7: ${r.status}`); return r.arrayBuffer(); }),
    fetch(`${base}/assets/timeline/scene1-frames.json`).then((r) => { if (!r.ok) throw new Error(`assets/timeline/scene1-frames.json: ${r.status}`); return r.json(); }),
  ]);
  const tp7 = new Tp7(new Uint8Array(tp7buf));
  const parsed1 = parseUexp(tp7.open('SCENE1.EXP'));
  const materials1 = bindMaterials(parsed1.materials, new TextureCache(tp7));
  for (const b of materials1) b.mode6d = 0;
  const scene1 = buildScene(fillScene(parsed1), CONSTS, 0);
  const playScenes = new Map();
  function playScene(file) {
    let sc = playScenes.get(file);
    if (!sc) {
      const parsed = parseUexp(tp7.open(file));
      const materials = bindMaterials(parsed.materials, new TextureCache(tp7));
      for (const b of materials) b.mode6d = 0;
      sc = { parsed, materials, scene: null };
      playScenes.set(file, sc);
    }
    if (!sc.scene) sc.scene = buildScene(fillScene(sc.parsed), CONSTS, 0);
    return sc;
  }
  const fadeTab = buildFadeBuffer();
  // tatoomorph (0x110870 + the scene-6 driver 0x118970..0x118a18): after each frame's walk the driver cross-fades
  // A = kidbody2.jpg (colour table) and B = kidbody3.jpg as 8:8:8 (dither table) into the KID TORSE texture
  // ([[0x1a1450]+0xb90], 0xfa00 pixels) at level trunc((tick - t0) * rate * 0.04), t0 = the first driver frame's tick
  // after the command, until the level reaches 255 (one last call at 255, then the flag is cleared).  So a frame uses
  // the level of the frame before it; the frame table's `tick` in the stretch is tick - t0.  Measured
  // (re/NOTES.md Session 101): exact at 158.06, 161.65, 165.00 s (morph finished) and, with the measured levels `tl`,
  // at 5 mid-fade captures 154.50..157.05 s.
  let tatoo = null;
  // the driver's rate [0x1a1288] is the SetCam rate in force (20 from 152.80 s; the morph ends before the next SetCam)
  const tatooRaw = (tick) => Math.fround(tick * Math.fround(Math.fround(20) * Math.fround(0.04)));
  function tatooMorph(sc, f) {
    if (!tatoo) {
      const i = sc.parsed.materials.findIndex((m) => /KIDBODY3/i.test(m.tex[0]));
      if (i < 0) return;
      const base = sc.materials[i].base;
      tatoo = { base, orig: base.slice(), a: loadTexture(tp7, 'kidbody2.jpg').pixels,
                b: rgbFrom565(loadTexture(tp7, 'kidbody3.jpg').pixels, 0xfa00), level: -1,
                start: (frames.find((g) => g.unported === 'tatoomorph') || { vt: Infinity }).vt };
    }
    if (tatoo.doneIndex === undefined) {
      // the first stretch frame whose level reaches 255: from the frame after it on, the morph is over (the flag is
      // cleared, so the later SetCam re-basing the tick counter no longer matters)
      tatoo.doneIndex = Infinity;
      for (let k = 0; k < frames.length; k++)
        if (frames[k].unported === 'tatoomorph' && tatooRaw(frames[k].tick) >= 255) { tatoo.doneIndex = k; break; }
    }
    let level;
    // `tl`: the level of the last 0x1159c0 call before this frame's camera call, measured by re/eyeref.py over the
    // fade (152.5-157.5 s): the blend's tick is read after the walk, so it is not the frame table's camera tick
    if (f.tl !== undefined) level = f.tl;
    else if (f.index > tatoo.doneIndex || (f.unported !== 'tatoomorph' && f.vt > tatoo.start)) level = 255;
    else if (f.unported === 'tatoomorph') {
      const prev = frames[f.index - 1];
      if (!prev || prev.unported !== 'tatoomorph') level = -1;     // the command's first frame: texture untouched
      else level = Math.min(255, Math.trunc(tatooRaw(prev.tick)));
    } else level = -1;
    if (level === tatoo.level) return;
    tatoo.level = level;
    if (level < 0) tatoo.base.set(tatoo.orig);
    else crossfadePage(tatoo.base, tatoo.a, tatoo.b, fadeTab, T1_OFFSET, 0, level, 0xfa00);
  }
  // eyetun's B block: the 0x2ee00-byte heap block the eyetun load hands 0x115958 (0x117a2b).  It is not written by
  // the demo; re/eyeref.py dumped it at the setup call: 192000 zero bytes, so the cross-fade fades to black.
  const eyetunB = new Uint8Array(0x2ee00);
  const creditImages = loadCreditImages(tp7);
  const out = new Uint16Array(320 * 200);
  const cams = new Map();
  let frames = table || clockJson.frames || [];
  let loadModel = null;
  if (loads === 'fast') {
    const entries = parseScript(tp7.open('script.unr'));
    loadModel = fastLoadFrames(frames, { table: tableOf(entries), states: statesOf(entries),
                                         clock: rowClock(parseXm(tp7.open('begin.xm'))) },
                               { eyetunLength: parseUexp(tp7.open('EYETUN.EXP')).f, titleT });
    frames = loadModel.frames;
    // the depth-of-field stretch (orders 23-24): picture cross-fades, a pure function of the ticks since each row
    const clk = rowClock(parseXm(tp7.open('begin.xm')));
    const rowTime = (o, r) => MUSIC_START + clk.rows.find((x) => x.order > o || (x.order === o && x.row >= r)).t;
    frames = frames.concat(dofFrames(rowTime, TICK_HZ)).sort((a, b) => a.vt - b.vt);
  }
  let dof = null;
  // The second part (render/part2live.js), on the same clock.  Between the parts the listing only loads files (0x11311d..
  // 0x113222: SCRIPT2.UNR and ALEX.XM), and loading takes no time here, so its music starts where part 1's script ends.
  const part2 = createPart2Live(tp7);
  {
    const begin = rowClock(parseXm(tp7.open('begin.xm'))).rows.at(-1);
    part2.start = MUSIC_START + begin.t + begin.speed * 2.5 / begin.bpm;
    for (const f of part2.frames) { f.vt = part2.start + f.t; f.part = 2; f.model = 'fast'; }
    frames = frames.concat(part2.frames);
  }
  const page2 = new Uint16Array(320 * 200);       // part 2's own page: it draws over its last picture
  const FAR = 25;                                 // playing never skips this many frames; more is a jump
  let page2At = -1;                               // the part 2 frame it holds
  const titleFrames = frames.filter((f) => f.mode === 'title');
  const titleIndexByVt = new Map();
  titleFrames.forEach((f, i) => titleIndexByVt.set(f.vt, i));

  // The TitleParticles state: built lazily from the scene file + tribes.pic at the measured setup time, then updated
  // once per measured title frame.  Seeking back re-clones the setup record and replays from the first title frame.
  let titleScene = null, titleMaterials = null, titleInitial = null, titleRec = null, titleRng = null;
  let titleReady = false, titleIndex = -1, titleShot = null;

  function initTitle() {
    if (titleReady) return;
    const parsedTitle = parseUexp(tp7.open('SCENE1.EXP'));
    titleMaterials = bindMaterials(parsedTitle.materials, new TextureCache(tp7));
    for (const b of titleMaterials) b.mode6d = 0;
    titleScene = buildScene(fillScene(parsedTitle), CONSTS, 0);
    const { rec, rng } = titleParticlesSetup(tp7, titleScene, clockJson.titleSetupTime ?? 342.239990234375);
    titleInitial = { rec: cloneRec(rec), rng: { ...rng } };
    titleRec = rec;
    titleRng = rng;
    titleIndex = -1;
    titleReady = true;
    // The TitleParticles state's script record (the last lines of its driver run after the script has already moved to
    // scene 2's load lines, so take it from the first title frame's script state).
    if (titleFrames.length) {
      const st = scriptStateAt(timelineStates.states, timelineStates.table, timelineStates.clock, titleFrames[0].vt);
      titleShot = { ...st, scene: 'scene1.exp', entry: st.entry };
    }
  }

  function resetTitle() {
    titleRec = cloneRec(titleInitial.rec);
    titleRng = { ...titleInitial.rng };
    titleIndex = -1;
  }

  function advanceTitle(ti) {
    initTitle();
    if (ti < titleIndex) resetTitle();
    for (let i = titleIndex + 1; i <= ti; i++) {
      const ft = titleFrames[i];
      const t = ft.time ?? 0;
      updateParticle(titleRec, Math.fround(t * 0.5), titleRng, { particlesOn: false });
    }
    titleIndex = ti;
  }

  // set by the player's loadTimeline before render (initTitle reads the script state of the first title frame)
  let timelineStates = null;

  // The last two scenes.  eyetun (0x1195a0) cross-fades each frame with the heap block B the scene load hands
  // 0x115958 (assets/timeline/eyetun-b.bin: the bytes the original's allocator left there, measured, not computed);
  // eyepeop (0x118a30) runs the zoom feedback trail (0x118d17) until the InitHandy0 fade (handy0.jpg) completes.  The
  // feedback makes a frame depend on the eyepeop frames before it.  Playing keeps the trail (and a snapshot every SNAP_EVERY
  // frames); a jump goes back only as far as the past can still change a pixel (pageblend.js feedbackFromUnknown: 24 to 64
  // frames).  ShowHandy1 puts handy1.jpg up.
  const UNPAINTED = 0xf81f;                       // a colour eyetun's pictures hardly have; having it costs a second drawing, no more
  const SNAP_EVERY = 16;                          // a snapshot is 128 KB, 36 for the scene
  const FAR_TRAIL = 32;                           // more frames than this from the nearest known trail: do not replay from there
  const WALK_FRAMES = 8;
  const endFrames = frames.map((f, i) => ({ f, i })).filter(({ f }) => f.mode === 'eyepeop');
  const endIndexByFrame = new Map(endFrames.map(({ i }, k) => [i, k]));
  let end = null;
  /** InitHandy0's fade: the tick it starts at (0x118c7b..0x118c9c: the first driver frame after the command) and the first frame past its
   *  end, from which on there is neither fade nor trail. */
  function handyFade() {
    const first = endFrames.findIndex(({ f }) => f.handy);
    if (first < 0) return { handyT0: null, handyEnd: Infinity };
    const handyT0 = endFrames[first].f.lt;
    const past = endFrames.findIndex(({ f }, k) => k >= first && f.handy && handyLevel(f.lt, handyT0, f.rate) === null);
    return { handyT0, handyEnd: past < 0 ? Infinity : past };
  }
  function initEnd() {
    if (end) return end;
    end = {
      map: zoomMap(), handy0: rgbFrom565(loadTexture(tp7, 'handy0.jpg').pixels),
      handy1: loadTexture(tp7, 'handy1.jpg').pixels, yellohnd: loadTexture(tp7, 'yellohnd.jpg').pixels,
      syncs: (() => { const xm = parseXm(tp7.open('begin.xm')); return syncEvents(xm, rowClock(xm)); })(),
      prev: freshFeedback(), at: -1, snaps: new Map(), ...handyFade(),
    };
    return end;
  }

  /** Draw frame `g` of eyetun or eyepeop into `out`, without cross-fade and trail. */
  function drawEye(g) {
    const file = g.mode.toUpperCase() + '.EXP', sc = playScene(file), E = initEnd();
    const cam = freshCam(sc.parsed, `${file}:${g.rec}`, g.rec, g.time, keptCamera(g, sc.parsed));
    // eyepeop: the music's sync 1/2 (data/xmsync.js) switch the yellohnd background and hide meshes 11..25
    // the hand state measured per frame (g.hand, re/eyeref.py's 0x118de8 / 0x118e20 hooks) when the table has it;
    // otherwise the sync rows' own times (handAt), which are 0.10-0.20 s early (re/NOTES.md Session 101)
    const hand = g.mode !== 'eyepeop' ? 0 : g.hand !== undefined ? g.hand : handAt(E.syncs, g.vt - MUSIC_START);
    if (g.mode === 'eyepeop')
      for (let m = HAND_MESHES[0]; m < HAND_MESHES[1] && m < sc.scene.meshes.length; m++)
        sc.scene.meshes[m].flags28 = hand ? sc.scene.meshes[m].flags28 | 0x10 : sc.scene.meshes[m].flags28 & ~0x10;
    return renderSceneFrame(out, sc.scene, cam, sc.materials, {
      time: g.time, stamp: 4, normalScale: 127, normalBias: 128, clear: g.mode === 'eyetun' ? null : 0,
      background: hand ? E.yellohnd : null, lights: sceneLights(sc.parsed.lights, g.time),
    });
  }

  /** Draw eyepeop frame j (index into endFrames) into `out` without the trail, and return `out`. */
  function plainEyepeop(j) {
    const E = initEnd(), { f } = endFrames[j];
    drawEye(f);
    if (f.handy && j < E.handyEnd) crossfadePage(out, out, E.handy0, fadeTab, 0, T1_OFFSET, handyLevel(f.lt, E.handyT0, f.rate));
    return out;
  }

  /** Draw eyepeop frame k into `out`, with the trail of the frames before it. */
  function eyepeopFrame(k) {
    const E = initEnd();
    if (k >= E.handyEnd) { plainEyepeop(k); return; }           // no trail any more: E.prev stays at the frame it holds
    if (k === E.at) { out.set(E.prev); return; }                // the frame it holds
    let best = -1;
    for (const j of E.snaps.keys()) if (j <= k - 1 && j > best) best = j;
    if (k <= E.at || best > E.at) {
      // back to the nearest snapshot before k (or to the scene's first frame)
      E.prev = best >= 0 ? E.snaps.get(best).slice() : freshFeedback();
      E.at = best;
    }
    if (k - E.at > FAR_TRAIL) {
      // far from any known trail
      const known = feedbackFromUnknown((n) => plainEyepeop(k - n), k + 1, E.map);
      if (known) { out.set(known.page); E.prev = known.page; E.at = k; return; }
    }
    for (let j = E.at + 1; j <= k; j++) {
      feedbackBlend(plainEyepeop(j), E.prev, E.map);
      E.at = j;
      keepTrail(j, E.prev);
    }
  }
  const keepTrail = (j, page) => { if (j % SNAP_EVERY === 0 && !end.snaps.has(j)) end.snaps.set(j, page.slice()); };

  /** Prepare jumps while the picture stands still: a slice of work per call (0.05-0.4 s in node), false when nothing is left.  First every
   *  scene file, then the trail of eyepeop from its first frame on, then part 2's states. */
  const toLoad = ['SCENE1.EXP', 'SCENE2.EXP', 'SCENE3.EXP', 'SCENE4.EXP', 'SCENE5.EXP', 'SCENE6.EXP', 'EYETUN.EXP', 'EYEPEOP.EXP'];
  const walk = { at: -1, page: freshFeedback() };
  function preload(timeline) {
    timelineStates ??= timeline;
    const file = toLoad.shift();
    if (file === 'SCENE1.EXP') initTitle();
    else if (file) playScene(file);
    else if (!dof) dof = loadDof(tp7);
    else if (walk.at + 1 < Math.min(endFrames.length, initEnd().handyEnd)) {
      const stop = Math.min(walk.at + 1 + WALK_FRAMES, endFrames.length, end.handyEnd);
      for (let j = walk.at + 1; j < stop; j++) { feedbackBlend(plainEyepeop(j), walk.page, end.map); keepTrail(j, walk.page); walk.at = j; }
    } else return part2.preload();
    return true;
  }

  /** The last frame whose camera call is at or before time `t` (the frame the demo shows then), or null before the
   *  first one.  Across a gap (a scene load, where the original flips nothing and the screen keeps its last picture,
   *  or the depth-of-field stretch the port does not draw) the last frame is held: `held` says so. */
  function frameAt(t) {
    let lo = 0, hi = frames.length - 1, k = -1;
    while (lo <= hi) {
      const m = (lo + hi) >> 1;
      if (frames[m].vt <= t) { k = m; lo = m + 1; } else hi = m - 1;
    }
    if (k < 0) return null;
    return { index: k, ...frames[k], held: t - frames[k].vt > 0.16 };
  }

  /** The intro picture comein3.jpg (640x480; the original shows it from its first flip at vt 2.087 until scene 1's
   *  first frame), decoded by the port's JPEG decoder and box-averaged 2x2 to 320x240 for the 320x200-shaped canvas -
   *  how the original's 640x480 mode puts it on screen is not ported, so this picture is not compared. */
  let intro = null;
  function introPicture(imageData) {
    if (!intro) {
      const t = loadTexture(tp7, 'comein3.jpg');
      intro = new Uint8ClampedArray(320 * 200 * 4);
      for (let y = 0; y < 200; y++) for (let x = 0; x < 320; x++) {
        const sy = Math.floor(y * 480 / 200), sx = 2 * x;
        for (let c = 0; c < 3; c++) {
          const a = t.rgb[(sy * 640 + sx) * 3 + c], b = t.rgb[(sy * 640 + sx + 1) * 3 + c];
          intro[(y * 320 + x) * 4 + c] = (a + b) >> 1;
        }
        intro[(y * 320 + x) * 4 + 3] = 255;
      }
    }
    imageData.data.set(intro);
  }

  /**
   * Zoom and roll of the frames whose time is on, or less than 1e-4 of an interval past, the last key: the original's camera leaves them
   * alone there (0x131320, 0x13143d), so they keep what the frame before had, for as long as the scene is loaded.  Frame time -> camera fields,
   * found by running a scene's cameras once through all its frames.  Without this they fell back to the loader's values:
   * scene 5 lost its roll at 106.64-106.95 s.
   */
  const keptByMode = new Map();
  function keptCamera(f, parsed) {
    if (f.kept) return f.kept;                    // test-loadmodel.mjs: what another run of frames had left there
    let kept = keptByMode.get(f.mode);
    if (!kept) {
      keptByMode.set(f.mode, kept = new Map());
      const records = new Map();
      for (const g of frames) {
        if (g.mode !== f.mode || g.part === 2) continue;
        const script = scriptStateAt(timelineStates.states, timelineStates.table, timelineStates.clock, g.vt);
        const rec = g.rec ?? script.camera;
        if (!parsed.scenes[rec]) continue;
        if (!records.has(rec)) records.set(rec, sceneCamera(parsed.scenes[rec]));
        const { focalX, focalY, rollAngle } = updateCamera(records.get(rec), g.time ?? cameraTime(script, g.tick));
        kept.set(g.vt, { focalX, focalY, rollAngle });
      }
    }
    return kept.get(f.vt);
  }

  function freshCam(parsed, key, idx, time, kept = null) {
    let base = cams.get(key);
    if (!base) { base = sceneCamera(parsed.scenes[idx]); cams.set(key, base); }
    // Fresh camera state per frame (the four key arrays are shared) so a seek is a pure function of the clock:
    // updateCamera advances the key indexes and, past the first key of a multi-key fov track, replaces the loader's
    // initial focals; a reused record would keep both from the frame drawn before (visible when seeking back into
    // record 6 before t=290 after a frame past it).
    const cam = { ...base, fov: { ...base.fov }, roll: { ...base.roll }, pos: { ...base.pos }, aim: { ...base.aim } };
    // set before the update: it replaces them wherever the original does
    if (kept) Object.assign(cam, kept);
    updateCamera(cam, time);
    return cam;
  }

  /**
   * Draw frame `f` (one entry of `frames`) into canvas context `ctx`.  `timeline` is the player's parsed script
   * ({ states, table, clock }).  `jump` says the clock was moved, not played, to this frame.  Returns null when the
   * frame's script state cannot be drawn by the ported driver/loaders.
   */
  function render(f, timeline, ctx, imageData, jump = false) {
    timelineStates = timeline;
    const scriptShot = scriptStateAt(timeline.states, timeline.table, timeline.clock, f.vt);
    let shot = scriptShot, time, fade = null, level = null, picture = null;
    let info = { mode: f.mode || 'fade' };
    if (f.part === 2) {
      if (jump || page2At < 0 || f.i <= page2At || f.i > page2At + FAR) info.stats = part2.drawAfterJump(page2, f);
      else info.stats = part2.draw(page2, f);
      page2At = f.i;
      out.set(page2);
      shot = { camera: f.rec ?? null, cameraStart: null, cameraRate: f.rate ?? null, creditStep: null };
      time = f.time ?? f.tick;
      info.mode = f.mode;
    } else if (f.mode === 'title') {
      if (!titleFrames.length) return null;
      const ti = titleIndexByVt.get(f.vt);
      if (ti === undefined) return null;
      initTitle();
      advanceTitle(ti);
      shot = titleShot || scriptShot;
      time = f.time ?? cameraTime(shot, f.tick);
      const cam = freshCam(parsed1, `s1:${shot.camera}`, shot.camera, time);
      info.stats = renderSceneFrame(out, titleScene, cam, titleMaterials || materials1, {
        time, stamp: 4, normalScale: 127, normalBias: 128, clear: 0,
        lights: sceneLights(parsed1.lights, time), particles: [titleRec],
      });
      info.mode = 'title';
      info.particles = titleRec.count;
    } else if (f.mode === 'eyetun' || f.mode === 'eyepeop') {
      const draw = drawEye;
      if (f.mode === 'eyetun') {
        // Nothing clears the page: in 32 of its frames a few pixels (6 at most) that no triangle covers keep the frame before, and one
        // frame back is enough to have them all painted (re/NOTES.md Session 107).  So draw over a marker colour; where it
        // shows, draw the frame before, on the black the load leaves, and then this one again.
        const paintEyetun = (g) => {
          info.stats = draw(g);
          level = eyetunLevel(g.lt);
          crossfadePage(out, out, eyetunB, fadeTab, T1_OFFSET, 0, level);
        };
        out.fill(UNPAINTED);
        info.stats = draw(f);
        if (out.includes(UNPAINTED)) {
          const before = frames[f.index - 1];
          out.fill(0);
          if (before && before.mode === 'eyetun') paintEyetun(before);
          paintEyetun(f);
        } else {
          level = eyetunLevel(f.lt);
          crossfadePage(out, out, eyetunB, fadeTab, T1_OFFSET, 0, level);
        }
      } else {
        const k = endIndexByFrame.get(f.index);
        if (k === undefined) return null;
        eyepeopFrame(k);
      }
      shot = { ...scriptShot, camera: f.rec };
      time = f.time;
      info.mode = f.mode;
    } else if (f.mode === 'dof') {
      if (!dof) dof = loadDof(tp7);
      dofFrame(out, dof, fadeTab, f.phase, f.level);
      if (f.text === 1) dofText(out, dof.txt1);
      if (f.text === 2) dofText(out, dof.txt2);
      shot = scriptShot; time = f.level; info.mode = 'dof';
    } else if (f.mode === 'handy1') {
      out.set(initEnd().handy1);
      shot = scriptShot; time = 0; info.mode = 'handy1';
    } else if (f.mode === 'end' || f.mode === 'cleared') {      // TheEnd; the page eyetun's loader clears
      out.fill(0);
      shot = scriptShot; time = 0; info.mode = f.mode;
    } else if (f.mode && /^scene[2-6]$/.test(f.mode)) {
      info.unported = f.unported || null;
      const file = scriptShot.scene ? scriptShot.scene.toUpperCase() : '';
      if (!/^SCENE[2-6]\.EXP$/.test(file)) return null;
      const sc = playScene(file);
      const camera = f.rec ?? scriptShot.camera;
      if (camera < 0 || camera >= sc.parsed.scenes.length) return null;
      shot = { ...scriptShot, camera };
      time = f.time ?? cameraTime(scriptShot, f.tick);
      const cam = freshCam(sc.parsed, `${file}:${camera}`, camera, time, keptCamera(f, sc.parsed));
      if (file === 'SCENE6.EXP') {
        tatooMorph(sc, f);
        // the stretch is exact once the morph has finished (level 255); before that the fade is drawn but inexact
        if (f.unported === 'tatoomorph' && tatoo && (tatoo.level === 255 || f.tl !== undefined)) info.unported = null;
      }
      info.stats = renderSceneFrame(out, sc.scene, cam, sc.materials, {
        time, stamp: 4, normalScale: 127, normalBias: 128, clear: 0,
        lights: sceneLights(sc.parsed.lights, time),
      });
      info.mode = f.mode;
    } else {
      // fast-machine frames (render/loadmodel.js) carry their own record and time; measured ones take the script's
      const camera = f.rec ?? scriptShot.camera;
      if (scriptShot.scene !== 'scene1.exp' || camera === null || camera < 0 || camera >= parsed1.scenes.length) return null;
      shot = { ...scriptShot, camera };
      time = f.time ?? cameraTime(scriptShot, f.tick);
      const cam = freshCam(parsed1, `s1:${camera}`, camera, time, keptCamera(f, parsed1));
      picture = scriptShot.creditStep >= 0 ? creditPictureFor(creditImages, scriptShot.creditStep) : null;
      level = creditLevel(f.r, f.t0);
      fade = picture ? { src: picture.bytes, tab: fadeTab, t1Off: T1_OFFSET, level } : null;
      info.stats = renderSceneFrame(out, scene1, cam, materials1, {
        time, stamp: 4, normalScale: 127, normalBias: 128, clear: 0,
        lights: sceneLights(parsed1.lights, time), fade,
      });
      info.mode = 'fade';
    }
    const d = imageData.data;
    for (let i = 0, k = 0; i < 64000; i++, k += 4) {
      const p = out[i];
      const r5 = (p >> 11) & 0x1f, g6 = (p >> 5) & 0x3f, b5 = p & 0x1f;
      d[k] = (r5 << 3) | (r5 >> 2);
      d[k + 1] = (g6 << 2) | (g6 >> 4);
      d[k + 2] = (b5 << 3) | (b5 >> 2);
      d[k + 3] = 255;
    }
    ctx.putImageData(imageData, 0, 0);
    return { shot, time, level, picture: picture ? picture.name : 'none', stats: info.stats, mode: info.mode,
             particles: info.particles, unported: info.unported || null };
  }

  /** For the tests: the next eyepeop frame is a jump from nowhere. */
  const forgetTrail = () => { if (end) { end.snaps.clear(); end.at = -1; end.prev = freshFeedback(); } };
  /** For the tests: zoom and roll as frame `f` of scenes 1-6 finds them. */
  const cameraLeft = (f) => keptCamera(f, (f.mode || 'fade') === 'fade' ? parsed1 : playScene(`${f.mode.toUpperCase()}.EXP`).parsed);
  return { frames, frameAt, render, cameraLeft, introPicture, loadModel, part2, preload, forgetTrail };
}
