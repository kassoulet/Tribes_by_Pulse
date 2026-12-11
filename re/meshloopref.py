# The walk's mesh loop, 0x1327ce..0x13282d: what the original hands 0x14c3d0 per frame and what it stores in the three
# globals the tails read.
#
#   count  [0x1a1470], the meshes at [0x1a1444] (0x358 bytes each)
#   per mesh: the record's +0x1e8 / +0x1ec / +0x1f0 (the three floats the loop negates), and the three globals
#            0x1c5d00 / 0x1c5d04 / 0x1c5d08 as the loop leaves them (0x132804..0x132814) - the store order is +0x1f0 to
#            0x1c5d08, +0x1ec to 0x1c5d04, +0x1e8 to 0x1c5d00
#   the call 0x13281a itself, with eax = the mesh record (the mesh 0x14c3d0 then reads)
#
# Frames are delimited by the loop head 0x1327ce (the first mesh of a frame) and 0x13282f (the instruction after the loop,
# the call to the bucket split 0x14c5b8).  The demo's frames start at 0x132606, so the head is reached with edi = 0.
#
# usage: meshloopref.py SECONDS OUT.json [MAX_FRAMES]
import sys, os, json, struct
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import tick as T, emucore as E
from unicorn import *
from unicorn.x86_const import *

secs = float(sys.argv[1]); out = sys.argv[2]
MAXF = int(sys.argv[3]) if len(sys.argv) > 3 else 4

raw = lambda a, n: bytes(E.mu.mem_read(a, n))
u32 = lambda a: struct.unpack('<I', raw(a, 4))[0]
f32 = lambda a: struct.unpack('<f', raw(a, 4))[0]
bits = lambda a: u32(a)

cur = [0.0]; sent = [0]
frames = []; CUR = [None]

# first mesh of the frame: edi (the byte offset into the mesh array) is still the loop's 0
GLOBALS = (0x1c5d00, 0x1c5d04, 0x1c5d08)


def on_head(uc, a, s, u):
    if len(frames) >= MAXF:
        return
    fs = {'vt': round(cur[0], 4), 'count': u32(0x1a1470), 'meshes': []}
    frames.append(fs)
    CUR[0] = fs


def on_call(uc, a, s, u):
    fs = CUR[0]
    if fs is None:
        return
    m = E.ireg('EAX')
    if not (0x10000 < m < 0x38000000):
        return
    fs['meshes'].append({'mesh': m, 'at1e8': [f32(m + 0x1e8), f32(m + 0x1ec), f32(m + 0x1f0)],
                         'globals': [bits(g) for g in GLOBALS]})


def on_end(uc, a, s, u):
    CUR[0] = None


def cb(vt, tk):
    cur[0] = vt
    if vt > 1.5 and not sent[0]:
        sent[0] = 1
        E.keyq.extend([0x5000] * 10 + [0x1c0d])


for addr, fn in ((0x1327ce, on_head), (0x13281a, on_call), (0x13282f, on_end)):
    E.mu.hook_add(UC_HOOK_CODE, fn, begin=addr, end=addr)

T.go(secs, log=20.0, cb=cb)
json.dump({'frames': frames}, open(out, 'w'))
print('frames %d, meshes %d' % (len(frames), sum(len(f['meshes']) for f in frames)), flush=True)
