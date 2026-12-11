# The per-object instancing 0x130018 / 0x13083c: one 0x1c0-byte object record in and out, plus the arrays it points at.
#
# 0x130018 is the object's init (0x1300e9 calls the method) and 0x13083c its per-frame body; the demo also installs
# 0x13083c as a class method at 0x12dc1e ([record+0x49] of the 0x4d-byte class records at [0x1a145c]).
#
# Dumped per call:
#   rec    the 0x1c0 bytes at entry (eax) and again at 0x130bc6, the epilogue - so the "unchanged" early return is
#          visible too
#   arg    the stack argument the caller pushed ([esp+4] at entry: 0x130018 pushes 0)
#   keys   the keyframe array at [rec+0xa8], [rec+0x9c] records of 0x40 bytes (0x13083c reads +0x00..+0x6c of each)
#   track  the position track at [rec+0xa4], ([rec+0x9c] + 2) records of 0x34 bytes (0x12f90c's shape, see anim.js)
#   cls    the 0x4d-byte class records at [0x1a145c] for [rec+0x1bc] >> 16 and [rec+0x1ba] >> 16 when the index is not -1
#
# usage: objinstref.py SECONDS OUT.json [MAX_CALLS] [MAX_FRAMES]
import sys, os, json, struct
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import tick as T, emucore as E
from unicorn import *
from unicorn.x86_const import *

secs = float(sys.argv[1]); out = sys.argv[2]
MAX = int(sys.argv[3]) if len(sys.argv) > 3 else 120
MAXF = int(sys.argv[4]) if len(sys.argv) > 4 else 6

raw = lambda a, n: bytes(E.mu.mem_read(a, n))
u32 = lambda a: struct.unpack('<I', raw(a, 4))[0]
ok = lambda p: 0x10000 < p < 0x38000000

cur = [0.0]; sent = [0]
cases = []; frames = []; CUR = [None]; FRAME = [None]


def on_init(uc, a, s, u):
    if len(cases) >= MAX:
        return
    rec = E.ireg('EAX')
    if not ok(rec):
        return
    c = {'vt': round(cur[0], 4), 'via': '0x130018', 'rec': rec, 'arg': 0,
         'in': raw(rec, 0x1c0).hex()}
    cases.append(c)


def on_entry(uc, a, s, u):
    if len(cases) >= MAX:
        CUR[0] = None
        return
    rec = E.ireg('EAX')
    if not ok(rec):
        CUR[0] = None
        return
    esp = E.ireg('ESP')
    c = {'vt': round(cur[0], 4), 'via': '0x13083c', 'rec': rec,
         'arg': struct.unpack('<i', raw(esp + 4, 4))[0], 'in': raw(rec, 0x1c0).hex()}
    n = u32(rec + 0x9c)
    kb = u32(rec + 0xa8)
    c['keyCount'] = n
    if ok(kb) and 0 < n <= 64:
        c['keys'] = raw(kb, n * 0x40).hex()
    tb = u32(rec + 0xa4)
    if ok(tb) and 0 < n <= 64:
        c['track'] = raw(tb, (n + 2) * 0x34).hex()
    cls = {}
    for off in (0x1bc, 0x1ba):
        idx = struct.unpack('<i', raw(rec + off, 4))[0] >> 16
        if idx != -1 and 0 <= idx < 4096:
            p = 0x1a145c + idx * 0x4d
            if ok(u32(p)):
                cls[hex(off)] = {'ptr': u32(p), 'bytes': raw(p, 0x4d).hex()}
    if cls:
        c['cls'] = cls
    cases.append(c)
    CUR[0] = c


def on_exit(uc, a, s, u):
    c = CUR[0]
    if c is None:
        return
    c['out'] = raw(c['rec'], 0x1c0).hex()
    CUR[0] = None


def cb(vt, tk):
    cur[0] = vt
    if vt > 1.5 and not sent[0]:
        sent[0] = 1
        E.keyq.extend([0x5000] * 10 + [0x1c0d])


for addr, fn in ((0x130018, on_init), (0x13083c, on_entry), (0x130bc6, on_exit)):
    E.mu.hook_add(UC_HOOK_CODE, fn, begin=addr, end=addr)

T.go(secs, log=20.0, cb=cb)
json.dump({'cases': cases}, open(out, 'w'))
print('cases %d (%d with output), key arrays %d' %
      (len(cases), sum(1 for c in cases if 'out' in c), sum(1 for c in cases if 'keys' in c)), flush=True)
