// tribesfi -- draw one scene-1 frame from the archive alone and write it out as a PNG.
//
//   node web/tools/sceneframe.mjs [TIME] [OUT.png] [CAMERA_RECORD]
//
// TIME is the scene clock in the demo's own units, 12.0 per second: the camera time of the call before the reference
// flip is 58.2, and that is the default (re/camwalk.py measured 12 * (vt - 17.1346); vt 17.1346 is where the camera's
// time argument is 0).  OUT defaults to /tmp/tribes-agent/sceneframe.png, CAMERA_RECORD to 5, which is the record the
// demo's pointer [0x1a13e8] held at that flip (re/camref.py: 0x40fcbf8 = [0x1a144c] + 0x138 * 5).  Everything else the
// frame is made of comes from TRIBES.TP7: the mesh records and their 0x3c triangle lists, the camera's key tracks, the
// materials and their textures.  No capture is read.
//
// At record 5, camera time 59.04 (the shot the demo drew for the frame fb12.json holds; see test-sceneframe.mjs) the
// frame is the demo's own on all 64000 pixels, once the EXP's light chain and the colour pass are applied.  The fade
// options here take the step 0 credit picture and level 0 the capture's colour pass ran; the script/timeline wiring is
// still to come.
//
// The report prints the per-stage counts (meshes staged/culled, objects inserted, nodes walked, entries used, rows and
// pixels painted) and how many draw calls fell into a rasteriser that is not ported.  The PNG is the frame itself; the
// README says what is and is not exact about it.
import fs from 'node:fs';
import path from 'node:path';
import { Tp7 } from '../js/data/tp7.js';
import { parseUexp } from '../js/data/exp.js';
import { fillScene } from '../js/data/scenefill.js';
import { sceneCamera } from '../js/data/scenekeys.js';
import { TextureCache, bindMaterials } from '../js/data/mattex.js';
import { buildScene } from '../js/render/scenebuild.js';
import { CONSTS } from '../js/render/meshanim.js';
import { updateCamera } from '../js/render/camera.js';
import { renderSceneFrame } from '../js/render/sceneframe.js';
import { sceneLights } from '../js/render/scenelights.js';
import { buildFadeBuffer, T1_OFFSET } from '../js/render/fadeTables.js';
import { loadCreditImages, creditPictureFor } from '../js/render/creditImages.js';
import { encodePng } from './png.mjs';

const ROOT = path.resolve(import.meta.dirname, '..', '..');
const time = process.argv[2] !== undefined ? Number(process.argv[2]) : 58.2;
const outPath = process.argv[3] || '/tmp/tribes-agent/sceneframe.png';
const camIndex = process.argv[4] !== undefined ? Number(process.argv[4]) : 5;

const tp7 = new Tp7(new Uint8Array(fs.readFileSync(path.join(ROOT, 'TRIBES.TP7'))));
const parsed = parseUexp(tp7.open('SCENE1.EXP'));
const fill = fillScene(parsed);
const scene = buildScene(fill, CONSTS, 0);
const cache = new TextureCache(tp7);
const materials = bindMaterials(parsed.materials, cache);
for (const b of materials) {
  // +0x6d is never written by the loader (0x12b91b stores +0x6c and +0x6b only) and the material array comes from a
  // calloc'd arena, so the mode byte the entries read there is 0; a material bound through a branch mattex.js does not
  // model has no table, and the draw is counted as unsupported instead.
  b.mode6d = 0;
}

if (camIndex < 0 || camIndex >= parsed.scenes.length) throw new Error(`camera record ${camIndex} out of range`);
const cam = sceneCamera(parsed.scenes[camIndex]);
updateCamera(cam, time);

const out = new Uint16Array(320 * 200);
const fade = { src: creditPictureFor(loadCreditImages(tp7), 0).bytes, tab: buildFadeBuffer(), t1Off: T1_OFFSET,
               level: Number(process.argv[5] ?? 0) };
const stats = renderSceneFrame(out, scene, cam, materials, { time, stamp: 4, normalScale: 127, normalBias: 128,
                                                             clear: 0, lights: sceneLights(parsed.lights, time),
                                                             fade });

console.log(`scene 1 at t=${time}, camera record ${camIndex}: ${scene.meshes.length} meshes, ${fill.materials.length} materials`);
console.log(`  staged ${stats.staged}, culled ${stats.culled}; ${stats.objects} triangle records, ${stats.inserted} inserted`);
console.log(`  nodes walked ${stats.walked}, objects drawn ${stats.drawn}; arena ${stats.arena} bytes`);
console.log(`  entries ${JSON.stringify(stats.entries)}; unsupported calls ${stats.unsupported}`);
console.log(`  rows ${stats.rows}, pixels ${stats.pixels}, widest row ${stats.maxWidth}; ` +
            `affine setup paths ${JSON.stringify(stats.paths)}`);

// coverage and a coarse silhouette, so the frame can be checked without opening the PNG
let lit = 0;
const grid = Array.from({ length: 20 }, () => Array(40).fill(' '));
for (let y = 0; y < 200; y++) {
  for (let x = 0; x < 320; x++) {
    const p = out[y * 320 + x];
    if (!p) continue;
    lit++;
    const l = ((p >> 11) & 0x1f) * 2 + ((p >> 5) & 0x3f) + (p & 0x1f) * 2;
    grid[(y / 10) | 0][(x / 8) | 0] = l > 40 ? '#' : l > 16 ? '+' : l > 4 ? '.' : ' ';
  }
}
console.log(`  non-background pixels ${lit} of 64000 (${(100 * lit / 64000).toFixed(1)}%)`);
for (const row of grid) console.log('  |' + row.join('') + '|');

const rgba = new Uint8Array(64000 * 4);
for (let i = 0; i < 64000; i++) {
  const p = out[i];
  rgba[4 * i] = (((p >> 11) & 0x1f) << 3) | (((p >> 11) & 0x1f) >> 2);
  rgba[4 * i + 1] = (((p >> 5) & 0x3f) << 2) | (((p >> 5) & 0x3f) >> 4);
  rgba[4 * i + 2] = ((p & 0x1f) << 3) | ((p & 0x1f) >> 2);
  rgba[4 * i + 3] = 255;
}
fs.mkdirSync(path.dirname(outPath), { recursive: true });
fs.writeFileSync(outPath, encodePng(320, 200, rgba));
console.log(`wrote ${outPath}`);
