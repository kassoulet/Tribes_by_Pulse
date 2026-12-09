# The model-matrix half of the object phase 0x13110c: the block 0x131154..0x131224 that runs only when the object's
# class word [obj+0xf0] >> 16 is not -1.
#
#   0x131137  eax = [obj+0xf0]; sar eax,0x10; cmp eax,-1; je 0x131227      (the demo's plain model instances are -1)
#   0x13115d  ebx = [0x1a145c] + class*0x4d                                 (the per-class table the walk also uses)
#   0x131168  eax = [ebx+0x45]; push time; call [ebx+0x49]                 (the class's own per-object update)
#   0x13117b  eax = [[0x1a145c] + class*0x4d + 0x45]                       (a matrix block: columns at +0x2e8/0x2f8/
#                                                                            0x308, translation at +0x318/0x31c/0x320)
#   0x131187  x87: p' = M * p, then + T, each component in extended precision, stored float32 to +0x14/+0x18/+0x1c
#
# usage: modelref.py SECONDS OUT.json [FROM_VT] [MAX]
import sys, os, json, struct, collections
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import tick as T, emucore as E
from unicorn import *

secs = float(sys.argv[1]); out = sys.argv[2]
from_vt = float(sys.argv[3]) if len(sys.argv) > 3 else 0.0
MAX = int(sys.argv[4]) if len(sys.argv) > 4 else 40
# optional: force the object's class word [obj+0xf0] >> 16.  A 40 s run over vt 15..40 finds every one of 732 object
# phases with class -1 (0x131157 takes the early exit), so the block is otherwise unreachable in the demo.  The class
# indexes the same table [0x1a145c] with a 0x4d stride that the walk uses for materials; the low 16 bits of +0xf0 are
# left alone.
force_class = int(sys.argv[5], 0) if len(sys.argv) > 5 else -1
table_dump = []

raw = lambda a, n: bytes(E.mu.mem_read(a, n))
u32 = lambda a: struct.unpack('<I', raw(a, 4))[0]
i32 = lambda a: struct.unpack('<i', raw(a, 4))[0]
f32 = lambda a: struct.unpack('<f', raw(a, 4))[0]

cur = [0.0]; sent = [0]
rows = []; hist = collections.Counter(); miss = [0]
pending = [None]

MAT = 14     # 3 columns of 3 floats (stride 0x10) plus 3 translation floats at +0x318, dumped from +0x2e8


def matrix_at(dp):
    """The 14 floats the block reads, in the order the x87 stack uses them: [0x2e8..0x2f0], [0x2f8..0x300],
    [0x308..0x310] and the translation at 0x318..0x320, i.e. 3 * 3 with a 4-float stride plus 3."""
    if not (0x10000 < dp < 0x38000000):
        return None
    v = [f32(dp + 0x2e8 + 4 * i) for i in range(3)] + [f32(dp + 0x2f8 + 4 * i) for i in range(3)] + \
        [f32(dp + 0x308 + 4 * i) for i in range(3)] + [f32(dp + 0x318 + 4 * i) for i in range(3)]
    return v


def force(addr):
    """0x131137: `mov eax,[edx+0xf0]` - write the class word the `sar eax,0x10` then reads."""
    o = E.ireg('EDX') & 0xffffffff
    E.mu.mem_write(o + 0xf0, struct.pack('<I', ((force_class & 0xffff) << 16) | (u32(o + 0xf0) & 0xffff)))


def entry(addr):
    if cur[0] < from_vt:
        return
    o = E.ireg('EAX'); esp = E.ireg('ESP')
    mid = i32(o + 0xf0) >> 16
    hist[mid] += 1
    table = u32(0x1a145c)
    if not table_dump and 0x10000 < table < 0x38000000:
        for i in range(11):
            slot = table + i * 0x4d
            table_dump.append({'i': i, 'w0': u32(slot), 'w4': u32(slot + 4), 'w8': u32(slot + 8),
                               'w10': u32(slot + 0x10), 'p45': u32(slot + 0x45), 'f49': u32(slot + 0x49)})
    if mid in (-1, 0xffff):
        pending[0] = None
        return
    if len(rows) >= MAX:
        pending[0] = None
        return
    slot = table + mid * 0x4d
    dp = u32(slot + 0x45) if 0x10000 < table < 0x38000000 else 0
    d = {'vt': round(cur[0], 4), 'obj': o, 'time': f32(esp + 4), 'mid': mid, 'table': table, 'slot': slot,
         'dp': dp, 'vfunc': u32(slot + 0x49), 'class0': f32(slot), 'stamp': f32(o + 0x6c),
         'pos0': [f32(o + 0x14), f32(o + 0x18), f32(o + 0x1c)],
         'a0': [f32(o + 0xa0), f32(o + 0xa4), f32(o + 0xa8)], 'mat0': matrix_at(dp)}
    rows.append(d)
    pending[0] = d


def after_call(addr):
    """0x131172: right after the class's update function returned, so its effect on the matrix is visible."""
    d = pending[0]
    if d is None:
        return
    d['mat1'] = matrix_at(d['dp'])


def ret(addr):
    d = pending[0]
    if d is None:
        return
    o = d['obj']
    d['pos1'] = [f32(o + 0x14), f32(o + 0x18), f32(o + 0x1c)]
    d['a0_1'] = [f32(o + 0xa0), f32(o + 0xa4), f32(o + 0xa8)]
    d['stamp1'] = f32(o + 0x6c)
    pending[0] = None


def pre_store(addr):
    """0x13121e: the three fstp's are about to write +0x14/+0x18/+0x1c; dump the object as the block sees it."""
    d = pending[0]
    if d is None:
        return
    d['consts'] = [f32(0x196c70), f32(0x196c74), f32(0x196c78), f32(0x196c7c), f32(0x196c80), f32(0x196c84),
                   f32(0x196c8c)]


def probe(fn):
    def run(uc, addr, s, u):
        try:
            fn(addr)
        except Exception as e:
            if miss[0] < 5:
                miss[0] += 1
                print('probe failed at %#x vt %.3f: %r' % (addr, cur[0], e), flush=True)
    return run


for a, fn in ((0x13110c, entry), (0x131172, after_call), (0x131227, ret), (0x13121e, pre_store)):
    E.mu.hook_add(UC_HOOK_CODE, probe(fn), begin=a, end=a)
if force_class >= 0:
    E.mu.hook_add(UC_HOOK_CODE, probe(force), begin=0x131137, end=0x131137)


def cb(vt, tk):
    cur[0] = vt
    if vt > 1.5 and not sent[0]:
        sent[0] = 1; E.keyq.extend([0x5000] * 10 + [0x1c0d])


T.go(secs, log=10.0, cb=cb)
json.dump({'rows': rows, 'hist': [[k, n] for k, n in sorted(hist.items())], 'table': table_dump,
           'forced': force_class, 'vt': cur[0]}, open(out, 'w'))
print('%d object phases, %d with a class other than -1, classes %s -> %s' %
      (sum(hist.values()), len(rows), dict(sorted(hist.items())), out), flush=True)
for d in rows[:8]:
    print('  vt %.3f obj %#x class %d matrix %s pos %s -> %s' %
          (d['vt'], d['obj'], d['mid'], d['mat0'], d['pos0'], d.get('pos1')), flush=True)
