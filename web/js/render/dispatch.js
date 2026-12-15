// tribesfi -- the drawing dispatch: the ten entry points of 0x131f80..0x1325b4 that decide what a polygon list
// becomes, plus the depth-choice helper 0x1325b4.  This is the layer between an object's face and the rasterisers.
//
// Every entry has the same shape; 0x131f80 is the cleanest:
//
//   * it sets the flag bits the clipper needs on the *list* (+0x04): 0x20 = interpolate u/v on a cut edge, 0x40 =
//     also compute 1/w, 0x60 = both (0x131fd4, 0x1320ae, 0x13243e, 0x1324a1, 0x13254e)
//   * some of them first copy the polygon's texture coordinates into the three vertex records (+0x2c, +0x30): the
//     k-th pointer at list+0x24+4k names a (u, v) pair, and k-th vertex pointer is list+0x30+4k
//   * they call the clipper 0x142370 (web/js/render/clip.js)
//   * when it produced no list, the list itself is drawn as *one* triangle from its first three vertex pointers
//     (+0x30, +0x34, +0x38 - which is why these lists are triangles); entry 0x132408 instead fans the unclipped list
//   * when it did, the clipped list is fanned by 0x142ddc (web/js/render/builder.js `fanTriangle`), count-2 triangles
//   * each triangle goes to the shared prep 0x131b00 (builder.js) together with the rasteriser the entry picked -
//     except entry 0x132490, which calls 0x14ac82 itself and never touches 0x131b00
//
// What actually differs between the ten is only: the level/colour they set up, whether they copy u/v, which flag
// bits they add, and which rasteriser they choose.  That is the table at the bottom - the whole difference.
//
// The rasteriser choice, by entry (from the listing):
//   0x131f80  0x142876                          the flat fill; also sets the current colour
//   0x132038  0x142e32 / 0x1414de / 0x1438da    [ctx+0x6d] == 1 -> 0x142e32; else [ctx+0x6b] & 0x10 -> 0x1414de;
//                                               else 0x1438da (0x1320de..0x1320ff, repeated per triangle)
//   0x132118  0x14437e / 0x145386               [0x194370] != 0 or [ctx+0x6b] & 0x10 -> 0x14437e, else 0x145386
//   0x13220e  0x145eea                          the byte-texture immediate loop
//   0x1322ac  0x142e32 / 0x1438da               [ctx+0x6d] == 1 -> 0x142e32, else 0x1438da
//   0x13236c  0x1494e2
//   0x132408  0x149fa6
//   0x132490  0x14ac82                          no prep, no clipping of the records: the three pointers go straight in
//   0x132518  0x14b6e6
//
// The colour: 0x131f80 takes the list's level (+0x08, clamped to 255.0 at 0x191100), truncates it (0x11338e's
// frndint runs with rounding set to truncate), and reads a 16-bit
// entry from the table at [ctx+0x14] into the global 0x196100 - the flat fill's colour.  0x132038 puts the clamped
// integer level itself there.  Neither changes the calls, so the check treats it as an output value.
//
// Not ported here: 0x131b00 itself (builder.js, the u/v wrap and the degenerate-u nudge), and the rasterisers.

import { clipList, R } from './clip.js';
import { fanTriangle } from './builder.js';

/** 0x191100: the level clamp is against 255.0; `fcomp` + `jbe` keeps a NaN, which `>` also does. */
const LEVEL_MAX = 255;

/** 0x1910f4 style stores of a float32 into a record field. */
const f = Math.fround;

/** The rasteriser addresses the entries can pick (0x142876 and friends). */
export const RASTER = {
  FLAT: 0x142876,
  E32: 0x142e32,
  E14DE: 0x1414de,
  AFFINE: 0x1438da,
  PERSP: 0x14437e,
  PERSP2: 0x145386,
  BYTE_IMM: 0x145eea,
  E1494E2: 0x1494e2,
  E149FA6: 0x149fa6,
  E14B6E6: 0x14b6e6,
  SPRITE: 0x14ac82,
};

/** The k-th u/v pair of a list: the pointer at list+0x24+4k names it (0x132084 / 0x13212c / 0x1322c0 ...). */
export function assignUv(list) {
  for (let k = 0; k < list.verts.length; k++) {
    const pair = list.uv && list.uv[k];
    if (!pair) continue;
    list.verts[k][R.u] = f(pair[0]);      // +0x2c
    list.verts[k][R.v] = f(pair[1]);      // +0x30
  }
}

/** 0x131f80's and 0x132038's level: [list+0x08] kept below 255.0 (0x131f99..0x131fa4, 0x13204b..0x13206b). */
export function levelOf(list) {
  const v = list.level;
  return v > LEVEL_MAX ? LEVEL_MAX : v;                 // 0x191100 = 255.0f
}

/** The ten entries.  `flag` is ORed into the list's flag word; `colour` says what goes to 0x196100; `empty` says what
 *  happens when the clipper returns nothing ('whole' = draw the list as one triangle, 'fan' = fan it anyway). */
export const ENTRIES = [
  { addr: 0x131f80, name: 'flat', flag: 0x20, uv: false, colour: 'table', raster: () => RASTER.FLAT },
  { addr: 0x132038, name: 'level + affine', flag: 0x20, uv: true, colour: 'level',
    raster: (ctx) => (ctx.mode6d === 1 ? RASTER.E32 : (ctx.flags6b & 0x10 ? RASTER.E14DE : RASTER.AFFINE)) },
  { addr: 0x132118, name: 'perspective', flag: 0x20, uv: true,
    raster: (ctx) => (ctx.depth !== 0 || (ctx.flags6b & 0x10) ? RASTER.PERSP : RASTER.PERSP2) },
  { addr: 0x13220e, name: 'byte texture', flag: 0x20, uv: true, raster: () => RASTER.BYTE_IMM },
  { addr: 0x1322ac, name: 'affine', flag: 0x20, uv: true,
    raster: (ctx) => (ctx.mode6d === 1 ? RASTER.E32 : RASTER.AFFINE) },
  { addr: 0x13236c, name: 'raster 0x1494e2', flag: 0x20, uv: true, raster: () => RASTER.E1494E2 },
  { addr: 0x132408, name: 'raster 0x149fa6', flag: 0x60, uv: true, raster: () => RASTER.E149FA6, empty: 'fan' },
  { addr: 0x132490, name: 'raster 0x14ac82', flag: 0x40, uv: false, raster: () => RASTER.SPRITE,
    prep: false },
  { addr: 0x132518, name: 'raster 0x14b6e6', flag: 0x60, uv: true, raster: () => RASTER.E14B6E6 },
];

export const ENTRY_BY_ADDR = new Map(ENTRIES.map((e) => [e.addr, e]));

/** 0x1325b4: not a draw at all - it inserts `node` into the sorted chain hanging off `head`'s +0x0c field, by the
 *  level at +0x08 (`cmp` on the raw dwords, 0x1325c8), and returns the new head.  The chain is a display list sorted
 *  front to back; it installs no rasteriser and draws nothing, which is why the frame check never sees it. */
export function insertByLevel(head, node) {
  if (!node) { head.next = null; return head; }              // 0x1325bc: no candidate, empty the chain
  if (!(node.level >= head.level)) { head.next = node; return head; }   // 0x1325cb: node in front
  let cur = node, nxt = node.next;                           // 0x1325dc..0x1325f2: walk while the candidate is behind
  while (nxt) {
    const cand = cur.next;
    if (head.level >= cand.level) break;
    cur = cand;
    nxt = cand.next;
  }
  head.next = cur.next;                                      // 0x1325f4: splice between cur and its successor
  cur.next = head;
  return node;
}

/**
 * Run one entry over one polygon list.
 *   list = { flags, level, verts: [record, ...], uv: [[u, v], ...] }   what the record at eax holds
 *   ctx  = { flags6b, mode6d, depth, colourTable, view }               the context record and the frame's globals
 * Returns the calls the entry makes, in order: { raster, tri: [a, d, b], colour }.  `tri` holds the three records the
 * rasteriser is handed, which is exactly what 0x131b00 reads from the triangle struct ([tri+0x30/0x34/0x38]).
 */
export function dispatch(entry, list, ctx = {}) {
  const e = typeof entry === 'number' ? ENTRY_BY_ADDR.get(entry) : entry;
  if (!e) throw new Error(`not a dispatch entry: ${entry}`);
  const calls = [];
  let colour = ctx.colour ?? null;
  const tri = (raster, recs) => calls.push({ raster, tri: recs.slice(0, 3), colour });
  const fan = (verts, raster) => {
    const n = verts.length;
    if (n < 3) return;                                  // 0x131ffe `cmp ecx,3; jl`
    for (let i = 0; i < n - 2; i++) tri(raster, fanTriangle(verts, i));
  };

  // the level/colour the entry sets up (0x131f8b..0x131fcf, 0x132043..0x132079)
  if (e.colour === 'level') {
    colour = Math.trunc(levelOf(list)) | 0;
  } else if (e.colour === 'table') {
    // 0x131fb6 calls 0x11338e: its frndint runs with the control word's rounding set to truncate (`or` 0x1f into
    // the high byte), so 54.66 indexes 54, not 55 - see objectkind.js flatColourIndex.
    const idx = Math.trunc(levelOf(list)) | 0;
    colour = ctx.colourTable ? ctx.colourTable[idx & 0xffff] : 0;
  }

  if (e.uv) assignUv(list);                             // 0x132084.. / 0x13212c.. / 0x1322c0..
  list.flags = (list.flags | e.flag) & 0xff;            // `or BYTE [list+4],...`
  const out = e.clip === false ? null
    : clipList({ flags: list.flags, verts: list.verts }, ctx.view);   // 0x142370

  const raster = e.raster(ctx);
  if (!out) {
    if (e.empty === 'fan') fan(list.verts, raster);     // 0x13244e: the list stays the input list
    else tri(raster, list.verts);                       // one call over the list's own first three pointers
  } else {
    fan(out, raster);
  }
  return calls;
}
