# The polygon clipper 0x142370, the new-vertex interpolator 0x15a6f0 and the clipped projection 0x14c7fc, dumped
# call by call so the port in web/js/render/clip.js can be diffed bit for bit.
#
#   0x142370 entry      the list record it was handed: [list+0x04] the flag word, [list+0x10] the count, the pointer
#                       array at [list+0x30]; the five view constants 0x1a13f4..0x1a1404; the page clamp bounds
#                       0x1a13dc/0x1a13e0; the bump pointer and the fill of the record pool.
#   0x142453 etc.       one mark per pass that actually ran (its loop head), in order.
#   0x1424d6 etc.       the end of each pass: the block 0x1c61a4 points at, its count and its pointers.
#   0x15a6f0            every interpolation: ebx (cur), edx (next), eax (output slot), eax=[0x1c61a0] (list flags),
#                       the parameter t read off st(0), and both records as they were on entry.
#   0x14285c            the finished list ([list+0x0c] is about to receive it): count, pointers, the records' 96 bytes.
#   the four rasterisers this frame uses (0x142876, 0x1438da, 0x145386, 0x14437e) record the three vertex pointers
#   they were called with, in call order, so a span of re/fbwr2.py's capture can be tied to the list that produced it.
# usage: clipref.py SECONDS OUT.json [FROM_VT]
import sys, os, json, struct
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import tick as T, emucore as E
from unicorn import *
from unicorn.x86_const import *

secs = float(sys.argv[1]); out = sys.argv[2]
from_vt = float(sys.argv[3]) if len(sys.argv) > 3 else 44.45

raw = lambda a, n: bytes(E.mu.mem_read(a, n))
u32 = lambda a: struct.unpack('<I', raw(a, 4))[0]
f32 = lambda a: struct.unpack('<f', raw(a, 4))[0]
rec = lambda p: raw(p, 0x60).hex()

ENTRY, ENDPOINTS, LOOPHEADS, LERP, OUTPT, FLIP = 0x142370, 0x1424d6, 0x142453, 0x15a6f0, 0x14285c, 0x180880
PASS_ENDS = (0x1424d6, 0x1425b8, 0x142698, 0x142778, 0x14283f)     # end of the near, left, right, top, bottom pass
PASS_HEADS = (0x142453, 0x14250c, 0x1425ee, 0x1426ce, 0x1427a8)    # the same five passes' loop heads
RASTERS = (0x142876, 0x1438da, 0x145386, 0x14437e)

cur = [0.0]; state = [0]; flips = [0]; sent = [0]
builds = []            # one entry per 0x142370 call, with its event stream
rasters = []           # one entry per rasteriser entry of the captured frame
CUR = [None]


def st0(uc):
    """The x87's st(0) as a Python float (the 80-bit significand is 64 bits wide, i.e. wider than a double)."""
    b = [q & 0xff for q in uc.reg_read(UC_X86_REG_FP0)]      # unicorn hands back a list of signed ints
    m = int.from_bytes(bytes(b[0:8]), 'little'); se = int.from_bytes(bytes(b[8:10]), 'little')
    e = se & 0x7fff
    if e == 0:
        return 0.0
    if e == 0x7fff:
        return float('nan')
    return (-1.0 if se & 0x8000 else 1.0) * m * 2.0 ** (e - 16383 - 63)


def at_entry(uc, a, s, u):
    if state[0] != 1:
        return
    li = E.ireg('EAX')
    n = struct.unpack('<i', raw(li + 0x10, 4))[0]
    ptrs = [u32(li + 0x30 + 4 * k) for k in range(min(max(n, 0), 16))]
    b = {'list': li, 'flags': u32(li + 0x04), 'n': n, 'ptrs': ptrs,
         'recs': [rec(p) for p in ptrs],
         'consts': [f32(0x1a13f4), f32(0x1a13f8), f32(0x1a13fc), f32(0x1a1400), f32(0x1a1404)],
         'clamp': [f32(0x1a13dc), f32(0x1a13e0)],
         'ctx': u32(0x1c61a0), 'pool': u32(0x1c2bd4), 'fill': raw(0x1c2bd4 - 0x20, 0x20).hex(),
         'ev': []}
    builds.append(b)
    CUR[0] = b


def at_head(uc, a, s, u):
    if state[0] != 1 or CUR[0] is None:
        return
    p = PASS_HEADS.index(a)
    if not any(e['t'] == 'pass' and e['p'] == p for e in CUR[0]['ev']):
        CUR[0]['ev'].append({'t': 'pass', 'p': p})


def at_end(uc, a, s, u):
    if state[0] != 1 or CUR[0] is None:
        return
    p = PASS_ENDS.index(a)
    blk = u32(0x1c61a4)
    n = struct.unpack('<i', raw(blk + 0x10, 4))[0]
    ptrs = [u32(blk + 0x30 + 4 * k) for k in range(min(max(n, 0), 16))]
    CUR[0]['ev'].append({'t': 'end', 'p': p, 'blk': blk, 'n': n, 'ptrs': ptrs,
                         'recs': [rec(q) for q in ptrs]})


def at_lerp(uc, a, s, u):
    if state[0] != 1 or CUR[0] is None:
        return
    eax, ebx, edx, ecx = E.ireg('EAX'), E.ireg('EBX'), E.ireg('EDX'), E.ireg('ECX')
    CUR[0]['ev'].append({'t': 'lerp', 'slot': eax, 'cur': ebx, 'next': edx, 'ecx': ecx,
                         'listflags': u32(0x1c61a0), 'curhex': rec(ebx), 'nexthex': rec(edx)})


def at_out(uc, a, s, u):
    if state[0] != 1 or CUR[0] is None:
        return
    blk = E.ireg('EAX')
    n = struct.unpack('<i', raw(blk + 0x10, 4))[0]
    ptrs = [u32(blk + 0x30 + 4 * k) for k in range(min(max(n, 0), 16))]
    CUR[0]['ev'].append({'t': 'out', 'blk': blk, 'n': n, 'ptrs': ptrs,
                         'recs': [rec(q) for q in ptrs], 'pool': u32(0x1c2bd4)})


def at_raster(uc, a, s, u):
    if state[0] != 1:
        return
    # the index of the list this call is drawing: the last 0x142370 call that ran, or -1 before the first one
    rasters.append({'addr': a, 'vp': [E.ireg('EAX'), E.ireg('EDX'), E.ireg('EBX')],
                    'build': len(builds) - 1,
                    'mat': E.ireg('ECX'), 'hex': [rec(E.ireg(r)) for r in ('EAX', 'EDX', 'EBX')]})


def flip(uc, a, s, u):
    flips[0] += 1
    if state[0] == 0 and cur[0] >= from_vt:
        state[0] = 1
    elif state[0] == 1:
        state[0] = 2
        E.mu.emu_stop()


E.mu.hook_add(UC_HOOK_CODE, flip, begin=FLIP, end=FLIP)
for q in (ENTRY, LERP, OUTPT) + PASS_ENDS + PASS_HEADS + RASTERS:
    E.mu.hook_add(UC_HOOK_CODE, {ENTRY: at_entry, LERP: at_lerp, OUTPT: at_out}.get(q, at_head if q in PASS_HEADS else at_end if q in PASS_ENDS else at_raster),
                  begin=q, end=q)


def cb(vt, tk):
    cur[0] = vt
    if vt > 1.5 and not sent[0]:
        sent[0] = 1; E.keyq.extend([0x5000] * 10 + [0x1c0d])


try:
    T.go(max(secs, from_vt + 2.0), log=1.0, cb=cb)
finally:
    json.dump({'vt': cur[0], 'flips': flips[0], 'builds': builds, 'rasters': rasters}, open(out, 'w'))
    lerps = sum(1 for b in builds for e in b['ev'] if e['t'] == 'lerp')
    outs = sum(1 for b in builds for e in b['ev'] if e['t'] == 'out')  # noqa
    print('vt %.2f flips %d: %d builder calls, %d finished lists, %d interpolations, %d rasteriser entries' % (
        cur[0], flips[0], len(builds), outs, lerps, len(rasters)), flush=True)
