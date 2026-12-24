# The particle random-number state on entry to part 2's first particle scene, in part2ref.py's shortcut run: hooks 0x1167d8
# (the per-frame update) and prints the table index [0x19599c], the LCG seed [0x195d7c] and the record's own time and
# count for the first N calls, then stops.   usage: part2rng.py N [SKIP]
import sys, os, struct
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import tick as T, emucore as E
from unicorn import *
from unicorn.x86_const import *
N = int(sys.argv[1]); n = [0]; sent = [0]; cur = [0]
raw = lambda a, k: bytes(E.mu.mem_read(a, k)); u32 = lambda a: struct.unpack('<I', raw(a, 4))[0]
f32 = lambda a: struct.unpack('<f', raw(a, 4))[0]
E.mu.mem_write(0x113114, b'\xeb\x07')
def hook(uc, a, s, u):
    r = E.ireg('EAX'); n[0] += 1
    print('vt %.4f time %r index %d seed 0x%08x last %r count %d bias %r anchor pos %r on %d' % (cur[0], f32(E.ireg('ESP') + 4), u32(0x19599c),
          u32(0x195d7c), f32(r + 0x90), u32(r + 0x88), f32(r), [f32(u32(r + 0x50) + 0x14 + 4 * k) for k in range(3)], u32(0x194300)), flush=True)
    if n[0] >= N: os._exit(0)
E.mu.hook_add(UC_HOOK_CODE, hook, begin=0x1167d8, end=0x1167d8)
def cb(vt, tk):
    cur[0] = vt
    if vt > 1.5 and not sent[0]: sent[0] = 1; E.keyq.extend([0x5000] * 10 + [0x1c0d])
T.go(60.0, log=100, cb=cb)
