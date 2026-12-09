// Extract the two archive entries the player's timeline needs, with the readable port's own decoder (web/js/data), so
// the page does not have to download and unpack the whole 5.4 MB archive on start.
//   web/assets/timeline/script.unr  SCRIPT.UNR, the `order row command` list (2 084 bytes)
//   web/assets/timeline/begin.xm    BEGIN.XM, the module the demo's clock is the playback position of (1 033 504 bytes)
// usage: node web/tools/export-timeline.mjs
import fs from 'fs';
import { Tp7 } from '../js/data/tp7.js';

const ROOT = new URL('../../', import.meta.url).pathname;
const OUT = ROOT + 'web/assets/timeline/';
fs.mkdirSync(OUT, { recursive: true });
const tp7 = new Tp7(new Uint8Array(fs.readFileSync(ROOT + 'TRIBES.TP7')));
for (const [name, file] of [['script.unr', 'script.unr'], ['begin.xm', 'begin.xm']]) {
  const bytes = tp7.open(name);
  fs.writeFileSync(OUT + file, bytes);
  console.log(`${file}: ${bytes.length} bytes`);
}
