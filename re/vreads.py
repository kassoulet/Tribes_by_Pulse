# Does anything read the object-space half of a vertex record at draw time?  Read hooks are installed on the exact field
# addresses of the records the draw stage uses and run for one frame, so every reader shows up with its EIP.
# usage: vreads.py SECONDS OUT.json TARGETS.json [FROM_VT]
import sys, os, json, struct
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import tick as T, emucore as E
from unicorn import *
from unicorn.x86_const import *

secs = float(sys.argv[1]); out = sys.argv[2]; tg = json.load(open(sys.argv[3]))
from_vt = float(sys.argv[4]) if len(sys.argv) > 4 else secs - 0.3
raw = lambda a, n: bytes(E.mu.mem_read(a, n))
WATCH = [int(x, 16) for x in tg]
# object space (+0x00..+0x14), screen y (+0x24), w (+0x28), uv (+0x2c/+0x30), span copies (+0x44/+0x54/+0x58)
FIELDS = [0x00, 0x04, 0x08, 0x0c, 0x10, 0x14, 0x18, 0x1c, 0x20, 0x24, 0x28, 0x2c, 0x30, 0x3c, 0x40, 0x44, 0x54, 0x58]
R = []; H = []; ARMED = [False]
cur = [0.0]; flips = [0]

def onread(uc, access, addr, size, val, u):
    eip = E.ireg('EIP')
    R.append([addr, size, val & 0xffffffff, eip])

def arm():
    if ARMED[0]:
        return
    ARMED[0] = True
    for b in WATCH:
        for f in FIELDS:
            for a in range(b + f, b + f + 4, 2):
                H.append(E.mu.hook_add(UC_HOOK_MEM_READ, onread, begin=a, end=a + 1))
    print('armed %d read hooks at vt %.3f' % (len(H), cur[0]), flush=True)

def disarm():
    if not ARMED[0]:
        return
    ARMED[0] = False
    for h in H:
        E.mu.hook_del(h)
    H.clear()
    print('disarmed at vt %.3f: %d reads' % (cur[0], len(R)), flush=True)

def flip(uc, a, s, u):
    flips[0] += 1
    if cur[0] >= secs - 0.02:
        E.mu.emu_stop()

E.mu.hook_add(UC_HOOK_CODE, flip, begin=0x180880, end=0x180880)

def cb(vt, tk):
    cur[0] = vt
    if vt >= from_vt:
        arm()
    elif ARMED[0]:
        disarm()

try:
    T.go(secs, log=1.0, cb=cb)
finally:
    disarm()
    json.dump({'vt': cur[0], 'flips': flips[0], 'reads': R}, open(out, 'w'))
    print('done vt %.2f flips %d: %d reads' % (cur[0], flips[0], len(R)), flush=True)
