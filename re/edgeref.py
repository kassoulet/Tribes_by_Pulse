# The span edge walk 0x14437e.. dumps: per span, the three vertex records and the span library's workspace
# (0x1962c0..0x1963d0) at the points where the routine finishes a stage, so the port can be checked stage by stage
# instead of by reading the x87 stack juggling.
#   0x14437e entry      the three vertex records as the caller left them (+0x20 x, +0x24 y, +0x28 w, +0x2c/+0x30 u,v)
#   0x1443e1 divide     after the per-vertex 1/w, u/w, v/w stores at +0x44/+0x54/+0x58
#   0x144407 y diffs     after the three y differences are stored at 0x1962ec/0x1962f0/0x1962f4
#   0x144502 sorted      after the sort by y (the vertex pointers are in esi/edi/ebp)
#   0x1448fa scan        the edge interpolation constants (the existing "A scan" probe point)
# usage: edgeref.py SECONDS OUT.json [FROM_VT]
import sys, os, json, struct, zlib, base64
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import tick as T, emucore as E
from unicorn import *
from unicorn.x86_const import *

secs = float(sys.argv[1]); out = sys.argv[2]
from_vt = float(sys.argv[3]) if len(sys.argv) > 3 else 19.0
raw = lambda a, n: bytes(E.mu.mem_read(a, n))
cur = [0.0]; state = [0]; flips = [0]; sent = [0]
recs = []
POINTS = {0x14437e: 'entry', 0x1443e1: 'divide', 0x144407: 'ydiff', 0x144502: 'sorted', 0x1448fa: 'scan'}

def ptr(a):
    return 0x10000 < a < 0x38000000

def snap(uc, a):
    verts = {}
    for r in ('EAX', 'EDX', 'EBX', 'ESI', 'EDI', 'EBP'):
        p = E.ireg(r)
        if ptr(p):
            verts[r] = {'p': p, 'hex': raw(p, 0x60).hex()}
    recs.append({'at': POINTS[a], 'sid': len(recs), 'verts': verts,
                 'ws': raw(0x1962c0, 0x110).hex()})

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
    json.dump({'recs': recs, 'vt': cur[0], 'flips': flips[0]}, open(out, 'w'))
    print('vt %.2f flips %d: %d snapshots, %d spans' % (cur[0], flips[0], len(recs), sum(1 for r in recs if r['at'] == 'entry')), flush=True)
