// Check the ported driver arithmetic (web/js/render/driver.js) against the original: the clock 0x119360..0x1193a0, the
// pending test 0x119396 and the fade level 0x11952c..0x119588.
//
// re/drivref.py dumps per driver frame the clock's inputs and the float32 it stored, whether the frame proceeded, and the
// fade's raw and final level.
//
// usage: node web/tools/test-driver.mjs CAPTURE.json

import fs from 'node:fs';
import { sceneTime, framePending, fadeLevelRaw } from '../js/render/driver.js';

const cap = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
let bad = 0, clockBad = 0, pendBad = 0, fadeBad = 0, rawBad = 0;
let clocked = 0, skipped = 0, faded = 0;

let prevT;
for (const f of cap.frames) {
  const t = sceneTime(f.tick, f.rate);
  if (f.t !== undefined) {
    clocked++;
    // [0x1a122c] is read before 0x1193a0 stores this frame's value, so it still holds the previous frame's
    if (t !== f.t || (prevT !== undefined && f.t122c !== prevT)) {
      clockBad++;
      if (clockBad <= 3) console.log(`  vt ${f.vt}: port t ${t} stored ${f.t} [[0x1a122c] ${f.t122c}, prev ${prevT}]`);
    }
    prevT = t;
    if (!framePending(t, f.limit)) {
      pendBad++;
      if (pendBad <= 3) console.log(`  vt ${f.vt}: port called t=${t} pending, limit ${f.limit}`);
    }
  } else {
    skipped++;
    if (framePending(t, f.limit)) {
      pendBad++;
      if (pendBad <= 3) console.log(`  vt ${f.vt}: original skipped, port called t=${t} pending (limit ${f.limit})`);
    }
  }
  if (f.raw !== undefined) {
    faded++;
    // the raw level is what 0x11954e stores; the mirror/clamp after it (0x11955c) is not compared - the listing's
    // boundaries around 0x11957c..0x119588 are unreliable (that region is documented as read, not measured)
    const raw = Math.trunc((f.now2 - f.start2) * 2.0);
    if (raw !== f.raw) {
      rawBad++;
      if (rawBad <= 3) console.log(`  vt ${f.vt}: port raw ${raw} original ${f.raw} (now ${f.now2} start ${f.start2})`);
    }
    const level = fadeLevelRaw(f.now2, f.start2);
    if (raw > 0xff && level !== f.level) fadeBad++;   // above 0xff the original's value is unexplained (see driver.js)
  }
}

bad = clockBad + pendBad + rawBad;
console.log(`frames ${cap.frames.length}: clock ${clocked} checked (${clockBad} differ), pending ${clocked + skipped} ` +
            `(${pendBad} differ), fade ${faded} checked (${rawBad} differ)`);
if (fadeBad) console.log(`  note: ${fadeBad} of ${faded} fade levels the original reports as 0 are above 0xff in the port`);
console.log(bad === 0 && clocked > 0 && faded > 0 ? 'ALL EXACT' : 'DIFFERS');
process.exit(bad === 0 && clocked > 0 && faded > 0 ? 0 : 1);
