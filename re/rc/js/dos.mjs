// Minimal DOS/DPMI layer (what the emulator harness, re/emucore.py, answers): file IO over the original files + DPMI memory arena.
// install(R, files{name->Buffer}, snap) sets R.H.int(no, regs) -> regs.  snap = the .json written by snap.py (arena, nextfd, files).
import * as R from './x86rt.mjs';
export function install(files, snap) {
  if (snap.limit) R.LIM.v = snap.limit;
  const st = { arena: snap.arena || 0x10000000, fds: {}, next: snap.nextfd || 9, clk: 0 };
  const find = n => { const b = n.replace(/\\/g, '/').split('/').pop().toLowerCase(); return files[b]; };
  for (const [fd, [name, pos]] of Object.entries(snap.files || { 8: ['tribes.tp7', 5390089] })) { const f = name && find(name); if (f) st.fds[fd] = { f, pos }; }
  const IRETSTUB = 0x3fe00000, vecs = R.H.vecs = {};   // emucore.py: unset vectors point to an iretd stub at 0x3fe00000
  if (snap.vec8) vecs[8] = snap.vec8;
  const cstr = a => { let s = ''; while (R.m8[a]) s += String.fromCharCode(R.m8[a++]); return s; };
  R.H.int = (no, r) => {
    if (process.env.DOSLOG) console.log('INT', no.toString(16), (r.eax>>>0).toString(16), 'ebx', (r.ebx>>>0).toString(16), 'ecx', (r.ecx>>>0).toString(16), 'edx', (r.edx>>>0).toString(16), (((r.eax>>8)&255)===0x40?JSON.stringify(String.fromCharCode(...R.m8.subarray(r.edx>>>0,(r.edx>>>0)+Math.min(r.ecx,120)))):''), no===0x21&&((r.eax>>8)&255)===0x3d?cstr(r.edx):'');
    r.cf = false; const ah = (r.eax >> 8) & 255, al = r.eax & 255, ax = r.eax & 0xffff;
    if (no === 0x21) {
      if (ah === 0x4a) { if (process.env.DOSLOG) console.log((new Error().stack.split('\n').filter(l=>l.includes(' f_')).slice(0,12).map(l=>l.trim().split(' ')[1]).join(' '))); if (r.ebx) R.LIM.v = (r.ebx >>> 0) * 4096 - 1; return r; }
      if (ah === 0x25) { vecs[al] = r.edx >>> 0; return r; }   // set PM vector (timer 8: the tick handler run.mjs calls, see R.H.vecs)
      if (ah === 0x35) { r.ebx = vecs[al] ?? IRETSTUB; return r; }
      if (ah === 0x0c) return r;
      if (ah === 0x0b) { r.eax = 0x0b00; return r; }   // kbhit: no key (harness: 0xff only while its key queue is non-empty)
      if (ah === 0x30) { r.eax = 5; return r; }
      if (ah === 0x44) { r.edx = 0x80; return r; }
      if (ah === 0x3d) { const f = find(cstr(r.edx)); if (!f) { r.eax = 2; r.cf = true; return r; } const fd = st.next++; st.fds[fd] = { f, pos: 0 }; r.eax = fd; return r; }
      if (ah === 0x40) { r.eax = r.ecx; return r; }   // write (stdout/log): dropped
      if (ah === 0x3e) { delete st.fds[r.ebx]; return r; }
      if (ah === 0x3f) { const h = st.fds[r.ebx]; if (!h) { r.eax = 6; r.cf = true; return r; } const n = Math.min(r.ecx >>> 0, h.f.length - h.pos); R.m8.set(h.f.subarray(h.pos, h.pos + n), r.edx >>> 0); h.pos += n; r.eax = n; return r; }
      if (ah === 0x42) { const h = st.fds[r.ebx]; if (!h) { r.eax = 6; r.cf = true; return r; } const o = ((r.ecx << 16) | (r.edx & 0xffff)) | 0; h.pos = al === 0 ? o : al === 1 ? h.pos + o : h.f.length + o; r.eax = h.pos & 0xffff; r.edx = h.pos >>> 16; return r; }
    } else if (no === 0x31) {
      const bx = r.ebx & 0xffff, cx = r.ecx & 0xffff;
      if (ax === 0x0501) { const n = (bx << 16) | cx, a = st.arena; st.arena += (n + 0xfff) & ~0xfff; r.ebx = a >>> 16; r.ecx = a & 0xffff; r.esi = 0; r.edi = (a & 0xffff) | 1; return r; }
      if (ax === 0x0300) { const a = r.edi >>> 0, ax2 = R.rd32(a + 0x1c) & 0xffff; if ((r.ebx & 0xff) === 0x10 && [0x4f05, 0x4f07, 0x4f09, 0x4f06, 0x4f08, 0x4f0a].includes(ax2)) { R.wr32(a + 0x1c, (R.rd32(a + 0x1c) & 0xffff0000) | 0x4f); return r; } return r; /* e.g. INT 10h AX=3 (text mode): the emulator harness leaves these unhandled = no-op */ }
      if (ax === 0x0204) { r.ecx = 8; r.edx = vecs[bx & 0xff] ?? IRETSTUB; return r; }
      if (ax === 0x0205) { vecs[bx & 0xff] = r.edx >>> 0; return r; }
      if (ax === 0x0502 || ax === 0x0801 || ax === 0x0000 || ax === 0x0007 || ax === 0x0008 || ax === 0x0009 || ax === 0x000b || ax === 0x0003) return r;
    }
    throw new Error(`unhandled int ${no.toString(16)} ax=${ax.toString(16)}`);
  };
  if (process.env.DOSLOG) { const o = R.H.int; R.H.int = (n, r) => { const q = o(n, r); console.log('  ->', (q.eax >>> 0).toString(16), 'cf', q.cf); return q; }; }
}
