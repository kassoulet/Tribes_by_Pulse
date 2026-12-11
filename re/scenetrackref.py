# The camera's four key tracks as the scene loader leaves them, plus the calls that read them.
#
# 0x1312d4's record is one 0x138-byte scene record ([0x1a13e8] = [0x1a144c] + 0x138 * index), and the four arrays
# its tracks point at are the ones 0x12cafe expands from the EXP file: two 13-float position tracks (+0x80/+0x84, the
# file's 7-float keys with sentinels and the 0x130bd8 tangents) and two 7-float value tracks (+0x88/+0x8c, the file's
# 2-float keys with the 2400/(v*180/pi) conversion, sentinels and the 0x130ec0 tangents).
#
# Dumped per call: the record's index, its time argument, its four cached key indexes, the counts and array pointers,
# and the record before and after the call (the same fields cameraref.py dumps).  Every distinct array a call uses is
# dumped once in full, `count + 3` slots of its own stride.
#
# usage: scenetrackref.py SECONDS OUT.json [MAX_FRAMES]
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
cstr = lambda a, n: raw(a, n).split(b'\0')[0].decode('latin1')

cur = [0.0]; sent = [0]; frames = []; CUR = [None]; arrays = {}

TRACKS = (('C', 0x80, 0x60, 0x74, 13), ('D', 0x84, 0x64, 0x70, 13),
          ('A', 0x88, 0x68, 0x78, 7), ('B', 0x8c, 0x6c, 0x7c, 7))


def dump_array(ptr, count, stride):
    """The array as the loader left it: (count + 3) slots of `stride` floats."""
    key = '%x' % ptr
    if key not in arrays and 0x10000 < ptr < 0x38000000 and 0 <= count < 4096:
        try:
            arrays[key] = {'stride': stride, 'count': count,
                           'slots': [f32s(ptr + 4 * stride * i, stride) for i in range(count + 3)]}
        except Exception:
            arrays[key] = None
    return key


def pair(arr, idx, count, stride):
    if not (0x10000 < arr < 0x38000000):
        return None
    try:
        return {'index': idx, 'count': count,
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
    base = u32(0x1a144c)
    f = {'vt': round(cur[0], 4), 'ptr': ptr, 'index': (ptr - base) // 0x138 if base and ptr >= base else -1,
         'time': struct.unpack('<f', raw(esp + 4, 4))[0],
         'counts': [u32(ptr + o) for o in (0x60, 0x64, 0x68, 0x6c)],
         'cached': [u32(ptr + o) for o in (0x74, 0x70, 0x78, 0x7c)],
         'arrays': [dump_array(u32(ptr + o), u32(ptr + c), st) for _, o, c, _, st in TRACKS],
         'before': {'stamp': f32(ptr + 0xa4), 'f38': f32(ptr + 0x38), 'f3c': f32(ptr + 0x3c),
                    'f40': f32(ptr + 0x40)}, 'ev': []}
    CUR[0] = f
    frames.append(f)


def guard(fn):
    def w(uc, a, s, u):
        if CUR[0] is not None:
            fn(uc, a, s, u)
    return w


def at_320(uc, a, s, u):
    r = CUR[0]['ptr']
    ev('A', track=pair(u32(r + 0x88), u32(0x1c3c98), u32(r + 0x68), 7))


def at_4f6(uc, a, s, u):
    r = CUR[0]['ptr']
    ev('B', track=pair(u32(r + 0x8c), u32(0x1c3c98), u32(r + 0x6c), 7))


def at_676(uc, a, s, u):
    r = CUR[0]['ptr']; esp = E.ireg('ESP')
    ev('C', slots=[f32(esp + 0x1a0), f32(esp + 0x1a8), f32(esp + 0x1ac)],
       track=pair(u32(r + 0x80), u32(0x1c3c98), u32(r + 0x70), 13))


def at_7f6(uc, a, s, u):
    r = CUR[0]['ptr']; esp = E.ireg('ESP')
    ev('D', slots=[f32(esp + 0x18c), f32(esp + 0x190), f32(esp + 0x194)],
       track=pair(u32(r + 0x84), u32(0x1c3c98), u32(r + 0x70), 13))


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
scene = {'name': cstr(0x1a03e0, 16), 'base': u32(0x1a144c), 'records': u32(0x1a1478)}
json.dump({'frames': frames, 'arrays': arrays, 'scene': scene}, open(out, 'w'))
print('camera calls %d, arrays %d, scene %r, %d records' %
      (len(frames), len(arrays), scene['name'], scene['records']), flush=True)
