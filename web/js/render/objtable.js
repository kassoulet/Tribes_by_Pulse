// tribesfi -- the table the bucket split 0x14c5b8 reads: 0x1c2c30, 0x400 chain heads of 16-byte nodes, plus the bump
// arena they come from.  This is where the walk's object nodes are born, so it is the "who fills it" that the walk's
// documentation was missing.
//
//   0x12e058   `clearObjectTable`: the walk calls it at 0x132634, before the camera.  It zeroes the 0x400 heads
//              (0x12e060, addresses 0x1c2c30..0x1c3c2c) and resets the arena pointer [0x1c3c30] = [0x1c3c34], so a
//              frame's nodes are laid out from a fixed base in insertion order.
//   0x12e07c   `insertObjectNode(eax = key, edx = payload)`: bucket = key & 0x3ff (0x12e08b), depth = key >> 10
//              arithmetic (0x12e088), node = { +0 payload, +4 depth, +8 the bucket's previous head } (0x12e0ad..
//              0x12e0c2) from the arena, 16 bytes each; [0x195e78] / [0x195e74] keep the largest / smallest depth seen
//              (0x12e091, 0x12e09a).  The payload is what the walk reads as the node's context: its stamp at +0x20 is
//              the staleness test at 0x132aef.
//
// The one call site is 0x15ad14 (inside the scene loop at 0x15abcc): `edx` = the object's 0x3c-byte record, and the key
// is the object's depth through the same 10-bit-fold-then-shift treatment - the fold at 0x15ad01/0x15ad05 (`not` for
// negatives, `or 0x80000000` otherwise) followed by **`shr 0xc`** (0x15ad0f, logical, unlike the light loop's `sar 22`),
// so the bucket is the key's low 10 bits = bits 12..21 of the folded depth, and the node's +0x4 is bits 22..31.
//
// Not ported here: where 0x15abcc gets the object's depth from (the scene loop's vertex work), and 0x52's other fields.

/** 0x400 heads; the split and the walk both index it. */
export const OBJECT_BUCKETS = 0x400;

/**
 * 0x15acfb..0x15ad14: the key an object's depth becomes.  `depth` is the float32 (the object's transformed w plus
 * [0x196c8c], times [0x1a149c]); the fold turns its bits into a monotone unsigned, then the logical shift drops the 12
 * fractional bits.
 */
export function objectKey(depth) {
  const buf = objectKey.buf || (objectKey.buf = new DataView(new ArrayBuffer(4)));
  buf.setFloat32(0, depth, true);
  const bits = buf.getInt32(0, true);
  const mono = bits < 0 ? (~bits) >>> 0 : (bits | 0x80000000) >>> 0;   // 0x15ad01..0x15ad0a
  return mono >>> 12;                                                   // 0x15ad0f (shr, not sar)
}

/**
 * 0x12e058: a frame's empty table.  `arena` is [0x1c3c34], the base of the node arena; the nodes are returned by
 * `insertObjectNode` from `arena` in 16-byte steps, counter `next`.
 */
export function clearObjectTable(arena) {
  // [0x195e78] / [0x195e74] are *globals* the clear does not touch, so the original's bounds outlive a frame: at
  // vt 17.1 the capture reports 256..808 while that frame's own inserts only span 797..808, i.e. the 256 came from
  // an earlier frame.  The sink therefore keeps the frame's own extremes under different names instead of modelling
  // the globals.
  return { heads: new Array(OBJECT_BUCKETS).fill(null), arena: arena >>> 0, next: arena >>> 0,
           frameMax: -0x80000000, frameMin: 0x7fffffff };
}

/**
 * 0x12e07c: insert `payload` (the node's context) under `key`.  Returns the node, whose address (for a check) is
 * `sink.next` before the call - the arena advances by 16 bytes per insert regardless of the bucket.
 */
export function insertObjectNode(sink, key, payload) {
  const bucket = key & 0x3ff;             // 0x12e08b
  const depth = key >> 10;                // 0x12e088 (sar)
  const node = { addr: sink.next, payload, depth, bucket, next: sink.heads[bucket], chain: null };
  sink.heads[bucket] = node;              // 0x12e0c2
  sink.next = (sink.next + 0x10) >>> 0;   // 0x12e0c8
  if (depth > sink.frameMax) sink.frameMax = depth;   // 0x12e091 (a global in the original)
  if (depth < sink.frameMin) sink.frameMin = depth;   // 0x12e0a2
  return node;
}
