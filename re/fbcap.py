# Lightweight framebuffer capture at chosen virtual times: hooks only the page flip (0x180880), so it runs at the
# speed of clocksref.py instead of fbwr2.py's memory-write logging.  Each target captures the first 320x200 RGB565
# frame flipped at or after that vt.
# usage: fbcap.py SECONDS OUT.json VT[,VT...]
import sys, os, json, struct, zlib
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import tick as T, emucore as E
from unicorn import *
from unicorn.x86_const import *

secs = float(sys.argv[1]); out = sys.argv[2]
targets = sorted(float(x) for x in sys.argv[3].split(','))
cur = [0.0]; flips = [0]; sent = [0]; ti = [0]; frames = []

def cb(vt, tk):
    cur[0] = vt
    if vt > 1.5 and not sent[0]:
        sent[0] = 1; E.keyq.extend([0x5000] * 10 + [0x1c0d])

def flip(uc, a, s, u):
    flips[0] += 1
    if ti[0] >= len(targets):
        return
    if cur[0] < targets[ti[0]]:
        return
    n = E.ireg('ECX')
    if n != 128000:
        return
    src = E.ireg('ESI')
    b = bytes(E.mu.mem_read(src, 128000))
    frames.append({'target': targets[ti[0]], 'vt': cur[0], 'flip': flips[0],
                   'crc': zlib.crc32(b) & 0xffffffff, 'hex': b.hex()})
    print('captured target %.2f at vt %.4f flip %d crc %08x' % (targets[ti[0]], cur[0], flips[0], zlib.crc32(b) & 0xffffffff), flush=True)
    ti[0] += 1
    if ti[0] >= len(targets):
        E.mu.emu_stop()

E.mu.hook_add(UC_HOOK_CODE, flip, begin=0x180880, end=0x180880)
try:
    T.go(secs, log=10.0, cb=cb)
finally:
    json.dump({'vt': cur[0], 'flips': flips[0], 'targets': targets, 'frames': frames}, open(out, 'w'))
    print('done vt %.2f flips %d: %d/%d frames' % (cur[0], flips[0], len(frames), len(targets)), flush=True)
