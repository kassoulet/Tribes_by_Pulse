// tribesfi -- the flares: light records whose file flag has bit 0 set (SCENE7's PART01..09, GIRL's WORM01..07), drawn by
// the walk's kind-1 nodes (0x132b83) as FLARE1.UNR scaled to the light's distance and added to the page with saturation.
//
//   setup  0x12e208 / 0x12e11c   a 256-word table per light: entry i = the light's colour * i / 160, packed to RGB565
//   node   0x13284f..0x132994    walk.js lightNode, with [0x1a1464] = 30 (the second argument of 0x12e40c)
//   draw   0x129808              below; skipped while NoFlares holds [0x194304] at 0
import { packShade } from '../data/ramp.js';
import { lightNode } from './walk.js';
import { lightPosition } from './scenelights.js';

export const FLARE_SCALE = 30;
const LEVEL = 0.00625;                                // [0x190fed]
const FIX16 = 103079215104.0;                         // [0x195dd0]: 1.5 * 2^36, so a double's low dword is 16.16

const cell = new DataView(new ArrayBuffer(8));
/** `fadd [0x195dd0]` + `fstp qword`: the value in 16.16, as the low dword of the double. */
function fixed16(v) { cell.setFloat64(0, v + FIX16, true); return cell.getInt32(0, true); }
const ceil16 = (f) => ((f + 0xffff) | 0) >> 16;

const flagBits = new Uint32Array(1), flagFloat = new Float32Array(flagBits.buffer);
/** `test byte [light+0x2c],1`: the file's dword, which exp.js reads as a float. */
export function isFlare(light) { flagFloat[0] = light.value; return (flagBits[0] & 1) === 1; }

/** 0x12e11c: the light's intensity table. */
export function flareTable([r, g, b]) {
  const table = new Uint16Array(256);
  for (let i = 0; i < 256; i++) table[i] = packShade(i * LEVEL * r, i * LEVEL * g, i * LEVEL * b);
  return table;
}

/** The scene's lights, ready for `flareNodes`: position tracks from the file, one table for each flare.  The other lights draw nothing but
 *  get a node too: among equal depths, where a node goes depends on whether the list's head is one of them (walk.js insertNode), so
 *  a missing light changes whether a flare is drawn before or after its particles. */
export function sceneFlares(records) {
  return records.map((light) => ({ light, bias: 0, table: isFlare(light) ? flareTable(light.colour) : null, pos: null }));
}

/** This frame's nodes, in record order. */
export function flareNodes(flares, time, cam, view, globals) {
  const nodes = [];
  for (const flare of flares) {
    flare.pos = lightPosition(flare.light, time);
    const node = lightNode(flare, { matrix: cam.matrix }, view, { lightScale: FLARE_SCALE, ...globals });
    if (node) nodes.push(node);
  }
  return nodes;
}

/** Add two RGB565 pixels, each channel clamped at its maximum (0x129a19..0x129a3f). */
function addSaturated(a, b) {
  const sum = a + b;
  const carries = (a ^ b ^ sum) & 0x820;                 // carries out of blue (bit 5) and green (bit 11)
  let out = sum & 0xffff;
  if (sum > 0xffff) out |= 0xf800;
  if (carries & 0x20) out |= 0x1f;
  if (carries & 0x800) out |= 0x7e0;
  return out;
}

/**
 * 0x129808: draw one node's sprite.  The rectangle (x, y) +- (rx, ry) / 2 is clipped to the page, the texture steps
 * are size / rx and size / ry in 16.16, starting at the first pixel's own offset into the sprite.
 */
export function drawFlare(page, node, texture, width, height, stride, guard = null) {
  const { x, y, rx, ry } = node, table = node.object.table;
  if (!table) return 0;
  const x0 = x - rx * 0.5, y0 = y - ry * 0.5, x1 = x + rx * 0.5, y1 = y + ry * 0.5;
  const left = Math.max(0, ceil16(fixed16(x0))), top = Math.max(0, ceil16(fixed16(y0)));
  if (left >= width || top >= height) return 0;
  let right = ceil16(fixed16(x1)), bottom = ceil16(fixed16(y1));
  if (right < 0 || bottom < 0) return 0;
  right = Math.min(right, width); bottom = Math.min(bottom, height);
  if (right <= left || bottom <= top) return 0;
  const du = texture.width / rx, dv = texture.height / ry;
  const stepU = fixed16(du), stepV = fixed16(dv);
  const startU = fixed16((left - x0) * du);
  let v = fixed16((top - y0) * dv);
  for (let row = top; row < bottom; row++, v = (v + stepV) | 0) {
    const line = ((v >> 16) & 0xff) * texture.width;
    let u = startU;
    if (guard && page.subarray(row * stride + left, row * stride + right).includes(guard.colour)) guard.mixed = true;
    for (let p = row * stride + left, end = row * stride + right; p < end; p++, u = (u + stepU) | 0)
      page[p] = addSaturated(page[p], table[texture.pixels[line + ((u >> 16) & 0xff)] || 0]);
  }
  return (right - left) * (bottom - top);
}
