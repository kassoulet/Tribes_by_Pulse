# The 0xf4-byte object records the walk 0x132606 iterates: who fills them, with what, in which order.
#
# 0x12b7a0 allocates the array (address at 0x1a1458, count at 0x1a147c) and only re-initialises each record through
# 0x13128c (0x117bdb / 0x1180f0) - that function sets +0x5c = 1, +0x6c = -1.0f and calls 0x1334dc / 0x130fd0 /
# 0x13110c / 0x1339b0.  The record's scene data must therefore be written somewhere else.  This probe watches every
# write into the array from the moment it is allocated until the first walk that has records, logs (vt, pc, offset,
# size, value), and dumps the records as the walk sees them.
#
# usage: keyrec.py SECONDS OUT.json
import sys, os, json, struct
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import tick as T, emucore as E
from unicorn import *
from unicorn.x86_const import *

secs = float(sys.argv[1]); out = sys.argv[2]
raw = lambda a, n: bytes(E.mu.mem_read(a, n))
u32 = lambda a: struct.unpack('<I', raw(a, 4))[0]

cur = [0.0]
arr = [0]; cnt = [0]
writes = []
dumped = [False]; done = [False]; sent = [0]
recs = [None]; walk_vt = [0.0]

def on_setup(uc, addr, s, u):
    c = u32(0x1a147c)
    if c and not arr[0]:
        cnt[0] = c
        arr[0] = u32(0x1a1458)
        uc.hook_add(UC_HOOK_MEM_WRITE, on_write, None, arr[0], arr[0] + cnt[0] * 0xf4 - 1)

def on_write(uc, access, addr, size, value, ud):
    writes.append([round(cur[0], 4), E.ireg('EIP'), addr - arr[0], size, value & 0xffffffff])

def on_walk(uc, addr, s, u):
    if not arr[0] or dumped[0]:
        return
    dumped[0] = True; done[0] = True; walk_vt[0] = cur[0]
    recs[0] = [raw(arr[0] + k * 0xf4, 0xf4).hex() for k in range(cnt[0])]

E.mu.hook_add(UC_HOOK_CODE, on_setup, begin=0x12b900, end=0x12b900)
E.mu.hook_add(UC_HOOK_CODE, on_walk, begin=0x132606, end=0x132606)

def cb(vt, tk):
    cur[0] = vt
    if vt > 1.5 and not sent[0]:
        sent[0] = 1; E.keyq.extend([0x5000] * 10 + [0x1c0d])
    if done[0]:
        raise SystemExit

try:
    T.go(secs, log=1.0, cb=cb)
except SystemExit:
    pass
finally:
    json.dump({'arr': arr[0], 'count': cnt[0], 'walkVt': walk_vt[0], 'records': recs[0],
               'writes': writes, 'vt': cur[0]}, open(out, 'w'))
    print('array %#x count %d, first walk at vt %.2f, %d writes' % (arr[0], cnt[0], walk_vt[0], len(writes)),
          flush=True)
    pcs = {}
    for w in writes:
        pcs.setdefault(w[1], set()).add(w[2])
    for pc in sorted(pcs):
        offs = sorted(pcs[pc])
        print('  pc %#x wrote %d offsets, e.g. %s' % (pc, len(offs), offs[:8]), flush=True)
