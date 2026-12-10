# The camera 0x1312d4 as a test fixture: every call's four key pairs, its time, and the record after the call.
#
# camtrack.py stops at the intermediate stores to establish what each track *means*; this one dumps what the port
# needs to reproduce a call on its own: the two keys each track's search landed between (7-float keys for the two
# scalar tracks, 13-float for the two vector ones), the time argument, and the record's results - the focals +0x38/
# +0x3c, the roll +0x40, the position +0x98, the forward axis +0x128 and the 16-float view matrix +0xa8.
#
# usage: cameraref.py SECONDS OUT.json [MAX_FRAMES]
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

cur = [0.0]; sent = [0]; frames = []; CUR = [None]


def keys(arr, idx, count, stride):
    """The key pair the search landed between, at the track's own stride (7 or 13 floats per key)."""
    if not (0x10000 < arr < 0x38000000):
        return None
    try:
        return {'stride': stride, 'count': count, 'index': idx,
                'keys': [f32s(arr + 4 * stride * k, stride) for k in (idx, idx + 1)]}
    except Exception:
        return None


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
    if not (0x10000 < ptr < 0x38000000):
        return
    f = {'vt': round(cur[0], 4), 'ptr': ptr, 'time': struct.unpack('<f', raw(esp + 4, 4))[0],
         'before': {'stamp': f32(ptr + 0xa4), 'f38': f32(ptr + 0x38), 'f3c': f32(ptr + 0x3c),
                    'f40': f32(ptr + 0x40)}, 'ev': []}
    CUR[0] = f
    frames.append(f)


def guard(fn):
    def w(uc, a, s, u):
        if CUR[0] is not None:
            fn(uc, a, s, u)
    return w


# The key pair of each track: the index is the one the search left in [0x1c3c98] (the pair the evaluation uses),
# not the record's cached index, which is only written back later (0x131349 / 0x131466 / 0x13152b / 0x1316ab).


def at_320(uc, a, s, u):
    r = CUR[0]['ptr']; esp = E.ireg('ESP')
    arr = u32(r + 0x88)
    ev('A', value=f32(esp + 0x1d0), track=keys(arr, u32(0x1c3c98), u32(r + 0x68), 7))


def at_4f6(uc, a, s, u):
    r = CUR[0]['ptr']
    ev('B', value=f32(r + 0x40), track=keys(u32(r + 0x8c), u32(0x1c3c98), u32(r + 0x6c), 7))


def at_676(uc, a, s, u):
    r = CUR[0]['ptr']; esp = E.ireg('ESP')
    ev('C', slots=[f32(esp + 0x1a0), f32(esp + 0x1a8), f32(esp + 0x1ac)],
       track=keys(u32(r + 0x80), u32(0x1c3c98), u32(r + 0x70), 13))


def at_7f6(uc, a, s, u):
    r = CUR[0]['ptr']; esp = E.ireg('ESP')
    ev('D', slots=[f32(esp + 0x18c), f32(esp + 0x190), f32(esp + 0x194)],
       track=keys(u32(r + 0x84), u32(0x1c3c98), u32(r + 0x70), 13))


def on_exit(uc, a, s, u):
    f = CUR[0]
    if f is None:
        return
    p = f['ptr']
    f['out'] = {'f38': f32(p + 0x38), 'f3c': f32(p + 0x3c), 'f40': f32(p + 0x40),
                'pos': f32s(p + 0x98, 3), 'axis': f32s(p + 0x128, 3), 'mat': f32s(p + 0xa8, 16),
                'stamp': f32(p + 0xa4),
                'index': [u32(p + 0x78), u32(p + 0x7c), u32(p + 0x74), u32(p + 0x70)]}
    CUR[0] = None


def cb(vt, tk):
    cur[0] = vt
    if vt > 1.5 and not sent[0]:
        sent[0] = 1
        E.keyq.extend([0x5000] * 10 + [0x1c0d])


for addr, fn in ((0x1312d4, on_entry), (0x131320, guard(at_320)), (0x1314f6, guard(at_4f6)),
                 (0x131676, guard(at_676)), (0x1317f6, guard(at_7f6)), (0x131ad2, guard(on_exit))):
    E.mu.hook_add(UC_HOOK_CODE, fn, begin=addr, end=addr)

T.go(secs, log=20.0, cb=cb)
json.dump({'frames': frames}, open(out, 'w'))
print('camera calls %d' % len(frames), flush=True)
