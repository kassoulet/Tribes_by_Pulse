# 0x14c718, the single-point projection with the clipper's six-bit mask, plus the walk's eleven begin-frame
# resets (0x132690..0x132746).
#
# 0x14c718 is the routine the light loop 0x1328e5 (and the clipper) call on a record: eax = the record, in view space at
# +0x18 / +0x1c / +0x28.  It stores +0x20 / +0x24 (the screen position when the point is in front) and then +0x3c, the
# mask: 0x10 behind, 0x01 right, 0x04 bottom, 0x02 left, 0x08 top - the same six bits 0x14c940 computes for a mesh
# corner, but here from the point's own w and with strict `>` compares (0x14c7a4 `jbe` for the first two, and the
# negated x / y for the last two).
#
# Dumped per call:
#   vx, vy, w      the record's +0x18 / +0x1c / +0x28 as read
#   clip           the five constants the tests use (0x1a13f4, 0x1a13f8, 0x1a1400, 0x1a13fc, 0x1a1404)
#   sx, sy, mask   the record's +0x20 / +0x24 / +0x3c after the call (the +0x20/+0x24 the caller had are also dumped)
#
# Dumped per frame (at 0x13274b, right after the eleven begin-frame calls):
#   stride         the walk's [ctx+0x2c], which each call doubles into its own global
#   globals        the eleven globals the calls store into (0x1962e0, 0x196028, 0x196430, 0x19615c, 0x1964dc,
#                  0x196294, 0x1961e8, 0x1965c4, 0x196678, 0x19672c, 0x196578), in call order
#
# Forcing the behind branch: the walk only calls 0x14c718 on lights and clipped points that are in front, so a natural run
# never reaches w <= the near plane.  With a fifth argument (a comma-separated list of floats) every call has its record's
# +0x28 replaced, in rotation, by one of those values before the routine runs; the routine's own reads and stores are the
# original's, and +0x28 is put back at 0x14c7f1 (its last read is the compare at 0x14c7e5).  Only values <= [0x1a1404]
# are useful: a forced w above the near plane would rewrite +0x20/+0x24 with a screen position the demo did not have.
#
# usage: cull718ref.py SECONDS OUT.json [MAX_CASES] [MAX_FRAMES] [FORCED_W,...]
import sys, os, json, struct
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import tick as T, emucore as E
from unicorn import *
from unicorn.x86_const import *

secs = float(sys.argv[1]); out = sys.argv[2]
MAX = int(sys.argv[3]) if len(sys.argv) > 3 else 400
MAXF = int(sys.argv[4]) if len(sys.argv) > 4 else 4
FORCE = [float(x) for x in sys.argv[5].split(',')] if len(sys.argv) > 5 and sys.argv[5] else []

raw = lambda a, n: bytes(E.mu.mem_read(a, n))
u32 = lambda a: struct.unpack('<I', raw(a, 4))[0]
f32 = lambda a: struct.unpack('<f', raw(a, 4))[0]
f32s = lambda a, n: list(struct.unpack('<%df' % n, raw(a, 4 * n)))

cur = [0.0]; sent = [0]
cases = []; frames = []; CUR = [None]

GLOBALS = [0x1962e0, 0x196028, 0x196430, 0x19615c, 0x1964dc, 0x196294, 0x1961e8, 0x1965c4, 0x196678, 0x19672c,
           0x196578]


def clip():
    return {'focalX': f32(0x1a13f4), 'focalY': f32(0x1a13f8), 'x': f32(0x1a1400), 'y': f32(0x1a13fc),
            'near': f32(0x1a1404)}


def on_entry(uc, a, s, u):
    eax = E.ireg('EAX')
    if not (0x10000 < eax < 0x38000000):
        CUR[0] = None
        return
    if len(cases) >= MAX:
        CUR[0] = None
        return
    CUR[0] = {'rec': eax, 'vx': f32(eax + 0x18), 'vy': f32(eax + 0x1c), 'w': f32(eax + 0x28),
              'pre20': f32(eax + 0x20), 'pre24': f32(eax + 0x24), 'clip': clip()}
    if FORCE:
        fw = FORCE[len(cases) % len(FORCE)]
        CUR[0]['forcedW'] = fw
        E.mu.mem_write(eax + 0x28, struct.pack('<f', fw))
    cases.append(CUR[0])


def on_mask(uc, a, s, u):
    """0x14c7f1 `mov [edx+0x3c],ebx`: before the store, so ebx is the mask and +0x20/+0x24 are already written."""
    c = CUR[0]
    if c is None:
        return
    c['sx'] = f32(c['rec'] + 0x20)
    c['sy'] = f32(c['rec'] + 0x24)
    c['mask'] = E.ireg('EBX')
    c['wroteXY'] = c['sx'] != c['pre20'] or c['sy'] != c['pre24']
    if 'forcedW' in c:
        E.mu.mem_write(c['rec'] + 0x28, struct.pack('<f', c['w']))     # restore: the routine is done with w here
    CUR[0] = None


def on_resets(uc, a, s, u):
    """0x13274b, the constants block: the eleven begin-frame calls have just returned."""
    if len(frames) >= MAXF:
        return
    ctx = E.ireg('ESP')
    ctx = u32(ctx + 0xa0)
    if not (0x10000 < ctx < 0x38000000):
        return
    frames.append({'vt': round(cur[0], 4), 'stride': u32(ctx + 0x2c),
                   'globals': [u32(g) for g in GLOBALS]})


def cb(vt, tk):
    cur[0] = vt
    if vt > 1.5 and not sent[0]:
        sent[0] = 1
        E.keyq.extend([0x5000] * 10 + [0x1c0d])


for addr, fn in ((0x14c718, on_entry), (0x14c7f1, on_mask), (0x13274b, on_resets)):
    E.mu.hook_add(UC_HOOK_CODE, fn, begin=addr, end=addr)

T.go(secs, log=20.0, cb=cb)
json.dump({'cases': cases, 'frames': frames}, open(out, 'w'))
print('cases %d, frames %d' % (len(cases), len(frames)), flush=True)
