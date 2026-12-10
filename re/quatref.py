# Reference values for the fill's quaternion chaining pass (0x12f2f0 and the helpers it calls), obtained by calling the
# original's own routines under Unicorn on fixed inputs (no demo boot: these are pure maths).
#   0x12ecfc  length of a 4-float vector                (4 floats, ret 0x10) -> st(0)
#   0x134894  quaternion helper                          (out, 8 floats, ret 0x24)
#   0x12f074  relative rotation (log map?)               (out, 8 floats, ret 0x24)
#   0x12f2f0  the chaining pass for one key              (eax = prev slot, edx = key slot, ebx = next slot)
# usage: quatref.py OUT.json
import sys, os, json, struct, math
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import emucore as E
from unicorn import *
from unicorn.x86_const import *

STK = 0x500000; SENT = 0x4f0000; BUF = 0x600000; OUTB = 0x610000
E.mu.mem_write(SENT, b'\xf4' + b'\x00' * 3)

def call(func, args):
    for i, a in enumerate(args):
        E.mu.mem_write(STK + 4 * (i + 1), struct.pack('<I', a & 0xffffffff))
    E.mu.mem_write(STK, struct.pack('<I', SENT))
    for r in ('EAX', 'EBX', 'ECX', 'EDX', 'ESI', 'EDI', 'EBP'):
        E.w(r, 0)
    E.w('ESP', STK)
    E.mu.emu_start(func, SENT, count=400000)

def callreg(func, eax=0, ebx=0, edx=0):
    for r in ('ECX', 'ESI', 'EDI', 'EBP'):
        E.w(r, 0)
    E.w('EAX', eax); E.w('EBX', ebx); E.w('EDX', edx)
    E.w('ESP', STK)
    E.mu.mem_write(STK, struct.pack('<I', SENT))
    E.mu.emu_start(func, SENT, count=400000)

def f32(x): return struct.unpack('<f', struct.pack('<f', x))[0]
def bits(x): return struct.unpack('<I', struct.pack('<f', x))[0]
def put(addr, floats): E.mu.mem_write(addr, struct.pack('<%df' % len(floats), *[f32(v) for v in floats]))
def get(addr, n): return list(struct.unpack('<%df' % n, bytes(E.mu.mem_read(addr, 4 * n))))

def qmul(a, b):
    """Hamilton product, same order it will be checked in."""
    w1, x1, y1, z1 = a; w2, x2, y2, z2 = b
    return [w1*w2 - x1*x2 - y1*y2 - z1*z2,
            w1*x2 + x1*w2 + y1*z2 - z1*y2,
            w1*y2 - x1*z2 + y1*w2 + z1*x2,
            w1*z2 + x1*y2 - y1*x2 + z1*w2]

def axis(ax, deg):
    t = math.radians(deg) / 2
    v = [0.0, 0.0, 0.0]
    v['xyz'.index(ax)] = math.sin(t)
    return [f32(math.cos(t))] + [f32(x) for x in v]

out = {'len': [], 'mul': [], 'log': [], 'chain': []}
I = [1.0, 0.0, 0.0, 0.0]
qx60 = axis('x', 60); qy30 = axis('y', 30); qz90 = axis('z', 90)

# ---- 0x12ecfc: length (read off the x87 stack with an fstp qword thunk) ----
THUNK = 0x620000
def fstp_q(store_at):
    E.mu.mem_write(THUNK, bytes([0xdd, 0x1d]) + struct.pack('<I', store_at) + b'\xcc')
    E.w('ESP', STK)
    E.mu.emu_start(THUNK, THUNK + 6, count=10)
    return struct.unpack('<d', bytes(E.mu.mem_read(store_at, 8)))[0]

for v in ([1.0, 0, 0, 0], qx60, [2.0, 0, 0, 0], [3.0, 4.0, 0.0, 0.0], [0, 0, 0, 0]):
    put(BUF, v)
    call(0x12ecfc, [bits(v[0]), bits(v[1]), bits(v[2]), bits(v[3])])
    out['len'].append({'in': v, 'len': fstp_q(OUTB - 8)})

# ---- 0x134894: helper ----
for a, b in ((I, qx60), (qx60, I), (qx60, qy30), (qy30, qx60), (qz90, qy30)):
    put(BUF, a); put(BUF + 0x10, b); put(OUTB, [0] * 4)
    args = [bits(v) for v in a] + [bits(v) for v in b]
    call(0x134894, args + [OUTB])                 # the out pointer is the last argument (pushed first)
    out['mul'].append({'a': a, 'b': b, 'out': get(OUTB, 4),
                       'a*b': qmul(a, b), 'b*a': qmul(b, a)})

# ---- 0x12f074: relative rotation ----
import random
rnd = random.Random(97)
def unit():
    q = [rnd.uniform(-1, 1) for _ in range(4)]
    n = sum(v * v for v in q) ** 0.5
    return [f32(v / n) for v in q]

logpairs = [(I, qx60), (qx60, I), (qx60, qy30), (I, qz90)]
for _ in range(60):
    logpairs.append((unit(), unit()))
for a, b in logpairs:
    put(OUTB, [0] * 4)
    args = [bits(v) for v in a] + [bits(v) for v in b]
    call(0x12f074, args + [OUTB])
    out['log'].append({'a': a, 'b': b, 'out': get(OUTB, 4)})

# ---- 0x12f2f0: the chaining pass ----
def slot(addr, t, q, extra=(0.0, 0.0, 0.0)):
    put(addr, [t] + list(q) + list(extra) + [0.0] * 8)

def chain(name, a, b, c, times, extra=(0.0, 0.0, 0.0), nullA=False, nullC=False):
    A = BUF; B = BUF + 0x40; C = BUF + 0x80
    for p in (A, B, C):
        E.mu.mem_write(p, b'\x00' * 0x80)
    slot(A, times[0], a, extra); slot(B, times[1], b, extra); slot(C, times[2], c, extra)
    callreg(0x12f2f0, eax=0 if nullA else A, edx=B, ebx=0 if nullC else C)
    out['chain'].append({'name': name, 'a': a, 'b': b, 'c': c, 'times': times, 'extra': list(extra),
                         'nullA': nullA, 'nullC': nullC,
                         'out20': get(B + 0x20, 4), 'out30': get(B + 0x30, 4),
                         'a_after': get(A + 4, 4), 'c_after': get(C + 4, 4)})

chain('uniform', qx60, qx60, qx60, (0.0, 1.0, 2.0))
chain('bend', qz90, qx60, qy30, (0.0, 1.0, 2.0))
chain('bend_tight', qz90, qx60, qy30, (0.0, 1.0, 1.5))
chain('identity_qs', I, I, I, (0.0, 1.0, 2.0))
chain('one_key_only', qx60, qy30, qz90, (0.0, 1.0, 2.0), nullA=True)
chain('last_key_only', qx60, qy30, qz90, (0.0, 1.0, 2.0), nullC=True)
chain('extra_l', qz90, qx60, qy30, (0.0, 1.0, 2.0), extra=(0.5, 0.0, 0.0))
chain('extra_m', qz90, qx60, qy30, (0.0, 1.0, 2.0), extra=(0.0, 0.5, 0.0))
chain('extra_h', qz90, qx60, qy30, (0.0, 1.0, 2.0), extra=(0.0, 0.0, 0.5))
chain('short_times', qz90, qx60, qy30, (0.0, 0.25, 0.5))

json.dump(out, open(sys.argv[1], 'w'), indent=1)
print('len %d, mul %d, log %d, chain %d -> %s' % (len(out['len']), len(out['mul']), len(out['log']), len(out['chain']), sys.argv[1]))
for k in ('mul', 'log'):
    for c in out[k]:
        print(k, 'a', [round(v, 6) for v in c['a']], 'b', [round(v, 6) for v in c['b']], '->', [round(v, 6) for v in c['out']])
for c in out['chain']:
    print('chain', c['name'], 'out20', [round(v, 6) for v in c['out20']], 'out30', [round(v, 6) for v in c['out30']])
for c in out['len']:
    print('len', c['in'], '->', c['len'])
