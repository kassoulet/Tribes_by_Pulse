# The drawing dispatch 0x131f80..0x1325b4, dumped call by call.
#
# Each entry takes the list record in eax (a five-plane-clippable polygon list: flag word at +0x04, level at +0x08,
# clip output at +0x0c, vertex count at +0x10, and the u/v and vertex pointer tables further in), sets the flag bits
# the clipper needs, calls the clipper 0x142370, and then hands the list - or each triangle of its clipped output -
# to the shared prep 0x131b00 with a rasteriser, except the 0x132490 entry which calls 0x14ac82 directly.
#
# Hooked: the eleven entry addresses, 0x131b00 (prep: eax = triangle struct, ecx = rasteriser) and 0x14ac82
# (eax/edx/ebx = the three vertex pointers, ecx = the list's context).  For every entry call this dumps the list's
# header, its pointer tables and every vertex record at that moment, plus the calls the entry went on to make.
#
# usage: dispref.py SECONDS OUT.json [FROM_VT]
import sys, os, json, struct
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import tick as T, emucore as E
from unicorn import *
from unicorn.x86_const import *

secs = float(sys.argv[1]); out = sys.argv[2]
from_vt = float(sys.argv[3]) if len(sys.argv) > 3 else 44.45
# optional: force the level+affine entry 0x132038.  The walk reaches it only for a kind-1 material whose context dword
# [ctx] is non-zero (0x132b29), and the production never has one: 0 calls in 252 s.  The dword is only a boolean in that
# switch, so writing 1 there sends the same list to 0x132038; the entry's own inputs are untouched, so the dump is a
# real (if forced) call of the path.
force = len(sys.argv) > 4 and sys.argv[4] not in ('0', 'no')
# optional: force the *material kind* the walk's switch reads (0x132afa `mov dl,[ebx+0x6c]`), which is how the four
# entries the production never reaches can still be checked on real lists.  The switch is
#   0x132afa  dl = [material+0x6c]
#   dl == 1        -> [material] ? 0x132038 : 0x131f80
#   dl == 2        -> [material] ? 0x132408 : 0x132490
#   3 <= dl <= 4   -> [material+0x10] ? 0x1322ac : 0x132118
#   dl == 0x12     -> 0x132518
#   dl == 0x23/0x24-> 0x13236c
# so `0x12`, `0x23`, `0x24`, `2` (with [material] non-zero, which the entries use as a pointer) and `2z` (with
# [material] zeroed, to reach 0x132490) select the four.  This rewrites a byte the switch reads and, for `2z`, one
# dword the same test reads; the lists, vertex records and projection constants are the frame's own.
kind_force = None
if len(sys.argv) > 4 and sys.argv[4] not in ('0', 'no', '1', 'yes', 'force'):
    kind_force = sys.argv[4]

ENTRIES = {0x131f80: 'flat', 0x132038: 'levelaffine', 0x132118: 'perspective',
           0x13220e: 'byteimm', 0x1322ac: 'affine', 0x13236c: 'r1494e2', 0x132408: 'r149fa6',
           0x132490: 'sprite', 0x132518: 'r14b6e6', 0x1325b4: 'depth'}

raw = lambda a, n: bytes(E.mu.mem_read(a, n))
def u8(a): return raw(a, 1)[0]
def u32(a): return E.u32(a)
f32 = lambda a: struct.unpack('<f', raw(a, 4))[0]
def ptr(a): return 0x10000 < a < 0x38000000

def fields(p):
    """The 0x60-byte vertex record's screen fields, as the rasterisers and the clipper see them."""
    return {'vx': f32(p + 0x18), 'vy': f32(p + 0x1c), 'sx': f32(p + 0x20), 'sy': f32(p + 0x24),
            'w': f32(p + 0x28), 'u': f32(p + 0x2c), 'v': f32(p + 0x30), 'iw': f32(p + 0x44),
            'invW': f32(p + 0x5c), 'flags': u32(p + 0x3c), 'stamp': u32(p + 0x40)}

def tri_of(p):
    return {'rec': raw(p, 0x60).hex(), 'f': fields(p)}

cur = [0.0]; state = [0, 0]; flips = [0]; sent = [0]   # state[1] counts the forced switches
calls = []

forced = [0]


def branch(uc, addr, s, u):
    """0x132b29: `cmp DWORD PTR [ebx],0x0` for a kind-1 object - the one test before the 0x132038 call."""
    if not force:
        return
    ctx = E.ireg('EBX') & 0xffffffff
    if E.u32(ctx) == 0:
        E.mu.mem_write(ctx, struct.pack('<I', 1))
        forced[0] += 1


def force_kind(uc, addr, s, u):
    if kind_force is None:
        return
    m = E.ireg('EBX') & 0xffffffff
    k = 2 if kind_force == '2z' else int(kind_force, 0)
    E.mu.mem_write(m + 0x6c, struct.pack('<B', k))
    if kind_force == '2z':
        E.mu.mem_write(m, struct.pack('<I', 0))
    state[1] = state[1] + 1

def on_entry(uc, addr, s, u):
    if state[0] != 1:
        return
    eax, edx = E.ireg('EAX'), E.ireg('EDX')
    r = {'entry': addr, 'kind': ENTRIES[addr], 'ret': u32(E.ireg('ESP')), 'list': eax, 'src': edx,
         'colour': u32(0x196100), 'depth': u32(0x194370), 'calls': [],
         # the frame's projection constants: the clipper 0x142370 reads them from 0x1a13f4.. and the screen clamp
         # 0x1a13dc/0x1a13e0 from the same block
         'view': {'focalX': f32(0x1a13f4), 'focalY': f32(0x1a13f8), 'centreY': f32(0x1a13fc),
                  'centreX': f32(0x1a1400), 'near': f32(0x1a1404),
                  'maxY': f32(0x1a13dc), 'maxX': f32(0x1a13e0)}}
    if ptr(eax):
        n = min(max(u32(eax + 0x10), 0), 64)
        ctxp = u32(eax)
        r['hdr'] = {'world': ctxp, 'flags': u8(eax + 4), 'level': f32(eax + 8), 'out': u32(eax + 0xc),
                    'n': u32(eax + 0x10), 't24': u32(eax + 0x24), 't28': u32(eax + 0x28),
                    't2c': u32(eax + 0x2c), 'n24': u32(eax + 0x20),
                    # the walk 0x132606 tests the *context* record, not the list: [[list]+0x6c] is the object kind
                    # (0x132af8..0x132afa), [[list]] and [[list]+0x10] are the two words its cases test (0x132b29,
                    # 0x132b43, 0x132b56), and [[list]+0x14] is the 16-bit palette the flat entry reads
                    'type': u8(ctxp + 0x6c) if ptr(ctxp) else None,
                    'w0': u32(ctxp) if ptr(ctxp) else 0,
                    'w10': u32(ctxp + 0x10) if ptr(ctxp) else 0}
        r['vp'] = [u32(eax + 0x30 + 4 * k) for k in range(n)]
        r['recs'] = [raw(p, 0x60).hex() if ptr(p) else None for p in r['vp']]
        # the u/v source the entries copy in: dword k of the table at +0x24 is a pointer to a (u, v) pair
        r['uvpairs'] = []
        for k in range(n):
            q = u32(eax + 4 * k + 0x24)
            r['uvpairs'].append([f32(q), f32(q + 4)] if ptr(q) else None)
        # what the four table dwords at +0x24 point at, if anything (the u/v source)
        r['tab'] = []
        for k in range(4):
            t = u32(eax + 0x24 + 4 * k)
            r['tab'].append({'p': t, 'mem': raw(t, 8).hex() if ptr(t) else None})
        r['ctx'] = {'p': ctxp, 'f6b': u8(ctxp + 0x6b) if ptr(ctxp) else 0,
                    'f6d': u8(ctxp + 0x6d) if ptr(ctxp) else 0,
                    't14': u32(ctxp + 0x14) if ptr(ctxp) else 0}
        # the flat entry's colour table: 256 words at [ctx+0x14] (0x131fbb..0x131fcf)
        t14 = r['ctx']['t14']
        r['pal'] = list(struct.unpack('<256H', raw(t14, 512))) if ptr(t14) else None
        r['src_hdr'] = {'flags': u8(edx + 4), 'level': f32(edx + 8), 'out': u32(edx + 0xc),
                        'n': u32(edx + 0x10)} if ptr(edx) else None
    calls.append(r)

def on_prep(uc, addr, s, u):
    if state[0] != 1 or not calls:
        return
    eax, ecx = E.ireg('EAX'), E.ireg('ECX')
    # the colour the *rasteriser* sees: 0x131f80 sets 0x196100 after the entry point is reached, so the value at
    # the entry is the previous polygon's
    c = {'kind': 'prep', 'raster': ecx, 'colour': u32(0x196100)}
    if ptr(eax):
        p = [u32(eax + 0x30), u32(eax + 0x34), u32(eax + 0x38)]
        c['p'] = p
        c['f'] = [fields(x) for x in p if ptr(x)]
    calls[-1]['calls'].append(c)

def on_sprite(uc, addr, s, u):
    if state[0] != 1 or not calls:
        return
    p = [E.ireg(x) for x in ('EAX', 'EDX', 'EBX')]
    c = {'kind': 'sprite', 'raster': 0x14ac82, 'p': p, 'f': [fields(x) for x in p if ptr(x)],
         'colour': u32(0x196100)}
    calls[-1]['calls'].append(c)

def flip(uc, a, s, u):
    flips[0] += 1
    if state[0] == 0 and cur[0] >= from_vt:
        state[0] = 1
    elif state[0] == 1:
        state[0] = 2
        E.mu.emu_stop()

E.mu.hook_add(UC_HOOK_CODE, flip, begin=0x180880, end=0x180880)
for a in ENTRIES:
    E.mu.hook_add(UC_HOOK_CODE, on_entry, begin=a, end=a)
E.mu.hook_add(UC_HOOK_CODE, branch, begin=0x132b29, end=0x132b29)
if kind_force is not None:
    E.mu.hook_add(UC_HOOK_CODE, force_kind, begin=0x132afa, end=0x132afa)
E.mu.hook_add(UC_HOOK_CODE, on_prep, begin=0x131b00, end=0x131b00)
E.mu.hook_add(UC_HOOK_CODE, on_sprite, begin=0x14ac82, end=0x14ac82)

def cb(vt, tk):
    cur[0] = vt
    if vt > 1.5 and not sent[0]:
        sent[0] = 1; E.keyq.extend([0x5000] * 10 + [0x1c0d])

def finite(o):
    """JSON has no NaN/Infinity; a vertex record field can hold either (an uninitialised slot does), and the checker
    reads the file with JSON.parse, so write those as null and let the port leave the field out of the comparison."""
    if isinstance(o, float):
        return o if o == o and abs(o) != float('inf') else None
    if isinstance(o, list):
        return [finite(x) for x in o]
    if isinstance(o, dict):
        return {k: finite(v) for k, v in o.items()}
    return o

try:
    T.go(max(secs, from_vt + 2.0), log=1.0, cb=cb)
finally:
    json.dump(finite({'calls': calls, 'vt': cur[0], 'flips': flips[0]}), open(out, 'w'))
    kinds = {}
    for c in calls:
        kinds[c['kind']] = kinds.get(c['kind'], 0) + 1
    drawn = sum(len(c['calls']) for c in calls)
    if kind_force is not None:
        print('forced material kind %s at %d switches' % (kind_force, state[1]), flush=True)
    print('vt %.2f flips %d: %d entry calls, %d draw calls - %s' % (
        cur[0], flips[0], len(calls), drawn,
        ' '.join('%s %d' % kv for kv in sorted(kinds.items()))), flush=True)
