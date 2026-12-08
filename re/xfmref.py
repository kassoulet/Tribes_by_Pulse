# Oracle for the two load-time stages that own a vertex record's first five dwords, and for the smooth-normal pass:
#
#   0x12be8a  0x13416c(mesh+0x168 -> mesh+0x1a8): the inverse of the mesh record's own 4x4.  The 4x4 at +0x168 is
#             built twelve instructions' worth of stores earlier (0x12bd82..0x12be4b) from the twelve floats of the
#             mesh's file record (rows 0-2 = the rotation, row 3 = the translation), the last column being the
#             identity's (0,0,0,1).  +0x1e8..+0x1f0 gets the three floats that follow in the file.
#   0x1339b0  at 0x12bf07 copies that 4x4 to the caller's stack, which is the "3x4 matrix on the stack" that the
#             vertex loop at 0x12bf13 consumes (its +0x30/0x34/0x38 = the translation row).
#   0x13fba5  the smooth-normal pass: zero +0x0c/+0x10/+0x14 of every vertex of every mesh, add the face normal at
#             tri+0x14/+0x18/+0x1c to the three vertices the triangle names (tri+0x30/0x34/0x38), then normalise.
#
# Dumps, so the port can be checked against real memory: per mesh the file floats, +0x168, +0x1a8, the stack copy, and
# the vertex arrays before / after the normal pass plus the triangle arrays (with their vertex pointers resolved to
# indices against the mesh's vertex base).
# usage: xfmref.py SECONDS OUT.json [FROM_VT]
import sys, os, json, struct
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import tick as T, emucore as E
from unicorn import *
from unicorn.x86_const import *

secs = float(sys.argv[1]); out = sys.argv[2]
from_vt = float(sys.argv[3]) if len(sys.argv) > 3 else 14.5
u32 = lambda a: struct.unpack('<I', bytes(E.mu.mem_read(a, 4)))[0]
raw = lambda a, n: bytes(E.mu.mem_read(a, n))
fl = lambda a, n: list(struct.unpack('<%df' % n, raw(a, 4 * n)))
MESH = []          # one entry per mesh at the matrix stage
PRE = {}           # mesh index -> {'verts': hex, 'tris': hex, 'nv': n, 'nt': n, 'base': addr}
POST = []
norm_calls = [0]
cur = [0.0]; flips = [0]; state = [0]; sent = [0]


def at_inverse(uc, a, s, u):
    src = E.ireg('EAX')        # mesh+0x168
    dst = E.ireg('EDX')        # mesh+0x1a8
    mesh = src - 0x168
    MESH.append({'mesh': mesh, 'src': src, 'dst': dst,
                 'm168': fl(src, 16), 'm1e8': fl(mesh + 0x1e8, 3),
                 'nv': u32(mesh + 0x10), 'nt': u32(mesh + 0x1c),
                 'name': raw(mesh + 0x344, 16).split(b'\0')[0].decode('latin1')})


def at_copy(uc, a, s, u):
    # 0x12bf07: call 0x1339b0 with eax = mesh+0x1a8, edx = esp, edi = 4 (a 4x4 copy).  Snapshot both the produced
    # inverse and the stack area the vertex loop will read.
    src = E.ireg('EAX')
    for m in reversed(MESH):
        if m['dst'] == src:
            m['m1a8'] = fl(src, 16)
            break


def at_loop(uc, a, s, u):
    # 0x12bf13: the first vertex of a mesh loop, the stack matrix is at esp+0x00..0x3c
    esp = E.ireg('ESP')
    for m in reversed(MESH):
        if 'stack' not in m and m['dst'] == E.ireg('EDX') - 0x0 and False:
            pass
    # the loop's [edx+0x8] is the vertex array; the matrix is the copy on the stack
    rec = u32(0x1a1444) + (E.ireg('ESI') if E.ireg('ESI') < 0x40000000 else 0)
    m = None
    for c in reversed(MESH):
        if 'stack' not in c:
            m = c
            break
    if m is not None:
        m['stack'] = fl(esp, 16)
        m['stack_raw'] = raw(esp, 0x40).hex()


def at_normals(uc, a, s, u):
    if state[0]:
        return
    state[0] = 1
    cnt = u32(0x1a1470); base = u32(0x1a1444)
    at_normals.base = base
    at_normals.cnt = cnt
    for i in range(cnt):
        r = base + i * 0x358
        nv = u32(r + 0x10); nt = u32(r + 0x1c)
        vb = u32(r + 0x08); tb = u32(r + 0x18)
        if not (0x10000 < vb < 0x38000000):
            continue
        tris = []
        for t in range(nt):
            tp = tb + t * 0x3c
            tri = fl(tp, 15)
            ptrs = struct.unpack('<3I', raw(tp + 0x30, 12))
            idx = [((p - vb) // 0x60) if vb <= p < vb + nv * 0x60 else -1 for p in ptrs]
            tris.append({'f': tri, 'idx': idx})
        PRE[i] = {'base': vb, 'nv': nv, 'nt': nt, 'verts': raw(vb, nv * 0x60).hex(), 'tris': tris}


def at_end(uc, a, s, u):
    if state[0] != 1:
        return
    state[0] = 2
    for i, p in PRE.items():
        POST.append({'i': i, 'normals': raw(p['base'] + 0x0c, 0).hex()})
        p['after'] = raw(p['base'], p['nv'] * 0x60).hex()
    E.mu.emu_stop()


E.mu.hook_add(UC_HOOK_CODE, at_inverse, begin=0x12be8a, end=0x12be8a)
E.mu.hook_add(UC_HOOK_CODE, at_copy, begin=0x12bf07, end=0x12bf07)
E.mu.hook_add(UC_HOOK_CODE, at_loop, begin=0x12bf13, end=0x12bf13)
E.mu.hook_add(UC_HOOK_CODE, at_normals, begin=0x13fba5, end=0x13fba5)
E.mu.hook_add(UC_HOOK_CODE, at_end, begin=0x13fdd2, end=0x13fdd2)


def cb(vt, tk):
    cur[0] = vt
    if vt > 1.5 and not sent[0]:
        sent[0] = 1; E.keyq.extend([0x5000] * 10 + [0x1c0d])


def flip(uc, a, s, u):
    flips[0] += 1


E.mu.hook_add(UC_HOOK_CODE, flip, begin=0x180880, end=0x180880)

try:
    T.go(max(secs, from_vt + 3.0), log=1.0, cb=cb)
finally:
    json.dump({'vt': cur[0], 'flips': flips[0], 'meshes': MESH, 'pre': PRE,
               'meshes_total': getattr(at_normals, 'cnt', 0), 'state': state[0]},
              open(out, 'w'))
    print('done vt %.2f flips %d: %d matrix chains, normals state %d, %d meshes'
          % (cur[0], flips[0], len(MESH), state[0], getattr(at_normals, 'cnt', -1)), flush=True)
