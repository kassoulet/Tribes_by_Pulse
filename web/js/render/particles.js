// tribesfi -- the particle system's per-frame update (0x1167d8) and its emitter (0x116674), with the random helpers
// 0x1165d0 and 0x1297d2.
//
// The demo has one particle record in scene 1 (count [0x1a1490] = 1 from vt 35.33 to 44.29): a cloud of 9569 vertices
// of 0x1c bytes each, 7 floats: x, y, z, vx, vy, vz and a countdown at +0x18 (the billboard draw also reads it as a
// sprite row).  The record itself:
//
//   +0x00        bias (added to the depth key by walk.js particleNode)
//   +0x04..0x0c  local position        }   three vectors, local space
//   +0x10..0x18  local vector A        }
//   +0x1c..0x24  local vector B        }
//   +0x28..0x30  world position        }  the same three after 0x1167d8's transform
//   +0x34..0x3c  world vector A        }
//   +0x40..0x48  world vector B        }
//   +0x4c        transform record, or 0: its matrix at +0x2e8 (16 floats, row-major, translation in the last row) maps
//                the three local vectors into the world ones (0x11685c..0x1169b8)
//   +0x50        anchor record, or 0: its position at +0x14..0x1c is copied to both the local and the world position,
//                and the two direction vectors are zeroed (0x116810..0x116857)
//   +0x54 / +0x58  emission rate: base and random scale (0x116ab1..0x116ac2)
//   +0x5c / +0x60  new vertex's countdown: base and random scale
//   +0x64..0x6c  new vertex's velocity: base
//   +0x70..0x78  new vertex's velocity: random scale
//   +0x7c..0x84  acceleration applied to every vertex's velocity
//   +0x88        vertex count        +0x8c vertex array
//   +0x90        the time of the last update (0x1169be..0x116ad2)
//   +0x94 / +0x98 / +0x9c  sprite base, size, mode (billboard.js)
//
// What 0x1167d8 does, in order:
//   1. transform the three local vectors into the world ones (the three branches above).  With neither pointer set
//      the nine floats are copied from +0x04..+0x24 to +0x28..+0x48.
//   2. dt = time - lastTime; if time < lastTime, lastTime is first lowered to time and dt is 0 (0x1169c6..0x1169f0).
//   3. every vertex: countdown -= dt (stored float32); a negative one is removed: count-- and the last live vertex is
//      copied over this slot, without advancing the index (0x1169fc..0x116a4b).  A live one moves:
//      x += vx*dt, y += vy*dt, z += vz*dt; then vx += accel.x*dt, vy += accel.y*dt, vz += accel.z*dt, each stored
//      float32 (0x116a4d..0x116a9f).
//   4. one emission draw: r = table[(index + 7) & 0x3ff] (0x1165d0, index = [0x19599c]); n = round((r * rateRandom +
//      rateBase) * dt) with fistp (nearest even), and 0x116674(record, n) (0x116ab1..0x116ac9).
//   5. lastTime = time (0x116ace).
//
// 0x116674 adds n vertices at indices count..count+n-1: for each one it draws six table entries (the index advances by 7
// each time), builds the position `worldPos + worldA * (r1*0.5 + 0.5) + worldB * (r2*0.5 + 0.5)`, the velocity
// `velBase + table * velRandom` and the countdown `lifeBase + table * lifeRandom`, then advances the 15-bit LCG at
// [0x195d7c] (0x1297d2: seed = seed * 0x41c64e6d + 0x3039, return (seed >> 16) & 0x7fff) and XORs its 0x400 bit into the
// table index (0x1167ab..0x1167c1).  The routine returns at once unless the `ParticlesOn` switch [0x194300] is set
// (0x11668b) - and it still does nothing (and leaves the count alone) when n is 0.
//
// Measured against the emulator (`re/partupd.py`, test-partupd.mjs): the 9569 vertices' update on the four frames
// with dt != 0 is bit-exact (0 of 66983 dwords differ per frame), the time/lastTime/copy fields and the RNG index
// advance (+7 per update) are exact; the emitter path is checked on a forced spawn (flag and rate patched, see the
// test).  The transform and anchor pointer branches never fire for the demo's one particle (both pointers are 0) and
// are read from the listing only.

import { PARTICLE_TABLE } from '../data/particleTable.js';
import { roundInt32 } from './billboard.js';
import { ddAdd, ddMul, toF32 } from './dd.js';

/** The two rmt helpers' state: [0x19599c] the table index, [0x195d7c] the LCG seed. */
export function particleRng(index = 0, seed = 1) {
  return { index, seed };
}

/** 0x1165d0: advance the table index by 7 and return that entry. */
export function nextTableFloat(rng, table = PARTICLE_TABLE) {
  rng.index = (rng.index + 7) & 0x3ff;
  return table[rng.index];
}

/** 0x1297cc / 0x1297d2: the LCG step, returning (seed >> 16) & 0x7fff. */
export function lcgNext(rng) {
  rng.seed = (Math.imul(rng.seed, 0x41c64e6d) + 0x3039) >>> 0;
  return (rng.seed >>> 16) & 0x7fff;
}

/** x87-accurate `((v0*m[j] + v1*m[4+j]) + v2*m[8+j]) + m[12+j]`, rounded once to float32 (the store). */
function transformComponent(v, m, j) {
  let s = ddAdd(ddMul([v[0], 0], [m[j], 0]), ddMul([v[1], 0], [m[4 + j], 0]));
  s = ddAdd(s, ddMul([v[2], 0], [m[8 + j], 0]));
  return toF32(ddAdd(s, [m[12 + j], 0]));
}

/** 0x1167e2..0x1169b9: the three local vectors into +0x28..+0x48. */
function transformParticle(rec) {
  const local = [rec.localPos, rec.localA, rec.localB];
  if (rec.transform) {
    const m = rec.transform.matrix;
    const out = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
    for (let k = 0; k < 3; k++) for (let j = 0; j < 3; j++) out[k][j] = transformComponent(local[k], m, j);
    rec.pos = out[0]; rec.dirA = out[1]; rec.dirB = out[2];
  } else if (rec.anchor) {
    rec.pos = rec.anchor.pos.slice(0, 3);
    rec.localPos = rec.anchor.pos.slice(0, 3);
    rec.dirA = [0, 0, 0]; rec.dirB = [0, 0, 0];
  } else {
    rec.pos = rec.localPos.slice(0, 3);
    rec.dirA = rec.localA.slice(0, 3);
    rec.dirB = rec.localB.slice(0, 3);
  }
}

/**
 * 0x116674: append `n` vertices to the record's array.  `enabled` is the `ParticlesOn` switch [0x194300]; when it is
 * false the routine returns without touching the record or the RNG (the caller has already advanced the index).
 */
export function spawnParticles(rec, n, rng, enabled = true, table = PARTICLE_TABLE) {
  if (!enabled) return;
  const count = rec.count | 0;
  rec.count = count + n;
  if (!n) return;
  let ebx = rng.index | 0;
  const verts = rec.verts;
  for (let k = 0; k < n; k++) {
    ebx = (ebx + 7) & 0x3ff;
    const r1 = table[ebx];
    const b = r1 * 0.5 + 0.5;                         // 0x1166e1..0x1166f4: (r1*0.5 + 0.5)
    ebx = (ebx + 7) & 0x3ff;
    const r2 = table[ebx];
    const a = r2 * 0.5 + 0.5;                         // 0x1166fd..0x116715
    const v = {
      x: Math.fround((rec.pos[0] + rec.dirA[0] * b) + rec.dirB[0] * a),
      y: Math.fround((rec.pos[1] + rec.dirA[1] * b) + rec.dirB[1] * a),
      z: Math.fround((rec.pos[2] + rec.dirA[2] * b) + rec.dirB[2] * a),
      vx: 0, vy: 0, vz: 0, life: 0,
    };
    ebx = (ebx + 7) & 0x3ff;
    v.vx = Math.fround(table[ebx] * rec.velRandom[0] + rec.velBase[0]);   // 0x11674a..0x116760
    ebx = (ebx + 7) & 0x3ff;
    v.vy = Math.fround(table[ebx] * rec.velRandom[1] + rec.velBase[1]);   // 0x116763..0x116779
    ebx = (ebx + 7) & 0x3ff;
    v.vz = Math.fround(table[ebx] * rec.velRandom[2] + rec.velBase[2]);   // 0x11677c..0x116792
    ebx = (ebx + 7) & 0x3ff;
    v.life = Math.fround(table[ebx] * rec.lifeRandom + rec.lifeBase);     // 0x116795..0x1167a8
    verts[count + k] = v;                             // the original writes at base + 0x1c * (count + k)
    const bit = lcgNext(rng) & 0x400;                 // 0x1167ab..0x1167be
    ebx ^= bit;
  }
  rng.index = ebx;                                    // 0x1167c7
}

/**
 * 0x1167d8: one particle record's update.  `rec` is the record described at the top of the file; `rng` is
 * { index, seed } (0x19599c / 0x195d7c); `options.particlesOn` is [0x194300] for the emitter flag.  Returns the
 * update's own resulting count (also stored in rec.count).
 */
export function updateParticle(rec, time, rng, options = {}) {
  transformParticle(rec);

  // 0x1169be..0x1169f0: lastTime = min(lastTime, time); dt = time - lastTime, stored float32
  if (time < rec.lastTime) rec.lastTime = time;
  const dt = Math.fround(time - rec.lastTime);

  // 0x1169f4..0x116ab1: the vertices
  let n = rec.count | 0;
  let i = 0;
  const ax = rec.accel[0], ay = rec.accel[1], az = rec.accel[2];
  const verts = rec.verts;
  while (i < n) {
    const v = verts[i];
    const life = Math.fround(v.life - dt);            // 0x116a08..0x116a19
    v.life = life;
    if (life < 0) {                                   // 0x116a1c jbe: alive when 0 <= life
      n -= 1;
      verts[i] = verts[n];                            // 0x116a1e..0x116a4b: the last vertex into this slot
      continue;                                       // no index advance
    }
    const x = v.x, y = v.y, z = v.z;
    const vx = v.vx, vy = v.vy, vz = v.vz;
    v.x = Math.fround(x + vx * dt);                   // 0x116a4d..0x116a77
    v.y = Math.fround(y + vy * dt);
    v.z = Math.fround(z + vz * dt);
    v.vx = Math.fround(vx + ax * dt);                 // 0x116a7a..0x116a9c
    v.vy = Math.fround(vy + ay * dt);
    v.vz = Math.fround(vz + az * dt);
    i += 1;                                           // 0x116a9f
  }
  rec.count = n;

  // 0x116ab1..0x116ac9: the emission count and the spawner
  const r = nextTableFloat(rng);
  const spawn = roundInt32((r * rec.rateRandom + rec.rateBase) * dt);
  spawnParticles(rec, spawn, rng, options.particlesOn === true);

  rec.lastTime = time;                                // 0x116ace..0x116ad2
  return n;
}
