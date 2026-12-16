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

/** Load the archive asset and the per-frame clock table, and set up the ported scenes once. */
export async function createLive(base = '.') {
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
  const creditImages = loadCreditImages(tp7);
  const out = new Uint16Array(320 * 200);
  const cams = new Map();
  const frames = clockJson.frames || [];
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

  /** The last frame whose camera call is at or before time `t` (the frame the demo shows then). */
  function frameAt(t) {
    let lo = 0, hi = frames.length - 1, k = -1;
    while (lo <= hi) {
      const m = (lo + hi) >> 1;
      if (frames[m].vt <= t) { k = m; lo = m + 1; } else hi = m - 1;
    }
    if (k < 0) return null;
    // The widest measured gap between frames is 0.136 s; the scene-1 fade frames end at 35.240 s, TitleParticles starts
    // at 35.340 s, and scene 2's first driver frame is at 45.268 s after the ~1 s scene-2 load, so a gap above 0.16 s
    // falls back to the captures.  Past the last measured frame the table is stale and also falls back.
    if (t - frames[k].vt > 0.16) return null;
    return { index: k, ...frames[k] };
  }

  function freshCam(parsed, key, idx, time) {
    let base = cams.get(key);
    if (!base) { base = sceneCamera(parsed.scenes[idx]); cams.set(key, base); }
    // Fresh camera state per frame (the four key arrays are shared) so a seek is a pure function of the clock:
    // updateCamera advances the key indexes and, past the first key of a multi-key fov track, replaces the loader's
    // initial focals; a reused record would keep both from the frame drawn before (visible when seeking back into
    // record 6 before t=290 after a frame past it).
    const cam = { ...base, fov: { ...base.fov }, roll: { ...base.roll }, pos: { ...base.pos }, aim: { ...base.aim } };
    updateCamera(cam, time);
    return cam;
  }

  /**
   * Draw frame `f` (one entry of `frames`) into canvas context `ctx`.  `timeline` is the player's parsed script
   * ({ states, table, clock }).  Returns null when the frame's script state cannot be drawn by the ported driver/loaders.
   */
  function render(f, timeline, ctx, imageData) {
    timelineStates = timeline;
    const scriptShot = scriptStateAt(timeline.states, timeline.table, timeline.clock, f.vt);
    let shot = scriptShot, time, fade = null, level = null, picture = null;
    let info = { mode: f.mode || 'fade' };
    if (f.mode === 'title') {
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
    } else if (f.mode && /^scene[2-6]$/.test(f.mode)) {
      const file = scriptShot.scene ? scriptShot.scene.toUpperCase() : '';
      if (!/^SCENE[2-6]\.EXP$/.test(file)) return null;
      const sc = playScene(file);
      const camera = f.rec ?? scriptShot.camera;
      if (camera < 0 || camera >= sc.parsed.scenes.length) return null;
      shot = { ...scriptShot, camera };
      time = f.time ?? cameraTime(scriptShot, f.tick);
      const cam = freshCam(sc.parsed, `${file}:${camera}`, camera, time);
      info.stats = renderSceneFrame(out, sc.scene, cam, sc.materials, {
        time, stamp: 4, normalScale: 127, normalBias: 128, clear: 0,
        lights: sceneLights(sc.parsed.lights, time),
      });
      info.mode = f.mode;
    } else {
      if (scriptShot.scene !== 'scene1.exp' || scriptShot.camera < 0 || scriptShot.camera >= parsed1.scenes.length) return null;
      time = cameraTime(scriptShot, f.tick);
      const cam = freshCam(parsed1, `s1:${scriptShot.camera}`, scriptShot.camera, time);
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
             particles: info.particles };
  }

  return { frames, frameAt, render };
}
