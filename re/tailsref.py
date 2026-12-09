# Oracle for the per-kind tails of 0x15a824 - what the object/shade routine does to an object after the three vertices
# are transformed and the depth accumulator is up:
#
#   [ctx+0x6c] & 0xf == 4   0x15aad4  per record: its normal (+0xc..+0x14) through the view matrix's rotation, times
#                                    [0x196c78], plus [0x196c7c], stored at +0x2c and +0x30; stamp +0x48
#   [ctx+0x6c] & 0xf == 1   0x15ab54  the object's light sum: [ctx+0xa1] plus, for each light of the chain at
#                                    [0x1a1460], |L| and the dot with the object's normal (+0x14..+0x1c); the result at
#                                    [esi+0x8]
#   [ctx+0x6c] & 0xf == 2   0x15abca  per record: a point-light attenuation from (light - vertex) and the record's
#                                    normal, at +0x44 (clamped by [ctx+0xa5]); stamp +0x48
#   anything else            straight to 0x15ace9 (the depth)
#
# The dump is per object: the four record pointers at +0x2c..+0x38 and, for each, its world xyz, normal, +0x2c / +0x30 /
# +0x44 / +0x48 before and after; the object's +8 and +0x14..+0x1c; the context record's fields the tails read
# (+0x99, +0x9d, +0xa1, +0xa5); the light chain; the constants; and the view matrix.  An object whose three vertices fail
# the frustum test leaves at 0x15ad2c - dumped with culled = 1 and no outputs.
#
# usage: tailsref.py SECONDS OUT.json [FROM_VT] [MAXOBJ]
import sys, os, json, struct
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import tick as T, emucore as E
from unicorn import *

secs = float(sys.argv[1]); out = sys.argv[2]
from_vt = float(sys.argv[3]) if len(sys.argv) > 3 else 18.0
want = int(sys.argv[4]) if len(sys.argv) > 4 else 400
# optional: force the material kind nibble [ctx+0x6c] & 0xf.  The production only ever uses 1 and 3 (a 252 s sweep:
# 3.19M kind-1 and 3.71M kind-3 objects, no other value), so a kind-4 (0x15aad4) or kind-2 (0x15abca) tail can only be
# checked by forcing the byte; the objects, records, normals and lights are the scene's own.
force_kind = int(sys.argv[5]) if len(sys.argv) > 5 else -1
raw = lambda a, n: bytes(E.mu.mem_read(a, n))
u32 = lambda a: struct.unpack('<I', raw(a, 4))[0]
f32 = lambda a: struct.unpack('<f', raw(a, 4))[0]

cur = [0.0]; sent = [0]; bad = [0]
rows = []
act = [None]
started = [False]

CONST = (0x196c74, 0x196c78, 0x196c7c, 0x196c80, 0x196c84, 0x196c8c, 0x196c9c, 0x1a149c, 0x1a13ec, 0x191100)
tables = []
calls = [0]
inserts = [0]    # every 0x15ad12, whether or not the object's row was dumped

class Done(Exception):
    pass


def probe(fn):
    def run(uc, addr, s, u):
        try:
            fn(addr)
        except Done:
            raise
        except Exception as e:
            if bad[0] < 6:
                bad[0] += 1
                print('probe failed at pc %#x vt %.3f: %r' % (addr, cur[0], e), flush=True)
    return run


def rec_dump(r):
    return {'rec': r, 'xyz': [f32(r), f32(r + 4), f32(r + 8)],
            'nrm': [f32(r + 0xc), f32(r + 0x10), f32(r + 0x14)],
            'at2c': f32(r + 0x2c), 'at30': f32(r + 0x30), 'at44': f32(r + 0x44),
            'at48': u32(r + 0x48), 'flags': u32(r + 0x3c), 'stamp': u32(r + 0x40)}


def enter(addr):
    """0x15a824: one call = one object pass, so the objects and the table it leaves can be matched."""
    calls[0] += 1
    inserts[0] = 0


def obj(addr):
    """0x15a82d: the start of one 0x3c-byte object.  esi = the object, [esi] = its context (material) record."""
    if cur[0] < from_vt or len(rows) >= want:
        act[0] = None
        return
    esi = E.ireg('ESI') & 0xffffffff
    ctx = u32(esi)
    if not (0x10000 < ctx < 0x38000000):
        act[0] = None
        return
    kind_byte = raw(ctx + 0x6c, 1)[0]
    if force_kind >= 0:
        E.mu.mem_write(ctx + 0x6c, bytes([(kind_byte & 0xf0) | (force_kind & 0xf)]))
        kind_byte = force_kind
    k = kind_byte & 0xf
    recs = []
    for off in (0x2c, 0x30, 0x34, 0x38):
        r = u32(esi + off)
        recs.append({'off': off, 'ptr': r, **rec_dump(r)})
    lights = []
    try:
        p = u32(0x1a1460)
        for _ in range(8):
            if not p:
                break
            lights.append([f32(p + 0x20), f32(p + 0x24), f32(p + 0x28), u32(p + 0x30)])
            p = u32(p + 0x30)
    except Exception:
        pass
    d = {'vt': round(cur[0], 4), 'obj': esi, 'ctx': ctx, 'kind': k, 'forced': force_kind >= 0,
         # the frame id the tails stamp +0x48 with.  [esi+0x20] is set from it at 0x15a891, i.e. after the loop head this
         # hook sits on, so it still holds the previous frame's value at dump time.
         'frame': u32(0x1a13ec), 'at0': u32(ctx), 'at10': u32(ctx + 0x10),
         # +0x6b bit 0: when it is clear the object takes the plane test 0x15a83a instead of the vertex loop, and a
         # visible one leaves at 0x15ad19 before any tail or depth runs
         'b6b': raw(ctx + 0x6b, 1)[0], 'cam': [f32(0x1c61f0), f32(0x1c61f4), f32(0x1c61f8)],
         'c99': f32(ctx + 0x99), 'c9d': f32(ctx + 0x9d), 'ca1': f32(ctx + 0xa1), 'ca5': f32(ctx + 0xa5),
         'normal': [f32(esi + 0x14), f32(esi + 0x18), f32(esi + 0x1c)], 'at8': f32(esi + 8),
         'stamp20': u32(esi + 0x20), 'recs': recs, 'lights': lights,
         'consts': {'%x' % a: u32(a) for a in CONST}, 'mat': raw(0x1c61b0, 0x40).hex(),
         # the projection constants the vertex pass reads (0x1a13f4..0x1a1404): per-view, not per-object
         'view': {'focalX': f32(0x1a13f4), 'focalY': f32(0x1a13f8), 'centreY': f32(0x1a13fc),
                  'centreX': f32(0x1a1400), 'near': f32(0x1a1404)},
         'key': None, 'culled': 0, 'out': None, 'call': calls[0]}
    rows.append(d)
    act[0] = d
    started[0] = True


def key(addr):
    """0x15ad12: eax holds the key `mov edx,esi` is about to hand 0x12e07c - only reached when the object inserts."""
    inserts[0] += 1
    d = act[0]
    if d is not None:
        d['key'] = E.ireg('EAX') & 0xffffffff


def table(addr):
    """0x15ad2b / 0x15ad40: 0x15a824 is about to return, so 0x1c2c30 holds the frame's finished table.  Dumped once:
    the heads, the arena's base and next pointers, and every 16-byte node in insertion order."""
    if len(tables) >= 60 or cur[0] < from_vt:
        return
    base, nxt = u32(0x1c3c34), u32(0x1c3c30)
    nodes = []
    p = base
    while p + 16 <= nxt and len(nodes) < 20000:
        nodes.append([u32(p), u32(p + 4), u32(p + 8), u32(p + 0xc)])
        p += 16
    # the walk clears the table once per frame, not once per call, so only a call that found it empty can be checked on
    # its own: then the arena holds exactly this call's nodes and the heads start at zero
    if len(nodes) != inserts[0]:
        return
    tables.append({'base': base, 'next': nxt, 'heads': [u32(0x1c2c30 + 4 * i) for i in range(0x400)],
                   'nodes': nodes, 'vt': round(cur[0], 4), 'call': calls[0]})


def done(addr):
    """0x15ad19: the insert returned; the tails and the depth are finished for this object."""
    d = act[0]
    if d is None:
        return
    d['out'] = {'recs': [{'off': r['off'], 'at2c': f32(r['ptr'] + 0x2c), 'at30': f32(r['ptr'] + 0x30),
                          'at44': f32(r['ptr'] + 0x44), 'at48': u32(r['ptr'] + 0x48)} for r in d['recs']],
                'at8': f32(d['obj'] + 8), 'at48obj': u32(d['obj'] + 0x48)}
    act[0] = None


def culled(addr):
    """0x15ad2c: the frustum test failed (0x15aa9c), the accumulator is dropped and nothing is written."""
    d = act[0]
    if d is None:
        return
    d['culled'] = 1
    d['out'] = {'recs': [{'off': r['off'], 'at2c': f32(r['ptr'] + 0x2c), 'at30': f32(r['ptr'] + 0x30),
                          'at44': f32(r['ptr'] + 0x44), 'at48': u32(r['ptr'] + 0x48)} for r in d['recs']],
                'at8': f32(d['obj'] + 8), 'at48obj': u32(d['obj'] + 0x48)}
    act[0] = None


for a, fn in ((0x15a824, enter), (0x15a82d, obj), (0x15ad19, done), (0x15ad2c, culled), (0x15ad12, key),
              (0x15ad2b, table), (0x15ad40, table)):
    E.mu.hook_add(UC_HOOK_CODE, probe(fn), begin=a, end=a)


def cb(vt, tk):
    cur[0] = vt
    if vt > 1.5 and not sent[0]:
        sent[0] = 1; E.keyq.extend([0x5000] * 10 + [0x1c0d])


T.go(secs, log=10.0, cb=cb)
json.dump({'vt': cur[0], 'rows': rows, 'tables': tables}, open(out, 'w'))
kinds = {}
for d in rows:
    kinds[d['kind']] = kinds.get(d['kind'], 0) + 1
print('%d objects from vt %.2f -> %s (kinds %s)' % (len(rows), from_vt, out, kinds), flush=True)
for d in rows[:4]:
    print('  vt %.3f obj %#x kind %d at0 %#x lights %d at8 %.3f -> %s' %
          (d['vt'], d['obj'], d['kind'], d['at0'], len(d['lights']), d['at8'],
           d['out'] and [round(r['at2c'], 3) for r in d['out']['recs']]), flush=True)
