# 0x13416c (the mesh matrix's inverse) on its own: every (matrix, inverse) pair the original produces in a run.
#
# The entry hook reads eax, the call's source matrix; 0x1345fd is the routine's ret, where edx still holds the output
# pointer, so the second hook reads the sixteen floats it wrote.  The x87 control word at entry is recorded once: its
# precision bits decide whether the chains below round to extended (PC64) or to single (PC24), which is exactly what a
# bit-exact port has to know.
#
# usage: invref.py SECONDS OUT.json [MAXPAIRS]
import sys, os, json, struct
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import tick as T, emucore as E
from unicorn import *
from unicorn.x86_const import *

secs = float(sys.argv[1]); out = sys.argv[2]; maxp = int(sys.argv[3]) if len(sys.argv) > 3 else 400
raw = lambda a, n: bytes(E.mu.mem_read(a, n))
f32s = lambda a, n: list(struct.unpack('<%df' % n, raw(a, 4 * n)))

pairs = []; seen = set(); cur = [0.0]; sent = [0]; fpcw = [None]


def on_entry(uc, addr, s, u):
    src = E.ireg('EAX')
    if not (0x10000 < src < 0x38000000):
        return
    if fpcw[0] is None:
        fpcw[0] = uc.reg_read(UC_X86_REG_FPCW)
    cur[0] = src


def on_exit(uc, addr, s, u):
    if cur[0] is None:
        return
    dst = E.ireg('EDX')
    m = f32s(cur[0], 16)
    key = tuple(m)
    if key in seen or len(pairs) >= maxp:
        cur[0] = None
        return
    seen.add(key)
    pairs.append({'in': m, 'out': f32s(dst, 16)})
    cur[0] = None


def cb(vt, tk):
    if vt > 1.5 and not sent[0]:
        sent[0] = 1; E.keyq.extend([0x5000] * 10 + [0x1c0d])


E.mu.hook_add(UC_HOOK_CODE, on_entry, begin=0x13416c, end=0x13416c)
E.mu.hook_add(UC_HOOK_CODE, on_exit, begin=0x1345fd, end=0x1345fd)
T.go(secs, log=20.0, cb=cb)
json.dump({'fpcw': fpcw[0], 'pairs': pairs}, open(out, 'w'))
print('%d pairs, fpcw %r -> %s' % (len(pairs), None if fpcw[0] is None else hex(fpcw[0]), out), flush=True)
