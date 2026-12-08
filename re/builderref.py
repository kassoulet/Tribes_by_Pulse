# The polygon dispatch 0x131f00..0x132600 and the shared draw-prep 0x131b00, dumped call by call.
#
#   0x131b00 entry   one record per polygon the frame asks for: the triangle struct (eax), the flag word (ebx) and the
#                    rasteriser the caller chose (ecx = one of 0x1414de, 0x142876, 0x142e32, 0x1438da, 0x14437e,
#                    0x145386, 0x145eea, 0x1494e2, 0x149fa6, 0x14b6e6), the context (edx) and that context's
#                    scale/flags ([edx+0x6b], [edx+0xb1], [edx+0xb5]); plus the triangle's three vertex pointers
#                    ([eax+0x30/0x34/0x38]) and their screen fields.
#   0x142876 etc. entry   the same three vertex pointers as the rasteriser really receives them (after 0x131b00 has
#                    temporarily scaled u/v), with the material dword in ecx.
# usage: builderref.py SECONDS OUT.json [FROM_VT]
import sys, os, json, struct
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import tick as T, emucore as E
from unicorn import *
from unicorn.x86_const import *

secs = float(sys.argv[1]); out = sys.argv[2]
from_vt = float(sys.argv[3]) if len(sys.argv) > 3 else 21.85
raw = lambda a, n: bytes(E.mu.mem_read(a, n))
f32 = lambda a: struct.unpack('<f', raw(a, 4))[0]
cur = [0.0]; state = [0]; flips = [0]; sent = [0]
recs = []
RASTERS = (0x1414de, 0x142876, 0x142e32, 0x1438da, 0x14437e, 0x145386, 0x145eea, 0x1494e2, 0x149fa6, 0x14b6e6)
POINTS = {0x131b00: 'prep', 0x142ddc: 'fan', 0x142e2b: 'fanout', **{r: 'raster' for r in RASTERS}}

def ptr(a):
    return 0x10000 < a < 0x38000000

def fields(p):
    """The screen-space fields of one 0x60-byte vertex record, as float32s."""
    return {k: f32(p + off) for k, off in
            (('x', 0x20), ('y', 0x24), ('w', 0x28), ('u', 0x2c), ('v', 0x30), ('iw', 0x44), ('uw', 0x54), ('vw', 0x58))} \
        | {'flags': E.u32(p + 0x3c), 'stamp': E.u32(p + 0x40)}

def snap(a):
    r = {'at': POINTS[a], 'addr': a, 'regs': {x: E.ireg(x) for x in 'EAX ECX EDX EBX ESI EDI'.split()}}
    eax, ecx, edx = E.ireg('EAX'), E.ireg('ECX'), E.ireg('EDX')
    if a == 0x131b00:
        r['tri'], r['raster'], r['ctx'], r['flags'] = eax, ecx, edx, E.ireg('EBX')
        if ptr(eax):
            r['obj'] = {k: E.u32(eax + off) for k, off in (('world', 0), ('flags', 4), ('matf', 8), ('polys', 0xc), ('n', 0x10))}
            vs = {n: E.u32(eax + off) for n, off in (('a', 0x30), ('d', 0x34), ('b', 0x38))}
            r['v'] = {n: fields(p) for n, p in vs.items() if ptr(p)}
            r['vp'] = vs
        if ptr(edx):
            r['ctxflags'] = raw(edx + 0x6b, 1).hex()
            r['scale'] = [f32(edx + 0xb1), f32(edx + 0xb5)]
    elif a == 0x142ddc:
        # the fan split: eax = the list struct, ebx = the triangle index, edx = the scratch 3-pointer block
        r['i'], r['list'] = E.ireg('EBX'), eax
        if ptr(eax):
            n = E.u32(eax + 0x10)
            r['n'] = n
            r['arr'] = [E.u32(eax + 0x30 + 4 * k) for k in range(min(max(n, 0), 64))]
    elif a == 0x142e2b:
        # 0x142ddc's ret: edx still holds the scratch block it filled
        r['out'] = [E.u32(edx + 0x30), E.u32(edx + 0x34), E.u32(edx + 0x38)]
    else:
        # a rasteriser entry: the same three records, as the rasteriser sees them
        r['mat'] = ecx
        r['v'] = {n: fields(E.ireg(reg)) for n, reg in (('a', 'EAX'), ('d', 'EDX'), ('b', 'EBX')) if ptr(E.ireg(reg))}
    recs.append(r)

def hook(uc, addr, s, u):
    if state[0] != 1:
        return
    snap(addr)

def flip(uc, a, s, u):
    flips[0] += 1
    if state[0] == 0 and cur[0] >= from_vt:
        state[0] = 1
    elif state[0] == 1:
        state[0] = 2
        E.mu.emu_stop()

E.mu.hook_add(UC_HOOK_CODE, flip, begin=0x180880, end=0x180880)
for a in POINTS:
    E.mu.hook_add(UC_HOOK_CODE, hook, begin=a, end=a)

def cb(vt, tk):
    cur[0] = vt
    if vt > 1.5 and not sent[0]:
        sent[0] = 1; E.keyq.extend([0x5000] * 10 + [0x1c0d])

try:
    T.go(max(secs, from_vt + 2.0), log=1.0, cb=cb)
finally:
    json.dump({'recs': recs, 'vt': cur[0], 'flips': flips[0]}, open(out, 'w'))
    print('vt %.2f flips %d: %d prep calls, %d rasteriser entries, %d distinct rasterisers' % (
        cur[0], flips[0], sum(1 for r in recs if r['at'] == 'prep'),
        sum(1 for r in recs if r['at'] == 'raster'),
        len({r['addr'] for r in recs if r['at'] == 'raster'})), flush=True)
