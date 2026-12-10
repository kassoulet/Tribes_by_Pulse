# The object fill 0x12b900..0x12c568: what the original leaves in the two record arrays, at the moment the fill ends.
#
# 0x12b900 fills the [0x1a1480] materials of 0xb9 bytes from the scene struct, 0x12bbc0 fills the [0x1a1470] meshes of
# 0x358 bytes, and 0x12c56e is the instruction after the mesh loop - so the hook there sees the fill's own output.
# A later snapshot is *not* the same thing: the per-frame mesh animation rewrites the record's +0x1a8, the 0x2c..0x140
# block and the class fields around +0x240 (measured: at vt 18 mesh 0's +0x1a8 holds the identity), so the dump has to
# happen when the fill returns.
#
# The first hit whose material count is 16 is SCENE1 - the scene the port is checked against (32 meshes, 7 objects,
# 7 scenes, 16 materials).  Each dump holds:
#
#   the five counts and array addresses;
#   every material record, raw (0xb9 bytes);
#   every mesh record: the raw 0x358 bytes plus the arrays it points at - the 0x60-stride transformed vertices at +0x8,
#   the uvs at +0x24, the triangles at +0x18 and the two key arrays at +0x210 / +0x214.
#
# usage: fillref.py SECONDS OUT.json
import sys, os, json, struct
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import tick as T, emucore as E
from unicorn import *
from unicorn.x86_const import *

secs = float(sys.argv[1]); out = sys.argv[2]
raw = lambda a, n: bytes(E.mu.mem_read(a, n))
u32 = lambda a: struct.unpack('<I', raw(a, 4))[0]
i32 = lambda a: struct.unpack('<i', raw(a, 4))[0]
f32s = lambda a, n: list(struct.unpack('<%df' % n, raw(a, 4 * n)))

cur = [0.0]; sent = [0]; done = [False]
all_dumps = []


def dump():
    counts = [u32(a) for a in (0x1a1470, 0x1a1474, 0x1a1478, 0x1a147c, 0x1a1480)]
    arrays = [u32(a) for a in (0x1a1444, 0x1a1448, 0x1a144c, 0x1a1458, 0x1a1450)]
    nm, no, ns, nl, nmat = counts
    mesh, obj, scn, light, mat = arrays
    print('vt %.2f counts %r arrays %r' % (cur[0], counts, ['%#x' % a for a in arrays]), flush=True)

    mats = [{'i': i, 'raw': raw(mat + i * 0xb9, 0xb9).hex()} for i in range(min(nmat, 64))]

    meshes = []
    for i in range(min(nm, 64)):
        b = mesh + i * 0x358
        m = {'i': i, 'raw': raw(b, 0x358).hex(),
             'nv': u32(b + 0x10), 'nt': u32(b + 0x1c), 'nu': u32(b + 0x20),
             'k1': i32(b + 0x200), 'k2': i32(b + 0x204),
             'm168': f32s(b + 0x168, 16), 'inv': f32s(b + 0x1a8, 16),
             't1e8': f32s(b + 0x1e8, 3), 's1f4': f32s(b + 0x1f4, 3)}
        nv, nt, nu = min(m['nv'], 16), min(m['nt'], 16), min(m['nu'], 16)
        pb = u32(b + 0x8)
        # the slots are 0x60 bytes (24 floats) apart; the fill writes three floats per slot
        m['verts'] = [f32s(pb + 0x60 * j, 6) for j in range(nv)] if 0x10000 < pb < 0x38000000 else None
        pu = u32(b + 0x24)
        m['uvs'] = f32s(pu, 2 * nu) if 0x10000 < pu < 0x38000000 else None
        pt = u32(b + 0x18)
        m['tris'] = [raw(pt + 0x3c * j, 0x3c).hex() for j in range(nt)] if 0x10000 < pt < 0x38000000 else None
        p1, p2 = u32(b + 0x210), u32(b + 0x214)
        m['keys1'] = f32s(p1, 13 * min(m['k1'] + 3, 6)) if 0x10000 < p1 < 0x38000000 else None
        m['keys2'] = f32s(p2, 16 * min(m['k2'] + 3, 5)) if 0x10000 < p2 < 0x38000000 else None
        meshes.append(m)

    # the 0x1c0 object records: the raw bytes plus the two key arrays at +0xa4 (0x34 stride) and +0xa8 (0x40 stride)
    objs = []
    for i in range(min(no, 32)):
        b = obj + i * 0x1c0
        o = {'i': i, 'raw': raw(b, 0x1c0).hex(),
             'rot': i32(b + 0xa0), 'pos': i32(b + 0x9c),
             'm04': f32s(b + 0x04, 16)}
        pr, pp = u32(b + 0xa8), u32(b + 0xa4)
        o['rotKeys'] = f32s(pr, 16 * min(o['rot'] + 3, 6)) if 0x10000 < pr < 0x38000000 else None
        o['posKeys'] = f32s(pp, 13 * min(o['pos'] + 3, 6)) if 0x10000 < pp < 0x38000000 else None
        objs.append(o)

    all_dumps.append({'vt': cur[0], 'counts': counts, 'arrays': arrays, 'mats': mats, 'meshes': meshes, 'objs': objs})
    json.dump({'dumps': all_dumps}, open(out, 'w'))
    print('%d materials, %d meshes, %d objects (hit %d) -> %s' %
          (len(mats), len(meshes), len(objs), len(all_dumps), out), flush=True)
    for m in meshes[:3]:
        print('  mesh %2d n %d/%d/%d keys %d/%d m168[0..3] %r t %r s %r' %
              (m['i'], m['nv'], m['nt'], m['nu'], m['k1'], m['k2'], m['m168'][:4], m['t1e8'], m['s1f4']), flush=True)


def on_fill_done(uc, addr, s, u):
    if done[0] or u32(0x1a1480) != 16:
        return
    done[0] = True
    dump()


# 0x12cac6 is the instruction after the *object* loop, so hooking it dumps the meshes and the objects together (the
# mesh loop's own end, 0x12c56e, is before the objects are built).
seen = set()


def on_objects_done(uc, addr, s, u):
    # every scene load runs the fill again, so each hit is a scene: keep one dump per distinct counts tuple.  The keys
    # below walk past the title screens so the demo reaches more than the first scene.
    key = (u32(0x1a1480), u32(0x1a1470), u32(0x1a1474))
    if key in seen:
        return
    seen.add(key)
    done[0] = True
    dump()


def cb(vt, tk):
    cur[0] = vt
    if vt > 1.5 and not sent[0]:
        sent[0] = 1; E.keyq.extend([0x5000] * 10 + [0x1c0d])
    # no further input: pressing keys during the demo is what *ends* it, so the run is left alone to walk its scene list
cb.n = 0


E.mu.hook_add(UC_HOOK_CODE, on_objects_done, begin=0x12cac6, end=0x12cac6)
T.go(secs, log=20.0, cb=cb)
if not done[0]:
    print('no fill with 16 materials up to %.1fs' % secs, flush=True)
