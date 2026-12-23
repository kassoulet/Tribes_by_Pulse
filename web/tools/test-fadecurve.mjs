// Check the ported credit fade curve against every call the emulator made, from re/creditref.py's dump of
// 0x11952c (the level computation) for a run that covers four credit steps.
// usage: node web/tools/test-fadecurve.mjs CAPTURE.json
import fs from 'fs';
import { creditLevel } from '../js/render/creditFade.js';

const cap = JSON.parse(fs.readFileSync(process.argv[2] || process.env.HOME + '/tmp/claude/tribes-agent/cr46.json'));
const calls = cap.calls || [];
let exact = 0, differs = 0;
const bad = [];
for (const c of calls) {
  const got = creditLevel(c.r, c.t0);
  if (got === c.level) exact++;
  else { differs++; if (bad.length < 10) bad.push({ vt: c.vt, r: c.r, t0: c.t0, level: c.level, got }); }
}
console.log(`${calls.length} level computations over ${(cap.steps || []).length} credit steps`);
console.log(`  level at the captured counter   ${exact}/${calls.length} exact`);
for (const b of bad) console.log('  ', JSON.stringify(b));
if (differs) { console.log(`FAILED: ${differs} differ`); process.exit(1); }
console.log('ALL EXACT');
