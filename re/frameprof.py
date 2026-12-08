# What actually runs in one frame of scene 1: boot the demo like camref.py, wait for the first flips of the scene,
# then record every executed EIP (bucket 16 bytes) and every call edge (0xE8 rel32 calls, caller -> target) of one
# complete frame (from one flip to the next).
# usage: frameprof.py SECONDS OUT.json [FROM_VT]
import sys, os, json, struct
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import tick as T, emucore as E
from unicorn import *
from unicorn.x86_const import *

secs = float(sys.argv[1]); out = sys.argv[2]
from_vt = float(sys.argv[3]) if len(sys.argv) > 3 else 18.0

# static call map from the disassembly: address of an `e8` call -> its target
CALLS = {}
dis = open(os.path.join(os.path.dirname(os.path.abspath(__file__)), 'rc', 'code.dis'), 'r', errors='replace')
for line in dis:
    if '\te8 ' not in line or 'call   0x' not in line:
        continue
    a = int(line.split(':')[0].strip(), 16)
    t = int(line.split('call   0x')[1].split()[0], 16)
    CALLS[a] = t
dis.close()
print('call sites %d' % len(CALLS), flush=True)

H = {}          # eip bucket -> executions
EDGE = {}       # (caller function guess, target) -> count
PEND = [0]
cur = [0.0, 0]; flips = [0]; state = [0]; sent = [0]

def hk(uc, a, s, u):
    if state[0] == 1:
        b = a >> 4
        H[b] = H.get(b, 0) + 1
        c = CALLS.get(a)
        if c is not None:
            PEND[0] = c
        elif PEND[0]:
            k = (PEND[0], a)
            EDGE[k] = EDGE.get(k, 0) + 1
            PEND[0] = 0

def flip(uc, a, s, u):
    flips[0] += 1
    if state[0] == 0 and cur[0] >= from_vt:
        state[0] = 1
        print('collecting from flip %d at vt %.3f' % (flips[0], cur[0]), flush=True)
    elif state[0] == 1:
        state[0] = 2
        E.mu.emu_stop()

E.mu.hook_add(UC_HOOK_CODE, flip, begin=0x180880, end=0x180880)
E.mu.hook_add(UC_HOOK_CODE, hk)

def cb(vt, tk):
    cur[0] = vt
    if vt > 1.5 and not sent[0]:
        sent[0] = 1; E.keyq.extend([0x5000] * 10 + [0x1c0d])

try:
    T.go(max(secs, from_vt + 2.0), log=1.0, cb=cb)
finally:
    json.dump({'vt': cur[0], 'flips': flips[0], 'H': {'%x' % k: v for k, v in H.items()},
               'E': [['%x' % a, '%x' % b, n] for (a, b), n in EDGE.items()]}, open(out, 'w'))
    print('done vt %.2f flips %d buckets %d edges %d -> %s' % (cur[0], flips[0], len(H), len(EDGE), out), flush=True)
