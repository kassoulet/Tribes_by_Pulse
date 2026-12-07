# Reference dumps of the original's UEXP parser (0x12b7a0), made by running it under Unicorn on the scene file's bytes,
# without booting the demo.  The file read (0x114f64) is faked: a hook returns the bytes we placed at BUF.
# usage: uexpref2.py OUTDIR [SCENE.EXP ...]   -> OUTDIR/<NAME>.json
# For each scene: the six header counts, then every record array as the parser left it in memory, read through the
# record layouts the disassembly shows (see web/js/data/exp.js).  This is the independent reference for that port.
import sys, os, struct, json
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import emucore as E
from unicorn import *
from unicorn.x86_const import *

BUF = 0x400000; STK = 0x500000; SENT = 0x4f0000
E.mu.mem_write(SENT, b'\xf4')

# ---- read TRIBES.TP7 and get a scene's bytes with the original LZSS decoder when packed ----
DST = 0x600000
fin = [0]
def lzfin(uc, a, s, u):
    fin[0] = E.ireg('EDI') - DST
E.mu.hook_add(UC_HOOK_CODE, lzfin, begin=0x11dc3f, end=0x11dc3f)
def unlz(d):
    E.mu.mem_write(BUF, d)
    E.mu.mem_write(DST, bytes(0x400000))
    E.mu.mem_write(STK + 0x100, struct.pack('<I', SENT))
    E.w('ESP', STK + 0x100); E.w('EAX', BUF); E.w('EBX', len(d)); E.w('EDX', DST); fin[0] = 0
    E.mu.emu_start(0x11db00, SENT, count=4000000000)
    return bytes(E.mu.mem_read(DST, fin[0]))

TP7 = open(os.path.join(os.path.dirname(HERE), 'TRIBES.TP7'), 'rb').read()
ENTRIES = {}
p = 0x18
while True:
    end = struct.unpack_from('<I', TP7, p - 4)[0]
    t = TP7[p:p + 1].decode(); nm = TP7[p + 1:TP7.index(0, p)].decode(); ds = TP7.index(0, p) + 1
    ENTRIES[nm.upper()] = (t, TP7[ds:end])
    if end >= len(TP7) - 1: break
    p = end + 0x18

def scene_bytes(name):
    t, d = ENTRIES[name.upper()]
    if t == '0': return d
    if t == '2': return unlz(d)
    raise Exception('type ' + t)

# ---- patch the file read: return BUF and go straight back to the caller ----
def fake_read(uc, a, s, u):
    esp = E.ireg('ESP')
    ret = struct.unpack('<I', bytes(E.mu.mem_read(esp, 4)))[0]
    E.w('EAX', BUF)
    E.w("ESP", esp + 4)
    E.w('EIP', ret)
E.mu.hook_add(UC_HOOK_CODE, fake_read, begin=0x114f64, end=0x114f64)

# the parser allocates its arrays through Watcom malloc (0x1136cc), which needs the C runtime's heap; the demo has not
# booted here, so hand out zeroed memory from a bump arena instead (size comes in EAX, like the original's caller).
ARENA = 0x10000000; arena = [ARENA]
def fake_alloc(uc, a, s, u):
    esp = E.ireg('ESP')
    ret = struct.unpack('<I', bytes(E.mu.mem_read(esp, 4)))[0]
    n = struct.unpack('<I', bytes(E.mu.mem_read(esp + 4, 4)))[0]
    p = arena[0]
    arena[0] += (n + 0xfff) & ~0xfff
    E.mu.mem_write(p, bytes((n + 0xfff) & ~0xfff))
    E.w('EAX', p)
    if 0x12b7a0 <= ret < 0x12d600: E.w("ESP", esp + 4)   # parser call sites push one argument
    E.w('EIP', ret)
E.mu.hook_add(UC_HOOK_CODE, fake_alloc, begin=0x1136cc, end=0x1136cc)

G = lambda a: struct.unpack('<I', bytes(E.mu.mem_read(a, 4)))[0]
def g16(a): return struct.unpack('<H', bytes(E.mu.mem_read(a, 2)))[0]
def g8(a): return E.mu.mem_read(a, 1)[0]
def f32(a): return struct.unpack('<f', bytes(E.mu.mem_read(a, 4)))[0]
def gs(a, n):
    b = bytes(E.mu.mem_read(a, n)); z = b.find(b'\0')
    return b[:z if z >= 0 else n].decode('latin1')

def parse(name):
    d = scene_bytes(name)
    E.mu.mem_write(BUF, d + bytes(16))
    E.mu.mem_write(STK, struct.pack('<I', SENT))
    E.w('ESP', STK)
    for r in ('EAX', 'EBX', 'ECX', 'EDX', 'ESI', 'EDI', 'EBP'):
        E.w(r, 0)
    E.mu.emu_start(0x12b7a0, SENT, count=2000000000)
    out = {'name': name, 'size': len(d),
           'counts': [G(0x1a1470), G(0x1a1474), G(0x1a1478), G(0x1a147c), G(0x1a1490), G(0x1a1480)],
           'f': f32(0x1a1484),
           'ptrs': [G(a) for a in (0x1a1444, 0x1a1448, 0x1a144c, 0x1a1458, 0x1a1450)],
           'stream': G(0x1a146c)}

    # materials, 0xb9 bytes each (see the materials loop at 0x12b91b)
    base = G(0x1a1450); n = G(0x1a1480)
    out['materials'] = [{
        'name': gs(base + i * 0xb9 + 0x34, 16),
        'tex': [gs(base + i * 0xb9 + o, 13) for o in (0x44, 0x51, 0x5e)],
        'b': [g8(base + i * 0xb9 + o) for o in (0x6b, 0x6c, 0x6d, 0x6e, 0x94)],
        'f': [f32(base + i * 0xb9 + 0x70 + 4 * k) for k in range(9)],
    } for i in range(n)]

    # meshes, 0x358 bytes each (0x12bbc0): counts at +0x10 (verts), +0x1c (tris), +0x20 (uv), +0x200/+0x204 (keys)
    base = G(0x1a1444); n = G(0x1a1470)
    def arr32(a, i, stride, k):
        return [f32(G(a) + i * stride + 4 * j) for j in range(k)]
    ms = []
    for i in range(n):
        b = base + i * 0x358
        nv, nt, nu = G(b + 0x10), G(b + 0x1c), G(b + 0x20)
        rec = {'name': gs(b + 0x344, 16), 'alt': gs(b + 0x334, 16),
               'n': [nv, nt, nu, G(b + 0x200), G(b + 0x204)],
               'f': [f32(b + o) for o in (0x168, 0x16c, 0x170, 0x178, 0x17c, 0x180, 0x188, 0x18c,
                                          0x190, 0x198, 0x19c, 0x1a0, 0x1e8, 0x1ec, 0x1f0, 0x1f4, 0x1f8, 0x1fc)],
               'v': [[f32(G(b + 8) + j * 0x60 + 4 * k) for k in range(3)] for j in range(nv)],
               'uv': [[f32(G(b + 0x24) + j * 8 + 4 * k) for k in range(2)] for j in range(nu)],
               'tri': [[g16(G(b + 0x18) + j * 0x3c + 2 * k) for k in range(3)] for j in range(nt)],
               'triuv': [[g16(G(b + 0x18) + j * 0x3c + 2 * k) for k in range(9, 12)] for j in range(nt)],
               'trii': [G(G(b + 0x18) + j * 0x3c + 0x10) for j in range(nt)],
               }
        ms.append(rec)
    out['meshes'] = ms
    json.dump(out, open(os.path.join(OUT, name + '.json'), 'w'))
    print('%-12s counts %s mats %d meshes %d' % (name, out['counts'], len(out['materials']), len(ms)), flush=True)

OUT = sys.argv[1]; os.makedirs(OUT, exist_ok=True)
for n in (sys.argv[2:] or ['SCENE1.EXP']):
    try: parse(n)
    except Exception as e: print('FAIL', n, repr(e), flush=True); raise
