// tribesfi -- the scene-6 "depth of field" stretch (SCRIPT.UNR orders 23-24): full-screen picture cross-fades, no 3D.
//
// Read from the listing (re/NOTES.md Session 103):
//   * 0x1103b8 (scene 6's picture preload) reads kag_p1.raw, kag_p2.raw, kag_p3.raw (320x200, 3 bytes a pixel) into
//     [0x1a1250], [0x1a1244], [0x1a124c], and converts kag_p2 / kag_p3 to RGB565 pages [0x1a123c] / [0x1a1248]
//     (0x110444..0x110532): each byte times float32(1/255) (0x190207), packed by 0x115242 (data/ramp.js packShade);
//   * `initdof1` (start 0x1105e4) zeroes the tick counter and pops the rate (100); `normaltokiddof1` (start 0x111318:
//     tick = 0; per-frame 0x1106cc) and `kidtogirldof1` (start 0x111318; per-frame 0x110768) each frame compute
//     t = float32(rate * 0.01 * tick) (0x190213 / 0x19021b) and, while t < 255 (0x190217 / 0x19021f), cross-fade
//     (0x115958 setup + 0x1159c0, render/pageblend.js) at level trunc(t) into the video page:
//       normal -> kid:  A = kag_p2 as RGB565 ([0x1a123c]), B = kag_p1 (24-bit), output = A*L + B*(256-L)
//       kid -> girl:    A = kag_p3 as RGB565 ([0x1a1248]), B = kag_p2 (24-bit), output = A*L + B*(256-L)
//     (ecx -> the B table = 0x1a1254 "dither", ebx -> the A table = 0x1a1258 "colour", as eyetun's caller);
//   * `kidsays` / `grlsays` (0x110f28 / 0x110f90) copy doftxt1.raw / doftxt2.raw (RGB565, 12-byte header) over the
//     page once, skipping the key word 0x07e0.
import { packShade } from '../data/ramp.js';
import { crossfadePage, PAGE_PIXELS } from './pageblend.js';
import { T1_OFFSET } from './fadeTables.js';

const INV255 = Math.fround(1 / 255);

/** 0x110444..0x1104b9: a 24-bit kag picture to RGB565 through 0x115242 (byte * f32(1/255), exact in a double). */
export function kagTo565(raw, count = PAGE_PIXELS) {
  const out = new Uint16Array(count);
  for (let p = 0; p < count; p++)
    out[p] = packShade(raw[3 * p] * INV255, raw[3 * p + 1] * INV255, raw[3 * p + 2] * INV255);
  return out;
}

/** The pictures the stretch uses, out of the archive. */
export function loadDof(tp7) {
  const p1 = tp7.open('kag_p1.raw'), p2 = tp7.open('kag_p2.raw'), p3 = tp7.open('kag_p3.raw');
  return { p1, p2, p3, p2w: kagTo565(p2), p3w: kagTo565(p3), txt1: tp7.open('doftxt1.raw'), txt2: tp7.open('doftxt2.raw') };
}

/** The level a DOF loop uses at tick `tick` since its start (0x1106cc / 0x110768): trunc(f32(rate*0.01*tick)), or
 *  null once t >= 255 (the loop then writes nothing). */
export function dofLevel(tick, rate = 100) {
  const t = Math.fround(Math.fround(rate) * Math.fround(0.01) * tick);
  return t < 255 ? Math.trunc(t) : null;
}

/** Draw one DOF frame into `page`: `phase` 'kid' (normaltokiddof1) or 'girl' (kidtogirldof1) at `level`. */
export function dofFrame(page, dof, tab, phase, level) {
  if (phase === 'kid') crossfadePage(page, dof.p2w, dof.p1, tab, T1_OFFSET, 0, level);
  else crossfadePage(page, dof.p3w, dof.p2, tab, T1_OFFSET, 0, level);
}

/** 0x110f4b..0x110f6b (kidsays) / 0x110fb3.. (grlsays): the RGB565 words of doftxt1/2.raw over the page, skipping the
 *  key 0x07e0.  The words are read from the start of the loaded entry (`edx` = the buffer 0x114f64 returns). */
export function dofText(page, raw, count = PAGE_PIXELS) {
  for (let p = 0; p < count; p++) {
    const w = raw[2 * p] | (raw[2 * p + 1] << 8);
    if (w !== 0x07e0) page[p] = w;
  }
}

/**
 * The stretch's frames on the demo clock (a fast machine: one frame per 100.00687 Hz tick; the levels are a pure
 * function of the ticks since each loop's row).  `rowTime(order, row)` gives a script row's demo time.  Frames:
 * { vt, mode: 'dof', phase: 'kid'|'girl', level, text: 0|1|2 }.  After a loop's t reaches 255 it writes nothing; the
 * page keeps the last level (254 at one frame per tick), and the kidsays / grlsays overlay lands on it once, then
 * nothing flips until the next line (their entries have no per-frame function: 0x1127a8 / 0x11281c store 0).
 */
export function dofFrames(rowTime, tickHz, rate = 100) {
  const frames = [];
  const segs = [['kid', rowTime(23, 0), rowTime(23, 22), 1], ['girl', rowTime(24, 0), rowTime(24, 22), 2]];
  for (const [phase, t0, tText, text] of segs) {
    let last = 0;
    for (let k = 0; ; k++) {
      const vt = t0 + k / tickHz;
      const level = dofLevel(k, rate);
      if (vt >= tText || level === null) break;
      frames.push({ vt, mode: 'dof', phase, level, text: 0, model: 'fast' });
      last = level;
    }
    frames.push({ vt: tText, mode: 'dof', phase, level: last, text, model: 'fast' });
  }
  return frames;
}
