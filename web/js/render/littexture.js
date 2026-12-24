// tribesfi -- the two triangles of material type 2, whose light level is interpolated between the vertices:
// `drawGouraudTriangle` (0x14ac82, entry 0x132490, one colour per level) and the lit textured triangle 0x149fa6 (material type 2, entry 0x132408): the affine walk of affine.js with a
// third interpolated value, the vertex light level at +0x44 (objshade.js shadePointLights), and a 256x256 table that
// gives the pixel for a light level and a palette index (data/ramp.js litTextureTable).
import { affineSetup, affineRows, stepsOf } from './affine.js';

const LEFT_END = 0xfff0;                  // 0x14a918: this routine rounds both span ends the same way

/** A walker coordinate or step as the span loop keeps the level: 8.8 fixed point, the low half of ebx (0x14a9bf). */
const level88 = (integer, fraction) => ((integer << 8) | (fraction >>> 24)) & 0xffff;

/**
 * One triangle.  `verts` = three { x, y, u, v, level } in the order the entry hands them over; `texels` the 256x256
 * palette indexes, `table` the lit table, `rows` the scanline byte addresses.  Returns the pixels written.
 */
export function drawLitTriangle(out, verts, texels, table, rows) {
  const opt = { mipmapped: false, storedRatios: true };
  const mat = { tables: [texels], mips: false };
  // u, v and the level run through the same arithmetic, so the level is walked as a second "u" on the same edges
  const setup = affineSetup(...verts, mat, opt);
  if (setup.path !== 'rows') return 0;
  const lightSetup = affineSetup(...verts.map((p) => ({ x: p.x, y: p.y, u: p.level, v: 0 })), mat, opt);
  const spans = affineRows(setup, rows, LEFT_END), lights = affineRows(lightSetup, rows, LEFT_END);
  const step = setup.steps, lightStep = stepsOf(lightSetup.duPx, 0);
  const dvLevel = (step.dv | level88(lightStep.duc, lightStep.du)) >>> 0;
  let painted = 0;
  spans.forEach((span, i) => {
    let px = (span.addr >>> 1) + span.left;
    let uf = span.u.step, ui = span.u.integer, vi = span.v.integer;
    let vfLevel = (span.v.step | level88(lights[i].u.integer, lights[i].u.step)) >>> 0;   // v's fraction over the level
    for (let n = span.width; n > 0; n--) {
      out[px++] = table[(vfLevel & 0xff00) | texels[(vi << 8) | ui]];
      const u = uf + step.du;
      uf = u >>> 0;
      ui = (ui + step.duc + (u > 0xffffffff ? 1 : 0)) & 0xff;
      const v = vfLevel + dvLevel;
      vfLevel = v >>> 0;
      vi = (vi + step.dvc + (v > 0xffffffff ? 1 : 0)) & 0xff;
    }
    painted += span.width;
  });
  return painted;
}

/** 0x14ac82: the same walk without a texture; `table` has one colour per light level. */
export function drawGouraudTriangle(out, verts, table, rows) {
  const setup = affineSetup(...verts.map((p) => ({ x: p.x, y: p.y, u: p.level, v: 0 })), { tables: [null], mips: false },
                            { mipmapped: false, storedRatios: true });
  if (setup.path !== 'rows') return 0;
  const step = level88(setup.steps.duc, setup.steps.du);
  let painted = 0;
  for (const span of affineRows(setup, rows, LEFT_END)) {
    let px = (span.addr >>> 1) + span.left, level = level88(span.u.integer, span.u.step);
    for (let n = span.width; n > 0; n--) { out[px++] = table[level >>> 8]; level = (level + step) & 0xffff; }
    painted += span.width;
  }
  return painted;
}
