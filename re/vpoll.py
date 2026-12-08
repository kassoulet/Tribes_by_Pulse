# When does a vertex record's object-space half get filled?  No write hook (too slow over 20 s of emulation): the watched
# records are polled once per tick and diffed, which gives the timestamp and the old/new values of every change; a second
# pass with the write hook enabled only around that timestamp gives the writer.
# usage: vpoll.py SECONDS OUT.json TARGETS.json [FROM_VT]
import sys, os, json, struct
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import tick as T, emucore as E
from unicorn import *
from unicorn.x86_const import *

secs = float(sys.argv[1]); out = sys.argv[2]; tg = json.load(open(sys.argv[3]))
from_vt = float(sys.argv[4]) if len(sys.argv) > 4 else 1.0
raw = lambda a, n: bytes(E.mu.mem_read(a, n))
WATCH = [int(x, 16) for x in tg]
prev = {}
CH = []
cur = [0.0]; flips = [0]; sent = [0]; state = [0]

def poll():
    for p in WATCH:
        b = raw(p, 0x60)
        o = prev.get(p)
        if o is None:
            prev[p] = b
            continue
        for f in range(0, 0x60, 4):
            if b[f:f + 4] != o[f:f + 4]:
                old = struct.unpack('<I', o[f:f + 4])[0]
                new = struct.unpack('<I', b[f:f + 4])[0]
                CH.append([p, f, old, new, round(cur[0], 3)])
        prev[p] = b

def flip(uc, a, s, u):
    flips[0] += 1
    if cur[0] >= secs - 0.05:
        E.mu.emu_stop()

E.mu.hook_add(UC_HOOK_CODE, flip, begin=0x180880, end=0x180880)

def cb(vt, tk):
    cur[0] = vt
    if vt >= from_vt and state[0]:
        poll()
    elif vt >= from_vt:
        state[0] = 1
        poll()
        print('polling %d records from vt %.3f' % (len(WATCH), vt), flush=True)
    if vt > 1.5 and not sent[0]:
        sent[0] = 1; E.keyq.extend([0x5000] * 10 + [0x1c0d])

try:
    T.go(max(secs, 2.0), log=1.0, cb=cb)
finally:
    json.dump({'vt': cur[0], 'flips': flips[0], 'changes': CH}, open(out, 'w'))
    print('done vt %.2f flips %d: %d field changes' % (cur[0], flips[0], len(CH)), flush=True)
