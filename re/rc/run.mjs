// run.mjs SNAP GOLDPFX N : load snapshot, resume the call chain at the flip, diff the next N flips (320x200 RGB565) against the emulator's.
import fs from 'fs';
import * as R from './js/x86rt.mjs';
import * as G from './js/tribes.gen.mjs';
const [,, SNAP, N0] = process.argv, N = +N0;
const j = JSON.parse(fs.readFileSync(SNAP + '.json')), bin = fs.readFileSync(SNAP + '.bin');
const ev = JSON.parse(fs.readFileSync(SNAP + '.ev.json')), gold = fs.readFileSync(SNAP + '.frames.bin');
j.pages.forEach((p, i) => R.m8.set(bin.subarray(i * 4096, i * 4096 + 4096), p));
class Done extends Error {}
let k = 0, ok = 0, bad = 0, minD = 1e9;
const isr = () => { const r = G.getRegs(); G.setRegs({ ...r, esp: (r.esp - 12) | 0 }); G.FN[0x177c29](); };
R.H.inp = p => 0; R.H.out = () => {};
R.H.ind = a => { const f = G.FN[a]; if (!f) throw new Error('ind to non-function 0x' + a.toString(16)); f(); };
R.H.flip = (src, dst, n) => {
  if (n !== 128000) { return; }
  const g = gold.subarray(k * 128000, k * 128000 + 128000); let d = 0;
  for (let i = 0; i < 128000; i++) if (R.m8[src + i] !== g[i]) d++;
  if (k > 0 || true) { if (d === 0) ok++; else { bad++; if (bad < 6) console.log('flip', k, 'differs in', d, 'bytes'); } }
  if (k >= N) throw new Done();
  const nt = ev[k + 1] - ev[k]; k++;
  for (let i = 0; i < nt; i++) isr();
};
const r = j.regs; G.setRegs({ eax: r.EAX | 0, ecx: r.ECX | 0, edx: r.EDX | 0, ebx: r.EBX | 0, esp: (r.ESP + 4) | 0, ebp: r.EBP | 0, esi: r.ESI | 0, edi: r.EDI | 0 });
const starts = Object.keys(G.FN).map(Number).sort((a, b) => a - b);
const cont = a => { let f = 0; for (const s of starts) if (s <= a) f = s; return f; };
const chain = [0x171fb6, 0x159334, 0x171f24, 0x127569, 0x13b255, 0x1259e0, 0x131009, 0x115508]; const t0 = Date.now();
try { for (const ret of chain) { const f = cont(ret); console.log('resume f_' + f.toString(16), 'pc', ret.toString(16), 'esp', G.getRegs().esp.toString(16)); G.FN[f](ret); } }
catch (e) { if (!(e instanceof Done)) { console.log('STOP:', e.message.split('\n')[0], 'at flip', k); console.log((e.stack || '').split('\n').slice(1, 4).join('\n')); } }
console.log('bit-exact flips', ok, 'differing', bad, 'reached flip', k, 'in', Date.now() - t0, 'ms');
