// tribesfi -- the player's renderer on the emulator's own schedule: the frame table measured in a run of the original at 50 MIPS
// (vt, camera time, hand and fade states of every frame), against flips captured in such runs.  The page does not use this schedule
// (it draws a picture per refresh, render/loadmodel.js); this shows that what draws those pictures is exact where a capture exists.
//
// The hashes are FNV-1a of the captures' pixels (scene 1, title: of node frames compared with them, 64000/64000).
//
// usage: node web/tools/test-measured.mjs
import { makeLive, measuredTable, drawAt } from './live-node.mjs';

const live = await makeLive({ table: measuredTable() });
let wrong = 0, n = 0;
for (const [t, mode, want] of [
  [22.10, 'fade', 647785075], [38.20, 'title', 3421847149], [49.43, 'scene2', 1973706742], [64.21, 'scene3', 1654902647],
  [71.98, 'scene4', 1170452517], [88.77, 'scene5', 1821956291], [134.15, 'scene6', 1795606875], [143.80, 'scene6', 4098451192],
  [152.74, 'scene6', 2166074098], [155.00, 'scene6', 49095608], [158.00, 'scene6', 1373400023], [161.60, 'scene6', 1160757297],
  [165.00, 'scene6', 2092944249], [188.35, 'scene6', 299486113], [199.70, 'eyetun', 3473241276], [203.00, 'eyepeop', 544293660],
  [215.00, 'eyepeop', 216749639], [230.00, 'eyepeop', 2455777488], [241.00, 'eyepeop', 1619752347],
]) {
  const { f, hash } = drawAt(live, t), ok = hash === want && (f.mode || 'fade') === mode;
  n++; if (!ok) wrong++;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${t.toFixed(2)} s ${f.mode} ${hash}${ok ? '' : ` (capture ${want})`}`);
}
console.log(`${n - wrong}/${n} equal the emulator's flips`);
process.exit(wrong ? 1 : 0);
