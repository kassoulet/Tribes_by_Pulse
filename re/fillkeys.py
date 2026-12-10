# The fill's quaternion chaining pass: the key arrays as the fill leaves them, i.e. *after* 0x12f2f0 has written each
# key's two control quaternions at +0x20 and +0x30.
#
# 0x12cac6 (where re/fillref.py dumps) is only the end of the object loop; after it the fill chains the mesh quaternion
# keys (0x12d8d2 / 0x12d92f) and the objects' turn keys (0x12da56 / 0x12dae1), then builds the class table at 0x12db5f.
# Hooking 0x12db5f therefore sees the chained arrays.
#
# Each dump holds, per scene: the counts, and per mesh / object the raw key slots (16 floats each: time, the key's
# quaternion, three spare floats, the two controls) for up to CAP slots.
#
# usage: fillkeys.py SECONDS OUT.json
import sys, os, json, struct
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import tick as T, emucore as E
from unicorn import *
from unicorn.x86_const import *

secs = float(sys.argv[1]); out = sys.argv[2]; CAP = 8
raw = lambda a, n: bytes(E.mu.mem_read(a, n))
u32 = lambda a: struct.unpack('<I', raw(a, 4))[0]
f32s = lambda a, n: list(struct.unpack('<%df' % n, raw(a, 4 * n)))

cur = [0.0]; sent = [0]; done = [False]
dumps = []


def dump():
    nm, no = u32(0x1a1470), u32(0x1a1474)
    meshes = u32(0x1a1444); objs = u32(0x1a1448)
    d = {'vt': cur[0], 'meshes': [], 'objects': []}
    for i in range(nm):
        b = meshes + 0x358 * i
        k2 = u32(b + 0x204); p = u32(b + 0x214)
        n = min(k2 + 3, CAP)
        d['meshes'].append({'k2': k2, 'keys': f32s(p, 16 * n) if 0x10000 < p < 0x38000000 else None})
    for i in range(no):
        b = objs + 0x1c0 * i
        n2 = u32(b + 0xa0); p = u32(b + 0xa8)
        n = min(n2 + 3, CAP)
        d['objects'].append({'n': n2, 'keys': f32s(p, 16 * n) if 0x10000 < p < 0x38000000 else None})
    dumps.append(d)
    print('vt %.2f meshes %d objects %d k2 %r' % (cur[0], nm, no, [m['k2'] for m in d['meshes']][:12]), flush=True)


def on_table(uc, addr, s, u):
    nm, no = u32(0x1a1470), u32(0x1a1474)
    key = (nm, no, u32(0x1a1480))
    if key in seen:
        return
    seen.add(key)
    done[0] = True
    dump()


seen = set()


def cb(vt, tk):
    cur[0] = vt
    if vt > 1.5 and not sent[0]:
        sent[0] = 1; E.keyq.extend([0x5000] * 10 + [0x1c0d])


E.mu.hook_add(UC_HOOK_CODE, on_table, begin=0x12db5f, end=0x12db5f)
T.go(secs, log=20.0, cb=cb)
json.dump({'scenes': dumps}, open(out, 'w'))
print('%d scene dumps -> %s' % (len(dumps), out), flush=True)
