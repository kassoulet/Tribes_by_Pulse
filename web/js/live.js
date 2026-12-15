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
// Only scene 1 is drawn live: the other scenes' loaders and draws are not ported yet, so the player keeps showing the
// emulator captures there and says so.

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

/** Load the archive asset and the per-frame clock table, and set up scene 1 once. */
export async function createLive(base = '.') {
  const [tp7buf, clockJson] = await Promise.all([
    fetch(`${base}/assets/tribes.tp7`).then((r) => { if (!r.ok) throw new Error(`assets/tribes.tp7: ${r.status}`); return r.arrayBuffer(); }),
    fetch(`${base}/assets/timeline/scene1-frames.json`).then((r) => { if (!r.ok) throw new Error(`assets/timeline/scene1-frames.json: ${r.status}`); return r.json(); }),
  ]);
  const tp7 = new Tp7(new Uint8Array(tp7buf));
  const parsed = parseUexp(tp7.open('SCENE1.EXP'));
  const materials = bindMaterials(parsed.materials, new TextureCache(tp7));
  for (const b of materials) b.mode6d = 0;
  const scene = buildScene(fillScene(parsed), CONSTS, 0);
  const fadeTab = buildFadeBuffer();
  const creditImages = loadCreditImages(tp7);
  const out = new Uint16Array(320 * 200);
  const cams = new Map();
  const frames = clockJson.frames || [];

  /** The last frame whose camera call is at or before time `t` (the frame the demo shows then). */
  function frameAt(t) {
    let lo = 0, hi = frames.length - 1, k = -1;
    while (lo <= hi) {
      const m = (lo + hi) >> 1;
      if (frames[m].vt <= t) { k = m; lo = m + 1; } else hi = m - 1;
    }
    if (k < 0) return null;
    // the measured table ends at TitleParticles (vt 35.4 s), where this driver stops; after its last frame it is
    // stale, and the player falls back to the captures.  The widest measured gap between frames is 0.136 s.
    if (t - frames[k].vt > 0.16) return null;
    return { index: k, ...frames[k] };
  }

  /**
   * Draw frame `f` (one entry of `frames`) into canvas context `ctx`.  `timeline` is the player's parsed script
   * ({ states, table, clock }).  Returns null when the script's scene at f.vt is not scene 1.
   */
  function render(f, timeline, ctx, imageData) {
    const shot = scriptStateAt(timeline.states, timeline.table, timeline.clock, f.vt);
    if (shot.scene !== 'scene1.exp' || shot.camera < 0 || shot.camera >= parsed.scenes.length) return null;
    const time = cameraTime(shot, f.tick);
    let base = cams.get(shot.camera);
    if (!base) { base = sceneCamera(parsed.scenes[shot.camera]); cams.set(shot.camera, base); }
    // Fresh camera state per frame (the four key arrays are shared) so a seek is a pure function of the clock:
    // updateCamera advances the key indexes and, past the first key of a multi-key fov track, replaces the loader's
    // initial focals; a reused record would keep both from the frame drawn before (visible when seeking back into
    // record 6 before t=290 after a frame past it).
    const cam = { ...base, fov: { ...base.fov }, roll: { ...base.roll }, pos: { ...base.pos }, aim: { ...base.aim } };
    updateCamera(cam, time);
    const picture = shot.creditStep >= 0 ? creditPictureFor(creditImages, shot.creditStep) : null;
    const level = creditLevel(f.r, f.t0);
    const fade = picture ? { src: picture.bytes, tab: fadeTab, t1Off: T1_OFFSET, level } : null;
    const stats = renderSceneFrame(out, scene, cam, materials, {
      time, stamp: 4, normalScale: 127, normalBias: 128, clear: 0,
      lights: sceneLights(parsed.lights, time), fade,
    });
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
    return { shot, time, level, picture: picture ? picture.name : 'none', stats };
  }

  return { frames, frameAt, render };
}
