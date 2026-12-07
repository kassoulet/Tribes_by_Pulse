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
# the parser calls __chkstk (0x128f18) through 0x11558b/0x1155bc; its stack-limit global is set by the C startup,
# which never runs here, and a zero limit makes every probe fail (it then jumps into the GDT at 0x1008).
E.mu.mem_write(0x1959d8, struct.pack('<I', 0x00200000))
def fake_alloc(uc, a, s, u):
    esp = E.ireg('ESP')
    ret = struct.unpack('<I', bytes(E.mu.mem_read(esp, 4)))[0]
    n = E.ireg('EAX')                 # __watcall: size in EAX (the stack word is not the size)
    p = arena[0]
    arena[0] += (n + 0xfff) & ~0xfff
    E.mu.mem_write(p, bytes((n + 0xfff) & ~0xfff))
    if os.environ.get('UDBG'): print('alloc', hex(n), '->', hex(p), 'ret', hex(ret), flush=True)
    E.w('EAX', p)
    if 0x12b7a0 <= ret < 0x12d600: E.w("ESP", esp + 4)   # parser call sites push one argument
    E.w('EIP', ret)
E.mu.hook_add(UC_HOOK_CODE, fake_alloc, begin=0x1136cc, end=0x1136cc)
E.mu.hook_add(UC_HOOK_CODE, fake_alloc, begin=0x1136ac, end=0x1136ac)   # calloc wrapper: same size in EAX, zeroed
# 0x11558b / 0x1155bc walk the C++ scene list at 0x1c257c and call a virtual method on its head; the list's static
# constructors never run here (no demo boot), so the call lands on 0x1008. They are list bookkeeping after the scene
# record has been built, not file parsing, so the harness skips them (their return values are unused).
def skip_call(uc, a, s, u):
    esp = E.ireg('ESP')
    ret = struct.unpack('<I', bytes(E.mu.mem_read(esp, 4)))[0]
    E.w('EAX', 0)
    E.w('ESP', esp + 4)
    E.w('EIP', ret)
for a in (0x11558b, 0x1155bc): E.mu.hook_add(UC_HOOK_CODE, skip_call, begin=a, end=a)

def store_hk(uc, a, s, u):
    print('store at %s edx=%08x ecx=%08x eax=%08x' % (hex(a), E.ireg('EDX'), E.ireg('ECX'), E.ireg('EAX')), flush=True)
if os.environ.get('BTRACE'):
    for _a in (0x12c60e, 0x12c61d, 0x12c632, 0x12c769):
        E.mu.hook_add(UC_HOOK_CODE, store_hk, begin=_a, end=_a)
curlog = []
def cur_hk(uc, a, s, u):
    curlog.append((a, E.ireg('ESP')))
if os.environ.get('PTRACE'):
    for _a in (0x12c5ab, 0x12c7ad, 0x12c866, 0x12d705, 0x12d6cf, 0x12d738, 0x12d763, 0x12d78e, 0x12d7b9, 0x12d81c, 0x12db45, 0x12dc37):
        E.mu.hook_add(UC_HOOK_CODE, cur_hk, begin=_a, end=_a)

trail = []
def trail_hk(uc, a, s, u):
    trail.append(a)
    del trail[:-24]
if os.environ.get('UDBG'): E.mu.hook_add(UC_HOOK_CODE, trail_hk, begin=0x110000, end=0x140000)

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
    try:
        E.mu.emu_start(0x12b7a0, SENT, count=2000000000)
    except UcError as ex:
        print('stopped', name, 'at eip', hex(E.ireg('EIP')), 'esp', hex(E.ireg('ESP')), flush=True)
        if os.environ.get('UDBG'): print('trail', [hex(x) for x in trail], flush=True)
        raise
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
    def idx(p, base, stride):            # pointer -> element index in one of the record's own arrays
        return (p - base) // stride if base and base <= p < base + 0x400000 else -1
    ms = []
    for i in range(n):
        b = base + i * 0x358
        nv, nt, nu = G(b + 0x10), G(b + 0x1c), G(b + 0x20), 
        nk = G(b + 0x200)
        vb, ub, tb, mb = G(b + 8), G(b + 0x24), G(b + 0x18), G(0x1a1450)
        rec = {'name': gs(b + 0x344, 16), 'alt': gs(b + 0x334, 16),
               'n': [nv, nt, nu, G(b + 0x200), G(b + 0x204)],
               'f': [f32(b + o) for o in (0x168, 0x16c, 0x170, 0x178, 0x17c, 0x180, 0x188, 0x18c,
                                          0x190, 0x198, 0x19c, 0x1a0, 0x1e8, 0x1ec, 0x1f0, 0x1f4, 0x1f8, 0x1fc)],
               'v': [[f32(vb + j * 0x60 + 4 * k) for k in range(3)] for j in range(nv)],
               'uv': [[f32(ub + j * 8 + 4 * k) for k in range(2)] for j in range(nu)],
               # triangle: +0 = material, +0x24/+0x28/+0x2c = uv pointers, +0x30/+0x34/+0x38 = vertex pointers
               'tri': [[idx(G(tb + j * 0x3c + o), vb, 0x60) for o in (0x30, 0x34, 0x38)] +
                       [idx(G(tb + j * 0x3c + o), ub, 8) for o in (0x24, 0x28, 0x2c)] +
                       [idx(G(tb + j * 0x3c), mb, 0xb9)] for j in range(nt)],
               }
        # two keyframe arrays: K1 at +0x210, element i at base + 0x34*(i+1): six floats (+0x00..+0x14), +0x28/+0x2c and
        # an int at +0x30; K2 at +0x214, element i at base + 0x40*(i+1): eight floats (+0x00..+0x14, +0x18, +0x1c)
        k1b, k2b = G(b + 0x210), G(b + 0x214)
        rec['k1'] = [[f32(k1b + (j + 1) * 0x34 + o) for o in (0, 4, 8, 0xc, 0x28, 0x2c)]
                     + [G(k1b + (j + 1) * 0x34 + 0x30)] for j in range(G(b + 0x200))] if k1b else []
        rec['k2'] = [[f32(k2b + (j + 1) * 0x40 + o) for o in (0, 4, 8, 0xc, 0x10, 0x14, 0x18, 0x1c)]
                     for j in range(G(b + 0x204))] if k2b else []
        ms.append(rec)
    out['meshes'] = ms

    # objects (0x1c0 bytes each), scenes (0x138) and the keyframe lists (0xf4).  The fill loops are at 0x12c5ab (objects),
    # 0x12d705 / 0x12db45 / 0x12dc37; dumping the raw records first pins the field offsets down before the port names them.
    def raw(base, n, stride):
        return [bytes(E.mu.mem_read(base + i * stride, stride)).hex() for i in range(n)] if base else []
    ob, oc = G(0x1a1448), G(0x1a1474)
    sb, sc = G(0x1a144c), G(0x1a1478)
    kb, kc = G(0x1a1458), G(0x1a147c)
    out['objects'] = raw(ob, oc, 0x1c0)
    out['scenes'] = raw(sb, sc, 0x138)
    out['keys'] = raw(kb, kc, 0xf4)
    out['objbase'], out['scenebase'], out['keybase'] = ob, sb, kb
    out['meshesraw'] = raw(G(0x1a1444), G(0x1a1470), 0x358) if os.environ.get('RAWALL') else []
    if os.environ.get('PTRACE'):
        # the parser's file cursor is [esp+0x74] inside its frame; log it at each record loop
        for a, esp in curlog[:80]:
            cur = G(E.ireg('ESP') & 0) if False else None
        out['curlog'] = [(hex(a), struct.unpack('<I', bytes(E.mu.mem_read(esp + 0x74, 4)))[0]) for a, esp in curlog[:400]]
        print('curlog', out['curlog'][:40], flush=True)
    json.dump(out, open(os.path.join(OUT, name + '.json'), 'w'))
    print('%-12s counts %s mats %d meshes %d objects %d scenes %d keys %d' %
          (name, out['counts'], len(out['materials']), len(ms), oc, sc, kc), flush=True)

OUT = sys.argv[1]; os.makedirs(OUT, exist_ok=True)
for n in (sys.argv[2:] or ['SCENE1.EXP']):
    try: parse(n)
    except Exception as e: print('FAIL', n, repr(e), flush=True); raise
