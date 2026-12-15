# 0x14c3d0, the per-mesh frame stage of the walk: what it reads and what it leaves behind.
#
# The stage is called once per 0x358 mesh record from 0x13281a, with eax = the mesh record and edx = the camera record
# (0x1a13e8).  It builds the mesh's view matrix, moves the camera into the mesh's frame, retransforms the light chain,
# culls, and finally hands the mesh's 0x3c object records to 0x15a824.
#
# Dumped per call:
#   at entry    mesh name and index (+0x344, +0x354), the two record pointers, the mesh's object base/count (+0x18/+0x1c),
#               its matrix +0x268 and +0x2a8..+0x2e0, its eight +0x50 corners, its +0x28, the camera's +0x98..+0xa0 and
#               +0xa8 matrix, the light chain at 0x1a1460, and the cull's clip block (0x1a13f4, 0x1a13f8, 0x1a1400,
#               0x1a13fc, 0x1a1404, 0x1a12a4)
#   0x1414b4    the eight transformed corners and the box 0x141288 left on its stack; 0x14c4b1 the ANDed mask;
#               0x14c9ea each corner's own 0x14c940 bit mask
#   at exit     the global view matrix 0x1c61b0, the camera-in-mesh 0x1c61f0..0x1c61f8, the retransformed lights, and
#               whether the mesh was culled early (0x14c5b5) or reached 0x15a824
#
# usage: instref.py SECONDS OUT.json [MAX_CALLS] [FROM_VT]
import sys, os, json, struct
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import tick as T, emucore as E
from unicorn import *
from unicorn.x86_const import *

secs = float(sys.argv[1]); out = sys.argv[2]
MAX = int(sys.argv[3]) if len(sys.argv) > 3 else 8
FROM = float(sys.argv[4]) if len(sys.argv) > 4 else 0.0   # only record calls at vt >= FROM (keeps a late window small)

raw = lambda a, n: bytes(E.mu.mem_read(a, n))
u32 = lambda a: struct.unpack('<I', raw(a, 4))[0]
f32 = lambda a: struct.unpack('<f', raw(a, 4))[0]
f32s = lambda a, n: list(struct.unpack('<%df' % n, raw(a, 4 * n)))

cur = [0.0]; sent = [0]; frames = []; CUR = [None]; reached = [False]


def lights():
    """The light chain at 0x1a1460: +0x30 is the next pointer, +0x14/+0x18/+0x1c the position it retransforms."""
    o = u32(0x1a1460); out = []
    for _ in range(64):
        if not (0x10000 < o < 0x38000000):
            break
        out.append({'ptr': o, 'pos': f32s(o + 0x14, 3), 'at20': f32s(o + 0x20, 3),
                    'at4c': f32(o + 0x4c)})
        o = u32(o + 0x30)
    return out


def on_entry(uc, a, s, u):
    if len(frames) >= MAX or cur[0] < FROM:
        return
    mesh = E.ireg('EAX'); cam = E.ireg('EDX')
    if not (0x10000 < mesh < 0x38000000):
        return
    reached[0] = False
    f = {'vt': round(cur[0], 4), 'mesh': mesh, 'cam': cam,
         'name': raw(mesh + 0x344, 16).split(b'\0')[0].decode('latin1'),
         'idx': struct.unpack('<h', raw(mesh + 0x354, 2))[0],
         'flags28': u32(mesh + 0x28), 'objbase': u32(mesh + 0x18), 'objcount': u32(mesh + 0x1c),
         'at50': f32s(mesh + 0x50, 24), 'm268': f32s(mesh + 0x268, 16), 'm2a8': f32s(mesh + 0x2a8, 16),
         'at0': f32(mesh + 0x00), 'campos': f32s(cam + 0x98, 3), 'cammat': f32s(cam + 0xa8, 16),
         'clip': {'focalX': f32(0x1a13f4), 'focalY': f32(0x1a13f8), 'x': f32(0x1a1400), 'y': f32(0x1a13fc),
                  'near': f32(0x1a1404), 'flag': u32(0x1a12a4)},
         'masks': [], 'lights': lights(), 'ev': []}
    CUR[0] = f
    frames.append(f)


def at_corners(uc, a, s, u):
    """0x1414b4: 0x141288 has returned, its buffer sits at esp - the eight transformed corners (0x60 bytes) and, at
    +0x60..+0x78, the box it built from them (the buffer 0x1414a6 reserves is 0x78 bytes, and the box never leaves
    the stack)."""
    if CUR[0] is not None:
        v = f32s(E.ireg('ESP'), 30)
        CUR[0]['corners'] = v[:24]
        CUR[0]['aabb'] = v[24:]


def at_cullmask(uc, a, s, u):
    """0x14c4b1: eax = the AND of the eight 0x14c940 masks."""
    f = CUR[0]
    if f is not None:
        f['cullmask'] = E.ireg('EAX')


def at_screen(uc, a, s, u):
    """0x14c9ea: eax = one corner's 0x14c940 mask (edx held the corner pointer at entry)."""
    if CUR[0] is not None:
        CUR[0]['masks'].append(E.ireg('EAX'))


def at_15a824(uc, a, s, u):
    if CUR[0] is not None and not reached[0]:
        reached[0] = True
        CUR[0]['ev'].append({'at': 'stage', 'eax': E.ireg('EAX'), 'edx': E.ireg('EDX')})


def on_exit(uc, a, s, u):
    f = CUR[0]
    if f is None:
        return
    f['out'] = {'view': f32s(0x1c61b0, 16), 'cam': f32s(0x1c61f0, 3), 'lights': lights(),
                'reached': reached[0], 'counter': u32(0x1a12b4), 'depthBias': f32(0x196c8c)}
    CUR[0] = None


def cb(vt, tk):
    cur[0] = vt
    if vt > 1.5 and not sent[0]:
        sent[0] = 1
        E.keyq.extend([0x5000] * 10 + [0x1c0d])


for addr, fn in ((0x14c3d0, on_entry), (0x1414b4, at_corners), (0x14c4b1, at_cullmask), (0x14c9ea, at_screen),
                 (0x15a824, at_15a824), (0x14c5b5, on_exit)):
    E.mu.hook_add(UC_HOOK_CODE, fn, begin=addr, end=addr)

T.go(secs, log=20.0, cb=cb)
json.dump({'frames': frames}, open(out, 'w'))
print('calls %d' % len(frames), flush=True)
