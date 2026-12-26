// tribesfi -- the particle trails behind the flares (SCENE7's PART lights, GIRL's WORMs): one emitter per flare light, set
// up by the scene start (0x117cce..0x117f7d, and girl.exp's own copy 0x118522..0x1187cd) and updated by the scene driver
// with particles.js's 0x1167d8.  The emitter's anchor is the light record, so new particles appear where the flare was
// when the previous frame was drawn (the driver moves the lights after it has updated the particles).
import { createParticleRecord, particleBounds, spriteBand, updateParticle, SPRITE_KERNEL } from './particles.js';
import { isFlare } from './flare.js';
import { lightPosition } from './scenelights.js';

const f32 = Math.fround;
const DARK = 0.1, BRIGHT = 1.1;                        // [0x190b1f] / [0x190b17]

/** One emitter: colour ramp dark -> bright over a particle's first 75 rows of life left, bright -> the light's colour after. */
function trailEmitter(anchor) {
  const rec = createParticleRecord(0);
  rec.anchor = anchor;
  rec.localPos = [-300, 0, 3400];
  rec.rateBase = f32(8.4); rec.rateRandom = f32(1.4);
  rec.lifeBase = 100; rec.lifeRandom = 10;
  rec.velBase = [f32(0.2), f32(0.2), f32(0.2)];
  rec.velRandom = [f32(0.1), f32(0.1), f32(0.1)];
  rec.accel = [0, 0, f32(-0.008)];
  rec.size = 3; rec.mode = 0x6f;
  particleBounds(rec);
  const colour = anchor.light.colour;
  const dark = colour.map((c) => f32(c * DARK)), bright = colour.map((c) => f32(c * BRIGHT));
  spriteBand(rec, SPRITE_KERNEL, 0, 75, dark, bright);
  spriteBand(rec, SPRITE_KERNEL, 75, 111, bright, colour.map(f32));
  return rec;
}

/** The scene's trails.  `rng` is the demo's one particle random state { index, seed }; it is shared and moves on. */
export function createTrails(lights, rng) {
  const anchors = lights.filter(isFlare).map((light) => ({ light, pos: lightPosition(light, 0) }));
  return { anchors, rng, emitters: anchors.map(trailEmitter) };
}

/** One driver frame at scene time `time`: the particles first, at half speed, then the lights. */
export function advanceTrails(trails, time, particlesOn) {
  const t = f32(time * 0.5);
  for (const rec of trails.emitters) updateParticle(rec, t, trails.rng, { particlesOn });
  for (const a of trails.anchors) a.pos = lightPosition(a.light, time);
}

/**
 * The trails as a picture `time` later than the last step shows them: every particle moved on along its velocity, those whose life ends before
 * then left out; none is born.  The steps' own state stays as it is.  Returns the particle records to draw.
 */
export function betweenSteps(trails, time) {
  const t = f32(time * 0.5);
  trails.shown ??= trails.emitters.map((rec) => ({ ...rec, verts: [], count: 0 }));
  trails.emitters.forEach((rec, i) => {
    const shown = trails.shown[i], dt = f32(t - rec.lastTime);
    let n = 0;
    for (let k = 0; k < rec.count; k++) {
      const v = rec.verts[k], life = f32(v.life - dt);
      if (life < 0) continue;
      const to = (shown.verts[n++] ??= {});
      to.x = f32(v.x + v.vx * dt); to.y = f32(v.y + v.vy * dt); to.z = f32(v.z + v.vz * dt);
      to.vx = v.vx; to.vy = v.vy; to.vz = v.vz; to.life = life;
    }
    shown.count = n;
    shown.pos = rec.pos; shown.dirA = rec.dirA; shown.dirB = rec.dirB;
  });
  return trails.shown;
}

/** The trails' whole state between two frames: the particles, the random state and where each flare was. */
export function saveTrails({ anchors, rng, emitters }) {
  return {
    rng: { ...rng },
    anchors: anchors.map((a) => Array.from(a.pos)),
    emitters: emitters.map(({ count, lastTime, verts }) => {
      const packed = new Float32Array(count * 7);              // every field of a particle is a float32
      for (let i = 0, o = 0; i < count; i++) {
        const v = verts[i];
        packed[o++] = v.x; packed[o++] = v.y; packed[o++] = v.z;
        packed[o++] = v.vx; packed[o++] = v.vy; packed[o++] = v.vz; packed[o++] = v.life;
      }
      return { count, lastTime, packed };
    }),
  };
}

/** Put a saved state back. */
export function restoreTrails(trails, saved) {
  Object.assign(trails.rng, saved.rng);
  trails.anchors.forEach((a, i) => { a.pos = saved.anchors[i].slice(); });
  trails.emitters.forEach((rec, i) => {
    const { count, lastTime, packed } = saved.emitters[i];
    rec.count = count; rec.lastTime = lastTime;
    rec.verts.length = 0;
    for (let k = 0, o = 0; k < count; k++)
      rec.verts.push({ x: packed[o++], y: packed[o++], z: packed[o++], vx: packed[o++], vy: packed[o++], vz: packed[o++], life: packed[o++] });
  });
}
