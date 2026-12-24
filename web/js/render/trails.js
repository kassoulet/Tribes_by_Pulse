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
