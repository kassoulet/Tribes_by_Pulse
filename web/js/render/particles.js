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

// ---------------------------------------------------------------------------------------------------------------
// Record creation 0x1165ec, bounds 0x116dd8, sprite builder 0x117258 and the TitleParticles setup 0x110adc.
//
// 0x1165ec(eax = vertexCount, edx = pixelBytes) allocates a zeroed 0x118-byte record and two zeroed arrays: the
// vertex list (vertexCount * 0x1c bytes, pointer at +0x8c) and the sprite words (pixelBytes, pointer at +0x94).  It
// stores neither the count (+0x88) nor the world vectors: 0x110adc writes the fields, calls 0x116dd8 for the bounds
// and 0x117258 four times for the 111 sprite rows, then sets +0x88 and fills the vertex list from tribes.pic.

import { packShade } from '../data/ramp.js';

/** The 3x3 sprite kernel at 0x194338: centre 1, four edge neighbours 0.35, four corners 0.06.  Each value is the only
 *  one that reproduces all 999 words 0x110adc leaves in the record's pixel array (re/partinit.py). */
export const SPRITE_KERNEL = new Float32Array([0.06, 0.35, 0.06, 0.35, 1, 0.35, 0.06, 0.35, 0.06]);

/** 0x1165ec: a new particle record (`count` vertex slots, `pixelBytes` sprite bytes), all zeroed, lastTime = -1. */
export function createParticleRecord(count, pixelBytes = 0x7ce) {
  const verts = new Array(count);
  for (let i = 0; i < count; i++) verts[i] = { x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, life: 0 };
  return {
    bias: 0, localPos: [0, 0, 0], localA: [0, 0, 0], localB: [0, 0, 0],
    pos: [0, 0, 0], dirA: [0, 0, 0], dirB: [0, 0, 0],
    transform: null, anchor: null,
    rateBase: 0, rateRandom: 0, lifeBase: 0, lifeRandom: 0,
    velBase: [0, 0, 0], velRandom: [0, 0, 0], accel: [0, 0, 0],
    count: 0, verts, lastTime: -1,
    pixels: new Uint16Array(pixelBytes >> 1),
    size: 0, mode: 0,
    corners: new Float32Array(24), min: new Float32Array(3), max: new Float32Array(3),
  };
}

/**
 * 0x116dd8: the record's bounding box at +0xa0..+0x114.  It samples the emission volume: for tA, tB in {0, 1} and
 * c in {-1, 0, 1}, p0 = pos + A*tA + B*tB and velocity v = velBase + velRandom*c.  Two positions are tested, p0 and
 * p(T) = p0 + v*T + 0.5*accel*T^2 with T = lifeBase + lifeRandom (the largest countdown), and when an acceleration
 * component is non-zero the extremum -v/accel inside (0, T) too.  The eight corners follow the original order: bit 0
 * of the corner index takes max x, bit 1 max y, bit 2 max z.
 */
export function particleBounds(rec) {
  const F32 = Math.fround;
  let x0 = Infinity, y0 = Infinity, z0 = Infinity;
  let x1 = -Infinity, y1 = -Infinity, z1 = -Infinity;
  const put = (x, y, z) => {
    x = F32(x); y = F32(y); z = F32(z);
    if (x < x0) x0 = x; if (y < y0) y0 = y; if (z < z0) z0 = z;
    if (x > x1) x1 = x; if (y > y1) y1 = y; if (z > z1) z1 = z;
  };
  const T = F32(rec.lifeBase + rec.lifeRandom);                  // 0x116f83..0x116f86
  const halfT2 = F32(0.5 * T * T);                                // 0x116f8a..0x116f92 (0x190a4e = 0.5)
  for (let ia = 0; ia < 2; ia++) {
    for (let ib = 0; ib < 2; ib++) {
      for (let ic = -1; ic <= 1; ic++) {
        const p = [0, 0, 0], v = [0, 0, 0], a = [0, 0, 0];
        for (let k = 0; k < 3; k++) {
          p[k] = rec.localPos[k] + rec.localA[k] * ia + rec.localB[k] * ib;
          v[k] = F32(rec.velBase[k] + rec.velRandom[k] * ic);
          a[k] = rec.accel[k];
        }
        put(p[0], p[1], p[2]);
        put(p[0] + v[0] * T + a[0] * halfT2, p[1] + v[1] * T + a[1] * halfT2,
            p[2] + v[2] * T + a[2] * halfT2);
        for (let k = 0; k < 3; k++) {
          if (a[k] === 0) continue;
          const t = -v[k] / a[k];
          if (t > 0 && t < T) {
            const q = [0, 0, 0];
            for (let j = 0; j < 3; j++) q[j] = p[j] + v[j] * t + a[j] * 0.5 * t * t;
            put(q[0], q[1], q[2]);
          }
        }
      }
    }
  }
  rec.min[0] = x0; rec.min[1] = y0; rec.min[2] = z0;
  rec.max[0] = x1; rec.max[1] = y1; rec.max[2] = z1;
  for (let i = 0; i < 8; i++) {
    rec.corners[i * 3 + 0] = (i & 1) ? x1 : x0;
    rec.corners[i * 3 + 1] = (i & 2) ? y1 : y0;
    rec.corners[i * 3 + 2] = (i & 4) ? z1 : z0;
  }
  return rec;
}

/** 0x117258: one sprite band.  `startRow..endRow-1` are rows of the N x N sprite; row colours lerp from `base` to
 *  `target` with t = float32(r/rows); each of the N^2 pixels is pack(weight * rowColour) through 0x115242. */
export function spriteBand(rec, kernel, startRow, endRow, base, target) {
  const F32 = Math.fround;
  const n = rec.size | 0;
  const nn = n * n;
  const rows = endRow - startRow;
  const F = F32(1 / rows);                                      // 0x11728b..0x117291
  const delta = [F32(target[0] - base[0]), F32(target[1] - base[1]), F32(target[2] - base[2])];
  for (let r = 0; r < rows; r++) {
    const t = F32(r * F);                                       // 0x1172cd..0x1172d7
    const col = [F32(base[0] + delta[0] * t), F32(base[1] + delta[1] * t), F32(base[2] + delta[2] * t)];
    let at = (startRow + r) * nn;
    for (let j = 0; j < nn; j++) {
      const w = kernel[j];
      rec.pixels[at + j] = packShade(w * col[0], w * col[1], w * col[2]);
    }
  }
}

/** 0x110adc's four 0x117258 calls: rows 0..59 (dark to bright), 60..89, 90..99, 100..110. */
export function buildTitleSprite(rec, kernel = SPRITE_KERNEL) {
  spriteBand(rec, kernel, 0, 60, [0.05, 0.04, 0.015], [0.6, 0.48, 0.165]);
  spriteBand(rec, kernel, 60, 90, [0.6, 0.48, 0.165], [0.4, 0.32, 0.12]);
  spriteBand(rec, kernel, 90, 100, [0.4, 0.32, 0.12], [0.5, 0.4, 0.15]);
  spriteBand(rec, kernel, 100, 111, [0.2, 0.16, 0.06], [0.5, 0.4, 0.15]);
  return rec;
}

/**
 * 0x110adc: the TitleParticles setup.  Adds 10000.0 to every mesh's +0x00 (`mesh.at0`, the walk's depth bias), counts
 * the non-zero bytes of tribes.pic (9569), allocates the record with 0x1165ec, fills its fields, the bounds, the
 * sprite and the vertex list (each vertex's x/y/z from the picture's 256x128 grid and its velocity/life from four
 * draws of the particle table).
 */
export function titleParticlesSetup(tp7, scene, lastTime, rng = particleRng(0, 0xc46b9b3d)) {
  const F32 = Math.fround;
  for (const m of scene.meshes) m.f32[0] = F32(m.f32[0] + 10000.0);     // 0x110b10..0x110b35
  const pic = tp7.open('tribes.pic');
  let count = 0;
  for (let i = 0; i < pic.length; i++) if (pic[i] !== 0) count++;        // 0x110b40..0x110b4f
  const rec = createParticleRecord(count, 0x7ce);
  rec.transform = null; rec.anchor = null;
  rec.localPos = [900, 300, -30];
  rec.localA = [0, -620, 0];
  rec.localB = [-200, 0, -300];
  rec.rateBase = 0; rec.rateRandom = 0;
  rec.lifeBase = 100; rec.lifeRandom = 10;
  rec.velBase = [0, 0, F32(0.4)];
  rec.velRandom = [F32(0.04), F32(0.04), F32(0.21)];
  rec.accel = [0, 0, 0];
  rec.size = 3; rec.mode = 0x6f;
  rec.lastTime = F32(lastTime);
  particleBounds(rec);
  buildTitleSprite(rec);
  rec.count = count;
  // 0x110d24..0x110e67: vertex list from tribes.pic
  const inv256 = 1 / 256, inv128 = 1 / 128;
  const colFac = new Float32Array(256);
  for (let i = 0; i < 256; i++) colFac[i] = F32(i * inv256);              // 0x110d3e..0x110d69
  let k = 0;
  for (let row = 0; row < 128; row++) {
    const rowF = F32(row * inv128);                                       // 0x110d78..0x110d90
    const base = row * 256;
    for (let i = 0; i < 256; i++) {
      if (pic[base + i] === 0) continue;
      const v = rec.verts[k++];
      v.x = F32((rec.localA[0] * colFac[i] + rec.localPos[0]) + rec.localB[0] * rowF);
      v.y = F32((rec.localA[1] * colFac[i] + rec.localPos[1]) + rec.localB[1] * rowF);
      v.z = F32((rec.localA[2] * colFac[i] + rec.localPos[2]) + rec.localB[2] * rowF);
      v.vx = F32(nextTableFloat(rng) * rec.velRandom[0] + rec.velBase[0]);
      v.vy = F32(nextTableFloat(rng) * rec.velRandom[1] + rec.velBase[1]);
      v.vz = F32(nextTableFloat(rng) * rec.velRandom[2] + rec.velBase[2]);
      v.life = F32(nextTableFloat(rng) * rec.lifeRandom + rec.lifeBase);
    }
  }
  return { rec, rng, count };
}
