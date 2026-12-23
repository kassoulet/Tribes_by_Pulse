// Checks the span pixel loops in web/js/render/span.js against re/fbwr.py's capture of one scene-1 frame: every
// iteration of the three hot span loops (0x145276, 0x145364, 0x145eb7) with its registers, its texture table, its
// written pixel and address, and the steps patched into the immediate loop.
//   node web/tools/test-span.mjs [~/tmp/claude/tribes-agent/fb6.json]
import { readFileSync } from 'fs';
import { inflateSync } from 'zlib';
import { drawBlockTexelFold, drawBlockImmediate, texel } from '../js/render/span.js';

const path = process.argv[2] || process.env.HOME + '/tmp/claude/tribes-agent/fb6.json';
const d = JSON.parse(readFileSync(path, 'utf8'));
const lo = d.fb.lo;
const tables = {};
for (const [k, v] of Object.entries(d.tables)) {
  const b = inflateSync(Buffer.from(v, 'base64'));
  const t = new Uint16Array(0x10000);
  for (let i = 0; i < 0x10000; i++) t[i] = b[2 * i] | (b[2 * i + 1] << 8);
  tables[k] = t;
}

const out = new Uint16Array(64000);
let n = 0, pxOk = 0, adrOk = 0, stateOk = 0, stateN = 0;
const badField = {};
const fail = { px: [], adr: [], state: [] };

for (let i = 0; i < d.blocks.length; i++) {
  const s = d.blocks[i];
  const tab = tables[d.spans[s.sid].tab.toString(16)];
  const isB = s.loop === 0x145eb7;
  const acc = {
    u: s.esi >>> 0, uc: s.ecx & 0xff,
    v: (isB ? s.ebx : s.ebp) >>> 0, vc: (s.ecx >>> 8) & 0xff,   // loop B accumulates v in ebx, loop A in ebp
    du: 0, duc: 0, dv: 0, dvc: 0,
  };
  if (isB) {
    const b = Buffer.from(s.imm, 'hex');
    acc.du = b.readUInt32LE(0); acc.duc = b[4];
    acc.dv = b.readUInt32LE(5); acc.dvc = b[9];
  } else {
    acc.du = s.eax & 0xffff0000; acc.duc = s.ebx & 0xff;  // add esi,eax / adc cl,bl
    acc.dv = s.ebx >>> 0; acc.dvc = (s.ebx >>> 8) & 0xff; // add ebp,ebx / adc ch,bh
  }
  const px = texel(tab, acc);
  const [off, want] = s.px;
  const wantOff = s.edi - lo + (s.edx | 0) * 2;
  if (wantOff === off) adrOk++; else if (fail.adr.length < 5) fail.adr.push([i, off, wantOff]);
  if (px === want) pxOk++; else if (fail.px.length < 5) fail.px.push([i, want.toString(16), px.toString(16), (s.ecx & 0xffff).toString(16)]);

  // the next iteration of the same block: the port's accumulator must equal its registers
  const nx = d.blocks[i + 1];
  if (nx && nx.loop === s.loop && nx.edi === s.edi && nx.edx === s.edx + 1 && nx.sid === s.sid) {
    const inst = { base: 0, x: 0 };
    const a2 = isB ? drawBlockImmediate(out, inst, acc, tab, 1) : drawBlockTexelFold(out, inst, acc, tab, 1);
    stateN++;
    const w = { u: nx.esi >>> 0, uc: nx.ecx & 0xff, v: (isB ? nx.ebx : nx.ebp) >>> 0, vc: (nx.ecx >>> 8) & 0xff };
    const bad = ['u', 'uc', 'v', 'vc'].filter((k) => a2[k] !== w[k]);
    if (!bad.length) stateOk++;
    else {
      for (const k of bad) badField[k] = (badField[k] || 0) + 1;
      if (fail.state.length < 6) fail.state.push([i, s.loop.toString(16), bad.join(','), a2.u.toString(16), w.u.toString(16), a2.vc, w.vc]);
    }
  }
  n++;
}

const rep = (label, ok, tot, extra) => {
  console.log(`${ok === tot && tot ? 'ok  ' : 'FAIL'} ${label} ${ok}/${tot}${extra ? ' ' + extra : ''}`);
  return ok === tot;
};
let pass = true;
pass &= rep('pixel = table[cl|ch<<8]', pxOk, n);
pass &= rep('address = edi + edx*2', adrOk, n);
pass &= rep('accumulator after one iteration', stateOk, stateN);
for (const k of ['px', 'adr', 'state']) for (const f of fail[k]) console.log('  first failures in', k, f);
console.log('mismatched fields:', badField);
console.log(pass ? 'ALL EXACT' : 'FAILED');
process.exit(pass ? 0 : 1);
