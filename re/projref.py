# Oracle for the vertex stage: run the original's own projection (0x15a894..0x15a9f1) and dump, per vertex, its inputs and
# the fields it wrote.  0x15a894 is the per-vertex loop head of the polygon projector: [esi+0x30..0x38] are the vertex
# records, the camera matrix is the 3x4 at 0x1c61b0 (column-major by output: M[o], M[4+o], M[8+o], translation M[12+o]) and
# the frame stamp at 0x1a13ec decides whether a record still has to be transformed.  Writes to the record are attributed to
# the call that made them; a second +0x40 write closes the case (a record can be re-transformed for a later object when
# the stamp 0x1a13ec has moved on, and those writes belong to that input, not to the case's own).
#
# The demo run never takes the w < 0.5 branch on its own (0 of 154 vertices in the captured frame), so PERTURB extra
# vertices are forced through it: at the loop head, before the transform, the record's object-space xyz is overwritten so
# that w lands on 0.25 and the two axes sit just outside the right and top planes.  The original then computes the flags
# with its own biased-integer test on the patched input, and the case is dumped like any other.
# usage: projref.py SECONDS OUT.json [FROM_VT] [NCASES] [PERTURB]
import sys, os, json, struct
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import tick as T, emucore as E
from unicorn import *
from unicorn.x86_const import *

secs = float(sys.argv[1]); out = sys.argv[2]
from_vt = float(sys.argv[3]) if len(sys.argv) > 3 else 20.0
want = int(sys.argv[4]) if len(sys.argv) > 4 else 400
perturb = int(sys.argv[5]) if len(sys.argv) > 5 else 12
PERTURB_W = 0.25                      # target depth for a perturbed vertex (well inside the 0.5 near plane)
u32 = lambda a: struct.unpack('<I', bytes(E.mu.mem_read(a, 4)))[0]
raw = lambda a, n: bytes(E.mu.mem_read(a, n))
CASES = []
act = [None]                                   # the case currently collecting writes
perturbed = [0]
cur = [0.0]; flips = [0]; state = [0]; sent = [0]
CONST = (0x1a13f4, 0x1a13f8, 0x1a13fc, 0x1a1400, 0x1a1404, 0x196c6c, 0x196c70)

def onwrite(uc, access, addr, size, val, u):
    c = act[0]
    if c is None or c.get('closed'):
        return
    if c['rec'] <= addr < c['rec'] + 0x60:
        off = addr - c['rec']
        if off == 0x40 and c.get('stamped'):     # a second transform: its writes are another input's
            c['closed'] = True
            return
        c['writes'].append([off, size, val & 0xffffffff])
        if off == 0x40:
            c['stamped'] = True
        if len(c['writes']) >= 8:               # the projecting branch writes exactly eight fields (+0x40 first)
            c['closed'] = True

def hk(uc, a, s, u):
    if state[0] != 1 or len(CASES) >= want + perturb:
        return
    rec = E.ireg('EAX')
    if not (0x10000 < rec < 0x38000000):
        return
    act[0] = None                              # close the previous case
    if len(CASES) >= want and perturbed[0] < perturb and u32(rec + 0x40) != u32(0x1a13ec):
        # force this vertex behind the eye: x*M[0]+..+M[12] stays small, w goes to PERTURB_W
        m = struct.unpack('<16f', raw(0x1c61b0, 0x40))
        f = lambda v: struct.unpack('<f', struct.pack('<f', v))[0]
        cx, cy = u32(0x1a13f4), u32(0x1a13f8)
        fx = struct.unpack('<f', struct.pack('<I', cx))[0]
        fy = struct.unpack('<f', struct.pack('<I', cy))[0]
        fx = 238.53244018554688 if not fx else fx
        fy = 198.77703857421875 if not fy else fy
        # the camera matrix mixes the axes, so solve M*(x,y,z) + T = (vx, vy, w) for the input instead of patching one
        # axis: vx*fx just outside the right plane (200w against 160w) and vy*fy above the top plane (-120w against 100w).
        w = PERTURB_W
        tgt = (200.0 * w / fx, -120.0 * w / fy, w)
        A = [[m[0], m[4], m[8]], [m[1], m[5], m[9]], [m[2], m[6], m[10]]]
        b = [tgt[0] - m[12], tgt[1] - m[13], tgt[2] - m[14]]
        det = (A[0][0] * (A[1][1] * A[2][2] - A[1][2] * A[2][1])
               - A[0][1] * (A[1][0] * A[2][2] - A[1][2] * A[2][0])
               + A[0][2] * (A[1][0] * A[2][1] - A[1][1] * A[2][0]))
        if abs(det) > 1e-6:
            def solve(i):      # Cramer
                M2 = [row[:] for row in A]
                for r in range(3):
                    M2[r][i] = b[r]
                return (M2[0][0] * (M2[1][1] * M2[2][2] - M2[1][2] * M2[2][1])
                        - M2[0][1] * (M2[1][0] * M2[2][2] - M2[1][2] * M2[2][0])
                        + M2[0][2] * (M2[1][0] * M2[2][1] - M2[1][1] * M2[2][0])) / det
            E.mu.mem_write(rec, struct.pack('<3f', f(solve(0)), f(solve(1)), f(solve(2))))
            perturbed[0] += 1
    c = {'rec': rec, 'pre': raw(rec, 0x60).hex(), 'stamp': u32(0x1a13ec),
         'mat': raw(0x1c61b0, 0x40).hex(),
         'consts': {'%x' % x: u32(x) for x in CONST}, 'writes': [],
         'perturbed': len(CASES) >= want}
    CASES.append(c)
    act[0] = c

def flip(uc, a, s, u):
    flips[0] += 1
    if state[0] == 0 and cur[0] >= from_vt:
        state[0] = 1
        E.mu.hook_add(UC_HOOK_MEM_WRITE, onwrite)
        print('collecting from flip %d at vt %.3f' % (flips[0], cur[0]), flush=True)
    elif state[0] == 1:
        state[0] = 2
        E.mu.emu_stop()

E.mu.hook_add(UC_HOOK_CODE, flip, begin=0x180880, end=0x180880)
E.mu.hook_add(UC_HOOK_CODE, hk, begin=0x15a898, end=0x15a898)

def cb(vt, tk):
    cur[0] = vt
    if vt > 1.5 and not sent[0]:
        sent[0] = 1; E.keyq.extend([0x5000] * 10 + [0x1c0d])

try:
    T.go(max(secs, from_vt + 2.0), log=1.0, cb=cb)
finally:
    json.dump({'vt': cur[0], 'flips': flips[0], 'cases': CASES}, open(out, 'w'))
    full = [c for c in CASES if len(c['writes']) >= 2]
    behind = [c for c in full if len(c['writes']) == 2]
    print('done vt %.2f flips %d cases %d (transformed %d, behind %d, perturbed %d)'
          % (cur[0], flips[0], len(CASES), len(full), len(behind), perturbed[0]), flush=True)
