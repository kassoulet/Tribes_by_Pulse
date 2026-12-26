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
  const lightBy = level88(lightStep.duc, lightStep.du);
  const du = (step.duc << 16) | (step.du >>> 16), dv = (step.dvc << 16) | (step.dv >>> 16);
  let painted = 0;
  spans.forEach((span, i) => {
    let px = (span.addr >>> 1) + span.left;
    // u and v as texel and fraction, 24 bits each; the level sits below v's fraction in one register, so its carries go into v
    let uh = (span.u.integer << 16) | (span.u.step >>> 16), vh = (span.v.integer << 16) | (span.v.step >>> 16);
    let level = level88(lights[i].u.integer, lights[i].u.step);
    for (let n = span.width; n > 0; n--) {
      out[px++] = table[(level & 0xff00) | texels[((vh >>> 8) & 0xff00) | ((uh >>> 16) & 0xff)]];
      uh = (uh + du) | 0;
      level += lightBy;
      vh = (vh + dv + (level >>> 16)) | 0;
      level &= 0xffff;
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
