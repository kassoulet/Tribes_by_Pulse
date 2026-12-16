// tribesfi -- the polygon clipper the drawing dispatch runs before every fan (0x142370), the new-vertex
// interpolator it calls (0x15a6f0) and the projection of a clipped vertex (0x14c7fc).
//
// What a list is.  An object's drawable face is a *list* record: +0x04 a flag word, +0x10 a count, +0x30 the count
// pointers to 0x60-byte vertex records.  0x142370 takes one, clips it against the five view planes, projects the
// survivors, and stores the resulting list at +0x0c of the input (`[list+0xc] = out`, 0x142860).  Two cases return a
// null list with +0x0c = 0 (0x1423cd): the list's own flag word has bit 0x10 (nothing to draw), or no vertex of the
// list carries any frustum flag, in which case the caller keeps the list it already has and does not clip at all.
//
// The five passes are the same body five times, in this order (the gate is the OR of the *previous* pass's output
// flags, and a skipped pass leaves that OR alone - 0x142422, 0x1424d6, 0x1425b8, 0x142698, 0x142778):
//
//   0x14242b  bit 0x10  near plane   w = 0x1a1404 (0.5)
//   0x1424e1  bit 0x02  left         fx*x + cz*w = 0   (screen x = 0)
//   0x1425c3  bit 0x01  right        fx*x - cz*w = 0   (screen x = 320)
//   0x1426a3  bit 0x08  top          fy*y + cy*w = 0   (screen y = 0)
//   0x142783  bit 0x04  bottom       fy*y - cy*w = 0   (screen y = 200)
//
// Each pass walks the current pointer list; a vertex whose flag has the pass's bit is dropped (it is outside), and
// when the bit differs between the vertex and the *next* one (the list wraps) a new vertex is interpolated onto the
// plane and inserted between them.  That is textbook Sutherland-Hodgman with the original's own arithmetic.
//
// 0x15a6f0 writes only what the object asked for: x, y, w always; u and v (+0x2c, +0x30) when bit 0x20 of the list
// flags is set; 1/w (+0x44) when bit 0x40 is.  Everything else keeps the allocator's fill.  Then it computes the
// frustum code at +0x3c itself (0x15a7d2..0x15a817), from the float32 values it just stored, by multiplying x and
// y by the focal lengths and w by the two centres and comparing the *bit patterns* as signed 32-bit integers: a
// positive float's bit pattern orders like the float, and the left/top tests flip the sign bit first, so the four
// tests read `x*fx >= 160*w`, `-x*fx >= 160*w`, `y*fy >= 100*w`, `-y*fy >= 100*w` (1 right, 2 left, 4 bottom,
// 8 top).  It never sets 0x10: a clipped vertex is on a plane, not behind the eye.
//
// 0x14c7fc then walks the finished list and projects every vertex: +0x5c = 1/w, +0x20 = 160 + (x*fx)/w,
// +0x24 = 100 + (y*fy)/w, both clamped into the page (0x14c850/0x14c861/0x14c87b/0x14c891), and +0x3c = 0.  It
// works from the record's view-space fields only, which is why a clipped record needs no world space.
//
// Arithmetic: every store is float32; the intermediates are the x87's 64-bit significand (control word 0x037f), and
// x87.js rounds the result of every fsub/fmul/fadd/fdiv to 64 bits as the original does.  Plain doubles matched the
// 432 interpolations of the three clip captures (`clip15`, `clip22`, `clip25`) but failed on scene-1 frame `fb25`:
// a clipped CLIFFTOP vertex landed one float32 ulp out in w/u/v and one texture pixel differed.  Unrounded
// double-double gave the same wrong values; rounding after each operation is what fixed it.  `test-clip.mjs` compares
// every interpolated record's sixty bytes and every per-pass pointer list with the emulator's own.

import { VIEW_320x200 } from './project.js';
import * as X from './x87.js';

const { toF32, from: D } = X;

/** Field indices in a Float32Array view of a 0x60-byte vertex record (same layout project.js uses).  +0x3c and
 *  +0x40 are integer dwords in memory, so they are read and written through an Int32Array over the same bytes
 *  (`flagsOf` / `setFlags`), not through the float view. */
export const R = {
  vx: 6,        // +0x18 view-space x
  vy: 7,        // +0x1c view-space y
  sx: 8,        // +0x20 screen x
  sy: 9,        // +0x24 screen y
  w: 10,        // +0x28 homogeneous w
  u: 11,        // +0x2c
  v: 12,        // +0x30
  flags: 15,    // +0x3c
  stamp: 16,    // +0x40
  iw: 17,       // +0x44 1/w (only when the list asks for it)
  invW: 23,     // +0x5c
};

/** The same 24 dwords as signed integers; the frustum code and the frame stamp live here. */
export function ints(rec) {
  if (!rec.ints) rec.ints = new Int32Array(rec.buffer);
  return rec.ints;
}
export const flagsOf = (rec) => ints(rec)[R.flags];
export function setFlags(rec, v) { ints(rec)[R.flags] = v | 0; }

export const PLANE = { NEAR: 0x10, LEFT: 0x02, RIGHT: 0x01, TOP: 0x08, BOTTOM: 0x04 };

/** The passes in the order 0x142370 runs them. */
export const PASSES = [PLANE.NEAR, PLANE.LEFT, PLANE.RIGHT, PLANE.TOP, PLANE.BOTTOM];

// The pool 0x1c2bd4 is filled with 0xEEEEEEEE when the demo starts, so a freshly bumped vertex record carries that
// pattern in every field the interpolator does not write; starting from it is what lets the check compare all 96
// bytes of a new record rather than just the ones the port happens to know about.
export const POOL_FILL = 0xeeeeeeee;

const f = Math.fround;

/** A vertex record as the bump allocator would hand it out: 0x60 bytes of the pool fill. */
export function newVertex() {
  const rec = new Float32Array(24);
  new Uint32Array(rec.buffer).fill(POOL_FILL);
  return rec;
}

const scratch = new DataView(new ArrayBuffer(4));
/** The signed 32-bit integer the original's `cmp` sees for a float32 (0x15a7ea and friends). */
const asInt = (v) => {
  scratch.setFloat32(0, v, true);
  return scratch.getInt32(0, true);
};
/** 0x15a7d2..0x15a817: the frustum code of a vertex, from the float32 fields it was stored with.  The four tests are
 *  `x*fx >= 160*w`, `-x*fx >= 160*w`, `y*fy >= 100*w`, `-y*fy >= 100*w` on the stored values' bit patterns, and the
 *  negation is the original's `xor 0x80000000` on those bits (0x15a7fa / 0x15a7ff). */
export function clipCode(rec, view) {
  const x = f(rec[R.vx] * view.focalX);
  const y = f(rec[R.vy] * view.focalY);
  const wx = f(rec[R.w] * view.centreX);      // 0x1a1400
  const wy = f(rec[R.w] * view.centreY);      // 0x1a13fc
  const kx = asInt(x), ky = asInt(y), kwx = asInt(wx), kwy = asInt(wy);
  let code = 0;
  if (!(kx < kwx)) code |= PLANE.RIGHT;
  if (!((kx ^ -0x80000000) < kwx)) code |= PLANE.LEFT;
  if (!(ky < kwy)) code |= PLANE.BOTTOM;
  if (!((ky ^ -0x80000000) < kwy)) code |= PLANE.TOP;
  return code;
}

/** 0x15a6f0: interpolate a new vertex between `cur` (ebx) and `next` (edx) at parameter `t`, on the caller's list
 *  flags (0x1c61a0).  Returns the new record; `cur` and `next` are only read. */
export function lerpVertex(cur, next, t, listFlags, view) {
  const r = newVertex();
  // 0x15a6f0: diff = next - cur (fsub); prod = diff*t (fmul); store cur + prod (fadd, fstp DWORD), every op 64-bit.
  const lerp = (k) => toF32(X.add(D(cur[k]), X.mul(X.sub(D(next[k]), D(cur[k])), t)));
  r[R.vx] = lerp(R.vx);                                     // 0x15a735
  r[R.vy] = lerp(R.vy);                                     // 0x15a738
  r[R.w] = lerp(R.w);                                       // 0x15a781 / 0x15a789
  if (listFlags & 0x20) {                                   // 0x15a73e
    r[R.u] = lerp(R.u);                                     // 0x15a765
    r[R.v] = lerp(R.v);                                     // 0x15a768
  }
  if (listFlags & 0x40) r[R.iw] = lerp(R.iw);               // 0x15a76b..0x15a784
  setFlags(r, clipCode(r, view));                           // 0x15a817
  return r;
}

/** The clip parameter of one pass, in the original's instruction order with x87 64-bit rounding after each op:
 *    near   t = (w - near) / (w - w_next)                                   0x14248b..0x14249e
 *    ±x     t = -(fx*x ± cz*w) / (fx*(x_next-x) ± cz*(w_next-w))            0x142544..0x14257a
 *    ±y     the same on y with fy and cy                                    0x142626..0x14265c
 *  where ± is + for the left/top plane and - for the right/bottom one.  Returned as an extended pair. */
export function planeT(plane, cur, next, view) {
  const { focalX: fx, focalY: fy, centreX: cz, centreY: cy, near } = view;
  const val = (v) => D(v);
  switch (plane) {
    case PLANE.NEAR: {
      const den = X.sub(val(cur[R.w]), val(next[R.w]));
      const num = X.sub(val(cur[R.w]), val(near));
      return X.div(num, den);
    }
    case PLANE.LEFT: {
      const dx = X.sub(val(next[R.vx]), val(cur[R.vx]));
      const t1 = X.mul(val(fx), dx);
      const dw = X.sub(val(next[R.w]), val(cur[R.w]));
      const t2 = X.mul(val(cz), dw);
      const den = X.add(t1, t2);
      const num = X.neg(X.add(X.mul(val(fx), val(cur[R.vx])), X.mul(val(cz), val(cur[R.w]))));
      return X.div(num, den);
    }
    case PLANE.RIGHT: {
      const dx = X.sub(val(next[R.vx]), val(cur[R.vx]));
      const t1 = X.mul(val(fx), dx);
      const dw = X.sub(val(next[R.w]), val(cur[R.w]));
      const t2 = X.mul(val(cz), dw);
      const den = X.sub(t1, t2);
      const num = X.neg(X.sub(X.mul(val(fx), val(cur[R.vx])), X.mul(val(cz), val(cur[R.w]))));
      return X.div(num, den);
    }
    case PLANE.TOP: {
      const dy = X.sub(val(next[R.vy]), val(cur[R.vy]));
      const t1 = X.mul(val(fy), dy);
      const dw = X.sub(val(next[R.w]), val(cur[R.w]));
      const t2 = X.mul(val(cy), dw);
      const den = X.add(t1, t2);
      const num = X.neg(X.add(X.mul(val(fy), val(cur[R.vy])), X.mul(val(cy), val(cur[R.w]))));
      return X.div(num, den);
    }
    case PLANE.BOTTOM: {
      const dy = X.sub(val(next[R.vy]), val(cur[R.vy]));
      const t1 = X.mul(val(fy), dy);
      const dw = X.sub(val(next[R.w]), val(cur[R.w]));
      const t2 = X.mul(val(cy), dw);
      const den = X.sub(t1, t2);
      const num = X.neg(X.sub(X.mul(val(fy), val(cur[R.vy])), X.mul(val(cy), val(cur[R.w]))));
      return X.div(num, den);
    }
    default: throw new Error(`no such plane ${plane}`);
  }
}

/** 0x14c7fc: project a vertex that already carries view-space x, y and w, and clear its frustum code. */
export function projectClipped(rec, view) {
  const w = D(rec[R.w]);
  const iw = X.div(D(1), w);                                       // 0x14c804
  const iwF = toF32(iw);                                          // 0x14c81b (stored to [esp])
  rec[R.invW] = iwF;                                              // 0x14c837
  const ax = X.mul(D(rec[R.vx]), D(view.focalX));                 // 0x14c807..0x14c80a
  const ay = X.mul(D(rec[R.vy]), D(view.focalY));                 // 0x14c810..0x14c813
  rec[R.sx] = toF32(X.add(X.mul(ax, D(iwF)), D(view.centreX)));   // 0x14c81e..0x14c842
  rec[R.sy] = toF32(X.add(X.mul(ay, D(iwF)), D(view.centreY)));   // 0x14c823..0x14c845
  // 0x14c850 / 0x14c861: a NaN skips both clamps (fcomp then jbe), which is what `>` and `<` do here.
  if (rec[R.sx] < 0) rec[R.sx] = 0;
  if (rec[R.sy] < 0) rec[R.sy] = 0;
  if (rec[R.sx] > view.maxX) rec[R.sx] = view.maxX;
  if (rec[R.sy] > view.maxY) rec[R.sy] = view.maxY;
  setFlags(rec, 0);                                               // 0x14c894
  return rec;
}

/** 0x142370: clip one list against the five planes and project what is left.
 *  `list` is { flags, verts: [record, ...] } - what [list+0x04] and the pointer array at [list+0x30] hold.
 *  Returns the surviving records in order (the original's output list), or null when the original returns 0 with
 *  [list+0x0c] = 0 and the caller draws the list itself.
 *  `trace`, when given, receives one entry per pass that ran: { plane, recs }. */
export function clipList(list, view = VIEW_320x200, trace = null) {
  if (list.flags & PLANE.NEAR) return null;                       // 0x142385: the list itself is marked off screen
  let all = 0;                                                    // 0x1423a8..0x1423c5
  for (const v of list.verts) all |= flagsOf(v);
  if (!all) return null;                                          // 0x1423c9: nothing carries a frustum flag

  let cur = list.verts.slice();
  for (const plane of PASSES) {
    if (!(all & plane)) continue;                                 // a skipped pass keeps the previous OR
    const out = [];
    let ored = 0;                                                 // [esp+0x1c], reset at the pass's start
    for (let i = 0; i < cur.length; i++) {
      const v = cur[i], next = cur[(i + 1) % cur.length];         // the list wraps (0x14245d)
      if (!(flagsOf(v) & plane)) {
        out.push(v);                                              // 0x14246f
        ored |= flagsOf(v);
      }
      if ((flagsOf(v) ^ flagsOf(next)) & plane) {                  // 0x142487: the edge crosses this plane
        const w = lerpVertex(v, next, planeT(plane, v, next, view), list.flags, view);
        out.push(w);
        ored |= flagsOf(w);
      }
    }
    cur = out;
    all = ored;
    // a snapshot of the pass output, copied: the records are projected in place below, and the trace must show
    // the state the emulator's own dump was taken in (right after the pass).
    if (trace) trace.push({ plane, recs: cur.map((r) => { const c = new Float32Array(24); c.set(r); return c; }) });
  }
  for (const v of cur) projectClipped(v, view);                   // 0x142845..0x142852
  return cur;
}
