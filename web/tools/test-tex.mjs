// Compare the ported texture decoders against the reference decode of every 3D texture in TRIBES.TP7.
// The reference is produced by re/texref_pillow.py (libjpeg/libpng, i.e. the libraries the original links).
// usage: node web/tools/test-tex.mjs [REFDIR]
import fs from 'node:fs';
import path from 'node:path';
import { Tp7 } from '../js/data/tp7.js';
import { decodeJpeg } from '../js/data/jpeg.js';
import { decodePng } from '../js/data/png.js';

const REF = process.argv[2] || process.env.HOME + '/tmp/claude/tribes-agent/texref';
const root = path.resolve(import.meta.dirname, '../..');
const tp7 = new Tp7(fs.readFileSync(path.join(root, 'TRIBES.TP7')));

let exact = 0, differing = 0, skipped = 0;
for (const [, ent] of tp7.entries) {
  if (ent.type !== 'j' && ent.type !== 'p') continue;
  const name = ent.name;
  const refFile = path.join(REF, name + '.rgb');
  if (!fs.existsSync(refFile)) { skipped++; continue; }
  const ref = fs.readFileSync(refFile);
  const rw = ref.readUInt32LE(0), rh = ref.readUInt32LE(4), rpx = ref.subarray(8);
  const data = tp7.packed(name);
  const got = ent.type === 'j' ? decodeJpeg(data) : decodePng(data);
  const gpx = got.rgb;
  let diff = 0, maxd = 0;
  if (got.width !== rw || got.height !== rh) diff = -1;
  else for (let i = 0; i < rpx.length; i++) {
    const d = Math.abs(rpx[i] - gpx[i]);
    if (d) { diff++; if (d > maxd) maxd = d; }
  }
  if (diff === 0) { exact++; }
  else {
    differing++;
    console.log('DIFF ' + name.padEnd(14) + ' ' + ent.type + ' ' + got.width + 'x' + got.height +
      ' ref ' + rw + 'x' + rh + ' differing bytes ' + diff + ' max ' + maxd);
  }
}
console.log('%d textures: %d exact, %d differing, %d without reference', exact + differing, exact, differing, skipped);
process.exitCode = differing ? 1 : 0;
