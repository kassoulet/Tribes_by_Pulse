# Which code fills the vertex records the triangle drawer reads (the records 0x131b00 gets at [tri+0x30..0x38], 0x60 bytes
# each, screen x/y at +0x2c/+0x30)?  Boot like camref.py, then for one frame record every memory write in the heap region
# that holds them, grouped by writing EIP and by the offset inside the 0x60-byte record.
# usage: vertrace.py SECONDS OUT.json [FROM_VT]
import sys, os, json, struct
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import tick as T, emucore as E
from unicorn import *
from unicorn.x86_const import *

secs = float(sys.argv[1]); out = sys.argv[2]
from_vt = float(sys.argv[3]) if len(sys.argv) > 3 else 18.0
LO, HI = 0x4000000, 0x4200000          # the heap range the vertex records were found in (ftrace.json)
W = {}                                  # (eip, offset in record) -> count
FIRST = []                              # first 40 writes: (eip, addr, value bits)
cur = [0.0]; flips = [0]; state = [0]; sent = [0]

def onwrite(uc, access, addr, size, val, u):
    if state[0] != 1:
        return
    eip = E.ireg('EIP')
    k = (eip, addr & 0x3f, size)
    W[k] = W.get(k, 0) + 1
    if len(FIRST) < 40:
        FIRST.append([eip, addr, size, val & 0xffffffff])

def start_hook():
    E.mu.hook_add(UC_HOOK_MEM_WRITE, onwrite, begin=LO, end=HI)

def flip(uc, a, s, u):
    flips[0] += 1
    if state[0] == 0 and cur[0] >= from_vt:
        state[0] = 1
        start_hook()
        print('collecting from flip %d at vt %.3f' % (flips[0], cur[0]), flush=True)
    elif state[0] == 1:
        state[0] = 2
        E.mu.emu_stop()

E.mu.hook_add(UC_HOOK_CODE, flip, begin=0x180880, end=0x180880)

def cb(vt, tk):
    cur[0] = vt
    if vt > 1.5 and not sent[0]:
        sent[0] = 1; E.keyq.extend([0x5000] * 10 + [0x1c0d])

try:
    T.go(max(secs, from_vt + 2.0), log=1.0, cb=cb)
finally:
    json.dump({'vt': cur[0], 'flips': flips[0], 'writes': [['%x' % e, o, s, n] for (e, o, s), n in W.items()],
               'first': FIRST}, open(out, 'w'))
    print('done vt %.2f flips %d distinct writers/offsets %d' % (cur[0], flips[0], len(W)), flush=True)
    for (e, o, s), n in sorted(W.items(), key=lambda kv: -kv[1])[:25]:
        print('  write %08x off +0x%02x size %d  x%d' % (e, o, s, n), flush=True)
