// tribesfi -- the frame walk 0x132606: the per-frame stage that turns scene objects into the display lists the drawing
// entries consume.  This module ports the walk's frame-level part - the projection constants and clamps it derives from
// the frame context, the row table its rasterisers index, and the light (0xf4-record) loop with the depth bucket it
// sorts by.  What it does not port yet is listed at the bottom of this comment.
//
// 0x132606 is called with eax = the frame context and edx = a flag.  The entry the demo uses is 0x132608 (0x132606 is a
// two-byte `mov eax,eax` pad) and the call site is 0x1194c7 in the frame driver 0x119338: eax = [0x1a13e8], edx = 0, so
// 0x114b18 is skipped.  The phases run in this order:
//
//   +0x00..0x06   the frame stamp: [0x1a13ec] += 4 (0x13261f).  Every list carries the stamp it was built for at
//                 +0x20 and the bucket walk skips a node whose stamp is not the current one (0x132aef).
//   0x13262a      0x114b18 (only when edx != 0), 0x11a2e4, 0x12e058, then the camera 0x1312d4
//   0x132652      the row table at 0x1c4cf0: [ctx+0x28] entries, entry i = [ctx+0x04] + 2 * i * [ctx+0x2c]
//   0x132690      eleven begin-frame calls, one per rasteriser family (0x144378, 0x1414d8, 0x145380, 0x142870,
//                 0x145ee4, 0x1438d4, 0x142e2c, 0x149fa0, 0x14ac7c, 0x14b6e0, 0x1494dc), each with eax = 2*[ctx+0x2c]
//   0x13274b      the projection constants (frameConstants below)
//   0x1327ce      the 0x358 records: three negated floats each into 0x1c5d00..0x1c5d08, then 0x14c3d0
//   0x13282f      0x14c5b8 (bucketSplit below), 0x14c5b8's input being the table at 0x1c2c30
//   0x13284f      the light loop (lightNode below), one node per light into the sorted chain
//   0x1329af      the particle list at 0x1a1494: [count] pointers at 0x1a1490, one node each (kind 2)
//   0x132a73      the chain walk: buckets 0x3ff down to 0, plus the list's own nodes, drawing by kind
//
// The context record's fields this file reads (all measured): +0x04 the drawing buffer, +0x24 the width, +0x28 the
// height, +0x2c the row stride in pixels, +0x38 / +0x3c the focal lengths, +0xa8.. a 3x4 view matrix in column-major
// by output (the same layout project.js's viewDot takes).
//
// The scene loop that feeds the object list (0x1327ce..0x13282d) is `meshLoop` below: it stores each mesh's negated
// +0x1e8 triple and calls the per-mesh stage, whose 0x14c58d handoff is the two pointers 0x15a824 walks.  What it does
// not derive is the mesh records themselves (their animation and instancing, 0x119338 / 0x130018 / 0x13083c).
//
// Not ported here, and therefore still replayed from the capture in frame.js: the camera 0x1312d4, the per-object
// instancing that fills the mesh records (0x119338, 0x130018 / 0x13083c), the lighting 0x14c3d0, the particle node path
// (0x116ae4), the flare draw 0x129808, and the eleven begin-frame resets.  The object list -> 0x1c2c30 table half of that stage is scene.js: `buildObjectNodes` runs 0x15a824 over a
// list (plane test, vertex pass, tail, depth, key, insert) and this walk's split then reads the table it leaves.  So a
// frame is not yet built from the scene alone - the list still comes from the capture - but both node producers (the
// lights here and the objects in scene.js) and the frame constants every draw uses are now computed.

import { entryFor } from './objectkind.js';

/** [0x1a13ec]: the frame stamp, advanced by 4 at the start of every walk (0x13261f). */
export const STAMP_STEP = 4;

/** 0x191104 / 0x19110c / 0x191114: the three doubles the constants are built from. */
const HALF = 0.5;        // 0x191104, used as width * 0.5
const TWO = 2.0;         // 0x19110c, used as height * 0.5 * 2 = height
const MINUS_HALF = -0.5; // 0x191114, the clamp's -0.5

/**
 * 0x13274b..0x1327c4: the constants a frame projects with, and the clamps the projection stores into.
 *
 *   0x1a1400 = 0.5 * width            (x centre; 0x132762)
 *   0x1a13fc = 0.5 * height           (y centre; 0x132774)
 *   0x1a13f4 = ctx+0x38               (focal x; 0x132793)
 *   0x1a13f8 = ctx+0x3c               (focal y; 0x13279c)
 *   0x1a13e0 = width  - 0.5           (max x; 0x1327be)
 *   0x1a13dc = height - 0.5           (max y; 0x1327c4)
 *
 * The two subtractions are computed as width + -0.5 and height + -0.5, which is exact in the original's extended
 * precision for these magnitudes.  The width and height are *integers* in the original (`fild`, not `fld`).
 */
export function frameConstants(ctx) {
  const width = ctx.width | 0, height = ctx.height | 0;
  return {
    focalX: ctx.focalX,                       // 0x1a13f4
    focalY: ctx.focalY,                       // 0x1a13f8
    centreX: HALF * width,                    // 0x1a1400
    centreY: HALF * height,                   // 0x1a13fc
    maxX: width - 0.5,                        // 0x1a13e0
    maxY: height - 0.5,                       // 0x1a13dc
  };
}

/** 0x1a1404: the near plane the projection tests against (0.5 in scene 1, a per-view global like the focals). */
export const NEAR_320x200 = 0.5;

/**
 * 0x132652..0x13268e: the row table 0x1c4cf0 the flat fill and the span loops index by scanline: [ctx+0x28] entries,
 * entry i = [ctx+0x04] + 2 * i * [ctx+0x2c] (the drawing buffer, and the stride in *pixels* doubled for 16-bit).  The
 * original writes it as dwords; `out` is filled and returned.
 */
export function rowTable(ctx, out = new Array(ctx.height | 0)) {
  const n = ctx.height | 0, stride = 2 * (ctx.stride | 0), base = ctx.buffer >>> 0;
  for (let i = 0; i < n; i++) out[i] = (base + i * stride) >>> 0;   // 0x132678
  return out;
}

/** One dot product of the view matrix: x*M[o] + y*M[4+o] + z*M[8+o] + M[12+o].  The order is the instruction order at
 *  0x13285e..0x13287d (row 0), 0x132887..0x1328a6 and 0x1328b0..0x1328cf; the products of float32 values are exact in
 *  a double, and each result is stored float32 by the caller (`fstp DWORD [esp+0x18]` etc.). */
export function viewDot(x, y, z, m, o) {
  return ((x * m[o] + y * m[4 + o]) + z * m[8 + o]) + m[12 + o];
}

/** The 0x1c4cf0 float the light's +0x4c is compared against, and the +0x44/+0x48/+0x4c/+0x50 fields it fills. */
export const LIGHT = { pos: 0x14, x: 0x44, y: 0x48, rx: 0x4c, ry: 0x50, colour: 0x38, level: 0x2c };

/**
 * 0x14c718, the single-point projection: a record's view-space +0x18 / +0x1c / +0x28 in, its screen position +0x20 /
 * +0x24 and its six-bit mask +0x3c out.  The light loop 0x1328e5 tests the mask's 0x10 bit and drops the light; the
 * clipper reads the other four.
 *
 *   ax = vx * focalX, ay = vy * focalY            (each stored float32, 0x14c71f..0x14c73c)
 *   w > [0x1a1404]  ->  sx = ax*(1/w) + 0x1a1400, sy = ay*(1/w) + 0x1a13fc   (0x14c752..0x14c77a)
 *   else            ->  behind: +0x20 / +0x24 keep their old values, and the mask starts at 0x10 (0x14c74b)
 *   then, behind or not, the four plane bits (0x14c77d..0x14c7f1) against `w * centreX` and `w * centreY` - both
 *   products stored float32 first (0x14c795 / 0x14c799) - with strict ordered `>` compares (`jbe` skips the `or`), and
 *   the last two on the *negated* ax / ay (0x14c7c1 / 0x14c7c5).
 *
 * The mask's bits are the mesh cull's own (0x14c940): 1 right, 2 left, 4 bottom, 8 top, 0x10 behind.  These compares are
 * `>` where 0x15a894's vertex pass (project.js) uses `>=`, so a point exactly on a plane differs between the two
 * routines - which is why the port keeps both instead of sharing one.
 */
export function project(rec, constants, near = NEAR_320x200) {
  const ax = Math.fround(rec.vx * constants.focalX);
  const ay = Math.fround(rec.vy * constants.focalY);
  const w = rec.w;
  let sx = 0, sy = 0;
  const front = w > near;                                  // 0x14c740 `fcomp` + `ja`
  if (front) {
    const invW = 1 / w;
    sx = Math.fround(invW * ax + constants.centreX);        // 0x14c75a..0x14c777
    sy = Math.fround(invW * ay + constants.centreY);
  }
  const cx = Math.fround(w * constants.centreX);             // 0x14c77d..0x14c799, stored float32
  const cy = Math.fround(w * constants.centreY);
  let mask = front ? 0 : 0x10;
  if (ax > cx) mask |= 0x1;                                 // 0x14c7a4
  if (ay > cy) mask |= 0x4;                                 // 0x14c7b4
  if (-ax > cx) mask |= 0x2;                                // 0x14c7dc (fchs at 0x14c7c1)
  if (-ay > cy) mask |= 0x8;                                // 0x14c7ec (fchs at 0x14c7c5)
  return { sx, sy, behind: !front, mask };
}

/**
 * The walk's eleven begin-frame resets (0x132690..0x132746): one `mov [global],eax; ret` per rasteriser family, each
 * given `eax = 2 * [ctx+0x2c]` - the frame's row stride in bytes.  The family is the routine that receives it and the
 * global is the cell it lands in; four of the eleven sit behind a one-byte pad, which is why a listing split at the
 * call target shows them misaligned (see re/disrange.py).
 */
export const FRAME_RESETS = [
  { family: 0x144378, global: 0x1962e0 },
  { family: 0x1414d8, global: 0x196028 },
  { family: 0x145380, global: 0x196430 },
  { family: 0x142870, global: 0x19615c },
  { family: 0x145ee4, global: 0x1964dc },
  { family: 0x1438d4, global: 0x196294 },
  { family: 0x142e2c, global: 0x1961e8 },
  { family: 0x149fa0, global: 0x1965c4 },
  { family: 0x14ac7c, global: 0x196678 },
  { family: 0x14b6e0, global: 0x19672c },
  { family: 0x1494dc, global: 0x196578 },
];

/** 0x132690..0x132746: the eleven resets, in call order.  `globals` is what a check can compare with the original's own
 *  cells; the port's span loops already take the stride as an argument, so this object is the frame state they would
 *  read in the original. */
export function beginFrame(ctx) {
  const stride = 2 * (ctx.stride | 0);                     // 0x132697..0x13269a, `add eax,eax`
  return { stride, globals: FRAME_RESETS.map(() => stride) };
}

/**
 * 0x1327ce..0x13282d: the walk's mesh loop - the scene loop whose per-mesh stage (0x14c3d0, instancing.js `meshStage`)
 * is what hands the object records to 0x15a824.
 *
 * For each of the [0x1a1470] 0x358 records at [0x1a1444] (`meshes`):
 *
 *   0x1327e4..0x132814  the record's +0x1e8 / +0x1ec / +0x1f0 loaded, each negated with `fchs`, and stored in the
 *                       order the x87 stack forces - the reverse of the load order: 0x1c5d00 = -[+0x1f0],
 *                       0x1c5d04 = -[+0x1ec], 0x1c5d08 = -[+0x1e8] (measured, re/meshloopref.py: 128/128)
 *   0x13281a            the mesh stage, eax = the record; edx already holds the camera from 0x1327dc
 *   0x132825            edi += 0x358, esi += 1, `cmp esi,[0x1a1470]` (re-read every iteration) and `jl`
 *
 * The three globals are the mesh's translation for the frame: 0x11a7c2 and 0x134670 read them while the stage builds the
 * transforms, so the port passes the triple to the stage rather than writing a global.  A mesh the stage culls still has
 * its corner stored and its stage called - the cull is inside 0x14c3d0, not in this loop.
 *
 * Returns one `{ mesh, corner, stage }` per record in call order; `corner` is the stored triple and `stage` the stage's
 * own result.
 */
export function meshLoop(meshes, stage) {
  const out = [];
  for (const mesh of meshes) {
    const corner = [-mesh.at1e8[2], -mesh.at1e8[1], -mesh.at1e8[0]];   // 0x1327e4..0x132814, address order
    out.push({ mesh, corner, stage: stage(mesh, corner) });
  }
  return out;
}

/** 0x132946..0x13297e: the depth key.  `v` is the float the loop builds, `bits` its dword, and the original turns the
 *  sign into a monotone integer order (`not` for negatives, `or 0x80000000` otherwise) before `sar 22` and `and 0x3ff`
 *  - a 10-bit bucket that the chain then walks from 0x3ff down to 0. */
export function depthBucket(v) {
  const buf = depthBucket.buf || (depthBucket.buf = new DataView(new ArrayBuffer(4)));
  buf.setFloat32(0, v, true);
  let bits = buf.getInt32(0, true);
  bits = bits < 0 ? ~bits : bits | 0x80000000;
  return (bits >> 22) & 0x3ff;
}

/** 0x19111c: the double the depth key scales w by (3.0). */
export const DEPTH_SCALE = 3.0;

/**
 * 0x13284f..0x1329a9: one light record through the loop.
 *
 *   pos  the light's position, +0x14 / +0x18 / +0x1c      (the fill does not write it: the per-object code does)
 *   bias the record's +0x00, added to the depth key        (also outside the fill)
 *
 * The transformed position goes through `project`, a record behind the eye is dropped (0x1328e5), then
 *   +0x44 / +0x48 = the projected x / y                    (0x1328ff, 0x132902)
 *   +0x4c = focalX * [0x1a1464] / w, +0x50 = focalY * [0x1a1464] / w   (0x132909..0x132921)
 * and a light whose +0x4c reaches the max-x clamp is dropped too (0x132924).  The node it builds is kind 1 with the
 * record at +0x4, the depth bucket at +0x8 (0x132939..0x13298a).
 *
 * Returns null when the light is dropped, else `{ x, y, rx, ry, bucket, kind, object }` - the values the original
 * stores into the record and the node.
 */
export function lightNode(light, ctx, constants, globals) {
  const m = ctx.matrix;
  const vx = Math.fround(viewDot(light.pos[0], light.pos[1], light.pos[2], m, 0));
  const vy = Math.fround(viewDot(light.pos[0], light.pos[1], light.pos[2], m, 1));
  const w = Math.fround(viewDot(light.pos[0], light.pos[1], light.pos[2], m, 2));
  const p = project({ vx, vy, w }, constants, globals.near);
  if (p.behind) return null;                                   // 0x1328e0: `test BYTE [esp+0x3c],0x10`
  const k = globals.lightScale;                                // 0x1a1464
  const rx = Math.fround(constants.focalX * k / w);            // 0x132909..0x132915
  const ry = Math.fround(constants.focalY * k / w);            // 0x132918..0x13291c
  if (!(rx < constants.maxX)) return null;                     // 0x132924 `fcomp 0x1a13e0` + `jae`
  const depth = Math.fround((w * DEPTH_SCALE + (light.bias || 0) + globals.depthBias) * globals.depthScale);
  return { kind: 1, object: light, x: p.sx, y: p.sy, rx, ry, bucket: depthBucket(depth) };
}

/**
 * 0x1329af..0x132a71: one particle through the walk's particle phase, the kind-2 twin of the light loop.
 *
 *   count  [0x1a1490], the records at the pointers in [0x1a1494] (0x1329c1)
 *   pos    the record's +0x28 / +0x2c / +0x30              (0x1329d0..0x1329ef)
 *   bias   the record's +0x00                               (0x132a16)
 *
 * The depth is the view matrix's third row over that position, then `(w*3 + bias + [0x1a1498]) * [0x1a149c]` and the
 * same 10-bit fold as the lights (0x132a10..0x132a4b); the node is kind 2 with the record at +0x4 and the bucket at +0x8
 * (0x132a03..0x132a53) and is inserted into the sorted list by 0x1325b4 (`insertNode`).  Nothing about the particle is
 * projected here: the draw 0x116ae4 does that per vertex when the chain walk reaches the node.
 */
export function particleNode(rec, ctx, globals) {
  const m = ctx.matrix;
  const w = Math.fround(viewDot(rec.pos[0], rec.pos[1], rec.pos[2], m, 2));
  const depth = Math.fround((w * DEPTH_SCALE + (rec.bias || 0) + globals.depthBias) * globals.depthScale);
  return { kind: 2, object: rec, w, bucket: depthBucket(depth) };
}

/**
 * 0x1325b4: insert a node into the walk's sorted list.  Descending by bucket, and stable: a node whose bucket equals the
 * head's goes *after* it (0x1325c8 `jge` sends equal buckets to the scan), and the scan (0x1325e0) stops at the first
 * next whose bucket the node does not beat, so equal buckets keep insertion order.  The list is empty at the start of a
 * frame (0x11a2e4 resets the arena and [esp+0xac]), so a node with no head becomes the head (0x1325c0).
 */
export function insertNode(head, node) {
  if (!head) { node.next = null; return node; }
  if (node.bucket > head.bucket) { node.next = head; return node; }
  let prev = head;
  while (prev.next && node.bucket < prev.next.bucket) prev = prev.next;
  node.next = prev.next;
  prev.next = node;
  return head;
}

/**
 * 0x14c5b8: clears the walk's bucket table (0x1c3cf0, 0x400 dwords, 0x14c5bf..) and files every node of the table at
 * 0x1c2c30 into it by the node's +0x4 (0x14c5e4), pushing each onto that bucket's head (0x14c5f5 / 0x14c5f8, the
 * chain pointer at +0xc) so every chain comes out reversed.  `tableA` is the 0x1c2c30 table (one chain head per
 * index, linked by +0x8 = `next`).
 *
 * The +0x4 word is **not** the low ten bits the first table was indexed by: 0x12e088 stored `key >> 10` there (bits
 * 22..31 of the folded depth, the high ten bits of the 20-bit key), and 0x14c5e4 uses it, unmasked, as the final
 * bucket.  The port used to file by `node.bucket` (the low ten bits = the 0x1c2c30 index) - a bug that only showed
 * once the environment meshes were staged: their depth is negative (key ~0x80000..0x9ffff), so the low bits and the
 * high bits sort them in opposite places against the kid (key ~0x3f0000..0x400000), and the ground was drawn over it,
 * painting all 64000 pixels with no kid on screen.
 */
export function bucketSplit(tableA, buckets = 0x400) {
  const out = new Array(buckets).fill(null);
  for (let i = 0; i < buckets; i++) {
    let node = tableA[i] || null;                // 0x14c5dd: the source table's chain head
    while (node) {
      const next = node.next;                    // 0x14c5eb: the source chain's successor (+0x8), read first
      const b = node.depth;                      // 0x14c5e4: [+0x4] = key >> 10, the final bucket
      node.chain = out[b];                       // 0x14c5f5: [+0xc] = the bucket's previous head
      out[b] = node;                             // 0x14c5f8
      node = next;                               // 0x14c5ff
    }
  }
  return out;
}

/**
 * 0x132a73..0x132bf2: the chain walk - the order a frame's nodes are drawn in.  Two streams merge by the 10-bit depth
 * bucket, highest first: the bucket table (the object nodes, `objectBuckets`, as 0x14c5b8 left it) and the sorted list
 * of light and particle nodes the loop started with (`head`, chained by `next`).  For bucket index i = 0x3ff down:
 *
 *   0x132a78..0x132aa5  compare i with the list head's bucket: `i >= headBucket` -> drain object bucket i (0x132ad5),
 *                       else one list node (0x132aa7); with the list empty the head's bucket reads as 0 (0x132a83)
 *   0x132ad9..0x132b6f  per node of that bucket: skip it unless the stamp at [ctx+0x20] is the current frame (0x132aef),
 *                       else look the kind up in the context's own [ctx+0x6c] and pick the entry (0x132af8.., the table
 *                       objectkind.js ports), then follow +0xc
 *   0x132b7a            i--, and when i goes negative (0x132ad5 `test esi,esi` / `jl`) the list path takes over, which
 *                       is how the remaining list nodes are drained once every bucket has been drawn
 *   0x132aa7..0x132be1  one list node: [node] is its kind - 1 -> the flare draw 0x132b83, 2 -> 0x116ae4 (0x132bd2),
 *                       anything else draws nothing (0x132b16 / 0x132bb8) - then [esp+0xac] = [node+0xc]
 *
 * `objectBuckets[i]` heads a chain of `{ context: { stamp, kind, at0, at10 }, next }`; `head` is a chain of
 * `{ kind, bucket, object, next }`.  `visit` is called for every bucket drained and every node drawn, in order, with
 * `{ kind: 'bucket' | 'object' | 'list', ... }`.  The leaves themselves (the flare and particle draws) are not ported.
 */
export function chainWalk(objectBuckets, head, stamp, visit) {
  let node = head;                                   // [esp+0xac]
  let i = 0x3ff;                                     // edi
  for (;;) {
    const headBucket = node ? node.bucket : 0;       // 0x132a78..0x132a8a
    if (i >= 0 && i >= headBucket) {                 // 0x132a9e (jge) and 0x132ad5 (jl when i < 0)
      visit({ kind: 'bucket', bucket: i });
      for (let n = objectBuckets[i] || null; n; n = n.chain) {  // 0x132ad9..0x132b6f (+0xc is the chain link)
        // 0x132aef: a node whose context stamp is not the current frame is skipped - reported as `drawn: false` so a
        // check can follow the original's node loop exactly (it visits every node and draws the stamped ones)
        const drawn = n.context.stamp === stamp;
        visit({ kind: 'object', node: n, drawn,
                entry: drawn ? entryFor(n.context.kind, n.context.at0, n.context.at10) : 0 });
      }
      i--;                                           // 0x132b7a
      continue;
    }
    if (!node) {                                     // 0x132ab0 / 0x132bf2
      // the loop's last entry: 0x132aa7 loads an empty head and leaves.  Nothing is drawn, but it is a visit, so it is
      // reported as one with node = null rather than silently ending the walk.
      visit({ kind: 'list', node: null });
      return;
    }
    visit({ kind: 'list', node });                    // 0x132aa7..0x132b6a
    node = node.next;                                // 0x132be1
  }
}
