// run.mjs SNAP N : load a snapshot taken at a dispatcher entry (snap.py), drive the main loop (call 0x111368 until al!=0) and diff the next N flips (320x200 RGB565) against the emulator's.
// Ticks: after flip k the ISR 0x177c29 runs ev[k]-ev[k-1] times (one-frame lag, see acme_303 notes); NOLAG=1 injects before the frame instead.
import fs from 'fs';
import * as R from './js/x86rt.mjs';
import * as G from './js/tribes.gen.mjs';
const [,, SNAP, N0] = process.argv, N = +N0;
const j = JSON.parse(fs.readFileSync(SNAP + '.json')), bin = fs.readFileSync(SNAP + '.bin');
const ev = JSON.parse(fs.readFileSync(SNAP + '.ev.json')), gold = fs.readFileSync(SNAP + '.frames.bin');
j.pages.forEach((p, i) => R.m8.set(bin.subarray(i * 4096, i * 4096 + 4096), p));
R.setPC53(!process.env.NOPC); if (process.env.NANTRAP) globalThis.NANTRAP = 1;
class Done extends Error {}
let k = 0, ok = 0, bad = 0, stop = false;
const isr = () => { const h = (R.H.vecs && R.H.vecs[8]) || 0x177c29; if (h === 0x3fe00000) return; /* timer vector restored to the default iretd stub (between the two parts) */ const r = G.getRegs(), sp = (r.esp - 12) | 0; /* interrupt frame like the emulator's inject(): EIP, CS=8, EFLAGS (IF + the flags JS models; AF/PF approximated) */ R.wr32(sp, R.TKA.a); R.wr32(sp + 4, 8); R.wr32(sp + 8, 0x202 | (r.cf ? 1 : 0) | (r.pf ? 4 : 0) | (r.zf ? 0x40 : 0) | (r.sf ? 0x80 : 0) | (r.of ? 0x800 : 0)); G.setRegs({ ...r, esp: sp }); G.FN[h](); G.setRegs(r); };
R.H.isr = isr;
if (process.env.TKF) R.TKQ.push(...JSON.parse(fs.readFileSync(process.env.TKF)).map(q => q.map((x, i) => i ? x | 0 : x)));
import * as DOS from './js/dos.mjs';
DOS.install({ 'tribes.tp7': fs.readFileSync('../../TRIBES.TP7') }, j);
R.H.inp = p => 0; R.H.out = () => {};
globalThis.TKD2=!!process.env.TKD2;globalThis.TKDBG=!!process.env.TKDBG;
R.H.ind = a => { const f = G.FN[a]; if (!f) throw new Error('ind to non-function 0x' + a.toString(16)); f(); };
const first = [];
R.H.flip = (src, dst, n) => {
  if (n !== 128000) { if (process.env.FLIPLOG) console.log('other flip', n, src.toString(16), dst.toString(16), 'after', k); return; }
  if (process.env.TKF) for (let i = R.tkDrain(0x180880, 0x1808e0, 1, q => q.length > 9 ? q[9] === k + 1 : (q[8] >>> 0) >= (dst >>> 0) && (q[8] >>> 0) <= ((dst + n) >>> 0)); i > 0; i--) isr();   // a tick inside this copy: recorded during this flip (q[9] = flips since the snapshot, counted at memcpy entry; the copy's registers are the same every flip)
  if (process.env.DUMP && k < 8) fs.writeFileSync(process.env.DUMP + k + '.bin', R.m8.subarray(src, src + 128000));
  if (process.env.DUMP && k < 3) console.log('flip src', src.toString(16));
  if (process.env.DUMPK && k === +process.env.DUMPK) fs.writeFileSync((process.env.TR || process.env.HOME + '/tmp/claude/tr') + '/jsk.bin', R.m8.subarray(src, src + 128000));
  const g = gold.subarray(k * 128000, k * 128000 + 128000); let d = 0;
  for (let i = 0; i < 128000; i++) if (R.m8[src + i] !== g[i]) d++;
  if (d === 0) ok++; else { bad++; if (bad < 60) console.log('flip', k, 'differs in', d, 'bytes'); }
  k++; R.FK.k = k; if (k === 1) R.LG.length = 0; if (process.env.TKLOG) console.log('flip', k-1, 'ticks consumed', R.tki(), 'expected', ev[k-1]-ev[0]);
  if (k >= N) { if (process.env.MEMOUT) stop = true; else throw new Done(); }
  if (!process.env.NOLAG && !process.env.TKF) for (let i = ev[k] - ev[k - 1]; i > 0; i--) isr();
};
const r = j.regs; G.setRegs({ eax: r.EAX | 0, ecx: r.ECX | 0, edx: r.EDX | 0, ebx: r.EBX | 0, esp: (r.ESP + 4) | 0, ebp: r.EBP | 0, esi: r.ESI | 0, edi: r.EDI | 0 });
if (j.fpu) { R.S.sp = j.fpu.top; j.fpu.fp.forEach(([m, e], i) => { const v = m === 0 ? 0 : Math.pow(2, (e & 0x7fff) - 16383 - 63) * Number(BigInt(m)); R.f[i] = (e & 0x8000) ? -v : v; }); }
for (let i = +(process.env.PRE || 0); i > 0; i--) isr();
const t0 = Date.now();
try { for (;;) { const s = G.getRegs(); G.setRegs({ ...s, esp: (s.esp - 4) | 0 }); R.wr32((s.esp - 4) | 0, 0x113119); G.FN[0x111368](); if (G.getRegs().eax & 0xff) { if (G.FN[0x11311d] && !process.env.NOCONT) { /* end of part 1 (SCRIPT.UNR): continue main() after its first dispatcher loop (part-2 load + second loop) */ console.log('part 1 end at flip', k); G.FN[0x11311d](); } console.log('demo end'); break; }
    /* main loop 0x113114 (call dispatcher; test al; je) is not recompiled: ticks that landed in it */ if (process.env.TKF) { const q = G.getRegs(); for (const pc of [0x113119, 0x11311b, 0x113114]) while (R.tk(pc, q.eax, q.ecx, q.edx, q.ebx, q.esp, q.ebp, q.esi, q.edi)) isr(); } if (stop) { fs.writeFileSync(process.env.MEMOUT, R.m8.subarray(0, 0x4a00000)); break; } } }
catch (e) { if (!(e instanceof Done)) { console.log('STOP:', e.message.split('\n')[0], 'at flip', k); console.log((e.stack || '').split('\n').slice(1, 80).join('\n')); } }
console.log('bit-exact flips', ok, 'differing', bad, 'reached flip', k, 'in', Date.now() - t0, 'ms');
if (process.env.HIST) { const H = globalThis.HC; const a = process.argv[4] ? process.argv[4].split(',').map(x => parseInt(x, 16)) : []; for (const x of a) console.log(x.toString(16), H[x] | 0); }
if (process.env.HISTOUT) fs.writeFileSync(process.env.HISTOUT, JSON.stringify(Object.fromEntries(Object.entries(globalThis.HC || {}).map(([k, v]) => ['0x' + (+k).toString(16), v]))));
if (process.env.VLOG) fs.writeFileSync(process.env.VLOG, JSON.stringify(R.VL));
if (process.env.LWOUT) fs.writeFileSync(process.env.LWOUT, JSON.stringify(R.LW));
if (process.env.LGOUT) fs.writeFileSync(process.env.LGOUT, JSON.stringify(R.LG));
if (process.env.SPL) console.log(JSON.stringify(R.SPL.slice(0,200)));
