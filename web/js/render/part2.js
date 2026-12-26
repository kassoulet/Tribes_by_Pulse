// tribesfi -- the demo's second part: SCRIPT2.UNR on ALEX.XM (0x11319e..0x11322b), scene by scene.
//
// Each scene runs one of the drivers below.  They are the play driver 0x1187dc again (scene clock, light chain, meshes,
// lights, walk) and differ only in what they do to the page after the walk:
//   travel.exp  0x1187dc   nothing
//   scene7.exp  0x1197b4   nothing (HideObjects / UnhideObjects switch meshes by name; flares and trails from order 7)
//   scene8.exp  0x118e54   after CrossEthno: cross-fade to ethno.rgb
//   girl.exp    0x11995c   past time 2000: fade to black
//   scene9.exp  0x119fa8   from camera 3 on: tobe.raw laid over the page
//   creds.exp   0x119d98   endjak / endgaf / endgrl.raw laid over the page, by camera
// and then the end screens (Cross + PlayFade, 0x111224 / 0x111298): end0..6.jpg faded from or to black, no 3D.
import { parseUexp } from '../data/exp.js';
import { fillScene } from '../data/scenefill.js';
import { sceneCamera } from '../data/scenekeys.js';
import { TextureCache, bindMaterials, loadTexture } from '../data/mattex.js';
import { parseScript } from '../data/script.js';
import { buildScene, DEPTH_BIASES } from './scenebuild.js';
import { CONSTS } from './meshanim.js';
import { updateCamera } from './camera.js';
import { renderSceneFrame } from './sceneframe.js';
import { sceneLights } from './scenelights.js';
import { sceneFlares } from './flare.js';
import { createTrails, advanceTrails, betweenSteps, saveTrails, restoreTrails } from './trails.js';
import { buildFadeBuffer, T1_OFFSET } from './fadeTables.js';
import { crossfadePage, PAGE_PIXELS } from './pageblend.js';
import { dofText as overlay } from './dof.js';

/** The drivers that call the walk 0x132608 with edx = 1, i.e. clear the page first; the others draw over the last frame. */
export const CLEARS = new Set(['GIRL.EXP', 'SCENE9.EXP', 'CREDS.EXP']);

/** Scenes with a start function of their own: 0x118194 looks up three of the generic four meshes, 0x119bb4 none. */
const STARTS = { 'GIRL.EXP': DEPTH_BIASES.slice(0, 3), 'CREDS.EXP': [] };

const DITHER = 0, COLOUR = T1_OFFSET;                 // the two halves of the cross-fade tables, [0x1a1254] and [0x1a1258]
const f32 = Math.fround;
const CREDIT_OVERLAYS = ['endjak.raw', 'endgaf.raw', 'endgrl.raw'];
const GIRL_FADE_FROM = 2000, GIRL_FADE_RATE = 1.8;     // [0x190c7d], [0x190c85]

/** CrossEthno's level at `ticks` after its first frame (0x11901c..0x11907c); it stays at 255 once there. */
export function ethnoLevel(ticks, rate) {
  const v = f32(ticks * (f32(rate) * f32(0.04)));
  return v < 255 ? Math.trunc(v) : 255;
}

/** PlayFade's level at `tick` (0x11129d..0x1112eb), or null when the fade is over and the page stays as it is. */
export function endFadeLevel(tick, rate) {
  const v = f32(tick * (f32(rate) * f32(0.01)));
  return v < 255 ? Math.trunc(v) : null;
}

/** The particle random state [0x19599c] / [0x195d7c] when scene7.exp starts in re/part2ref.py's run (re/part2rng.py), where
 *  part 1's title particles have not drawn from it; an uninterrupted demo gets there with another table index. */
export const PART2_RNG = { index: 0, seed: 0xc46b9b3d };

const passed = (e, order, row) => order > e.order || (order === e.order && row >= e.row);

export function createPart2(tp7, { rng = { ...PART2_RNG } } = {}) {
  const entries = parseScript(tp7.open('SCRIPT2.UNR'));
  const scenes = new Map();                  // kept once loaded (the original frees each scene at its DeInit)
  const particlesOnAt = entries.findIndex((e) => e.cmd === 'particleson');   // [0x194300], never cleared again
  const flareTexture = loadTexture(tp7, 'FLARE1.UNR');

  /** The scene file loaded while the dispatcher is on entry `index`: the last Init up to it. */
  function sceneOf(index) {
    for (let i = index; i >= 0; i--) if (entries[i].cmd === 'init') return entries[i].args[0].toUpperCase();
    return null;
  }

  function load(file) {
    let sc = scenes.get(file);
    if (sc) return sc;
    const parsed = parseUexp(tp7.open(file));
    const materials = bindMaterials(parsed.materials, new TextureCache(tp7));
    for (const b of materials) b.mode6d = 0;
    sc = { parsed, materials, scene: buildScene(fillScene(parsed), CONSTS, 0, STARTS[file] || DEPTH_BIASES), flareList: sceneFlares(parsed.lights),
           cameras: new Map() };
    if (sc.flareList.some((f) => f.table)) sc.trails = createTrails(parsed.lights, rng);
    scenes.set(file, sc);
    return sc;
  }

  // HideObjects NAME (0x110010) sets bit 4 of mesh+0x28 on every loaded mesh whose name (mesh+0x344) contains NAME;
  // UnhideObjects (0x11006c) clears it.  The bit keeps the mesh out of the walk.
  function meshName(m) {
    const b = m.bytes || new Uint8Array(m.buffer, m.byteOffset, 0x358);
    let e = 0x344;
    while (e < 0x354 && b[e]) e++;
    return String.fromCharCode(...b.subarray(0x344, e));
  }
  function setSwitches(sc, index) {
    if (sc.switchedAt === index) return;
    sc.switchedAt = index;
    for (const m of sc.scene.meshes) m.flags28 &= ~0x10;
    sc.flares = false;
    let start = index;
    while (start > 0 && entries[start].cmd !== 'init') start--;
    sc.flares = entries.slice(0, index + 1).reduce((on, e) => e.cmd === 'noflares' ? false : e.cmd === 'yesflares' ? true : on, true);
    for (const e of entries.slice(start, index + 1)) {
      if (e.cmd !== 'hideobjects' && e.cmd !== 'unhideobjects') continue;
      for (const m of sc.scene.meshes) if (meshName(m).includes(e.args[0]))
        m.flags28 = e.cmd === 'hideobjects' ? m.flags28 | 0x10 : m.flags28 & ~0x10;
    }
  }

  /** Index of the last entry whose row has been reached. */
  function entryAt(order, row) {
    let i = -1;
    while (i + 1 < entries.length && passed(entries[i + 1], order, row)) i++;
    return i;
  }

  /** The frame's state changes without its picture: the script's switches and the particle trails. */
  function advance(file, cam, index) {
    const sc = load(file);
    setSwitches(sc, index);
    if (sc.trails) advanceTrails(sc.trails, cam.time, index >= particlesOnAt);
    // One camera per record for the scene's whole life, as in the original: just after a track's last key the zoom and
    // the roll are left at what the previous frame computed (the fraction is below 1e-4, 0x131317).
    if (!sc.cameras.has(cam.rec)) sc.cameras.set(cam.rec, sceneCamera(sc.parsed.scenes[cam.rec]));
    sc.camera = sc.cameras.get(cam.rec);
    updateCamera(sc.camera, cam.time);
    return sc;
  }

  // What a scene carries from one frame to the next, copied out and put back so that a seek can replay from the middle.
  const saveCamera = (c) => ({ ...c, matrix: c.matrix && c.matrix.slice(), fov: { ...c.fov }, roll: { ...c.roll },
                               pos: { ...c.pos }, aim: { ...c.aim } });
  const saveCameras = (cameras) => new Map([...cameras].map(([rec, c]) => [rec, saveCamera(c)]));
  const save = (sc) => ({ cameras: saveCameras(sc.cameras), trails: sc.trails && saveTrails(sc.trails) });
  function restore(sc, saved) {
    sc.cameras = saveCameras(saved.cameras);
    if (sc.trails) restoreTrails(sc.trails, saved.trails);
  }

  const fadeTables = buildFadeBuffer();
  const black = new Uint8Array(3 * PAGE_PIXELS);
  const pictures = new Map();
  const picture = (name, read) => pictures.get(name) || (pictures.set(name, read(name)), pictures.get(name));
  const ethnoAt = entries.findIndex((e) => e.cmd === 'crossethno');

  /** What each scene's driver does to the page after the walk. */
  function finish(page, file, cam, index) {
    if (file === 'SCENE8.EXP' && index >= ethnoAt) {
      if (cam.ethnoTicks === undefined) return;
      const ethno = picture('ethno.rgb', (n) => tp7.open(n));
      crossfadePage(page, page, ethno, fadeTables, DITHER, COLOUR, ethnoLevel(cam.ethnoTicks, cam.rate));
    } else if (file === 'GIRL.EXP' && cam.time > GIRL_FADE_FROM) {
      const level = (cam.time - GIRL_FADE_FROM) * GIRL_FADE_RATE;
      if (level < 255) crossfadePage(page, page, black, fadeTables, DITHER, COLOUR, Math.trunc(level));
      else page.fill(0);
    } else if (file === 'SCENE9.EXP' && cam.rec >= 3) {
      overlay(page, picture('tobe.raw', (n) => tp7.open(n)));
    } else if (file === 'CREDS.EXP') {
      overlay(page, picture(CREDIT_OVERLAYS[cam.rec], (n) => tp7.open(n)));
    }
  }

  /** The Cross line in force on entry `index` ({ toBlack, name, rate }), or null before the end screens. */
  function endScreenOf(index) {
    for (let i = index; i >= 0 && entries[i].cmd !== 'init'; i--)
      if (entries[i].cmd === 'cross') return { toBlack: entries[i].args[0] !== '0', name: `end${entries[i].args[1]}.jpg`, rate: +entries[i].args[2] };
    return null;
  }

  /** One PlayFade frame: the picture faded against black at `tick`; past the fade the page keeps its last frame. */
  function drawEndScreen(page, screen, tick) {
    const level = endFadeLevel(tick, screen.rate);
    if (level === null) return;
    const from = picture(screen.name, (n) => loadTexture(tp7, n).pixels);
    crossfadePage(page, from, black, fadeTables, screen.toBlack ? DITHER : COLOUR, screen.toBlack ? COLOUR : DITHER, level);
  }

  /** Draw `file` at camera record `cam.rec`, scene time `cam.time`, with the script on entry `index`; `cam.ethnoTicks` is
   *  the tick count since CrossEthno's first frame. */
  function draw(page, file, cam, index) {
    return paint(page, advance(file, cam, index), file, cam, index);
  }

  /** The picture of the frame `advance` has just moved the scene to; with `between`, of the later frame `cam` that comes before the next one.
   *  `guard`: see renderSceneFrame; guard.unpainted then says whether pixels of the page are still that colour. */
  function paint(page, sc, file, cam, index, between = false, guard = null) {
    const { parsed, materials, scene, trails, flares, flareList } = sc;
    let { camera } = sc;
    if (between) { camera = saveCamera(camera); updateCamera(camera, cam.time); }
    const stats = renderSceneFrame(page, scene, camera, materials, {
      time: cam.time, stamp: 4, normalScale: 127, normalBias: 128, clear: CLEARS.has(file) ? 0 : null,
      guard, lights: sceneLights(parsed.lights, cam.time), flares: flares ? flareList : null, flareTexture,
      particles: !trails ? [] : between ? betweenSteps(trails, cam.time) : trails.emitters,
    });
    if (guard) {
      guard.unpainted = page.includes(guard.colour);
      if (guard.unpainted && cam.ethnoTicks !== undefined) guard.mixed = true;       // the fade changes the colour
    }
    finish(page, file, cam, index);
    return stats;
  }

  return { entries, sceneOf, entryAt, load, isLoaded: (file) => scenes.has(file), advance, paint, draw, save, restore,
           endScreenOf, drawEndScreen, ethnoAt };
}
