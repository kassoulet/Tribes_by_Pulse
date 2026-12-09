# The per-class animation 0x130434, dumped stage by stage.
#
# No scene object in the production belongs to a class (732 of 732 object phases have [obj+0xf0] >> 16 == -1), so this
# routine only runs when the class word is forced.  It is the per-class key animation:
#
#   0x130442  if [this+0x264] == time: return
#   0x130460  0x1300f8(this, time)     - key search: [this+0x248] = key, [this+0x25c] = fraction t
#   0x1304ac  0x12f180(...)            - quaternion slerp, call 1 (keys' +0x04.. and +0x44..)
#   0x1304ef  0x12f180(...)            - quaternion slerp, call 2 (keys' +0x30.. and +0x60..)
#   0x130560  0x12f180(...)            - slerp again with the scaled fraction
#   0x13058c  0x134aa0(out, [this+0x2e8]) - the quaternion into the matrix block
#   0x13059a  0x12fa88(this, time)      - a scalar
#   0x1305b8  0x12fbb8(this, bits)      - only when that scalar is non-zero
#   0x1305d2  0x12f90c(this, [this+0x24c], time) - a scale
#   0x130728  0x1334dc                   - ...
#
# The block is 0x358 bytes; the fields this probe reads are +0x210 (a float array), +0x214 (the key array), +0x248 (the
# current key), +0x24c, +0x25c (the fraction), +0x264 (the stamp), +0x268 and +0x2e8 (the 4x4 matrices) and +0x318..+0x324
# (the translation and the last column).  One call is dumped per row, with the caller's whole stack frame copied at each
# call boundary, so the port can be compared stage by stage and not only on the final matrix.
#
# usage: classref.py SECONDS OUT.json [FROM_VT] [CLASS] [MAX]
import sys, os, json, struct
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import tick as T, emucore as E
from unicorn import *

secs = float(sys.argv[1]); out = sys.argv[2]
from_vt = float(sys.argv[3]) if len(sys.argv) > 3 else 17.0
force_class = int(sys.argv[4], 0) if len(sys.argv) > 4 else 1
MAX = int(sys.argv[5]) if len(sys.argv) > 5 else 40

raw = lambda a, n: bytes(E.mu.mem_read(a, n))
u32 = lambda a: struct.unpack('<I', raw(a, 4))[0]
i32 = lambda a: struct.unpack('<i', raw(a, 4))[0]
f32 = lambda a: struct.unpack('<f', raw(a, 4))[0]
f32s = lambda a, n: list(struct.unpack('<%df' % n, raw(a, 4 * n)))

cur = [0.0]; sent = [0]; calls = [0]
rows = []; act = [None]; table = []; bad = [0]

MAT = 16          # +0x2e8: the matrix block's 4x4
FRAME = 0xdc      # the routine's stack frame


def block(this):
    """Everything the routine reads from its own record, plus the key array around the current index."""
    d = {'this': this, 'fields': {hex(o): u32(this + o) for o in
                                  (0x204, 0x210, 0x214, 0x244, 0x248, 0x24c, 0x250, 0x254, 0x258, 0x25c, 0x264)},
         'mat0': f32s(this + 0x2e8, MAT), 'at268': f32s(this + 0x268, MAT),
         'at318': f32s(this + 0x318, 4), 'at2c': f32s(this + 0x2c, 3)}
    keys = u32(this + 0x214)
    i = i32(this + 0x248)
    d['keys'] = []
    if 0x10000 < keys < 0x38000000:
        for k in (i - 1, i, i + 1, i + 2):
            if k < 0:
                d['keys'].append(None)
                continue
            p = keys + 0x40 * k
            d['keys'].append({'k': k, 'f': f32s(p, 16), 'u': [u32(p + 4 * j) for j in range(16)]})
    a = u32(this + 0x210)
    d['arr'] = f32s(a, 24) if 0x10000 < a < 0x38000000 else None
    return d


def probe(fn):
    def run(uc, addr, s, u):
        try:
            fn(addr)
        except Exception as e:
            if bad[0] < 5:
                bad[0] += 1
                print('probe failed at %#x vt %.3f: %r' % (addr, cur[0], e), flush=True)
    return run


def force(addr):
    o = E.ireg('EDX') & 0xffffffff
    E.mu.mem_write(o + 0xf0, struct.pack('<I', ((force_class & 0xffff) << 16) | (u32(o + 0xf0) & 0xffff)))


def entry(addr):
    if cur[0] < from_vt or len(rows) >= MAX:
        act[0] = None
        return
    this = E.ireg('EAX') & 0xffffffff
    esp = E.ireg('ESP') & 0xffffffff
    calls[0] += 1
    d = block(this)
    d.update({'vt': round(cur[0], 4), 'time': f32(esp + 4), 'esp0': esp, 'call': calls[0], 'stages': []})
    rows.append(d)
    act[0] = d


def stage(name):
    def fn(addr):
        d = act[0]
        if d is None:
            return
        this = d['this']
        esp = E.ireg('ESP') & 0xffffffff
        d['stages'].append({'at': name, 'vt': round(cur[0], 4), 'esp': esp,
                            'frame': f32s(esp, FRAME // 4),
                            'fields': {hex(o): u32(this + o) for o in (0x248, 0x24c, 0x25c)},
                            'mat': f32s(this + 0x2e8, MAT), 'at318': f32s(this + 0x318, 4),
                            'at2c': f32s(this + 0x2c, 3)})
    return fn


for a, fn in ((0x131137, force), (0x130434, entry),
              (0x130465, stage('seek')),          # after 0x1300f8
              (0x1304b1, stage('slerp1')),        # after 0x12f180 call 1
              (0x1304f4, stage('slerp2')),        # after call 2
              (0x130565, stage('slerp3')),        # after call 3
              (0x130591, stage('quat2mat')),      # after 0x134aa0
              (0x13059f, stage('scalar')),        # after 0x12fa88
              (0x1305d7, stage('scale')),         # after 0x12f90c
              (0x13072d, stage('translation')),   # after the +0x318 stores
              (0x130820, stage('end'))):          # before the stamp store
    E.mu.hook_add(UC_HOOK_CODE, probe(fn), begin=a, end=a)


def cb(vt, tk):
    cur[0] = vt
    if vt > 1.5 and not sent[0]:
        sent[0] = 1; E.keyq.extend([0x5000] * 10 + [0x1c0d])


T.go(secs, log=10.0, cb=cb)
json.dump({'rows': rows, 'forced': force_class, 'vt': cur[0]}, open(out, 'w'))
print('%d class animations (class %d forced) -> %s' % (len(rows), force_class, out), flush=True)
for d in rows[:4]:
    print('  vt %.3f this %#x t %.4f key %d stages %s' %
          (d['vt'], d['this'], d['time'], i32(d['this'] + 0x248), [st['at'] for st in d['stages']]), flush=True)
