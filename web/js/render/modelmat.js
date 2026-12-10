// tribesfi -- the model-matrix half of the object phase 0x13110c: the block 0x131157..0x131224.
//
// 0x13110c runs for an object whose animation stamp (+0x6c) is not the frame time:
//
//   0x131123   the position track 0x130fd0 (anim.js `trackPosition`) writes +0x14/+0x18/+0x1c
//   0x13112e   those three are copied to +0xa0/+0xa4/+0xa8 (the object's "animated" position, which the draw entries
//              read back as the world position)
//   0x131137   class = [obj+0xf0] >> 16;  -1 means "plain instance": the phase ends here.
//   0x131157   otherwise the class block does two things:
//   0x13115d     slot = [0x1a145c] + class*0x4d; eax = [slot+0x45]; call [slot+0x49] with the frame time pushed -
//                the class's own per-object update.  It is class code (one function per material kind), so this module
//                takes it as a callback rather than pretending to port it; `modelBlock` runs it at the same point.
//   0x131172     the transform: the 3x4 the class keeps at [slot+0x45]+0x2e8.. puts the object's position into that
//                class's space, and the result is stored back to +0x14/+0x18/+0x1c.
//
// The transform's x87 chain, for output o:
//     A = x * M[3*0+o] + y * M[3*1+o]        (the columns are 0x10 apart: +0x2e8/+0x2f8/+0x308, +o in each)
//     B = A + z * M[3*2+o]
//     out[o] = float32(B + T[o])             (T at +0x318..+0x320)
// with every intermediate in the x87's 64-bit precision, which dd.js models with a pair: the products are exact
// either way, the sums are where a plain double can round.
//
// Measured (re/modelref.py, 40 s over vt 15..40): **732 object phases, every one with class -1**, so the production
// never enters this block - the 11 class slots exist but no scene object belongs to one.  The check therefore forces
// the class word (`re/modelref.py SECS OUT FROM_VT MAX CLASS` rewrites [obj+0xf0] at 0x131137) and compares the
// position this module computes with the one the block stored.

import { ddAdd, ddMul, toF32 } from './dd.js';
import { animateRecord } from './meshanim.js';

/**
 * 0x13115d..0x13116f: the class's `[slot+0x49]` update, i.e. 0x130434 on the class's own record (`eax = [slot+0x45]`).
 * All eleven slots point at the same function (0x130434), so "class code" is meshanim.js for this demo - the callback
 * stays a parameter only because the block is generic in the original.
 */
export function classTick(rec, consts) {
  return (time) => animateRecord(rec, time, consts);
}

/** 0x131157..0x1_1224: [x, y, z] through the class's 3x4 (`m`, the 14 floats from +0x2e8), rounded once per store. */
export function modelTransform(position, m) {
  const [x, y, z] = position;
  const out = new Float32Array(3);
  for (let o = 0; o < 3; o++) {
    let acc = ddMul([x, 0], [m[o], 0]);            // x * M[0][o]
    acc = ddAdd(acc, ddMul([y, 0], [m[3 + o], 0])); // + y * M[1][o]
    acc = ddAdd(acc, ddMul([z, 0], [m[6 + o], 0])); // + z * M[2][o]
    acc = ddAdd(acc, [m[9 + o], 0]);                // + T[o]
    out[o] = toF32(acc);                            // 0x131206../0x131210../0x13121b (fstp DWORD)
  }
  return out;
}

/**
 * 0x131157..0x131224 for one object: the class's update, then the transform.  `obj` is
 * { position: [x,y,z], cls, mx: the 14 floats, tick: (time) => void, classRec }.  `tick` wins when given; otherwise
 * `classRec` (the class's 0x358 record, the original's `[slot+0x45]`) is driven through 0x130434 - the same function
 * the frame loop calls, so no caller has to supply the class animation.  Returns null when the block is skipped
 * (class -1) and the object's new position otherwise; the caller stores it back to +0x14/+0x18/+0x1c.
 */
export function modelBlock(obj, time) {
  if (obj.cls === -1 || obj.cls === -0x10000 || obj.cls === 0xffff) return null;   // 0x131154 ../ 0x131157 je
  const tick = obj.tick || (obj.classRec ? classTick(obj.classRec, obj.consts) : null);
  if (tick) tick(time);                                                            // 0x131168../0x13116f
  return modelTransform(obj.position, obj.mx);                                       // 0x131187..0x131224
}
