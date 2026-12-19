// tribesfi -- compare re/fbcap.py's flip-only captures with the readable port.
//
// re/fbcap.py captures the 320x200 RGB565 page at the first page flip at or after each target vt (the flip hook at
// 0x180880).  That copied page belongs to the last 0x1312d4 camera call before the flip (unlike re/fbwr2.py, whose
// frame starts at one flip and is captured at the next).  For each frame the tool finds that camera call, checks the
// script state is scene 6, renders SCENE6.EXP at the probe's record and time, and compares all 64000 pixels.
//
// usage: node web/tools/test-fbcap.mjs CAPTURE.json CLOCKSR.json [TARGETS]
//   TARGETS: optional comma-separated target vts to check (e.g. 143.8,152.75,188.35); without it every frame is
//   checked and the exit status is 1 if any frame is not bit-exact (the unported tatoomorph/DOF frames are expected
//   to differ).
import fs from 'node:fs';
import path from 'node:path';
import { Tp7 } from '../js/data/tp7.js';
import { parseUexp } from '../js/data/exp.js';
import { fillScene } from '../js/data/scenefill.js';
import { sceneCamera } from '../js/data/scenekeys.js';
import { TextureCache, bindMaterials, loadTexture } from '../js/data/mattex.js';
import { crossfadePage, rgbFrom565 } from '../js/render/pageblend.js';
import { buildFadeBuffer, T1_OFFSET } from '../js/render/fadeTables.js';
import { buildScene } from '../js/render/scenebuild.js';
import { CONSTS } from '../js/render/meshanim.js';
import { updateCamera } from '../js/render/camera.js';
import { renderSceneFrame } from '../js/render/sceneframe.js';
import { sceneLights } from '../js/render/scenelights.js';
import { parseScript, tableOf, statesOf } from '../js/data/script.js';
import { parseXm, rowClock } from '../js/data/xmtiming.js';
import { scriptStateAt } from '../js/render/scenestate.js';

const ROOT = path.resolve(import.meta.dirname, '..', '..');
const capPath = process.argv[2], clockPath = process.argv[3];
if (!capPath || !clockPath) {
  console.error('usage: node web/tools/test-fbcap.mjs CAPTURE.json CLOCKSR.json [TARGETS]');
  process.exit(2);
}
for (const p of [capPath, clockPath]) if (!fs.existsSync(p)) { console.error(`missing ${p}`); process.exit(2); }
const cap = JSON.parse(fs.readFileSync(capPath, 'utf8'));
const clockCap = JSON.parse(fs.readFileSync(clockPath, 'utf8'));
const only = process.argv[4] ? new Set(process.argv[4].split(',').map(Number)) : null;
const tp7 = new Tp7(new Uint8Array(fs.readFileSync(path.join(ROOT, 'TRIBES.TP7'))));
const entries = parseScript(tp7.open('script.unr'));
const states = statesOf(entries), table = tableOf(entries), clock = rowClock(parseXm(tp7.open('begin.xm')));
const cams = (clockCap.cams || []).slice().sort((a, b) => a.vt - b.vt);
const parsed = parseUexp(tp7.open('SCENE6.EXP'));
const materials = bindMaterials(parsed.materials, new TextureCache(tp7));
for (const b of materials) b.mode6d = 0;
const scene = buildScene(fillScene(parsed), CONSTS, 0);

let fail = 0, n = 0, skipped = 0;
for (const f of cap.frames || []) {
  if (only && !only.has(f.target)) continue;
  const raw = Buffer.from(f.hex, 'hex');
  if (raw.length !== 128000) { console.log(`target ${f.target}: FAIL expected 128000 bytes, got ${raw.length}`); fail++; continue; }
  const ref = new Uint16Array(64000);
  for (let k = 0; k < 64000; k++) ref[k] = raw.readUInt16LE(2 * k);
  const before = cams.filter((c) => c.vt < f.vt);
  const cam = before.length ? before[before.length - 1] : null;
  if (!cam || f.vt - cam.vt > 0.25) {
    console.log(`target ${f.target} flip vt ${f.vt.toFixed(4)}: no camera call within 0.25 s before flip (skipped)`);
    skipped++; continue;
  }
  const shot = scriptStateAt(states, table, clock, cam.vt);
  if (shot.scene !== 'scene6.exp') {
    console.log(`target ${f.target} flip vt ${f.vt.toFixed(4)}: script scene ${shot.scene}, not scene6 (skipped)`);
    skipped++; continue;
  }
  // MORPH=VT (experiment, Session 101): tatoomorph 0x110870 issued at VT.  The scene-6 driver (0x118970..0x118a18)
  // blends, after each frame's walk, A = kidbody2.jpg (colour table) and B = kidbody3.jpg as 8:8:8 (dither table) into
  // the texture [[0x1a1450]+0xb90] at level trunc((tick - t0) * rate * 0.04), t0 = tick of the first driver frame after
  // the command; so the frame drawn at camera call k uses the level of call k-1.
  if (process.env.MORPH) {
    const mvt = Number(process.env.MORPH);
    const first = cams.find((c) => c.vt > mvt);
    const prevCam = before.length > 1 ? before[before.length - 2] : null;
    if (first && prevCam && prevCam.vt >= first.vt) {
      const v = Math.fround((prevCam.tick - Math.fround(first.tick)) * (Math.fround(prevCam.rate) * Math.fround(0.04)));
      let level = process.env.MLEVEL !== undefined ? Number(process.env.MLEVEL) : v >= 255 ? 255 : Math.trunc(v);
      // MORPHREF=eyeref-style JSON: the level of the last measured 0x1159c0 call before this camera call
      if (process.env.MORPHREF) {
        const bl = JSON.parse(fs.readFileSync(process.env.MORPHREF, 'utf8')).blends.filter((b) => b.vt < cam.vt);
        if (bl.length) level = bl[bl.length - 1].level;
      }
      const mat = materials[parsed.materials.findIndex((m) => /KIDBODY3/i.test(m.tex[0]))];
      
      const A = loadTexture(tp7, 'kidbody2.jpg').pixels, B = rgbFrom565(loadTexture(tp7, 'kidbody3.jpg').pixels, 64000);
      const target = mat ? mat.base : null;
      console.log(`  morph level ${level} (ticks ${prevCam.tick}-${first.tick}), material ${mat ? 'found' : 'MISSING'}`);
      if (target) crossfadePage(target, A, B, buildFadeBuffer(), T1_OFFSET, 0, level, Math.min(64000, target.length));
    }
  }
  const camRec = sceneCamera(parsed.scenes[cam.rec]);
  updateCamera(camRec, cam.time);
  const out = new Uint16Array(64000);
  const stats = renderSceneFrame(out, scene, camRec, materials, {
    time: cam.time, stamp: 4, normalScale: 127, normalBias: 128, clear: 0,
    lights: sceneLights(parsed.lights, cam.time),
  });
  let equal = 0, ours = 0, refLit = 0, both = 0, oursOnly = 0, refOnly = 0;
  let minx = 320, maxx = -1, miny = 200, maxy = -1;
  for (let k = 0; k < 64000; k++) {
    if (out[k] === ref[k]) equal++;
    if (out[k]) ours++;
    if (ref[k]) refLit++;
    if (out[k] && ref[k]) both++; else if (out[k]) oursOnly++; else if (ref[k]) refOnly++;
    if (out[k] !== ref[k]) {
      const x = k % 320, y = (k / 320) | 0;
      if (x < minx) minx = x; if (x > maxx) maxx = x; if (y < miny) miny = y; if (y > maxy) maxy = y;
    }
  }
  const ok = equal === 64000 && stats.unsupported === 0;
  console.log(`target ${f.target} flip vt ${f.vt.toFixed(4)} -> cam vt ${cam.vt.toFixed(6)} rec ${cam.rec} rate ${cam.rate} ` +
              `time ${cam.time}: ${equal}/64000 identical, ours ${ours}, refLit ${refLit}, covered ${both}, added ${oursOnly}, ` +
              `missed ${refOnly}, unsupported ${stats.unsupported}` +
              (ok ? '' : `, diff bbox x ${minx}..${maxx} y ${miny}..${maxy}`));
  n++;
  if (!ok) fail++;
}
console.log(fail ? `${fail} of ${n} checked frame(s) differ (${skipped} skipped)` : `${n}/${n} checked frames 64000/64000 bit-identical (${skipped} skipped)`);
process.exit(fail ? 1 : 0);
