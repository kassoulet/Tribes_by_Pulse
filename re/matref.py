# Reference values for the renderer's matrix helpers, obtained by calling the original's own routines under Unicorn on fixed
# inputs (pure maths, no DOS, no demo boot - same harness style as animref.py).
#   0x133258  zero a 3x4 (12 floats)        eax = matrix
#   0x133298  zero a 4x4 (16 floats)        eax = matrix
#   0x1334dc  identity (16 floats)          eax = matrix
#   0x1339b0  copy 16 floats                eax = source, edx = destination
#   0x13354c  embed a 3x3 (+ translation?) into a 4x4   eax = source (12 floats), edx = destination (16)
#   0x133cd8  X rotation (2 args)           eax = destination (12 floats), stack args
#   0x133ee4  Z rotation (2 args)           eax = destination (12 floats), stack args
#   0x133e50  Y rotation (1 arg)            eax = destination (12 floats), stack arg
#   0x133b2c  out = B * A (4x4)             eax = A, edx = B, ebx = out
#   0x1339f4  3x3 product                   eax = A, edx = B, ebx = out
# usage: matref.py OUT.json
import sys, os, json, struct, random
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import emucore as E
from unicorn import *

STK = 0x500000; SENT = 0x4f0000; M = 0x600000        # scratch matrices
E.mu.mem_write(SENT, b'\xf4' + b'\x00' * 3)
E.mu.mem_write(0x1959d8, struct.pack('<I', 0x00200000))      # __chkstk stack limit

def call(func, regs, stack=()):
    """Watcom register call: arguments in eax/edx/ebx/ecx, the rest pushed; sentinel return address on top."""
    for i, a in enumerate(stack):
        E.mu.mem_write(STK + 4 * (i + 1), struct.pack('<I', a & 0xffffffff))
    E.mu.mem_write(STK, struct.pack('<I', SENT))
    for r in ('EAX', 'EBX', 'ECX', 'EDX', 'ESI', 'EDI', 'EBP'):
        E.w(r, 0)
    for r, v in regs.items():
        E.w(r, v)
    E.w('ESP', STK)
    E.mu.emu_start(func, SENT, count=400000)
    return E.ireg('EAX')

def put(addr, floats): E.mu.mem_write(addr, struct.pack('<%df' % len(floats), *floats))
def get(addr, n): return list(struct.unpack('<%df' % n, bytes(E.mu.mem_read(addr, 4 * n))))
def f32(x): return struct.unpack('<f', struct.pack('<f', x))[0]
def bits(x): return struct.unpack('<I', struct.pack('<f', x))[0]
def frombits(b): return struct.unpack('<f', struct.pack('<I', b & 0xffffffff))[0]

rnd = random.Random(20251208)
def rmat(n): return [f32(rnd.uniform(-4, 4)) for _ in range(n)]

out = {k: [] for k in ('zero12', 'zero16', 'identity', 'copy', 'embed', 'rotx', 'rotz', 'roty', 'mul', 'mul3')}

# ---- fills ----
for i in range(2):
    put(M, [1.0] * 12); call(0x133258, {'EAX': M})
    out['zero12'].append({'out': get(M, 12)})
    put(M, [1.0] * 16); call(0x133298, {'EAX': M})
    out['zero16'].append({'out': get(M, 16)})
    put(M, [1.0] * 16); call(0x1334dc, {'EAX': M})
    out['identity'].append({'out': get(M, 16)})
    src = rmat(16); put(M, src); put(M + 0x100, [9.0] * 16)
    call(0x1339b0, {'EAX': M, 'EDX': M + 0x100})
    out['copy'].append({'src': src, 'out': get(M + 0x100, 16)})

# ---- embed: 0x13354c(src12 -> dst16) ----
for i in range(4):
    src = rmat(12); put(M, src); put(M + 0x100, [9.0] * 16)
    call(0x13354c, {'EAX': M, 'EDX': M + 0x100})
    out['embed'].append({'src': src, 'out': get(M + 0x100, 16)})

# ---- rotations: the destination is 12 floats (3x4) ----
for i in range(6):
    a = f32(rnd.uniform(-3, 3)); b = f32(rnd.uniform(-3, 3))
    put(M, [9.0] * 12)
    call(0x133cd8, {'EAX': M}, [bits(a), bits(b)])
    out['rotx'].append({'a': a, 'b': b, 'out': get(M, 12)})
    put(M, [9.0] * 12)
    call(0x133ee4, {'EAX': M}, [bits(a), bits(b)])
    out['rotz'].append({'a': a, 'b': b, 'out': get(M, 12)})
    put(M, [9.0] * 12)
    call(0x133e50, {'EAX': M}, [bits(a)])
    out['roty'].append({'a': a, 'out': get(M, 12)})

# ---- 0x133b2c: out = ? (A, B, out 16 floats), including the aliasing the callers use ----
for i in range(8):
    A = rmat(16); B = rmat(16)
    put(M, A); put(M + 0x100, B); put(M + 0x200, [9.0] * 16)
    call(0x133b2c, {'EAX': M, 'EDX': M + 0x100, 'EBX': M + 0x200})
    out['mul'].append({'A': A, 'B': B, 'out': get(M + 0x200, 16), 'alias': 0})
    # out == A (the composition the mesh stage uses)
    put(M, A); put(M + 0x100, B)
    call(0x133b2c, {'EAX': M, 'EDX': M + 0x100, 'EBX': M})
    out['mul'].append({'A': A, 'B': B, 'out': get(M, 16), 'alias': 1})
    # out == B
    put(M, A); put(M + 0x100, B)
    call(0x133b2c, {'EAX': M, 'EDX': M + 0x100, 'EBX': M + 0x100})
    out['mul'].append({'A': A, 'B': B, 'out': get(M + 0x100, 16), 'alias': 2})

# ---- 0x1339f4: three-row product ----
for i in range(4):
    A = rmat(12); B = rmat(12)
    put(M, A); put(M + 0x100, B); put(M + 0x200, [9.0] * 12)
    call(0x1339f4, {'EAX': M, 'EDX': M + 0x100, 'EBX': M + 0x200})
    out['mul3'].append({'A': A, 'B': B, 'out': get(M + 0x200, 12)})

json.dump(out, open(sys.argv[1], 'w'))
print(' '.join('%s %d' % (k, len(out[k])) for k in out), '->', sys.argv[1])
