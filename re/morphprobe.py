# Probe: where does 0x12fbb8 read its fraction argument, and what is on the x87 stack?
# Same setup as morphref.py (copies of two real meshes, +0xc pointed at their +0x210 arrays), one trial, with hooks
# printing the entry stack and the frame slot the routine loads t from.
# usage: morphprobe.py SECONDS
import sys, os, struct
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import tick as T, emucore as E
from unicorn import *
from unicorn.x86_const import *

secs = float(sys.argv[1])
raw = lambda a, n: bytes(E.mu.mem_read(a, n))
u32 = lambda a: struct.unpack('<I', raw(a, 4))[0]
f32 = lambda a: struct.unpack('<f', raw(a, 4))[0]
cur = [0.0]; sent = [0]


def cb(vt, tk):
    cur[0] = vt
    if vt > 1.5 and not sent[0]:
        sent[0] = 1; E.keyq.extend([0x5000] * 10 + [0x1c0d])


T.go(secs, log=20.0, cb=cb)
REAL = u32(0x1a1444); N = u32(0x1a1470)
print('meshes %#x n %d' % (REAL, N), flush=True)

RET = 0x30000000; STACK = 0x30001000; FPUCLEAR = 0x30002000
COPY = 0x30100000; THIS = 0x30180000; RECS = 0x30190000; DEST = 0x30200000
E.mu.mem_write(RET, b'\xf4'); E.mu.mem_write(FPUCLEAR, b'\xdd\xd8' * 8)


def show(addr):
    def fn(uc, a, s, u):
        esp = E.ireg('ESP') & 0xffffffff
        print('  hit %#x esp %#x [esp+4] %r [esp+0x30] %r eax %#x' %
              (addr, esp, f32(esp + 4), f32(esp + 0x30), E.ireg('EAX') & 0xffffffff), flush=True)
    return fn


def ptrs(addr):
    def fn(uc, a, s, u):
        esp = E.ireg('ESP') & 0xffffffff
        pa, pb = u32(esp + 0xc), u32(esp + 0x10)
        print('  y/z %#x: [esp+c] %#x %s | [esp+10] %#x %s' %
              (addr, pa, [round(f32(pa + 4 * k), 6) for k in range(3)],
               pb, [round(f32(pb + 4 * k), 6) for k in range(3)]), flush=True)
    return fn


def entry(addr):
    def fn(uc, a, s, u):
        eax = E.ireg('EAX') & 0xffffffff
        tr = u32(eax + 0x21c)
        print('  entry: this %#x base %#x tracks %#x recs %#x idx %d tag0 %d tag1 %d c0 %#x c1 %#x cnt %d' %
              (eax, u32(0x1a1444), tr, u32(eax + 0x20c), u32(eax + 0x240), u32(tr + 4), u32(tr + 0x28),
               u32(COPY + 0xc), u32(COPY + 0x364), u32(eax + 0x10)), flush=True)
    return fn


for a in (0x12fbb8, 0x12fc1a, 0x12fc38, 0x12fc6e, 0x12fca5):
    E.mu.hook_add(UC_HOOK_CODE, show(a), begin=a, end=a)
for a in (0x12fc6e, 0x12fca5):
    E.mu.hook_add(UC_HOOK_CODE, ptrs(a), begin=a, end=a)
E.mu.hook_add(UC_HOOK_CODE, entry(0x12fbb8), begin=0x12fbb8, end=0x12fbb8)


def offs(addr):
    def fn(uc, a, s, u):
        print('  offsets: esi %#x eax %#x ecx %#x' % (E.ireg('ESI') & 0xffffffff, E.ireg('EAX') & 0xffffffff,
                                                    E.ireg('ECX') & 0xffffffff), flush=True)
    return fn


E.mu.hook_add(UC_HOOK_CODE, offs(0x12fc03), begin=0x12fc03, end=0x12fc03)

ra, rb = REAL, REAL + 0x358
sa, sb = u32(ra + 0x210), u32(rb + 0x210)
nv = min(u32(ra + 0x10), u32(rb + 0x10))
E.mu.mem_write(COPY, raw(ra, 0x358)); E.mu.mem_write(COPY + 0x358, raw(rb, 0x358))
E.mu.mem_write(COPY + 0xc, struct.pack('<I', sa)); E.mu.mem_write(COPY + 0x358 + 0xc, struct.pack('<I', sb))
E.mu.mem_write(0x1a1444, struct.pack('<I', COPY))
E.mu.mem_write(THIS, raw(ra, 0x358))
E.mu.mem_write(THIS + 0x8, struct.pack('<I', DEST))
E.mu.mem_write(THIS + 0x10, struct.pack('<I', nv))
E.mu.mem_write(THIS + 0x20c, struct.pack('<I', 2))
E.mu.mem_write(THIS + 0x21c, struct.pack('<I', RECS))
E.mu.mem_write(THIS + 0x240, struct.pack('<I', 0))
E.mu.mem_write(RECS, struct.pack('<9f', 0.0, 0, 0, 0, 0, 0, 0, 0, 0))
E.mu.mem_write(RECS + 4, struct.pack('<I', 0))
E.mu.mem_write(RECS + 0x24, struct.pack('<9f', 1.0, 1, 0, 0, 0, 0, 0, 0, 0))
E.mu.mem_write(RECS + 0x28, struct.pack('<I', 1))
E.mu.mem_write(DEST, bytes(0x60 * nv))
print('nv %d sa %#x sb %#x' % (nv, sa, sb), flush=True)

E.w('ESP', STACK); E.w('EAX', FPUCLEAR)
E.mu.emu_start(FPUCLEAR, FPUCLEAR + 16, count=64)
E.mu.mem_write(STACK, struct.pack('<I', RET))
E.mu.mem_write(STACK + 4, struct.pack('<f', 0.5))
E.w('ESP', STACK); E.w('EAX', THIS)
print('before: esp %#x eip %#x' % (E.ireg('ESP'), E.ireg('EIP')), flush=True)
E.mu.emu_start(0x12fbb8, RET, count=4000000)
print('after: esp %#x eip %#x' % (E.ireg('ESP'), E.ireg('EIP')), flush=True)
out = struct.unpack('<24f', raw(DEST, 0x60))
print('dst[0..5] %s' % (out[:6],), flush=True)
