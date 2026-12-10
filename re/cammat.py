# The camera's matrix tail (0x1318f9..0x131a9a) stage by stage: the axis fractions the two rotations are built from,
# the three 3x3s, and the three 4x4 products, so the port's composition can be compared where it diverges instead of
# only at the end.
#
#   0x1318f9  [esp+0x1a4] (s, the ground length), [esp+0x1b4] [esp+0x1b8] [esp+0x1b0] (the normalized axis)
#   0x13191a  the rotX 3x3 at [esp+0x100]
#   0x13198e  the same 3x3, and the rotZ 3x3 at [esp+0x124]
#   0x13199a  the 3x3 product at [esp+0x148]
#   0x1319b2  its 4x4 embedding at [esp+0x80]
#   0x131a78  the first 4x4 product at esp
#   0x131a86  the second
#   0x131a9a  the record's +0xa8
#
# usage: cammat.py SECONDS OUT.json [MAX_CALLS]
import sys, os, json, struct
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import tick as T, emucore as E
from unicorn import *
from unicorn.x86_const import *

secs = float(sys.argv[1]); out = sys.argv[2]
MAX = int(sys.argv[3]) if len(sys.argv) > 3 else 6

raw = lambda a, n: bytes(E.mu.mem_read(a, n))
f32 = lambda a: struct.unpack('<f', raw(a, 4))[0]
f32s = lambda a, n: list(struct.unpack('<%df' % n, raw(a, 4 * n)))

cur = [0.0]; sent = [0]; frames = []; CUR = [None]


def on_entry(uc, a, s, u):
    if len(frames) >= MAX:
        return
    esp = E.ireg('ESP')
    ptr = E.ireg('EAX')
    if not (0x10000 < ptr < 0x38000000):
        return
    CUR[0] = {'vt': round(cur[0], 4), 'ptr': ptr, 'time': struct.unpack('<f', raw(esp + 4, 4))[0], 'ev': []}
    frames.append(CUR[0])


def guard(fn):
    def w(uc, a, s, u):
        if CUR[0] is not None:
            fn(uc, a, s, u)
    return w


def ev(name, **kw):
    kw['at'] = name
    CUR[0]['ev'].append(kw)


def at_8f9(uc, a, s, u):
    esp = E.ireg('ESP')
    ev('axis', s=f32(esp + 0x1a4), nx=f32(esp + 0x1b4), ny=f32(esp + 0x1b8), nz=f32(esp + 0x1b0),
       u=f32(esp + 0x198), v=f32(esp + 0x19c))


def at_91a(uc, a, s, u):
    esp = E.ireg('ESP')
    ev('rotX', m=f32s(esp + 0x100, 9))


def at_98e(uc, a, s, u):
    esp = E.ireg('ESP')
    ev('rz', rotX=f32s(esp + 0x100, 9), rotZ=f32s(esp + 0x124, 9))


def at_99a(uc, a, s, u):
    esp = E.ireg('ESP')
    ev('mul3', m=f32s(esp + 0x148, 9))


def at_9b2(uc, a, s, u):
    esp = E.ireg('ESP')
    ev('embed', m=f32s(esp + 0x80, 16))


def at_a78(uc, a, s, u):
    esp = E.ireg('ESP')
    r = CUR[0]['ptr']
    ev('prod1', m=f32s(esp, 16), f38=f32(r + 0x38), s=f32(esp + 0x1a4), roll=f32(r + 0x40))


def at_a86(uc, a, s, u):
    esp = E.ireg('ESP')
    ev('prod2', m=f32s(esp, 16))


def at_a9a(uc, a, s, u):
    r = CUR[0]['ptr']
    ev('final', m=f32s(r + 0xa8, 16))


# The C block's four Hermite weights as it stores them ([esp+0x1c0] h0 with key i+1's position, [esp+0x1bc] h1 with
# key i's position, [esp+0x1c4] h2 with key i's out tangent, [esp+0x1c8] h3 with key i+1's in tangent), plus the three
# intermediates the build keeps: t at 0x188, t^2 at 0x178 and 2*t^2 at 0x174.
def weights(uc, a, s, u):
    esp = E.ireg('ESP')
    ev('w', t=f32(esp + 0x188), t2=f32(esp + 0x178), two_t2=f32(esp + 0x174),
       h0=f32(esp + 0x1c0), h1=f32(esp + 0x1bc), h2=f32(esp + 0x1c4), h3=f32(esp + 0x1c8))


def on_exit(uc, a, s, u):
    f = CUR[0]
    if f is None:
        return
    p = f['ptr']
    f['out'] = {'pos': f32s(p + 0x98, 3), 'axis': f32s(p + 0x128, 3), 'mat': f32s(p + 0xa8, 16)}
    CUR[0] = None


def cb(vt, tk):
    cur[0] = vt
    if vt > 1.5 and not sent[0]:
        sent[0] = 1
        E.keyq.extend([0x5000] * 10 + [0x1c0d])


for addr, fn in ((0x1312d4, on_entry), (0x1318f9, guard(at_8f9)), (0x13191a, guard(at_91a)),
                 (0x13162d, guard(weights)),
                 (0x13198e, guard(at_98e)), (0x13199a, guard(at_99a)), (0x1319b2, guard(at_9b2)),
                 (0x131a78, guard(at_a78)), (0x131a86, guard(at_a86)), (0x131a9a, guard(at_a9a)),
                 (0x131ad2, guard(on_exit))):
    E.mu.hook_add(UC_HOOK_CODE, fn, begin=addr, end=addr)

T.go(secs, log=20.0, cb=cb)
json.dump({'frames': frames}, open(out, 'w'))
print('camera calls %d' % len(frames), flush=True)
