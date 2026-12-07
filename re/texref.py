# Reference decode of the original's textures: runs the texture loader (0x114f64, which dispatches to the JPEG loader
# 0x11d628 and the PNG loader 0x11d8d0) under Unicorn on one TP7 entry's raw bytes, without booting the demo, and dumps
# the decoded buffer it returns (width, height, 3 bytes per pixel).
#
# STATUS 2026-12-07: does not produce pixels yet.  The loader runs, but libjpeg's source manager reads from the archive
# object the C++ wrapper was constructed with (0x1c2570), and without the demo's boot the TP7 open is issued with a name
# pointer the runtime's _open (0x1354a1) sees as an empty string, so the stream is empty and libjpeg reports "Empty input
# file".  The pieces that do work are reusable: the C runtime's heap had to be emulated (0x13f723/0x13f7eb grow the flat DS
# through int 21h/4a and a DOS/4G call) and the Watcom malloc/calloc hooks are the same as in uexpref2.py.  Until this is
# finished the port is checked against the same libraries the executable links (re/texref_pillow.py), not against the binary.
# usage: texref.py OUTDIR [NAME ...]      -> OUTDIR/<NAME>.rgb  (u32 w, u32 h, then w*h*3 bytes)
import sys, os, struct, json
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import emucore as E
from unicorn import *
from unicorn.x86_const import *

BUF = 0x400000; STK = 0x500000; SENT = 0x4f0000; FAKE = 0x510000
E.mu.mem_write(SENT, b'\xf4')

# ---- TP7 entries (type byte, payload) ----
TP7 = open(os.path.join(os.path.dirname(HERE), 'TRIBES.TP7'), 'rb').read()
ENTRIES = {}
p = 0x18
while True:
    end = struct.unpack_from('<I', TP7, p - 4)[0]
    t = TP7[p:p + 1].decode(); nm = TP7[p + 1:TP7.index(0, p)].decode(); ds = TP7.index(0, p) + 1
    ENTRIES[nm.upper()] = (t, TP7[ds:end], ds)          # type, payload, absolute offset in TRIBES.TP7
    if end >= len(TP7) - 1: break
    p = end + 0x18

# ---- the archive entry the loaders ask for: a fake record with the payload already in memory ----
def make_entry(name):
    t, d, off = ENTRIES[name.upper()]
    E.mu.mem_write(BUF, d)
    # +0x0c is what 0x115174 hands to 0x11cd91 as the stream position: the entry's real offset in TRIBES.TP7, so the
    # loader's own file object (opened through the emulated DOS calls) reads the real bytes.
    E.mu.mem_write(FAKE, struct.pack('<IIII', len(d), len(d), 0, off))     # +0x00 len, +0x04 len, +0x08 out, +0x0c offset
    E.mu.mem_write(FAKE + 0x10, struct.pack('<I', BUF))                    # +0x10 data
    E.mu.mem_write(FAKE + 0x18, t.encode() + b'\0\0\0\0')                  # +0x18 type, +0x19 bits
    return t, d

def back(uc, a, s, u):
    esp = E.ireg('ESP'); ret = struct.unpack('<I', bytes(E.mu.mem_read(esp, 4)))[0]
    E.w('ESP', esp + 4); E.w('EIP', ret)
HOOK_ON = [False]
def ret_fake(uc, a, s, u):
    if not HOOK_ON[0]:
        return                      # let the real code open the archive first (its lookup then fails and it exits)
    back(uc, a, s, u); E.w('EAX', FAKE)
def ret_nop(uc, a, s, u):
    back(uc, a, s, u)
E.mu.mem_write(0x1959d8, struct.pack('<I', 0x00200000))               # __chkstk stack limit

if os.environ.get('FAKEENTRY'):
    E.mu.hook_add(UC_HOOK_CODE, ret_fake, begin=0x114ecc, end=0x114ecc)   # directory lookup -> our entry record

ARENA = 0x10000000; arena = [ARENA]
def fake_alloc(uc, a, s, u):
    esp = E.ireg('ESP'); ret = struct.unpack('<I', bytes(E.mu.mem_read(esp, 4)))[0]
    n = E.ireg('EAX')
    p = arena[0]; arena[0] += (n + 0xfff) & ~0xfff
    E.mu.mem_write(p, bytes((n + 0xfff) & ~0xfff))
    E.w('EAX', p); E.w('EIP', ret)
for a in (0x1136cc, 0x1136ac):   # WATCOM/C++ malloc+calloc: size in EAX, plain ret
    E.mu.hook_add(UC_HOOK_CODE, fake_alloc, begin=a, end=a)

# The C runtime (libjpeg/libpng) grows its heap by calling 0x13f7eb(new_break), which asks DOS to resize the flat DS
# segment (int 21h/4a and a DOS/4G call).  The demo boot would have set this up; here it is emulated as sbrk over the
# arena: the break global moves, the old break is returned.  The arena is mapped, so the runtime never touches the code.
HEAP = [0x30000000]
E.mu.mem_write(0x1959c8, struct.pack('<I', HEAP[0]))
E.mu.mem_write(0x1959dc, struct.pack('<I', HEAP[0]))
def fake_brk(uc, a, s, u):
    esp = E.ireg('ESP'); ret = struct.unpack('<I', bytes(E.mu.mem_read(esp, 4)))[0]
    new = E.ireg('EAX'); old = HEAP[0]
    if new < old or new - old > 0x4000000:
        E.w('EAX', 0xffffffff)
    else:
        HEAP[0] = new
        E.mu.mem_write(0x1959c8, struct.pack('<I', new))
        E.w('EAX', old)
    E.w('ESP', esp + 4); E.w('EIP', ret)
E.mu.hook_add(UC_HOOK_CODE, fake_brk, begin=0x13f7eb, end=0x13f7eb)

G = lambda a: struct.unpack('<I', bytes(E.mu.mem_read(a, 4)))[0]
ARCHIVE = [False]

def decode(name):
    t, d = make_entry(name)
    # the archive's own TP7 path: 0x114ecc opens it on first use with the file name held at 0x1c24a8 (the demo's startup
    # fills that in; here it is empty unless we write it), then looks the entry up in the file's directory.
    E.mu.mem_write(0x1c24a8, b'tribes.tp7\0')
    E.mu.mem_write(STK, struct.pack('<I', SENT))
    E.mu.mem_write(0x1c2a68, bytes(4)); E.mu.mem_write(0x1c2a64, bytes(4))
    E.w('ESP', STK)
    for r in ('EAX', 'EBX', 'ECX', 'EDX', 'ESI', 'EDI', 'EBP'):
        E.w(r, 0)
    E.mu.mem_write(BUF + 0x100000, name.encode() + b'\0')
    E.w('EAX', BUF + 0x100000)          # the entry name
    E.w('EDX', 0)                       # 0 = 24-bit output
    E.w('EBX', 0)                       # 0 = let the loader allocate the destination
    def call():
        E.mu.mem_write(STK, struct.pack('<I', SENT))
        E.w('ESP', STK)
        try:
            E.mu.emu_start(0x114f64, SENT, count=2000000000)
        except UcError:
            print('stopped', name, 'at eip', hex(E.ireg('EIP')), 'esp', hex(E.ireg('ESP')), flush=True)
    if not HOOK_ON[0]:
        # first pass, real code: opens tribes.tp7 (name from 0x1c24a8), then the directory lookup fails and the demo's
        # error path exits the process.  The archive object and its open fd stay behind for the second pass.
        call()
        print('archive', hex(G(0x1c2570)), 'open', G(0x194724), flush=True)
        HOOK_ON[0] = True
        E.mu.mem_write(0x1c24a8, b'tribes.tp7\0')
    call()
    if os.environ.get('UDBG'):
        print('tp7 reads', [(hex(o), n, hex(e)) for (_fd, o, n, e) in E.TP7LOG[:12]], flush=True)
        print('archive obj', hex(G(0x1c2570)), 'dirhead', hex(G(0x1c24a8)), 'flag', hex(G(0x194724)), flush=True)
    buf = E.ireg('EAX'); w = G(0x1c2a68); h = G(0x1c2a64)
    px = bytes(E.mu.mem_read(buf, w * h * 3)) if buf and w and h else b''
    open(os.path.join(OUT, name + '.rgb'), 'wb').write(struct.pack('<II', w, h) + px)
    print('%-14s %c %dx%d out %s' % (name, t, w, h, hex(buf)), flush=True)
    return w, h

OUT = sys.argv[1]; os.makedirs(OUT, exist_ok=True)
names = sys.argv[2:] or [n for n, (t, d) in ENTRIES.items() if t in 'jp']
for n in names:
    try:
        decode(n)
    except Exception as e:
        print('FAIL', n, repr(e), flush=True)
        raise
