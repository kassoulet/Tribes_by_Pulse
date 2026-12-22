// node web/tools/test-dof.mjs FBCAP.json TARGET PHASE [L0 L1]
// Scan the DOF cross-fade levels L0..L1 (render/dof.js, phase kid|girl) against one re/fbcap.py capture frame and print
// the differing pixel count per level (the capture's flip time does not give the tick exactly).
import fs from 'node:fs';
import path from 'node:path';
import { Tp7 } from '../js/data/tp7.js';
import { loadDof, dofFrame, dofText } from '../js/render/dof.js';
import { buildFadeBuffer } from '../js/render/fadeTables.js';
const ROOT = path.resolve(import.meta.dirname, '..', '..');
const [capPath, target, phase = 'girl', l0 = '0', l1 = '255'] = process.argv.slice(2);
const cap = JSON.parse(fs.readFileSync(capPath, 'utf8'));
const fr = cap.frames.find((f) => Math.abs(f.target - Number(target)) < 1e-6);
if (!fr) { console.error('no frame for target', target); process.exit(2); }
const b = Buffer.from(fr.hex, 'hex');
const want = new Uint16Array(64000);
for (let i = 0; i < 64000; i++) want[i] = b[2 * i] | (b[2 * i + 1] << 8);
const dof = loadDof(new Tp7(new Uint8Array(fs.readFileSync(path.join(ROOT, 'TRIBES.TP7')))));
const tab = buildFadeBuffer();
const page = new Uint16Array(64000);
let best = null;
for (let L = Number(l0); L <= Number(l1); L++) {
  // phases kidtext / girltext: the cross-fade at level L, then the kidsays / grlsays overlay
  dofFrame(page, dof, tab, phase.replace('text', ''), L);
  if (phase === 'kidtext') dofText(page, dof.txt1);
  if (phase === 'girltext') dofText(page, dof.txt2);
  let d = 0;
  for (let i = 0; i < 64000; i++) if (page[i] !== want[i]) d++;
  if (!best || d < best.d) best = { L, d };
  if (d < 64000) console.log(`level ${L}: ${64000 - d}/64000 identical`);
}
console.log(`capture ${target} (flip vt ${fr.vt.toFixed(4)}), phase ${phase}: best level ${best.L}, ${64000 - best.d}/64000 identical`);
