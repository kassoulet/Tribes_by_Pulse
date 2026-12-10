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
CTIME = float(os.environ['CTIME']) if os.environ.get('CTIME') else None   # rewrites the class animation's time argument

raw = lambda a, n: bytes(E.mu.mem_read(a, n))
u32 = lambda a: struct.unpack('<I', raw(a, 4))[0]
i32 = lambda a: struct.unpack('<i', raw(a, 4))[0]
f32 = lambda a: struct.unpack('<f', raw(a, 4))[0]
f32s = lambda a, n: list(struct.unpack('<%df' % n, raw(a, 4 * n)))

cur = [0.0]; sent = [0]; calls = [0]; act_track = [None]
rows = []; act = [None]; table = []; bad = [0]

MAT = 16          # +0x2e8: the matrix block's 4x4
FRAME = 0xdc      # the routine's stack frame


def block(this):
    """Everything the routine reads from its own record, plus the key array around the current index."""
    d = {'this': this, 'flag29': raw(this + 0x29, 1)[0],
         'fields': {hex(o): u32(this + o) for o in
                                  (0x204, 0x210, 0x214, 0x244, 0x248, 0x24c, 0x250, 0x254, 0x258, 0x25c, 0x264,
                                   0x352, 0x354)},
         'mat0': f32s(this + 0x2e8, MAT), 'at268': f32s(this + 0x268, MAT),
         'at318': f32s(this + 0x318, 4), 'at2c': f32s(this + 0x2c, 3),
         'at1e8': f32s(this + 0x1e8, 3), 'at1f4': f32s(this + 0x1f4, 3),
         'at2a8': f32s(this + 0x2a8, MAT), 'at1a8': f32s(this + 0x1a8, MAT), 'clsmat': clsmat(this)}
    keys = u32(this + 0x214)
    i = i32(this + 0x248)
    n = i32(this + 0x204)
    d['keys'] = []
    if 0x10000 < keys < 0x38000000:
        for k in range(0, max(0, min(n + 2, 40))):
            if k < 0:
                d['keys'].append(None)
                continue
            p = keys + 0x40 * k
            d['keys'].append({'k': k, 'f': f32s(p, 28), 'u': [u32(p + 4 * j) for j in range(28)]})
    d['quats'] = [f32s(this + 0x220, 4), f32s(this + 0x230, 4)]
    a = u32(this + 0x210)
    d['arr'] = f32s(a, 52) if 0x10000 < a < 0x38000000 else None      # four 13-float position keys
    return d


def clsmat(this):
    """The class slot's matrix the routine reads and rewrites ([0x1a145c] + class * 0x4d, +5), when there is one."""
    c = i32(this + 0x354) >> 16
    if c == -1:
        return None
    base = u32(0x1a145c)
    if not (0x10000 < base < 0x38000000):
        return None
    return f32s(base + c * 0x4d + 5, MAT)


tracks = []
seekcalls = []


fracs = []


def frac_probe(addr):
    if len(fracs) >= 60:
        return
    esp = E.ireg('ESP') & 0xffffffff
    this = u32(esp + 0x24)
    if not (0x40000000 < this < 0x50000000):
        return
    fracs.append({'vt': round(cur[0], 4), 'this': this, 'time': f32(esp + 0x20),
                  'span': f32(this + 0x250), 't0': i32(this + 0x258), 't1': i32(this + 0x254),
                  'index': E.ireg('EDX') & 0xffffffff, 'frac0': f32(this + 0x25c)})


def seek_entry(addr):
    if len(seekcalls) >= 300:
        return
    esp = E.ireg('ESP') & 0xffffffff
    this = u32(esp + 4)
    seekcalls.append({'vt': round(cur[0], 4), 'ret': u32(esp), 'this': this, 'time': f32(esp + 8),
                      'stack': [u32(esp + 4 * j) for j in range(4)]})


def seek_ret(addr):
    if not seekcalls or 'index' in seekcalls[-1]:
        return
    this = seekcalls[-1]['this']
    seekcalls[-1].update({'index': i32(this + 0x248), 'frac': f32(this + 0x25c),
                          'span': f32(this + 0x250), 't0': i32(this + 0x258), 't1': i32(this + 0x254)})


def track_entry(addr):
    """0x12fa88: eax = the record, [esp+4] the time.  The track is the 9-float array at +0x21c, count +0x20c."""
    if cur[0] < from_vt or len(tracks) >= 200:
        act_track[0] = None
        return
    this = E.ireg('EAX') & 0xffffffff
    esp = E.ireg('ESP') & 0xffffffff
    n = i32(this + 0x20c)
    recs = u32(this + 0x21c)
    d = {'vt': round(cur[0], 4), 'this': this, 'time': f32(esp + 4), 'n': n, 'index': i32(this + 0x240),
         'flag29': u32(this + 0x29), 'flat': f32s(this + 0x21c - 0x21c, 0) if False else None,
         'recs': [f32s(recs + 9 * k, 9) for k in range(max(0, min(n + 1, 40)))] if 0x10000 < recs < 0x38000000 else None}
    tracks.append(d)
    act_track[0] = d


def track_result(addr):
    d = act_track[0]
    if d is None:
        return
    esp = E.ireg('ESP') & 0xffffffff
    d['result'] = f32(esp + 8)
    d['index_after'] = i32(d['this'] + 0x240)
    act_track[0] = None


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
    if CTIME is not None:
        E.mu.mem_write(esp + 4, struct.pack('<f', CTIME))
    d = block(this)
    d.update({'vt': round(cur[0], 4), 'time': f32(esp + 4), 'ctime': CTIME, 'esp0': esp, 'call': calls[0], 'stages': []})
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
                            'fields': {hex(o): u32(this + o) for o in (0x248, 0x24c, 0x25c, 0x250, 0x254, 0x258)},
                            'quats': [f32s(this + 0x220, 4), f32s(this + 0x230, 4)],
                            'mat': f32s(this + 0x2e8, MAT), 'at318': f32s(this + 0x318, 4),
                            'at2c': f32s(this + 0x2c, 3), 'at268': f32s(this + 0x268, MAT),
                            'at1a8': f32s(this + 0x1a8, MAT), 'at2a8': f32s(this + 0x2a8, MAT),
                            'clsmat': clsmat(this)})
    return fn


for a, fn in ((0x131137, force), (0x130434, entry),
              (0x130465, stage('seek')),          # after 0x1300f8
              (0x1304b1, stage('slerp1')),        # after 0x12f180 call 1
              (0x1304f4, stage('slerp2')),        # after call 2
              (0x130565, stage('slerp3')),        # after call 3
              (0x130591, stage('quat2mat')),      # after 0x134aa0
              (0x1307ab, stage('classupd')),      # right after the class slot's own update ([slot+0x49])
              (0x13059f, stage('scalar')),        # after 0x12fa88
              (0x1305d7, stage('scale')),         # after 0x12f90c
              (0x13072d, stage('translation')),   # after the +0x318 stores
              (0x130820, stage('end')),           # before the stamp store
              (0x1300f8, seek_entry), (0x130245, seek_ret), (0x130220, frac_probe),
              (0x12fa88, track_entry), (0x12fb94, track_result), (0x12fba9, track_result)):
    E.mu.hook_add(UC_HOOK_CODE, probe(fn), begin=a, end=a)


def cb(vt, tk):
    cur[0] = vt
    if vt > 1.5 and not sent[0]:
        sent[0] = 1; E.keyq.extend([0x5000] * 10 + [0x1c0d])


T.go(secs, log=10.0, cb=cb)
def clean(v):
    if isinstance(v, float):
        return v if v == v and v not in (float('inf'), float('-inf')) else str(v)
    if isinstance(v, list):
        return [clean(x) for x in v]
    if isinstance(v, dict):
        return {k: clean(x) for k, x in v.items()}
    return v


consts = {'k191058': struct.unpack('<d', raw(0x191058, 8))[0], 'c191060': f32(0x191060),
          'c191064': f32(0x191064), 'c191068': f32(0x191068)}
json.dump(clean({'rows': rows, 'tracks': tracks, 'seekcalls': seekcalls, 'fracs': fracs, 'forced': force_class,
                 'ctime': CTIME, 'vt': cur[0], 'consts': consts}), open(out, 'w'))
print('%d track searches, %d 0x1300f8 calls' % (len(tracks), len(seekcalls)), flush=True)
print('%d class animations (class %d forced) -> %s' % (len(rows), force_class, out), flush=True)
for d in rows[:4]:
    print('  vt %.3f this %#x t %.4f key %d stages %s' %
          (d['vt'], d['this'], d['time'], i32(d['this'] + 0x248), [st['at'] for st in d['stages']]), flush=True)
