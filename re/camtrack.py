# The camera 0x1312d4 stage by stage: what each of the five tracks returns and what the routine makes of it.
#
# camwalk.py dumps the record before and after a call; this one stops at the intermediate stores so the roles can be
# read off the values (not off a guess at the offsets):
#
#   0x131320   after the first 0x12f9c8: its value at [esp+0x1d0], the key index it left in [0x1c3c98], the track's
#              count / array / cached index (record +0x68 / +0x88 / +0x78), and the array at both strides it is read
#              with (0x34 = 13 floats per key, and 0x1c = 7 floats per key)
#   0x131416   +0x38 / +0x3c after the two focal stores
#   0x1314f6   +0x40 after the second track's result
#   0x131676   the third track's three floats, [esp+0x1a0], [esp+0x1a8], [esp+0x1ac]
#   0x1317f6   the fourth track's three floats, [esp+0x18c], [esp+0x190], [esp+0x194]
#   entry/exit the record's dwords (0x138/4) and the globals the routine reads: [0x1c3c98] (key index), [0x1a13e8]
#              (camera pointer), [0x1a144c] (scene base), the two focals the walk copies 0x1a13f4 / 0x1a13f8
#
# usage: camtrack.py SECONDS OUT.json [MAX_FRAMES]
import sys, os, json, struct
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import tick as T, emucore as E
from unicorn import *
from unicorn.x86_const import *

secs = float(sys.argv[1]); out = sys.argv[2]
MAX = int(sys.argv[3]) if len(sys.argv) > 3 else 40

raw = lambda a, n: bytes(E.mu.mem_read(a, n))
u32 = lambda a: struct.unpack('<I', raw(a, 4))[0]
f32 = lambda a: struct.unpack('<f', raw(a, 4))[0]
f32s = lambda a, n: list(struct.unpack('<%df' % n, raw(a, 4 * n)))
dwords = lambda p, n: list(struct.unpack('<%dI' % n, raw(p, 4 * n)))

cur = [0.0]; sent = [0]; frames = []; CUR = [None]


def keys(arr, idx, count):
    """The key array as the routine may index it: 13 floats per key and 7 floats per key, slot idx and idx+1."""
    if not (0x10000 < arr < 0x38000000):
        return None
    o = {}
    for stride in (13, 7):
        try:
            o['s%d' % stride] = [f32s(arr + 4 * stride * k, stride) for k in (idx, idx + 1)]
        except Exception:
            o['s%d' % stride] = None
    o['count'] = count
    return o


SKIP=[0]

def ev(name, **kw):
    f = CUR[0]
    if f is None:
        return
    kw['at'] = name
    f['ev'].append(kw)


def on_entry(uc, a, s, u):
    if len(frames) >= MAX:
        return
    esp = E.ireg('ESP')
    ptr = E.ireg('EAX')
    time = struct.unpack('<f', raw(esp + 4, 4))[0]
    if not (0x10000 < ptr < 0x38000000):
        return
    f = {'vt': round(cur[0], 4), 'ptr': ptr, 'time': time,
         'rec': dwords(ptr, 0x138 // 4), 'ev': []}
    CUR[0] = f
    frames.append(f)


def guard(fn):
    def w(uc, a, s, u):
        if CUR[0] is None:
            SKIP[0] += 1
            return
        fn(uc, a, s, u)
    return w


def at_320(uc, a, s, u):
    esp = E.ireg('ESP')
    r = CUR[0]['ptr']
    idx = u32(0x1c3c98); arr = u32(r + 0x88); count = u32(r + 0x68)
    ev('A', value=f32(esp + 0x1d0), index=idx, array=arr, count=count, cached=u32(r + 0x78),
       keys=keys(arr, idx, count))


def at_416(uc, a, s, u):
    r = CUR[0]['ptr']
    ev('focal', f38=f32(r + 0x38), f3c=f32(r + 0x3c), index=u32(0x1c3c98))


def at_4f6(uc, a, s, u):
    r = CUR[0]['ptr']
    idx = u32(0x1c3c98); arr = u32(r + 0x8c)
    ev('B', value=f32(r + 0x40), index=idx, array=arr, count=u32(r + 0x6c), cached=u32(r + 0x7c),
       keys=keys(arr, idx, u32(r + 0x6c)))


def at_676(uc, a, s, u):
    r = CUR[0]['ptr']; esp = E.ireg('ESP')
    idx = u32(0x1c3c98); arr = u32(r + 0x80)
    ev('C', pos=[f32(esp + 0x1a0), f32(esp + 0x1a8), f32(esp + 0x1ac)], index=idx, array=arr,
       count=u32(r + 0x70), cached=u32(r + 0x74))


def at_7f6(uc, a, s, u):
    r = CUR[0]['ptr']; esp = E.ireg('ESP')
    idx = u32(0x1c3c98); arr = u32(r + 0x84)
    ev('D', pos=[f32(esp + 0x18c), f32(esp + 0x190), f32(esp + 0x194)], index=idx, array=arr,
       count=u32(r + 0x70), cached=u32(r + 0x70))


def on_exit(uc, a, s, u):
    f = CUR[0]
    if f is None:
        return
    p = f['ptr']
    f['out'] = {'f38': f32(p + 0x38), 'f3c': f32(p + 0x3c), 'f40': f32(p + 0x40),
                'pos': f32s(p + 0x98, 3), 'axis': f32s(p + 0x128, 3), 'mat': f32s(p + 0xa8, 16)}
    f['glob'] = {'c3c98': u32(0x1c3c98), 'cam': u32(0x1a13e8), 'scene': u32(0x1a144c),
                 'focV': f32(0x1a13f4), 'focH': f32(0x1a13f8)}
    CUR[0] = None


def cb(vt, tk):
    cur[0] = vt
    if vt > 1.5 and not sent[0]:
        sent[0] = 1
        E.keyq.extend([0x5000] * 10 + [0x1c0d])


for addr, fn in ((0x1312d4, on_entry), (0x131320, guard(at_320)), (0x131416, guard(at_416)), (0x1314f6, guard(at_4f6)), (0x131676, guard(at_676)),
                 (0x1317f6, guard(at_7f6)), (0x131ad2, guard(on_exit))):
    E.mu.hook_add(UC_HOOK_CODE, fn, begin=addr, end=addr)

T.go(secs, log=20.0, cb=cb)
json.dump({'frames': frames}, open(out, 'w'))
print('camera calls %d, skipped stage hits %d' % (len(frames), SKIP[0]), flush=True)
