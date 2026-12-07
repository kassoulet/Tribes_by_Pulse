# Reference values for the renderer's animation stage, obtained by calling the original's own routines under Unicorn on
# fixed inputs (no demo boot: these three are pure maths, no DOS).
#   0x12f180  quaternion slerp: (q1[4], q2[4], out, weight, angle?) -> out[4]      (11 args, ret 0x2c)
#   0x12f90c  key search: (float time, int index, float *keys) -> factor in [0,1)   (3 args, ret 0xc), index out at 0x1c3c98
#   0x134aa0  quaternion -> 3x4 basis: (x, y, z, w, out)                            (5 args, ret 0x14)
# usage: animref.py OUT.json
import sys, os, json, struct, random
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import emucore as E
from unicorn import *
from unicorn.x86_const import *

STK = 0x500000; SENT = 0x4f0000; BUF = 0x600000; OUTB = 0x610000
E.mu.mem_write(SENT, b'\xf4' + b'\x00' * 3)
E.mu.mem_write(0x1959d8, struct.pack('<I', 0x00200000))      # __chkstk stack limit (0x12f180 calls it)

def call(func, args, nargs):
    """cdecl call: [esp] = sentinel return, then the arguments."""
    for i, a in enumerate(args):
        E.mu.mem_write(STK + 4 * (i + 1), struct.pack('<I', a & 0xffffffff))
    E.mu.mem_write(STK, struct.pack('<I', SENT))
    for r in ('EAX', 'EBX', 'ECX', 'EDX', 'ESI', 'EDI', 'EBP'):
        E.w(r, 0)
    E.w('ESP', STK)
    E.mu.emu_start(func, SENT, count=200000)
    return E.ireg('EAX'), E.ireg('ESP')

def f32(x): return struct.unpack('<f', struct.pack('<f', x))[0]
def bits(x): return struct.unpack('<I', struct.pack('<f', x))[0]
def frombits(b): return struct.unpack('<f', struct.pack('<I', b & 0xffffffff))[0]
def put(addr, floats): E.mu.mem_write(addr, struct.pack('<%df' % len(floats), *floats))
def get(addr, n): return list(struct.unpack('<%df' % n, bytes(E.mu.mem_read(addr, 4 * n))))

out = {'slerp': [], 'keys': [], 'basis': []}
rnd = random.Random(1234)
def unit():
    q = [rnd.uniform(-1, 1) for _ in range(4)]
    n = sum(v * v for v in q) ** 0.5
    return [f32(v / n) for v in q]

# ---- 0x12f180: slerp ----
cases = []
qs = [unit() for _ in range(8)]
for i in range(7):
    a, b = qs[i], qs[i + 1]
    for t in (0.0, 0.25, 0.5, 0.75, 1.0):
        cases.append((a, b, t))
cases.append((qs[0], [f32(-v) for v in qs[1]], 0.5))                  # dot < 0 (shortest-arc branch)
cases.append((qs[0], qs[0], 0.37))                                    # dot == 1 (linear branch)
cases.append((qs[2], [f32(qs[2][j] + 1e-6) for j in range(4)], 0.4))  # 1 - dot < 1e-5
for a, b, t in cases:
    for phase in (0.0, 0.5, 1.0):        # the scene's call sites pass 0
        put(BUF, a); put(BUF + 0x10, b)
        put(OUTB, [0, 0, 0, 0])
        args = [bits(v) for v in a] + [bits(v) for v in b] + [OUTB, bits(t), bits(phase)]
        call(0x12f180, args, 11)
        r = get(OUTB, 4)
        out['slerp'].append({'a': a, 'b': b, 't': t, 'phase': phase, 'out': r,
                             'outbits': [bits(v) for v in r]})

# ---- 0x12f90c: key search ----
def mk(keys):
    """keys: list of (time, x, y, z) -> the loader's 0x34-byte records at (i+1)*0x34 plus the sentinels"""
    n = len(keys)
    recs = [[0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0] for _ in range(n + 3)]
    for i, k in enumerate(keys):
        recs[i + 1] = [float(k[0]), float(k[1]), float(k[2]), float(k[3]), 0.0, 0.0, 0.0]
    recs[0] = list(recs[1]); recs[0][0] = 0.0
    recs[n + 1] = list(recs[n]); recs[n + 1][0] = 65534.0
    recs[n + 2] = list(recs[n]); recs[n + 2][0] = 65535.0
    flat = []
    for r in recs:
        flat += [f32(v) for v in r] + [0.0] * 6                # 0x34 bytes = 13 dwords
    E.mu.mem_write(BUF, struct.pack('<%df' % len(flat), *flat))
    return flat

# The factor is returned in st(0); read it by running the function and then an `fstp` thunk.
THUNK = 0x620000
def call_st(func, args, nargs, store_at):
    """call(), then execute `fstp qword [store_at]` on the x87 stack the function left behind."""
    call(func, args, nargs)
    E.mu.mem_write(THUNK, bytes([0xdd, 0x1d]) + struct.pack('<I', store_at) + b'\xcc')   # fstp qword [store_at]; int3
    E.w('ESP', STK)
    E.mu.emu_start(THUNK, THUNK + 6, count=10)
    return None

out['keys'] = []
for keys, queries in [
    ([(0, -10, 0, 5), (10, -6, 0, 6), (20, -2, 0, 7), (30, 2, 0, 8)], [0, 3, 10, 17.5, 25, 30, 35]),
    ([(0, 1, 2, 3), (7, 4, 5, 6)], [0, 1, 6.9, 7, 100]),
    ([(0, 9, 9, 9)], [0, 5, 65534]),
]:
    flat = mk(keys)
    for t in queries:
        for idx in (1, len(keys)):
            E.mu.mem_write(0x1c3c98, struct.pack('<I', 0xdeadbeef))
            call_st(0x12f90c, [bits(t), idx, BUF], 3, OUTB - 8)
            f = struct.unpack('<d', bytes(E.mu.mem_read(OUTB - 8, 8)))[0]
            k = struct.unpack('<I', bytes(E.mu.mem_read(0x1c3c98, 4)))[0]
            out['keys'].append({'times': [f32(k2[0]) for k2 in keys],
                                'xyz': [[f32(k2[1]), f32(k2[2]), f32(k2[3])] for k2 in keys],
                                'n': len(keys), 't': t, 'index': idx, 'factor': f, 'found': k})
E.mu.mem_write(SENT, b'\xf4' + b'\x00' * 3)

# ---- 0x134aa0: quaternion -> basis ----
for i in range(12):
    q = unit() if i < 10 else ([1.0, 0.0, 0.0, 0.0] if i == 10 else [0.7071068, 0.7071068, 0.0, 0.0])
    put(OUTB, [0.0] * 16)
    call(0x134aa0, [bits(q[0]), bits(q[1]), bits(q[2]), bits(q[3]), OUTB], 5)
    r = get(OUTB, 12)
    out['basis'].append({'q': q, 'out': r, 'outbits': [bits(v) for v in r]})

json.dump(out, open(sys.argv[1], 'w'))
print('slerp %d, keys %d, basis %d -> %s' % (len(out['slerp']), len(out['keys']), len(out['basis']), sys.argv[1]))
