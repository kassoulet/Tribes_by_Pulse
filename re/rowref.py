# The span edge walk's row loop 0x14491a..0x1451a5 dumps: per triangle the vertex records, and per emitted
# row the register state the pixel loops start from, plus the walk's workspace and the x87 stack.  The drawing
# buffer is also dumped at the walk's entry and exit, so the pixels one triangle wrote are exactly the diff.
#   0x14437e entry      the three vertex records the walk is handed (eax, edx, ebx) and the material pointer (ecx)
#   0x144e39 emit       the call to the 16-pixel loop 0x145364 (short spans: width >= -16)
#   0x144e91 emit       the call to the block driver 0x1451b7 (spans longer than 16 pixels)
#   0x1450ea emit2 / 0x145142 emitlong2   the same two calls from the second half (below the mid vertex)
#   0x14519d / 0x1451a5 done   the two exits (with/without the empty-span path): buffer after the triangle
# usage: rowref.py SECONDS OUT.json [FROM_VT]
import sys, os, json, struct
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import tick as T, emucore as E
from unicorn import *
from unicorn.x86_const import *

secs = float(sys.argv[1]); out = sys.argv[2]
from_vt = float(sys.argv[3]) if len(sys.argv) > 3 else 19.0
raw = lambda a, n: bytes(E.mu.mem_read(a, n))
cur = [0.0]; state = [0]; flips = [0]; sent = [0]
recs = []
BUF = bytearray()
TAB = bytearray()
POINTS = {0x14437e: 'entry', 0x144e39: 'emit', 0x144e91: 'emitlong', 0x1450ea: 'emit2', 0x145142: 'emitlong2',
          0x14519d: 'done', 0x1451a5: 'done'}
fb = [0]

def ptr(a):
    return 0x10000 < a < 0x38000000

def f80(m, e):
    s = -1 if e & 0x8000 else 1; ex = e & 0x7fff
    return 0.0 if m == 0 else s * m * 2.0 ** (ex - 16383 - 63)

def snap(uc, a):
    top = (E.mu.reg_read(UC_X86_REG_FPSW) >> 11) & 7
    fp = [f80(*E.mu.reg_read(UC_X86_REG_FP0 + ((top + i) & 7))) for i in range(8)]
    r = {'at': POINTS[a], 'top': top, 'fp': fp,
         'regs': {x: E.ireg(x) for x in 'EAX ECX EDX EBX ESP EBP ESI EDI'.split()},
         'ws': raw(0x1962c0, 0x110).hex()}
    if a == 0x14437e:
        r['verts'] = {x: E.ireg(x) for x in ('EAX', 'EDX', 'EBX') if ptr(E.ireg(x))}
        r['mat'] = E.ireg('ECX')
        r['vhex'] = {x: raw(p, 0x60).hex() for x, p in r['verts'].items()}
        # 0x14437f patches the span loops with the material's first dword: the 256x256 texel table
        tab = E.u32(E.ireg('ECX'))
        r['tab'] = tab
        r['tabOff'] = len(TAB)
        TAB.extend(raw(tab, 0x20000))
    if not fb[0]:
        fb[0] = E.u32(0x1c4cf0)
    r['buf'] = len(BUF)
    BUF.extend(raw(fb[0], 128000))
    recs.append(r)

def hook(uc, addr, s, u):
    if state[0] != 1:
        return
    snap(uc, addr)

def flip(uc, a, s, u):
    flips[0] += 1
    if state[0] == 0 and cur[0] >= from_vt:
        state[0] = 1
    elif state[0] == 1:
        state[0] = 2
        E.mu.emu_stop()

E.mu.hook_add(UC_HOOK_CODE, flip, begin=0x180880, end=0x180880)
for a in POINTS:
    E.mu.hook_add(UC_HOOK_CODE, hook, begin=a, end=a)

def cb(vt, tk):
    cur[0] = vt
    if vt > 1.5 and not sent[0]:
        sent[0] = 1; E.keyq.extend([0x5000] * 10 + [0x1c0d])

try:
    T.go(max(secs, from_vt + 2.0), log=1.0, cb=cb)
finally:
    json.dump({'recs': recs, 'vt': cur[0], 'flips': flips[0], 'fb': fb[0], 'bufBytes': len(BUF),
               'tabBytes': len(TAB)}, open(out, 'w'))
    open(out + '.buf', 'wb').write(bytes(BUF))
    open(out + '.tab', 'wb').write(bytes(TAB))
    print('vt %.2f flips %d: %d snapshots, %d triangles, %d rows, fb %08x' % (
        cur[0], flips[0], len(recs), sum(1 for r in recs if r['at'] == 'entry'),
        sum(1 for r in recs if r['at'].startswith('emit')), fb[0]), flush=True)
