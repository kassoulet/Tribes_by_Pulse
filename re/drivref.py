# The frame driver 0x119338: its clock, its pending test and its fade - and the call to the walk.
#
#   [0x19437c]  the driver's tick counter (fild'ed)
#   [0x1a1288]  the tick rate the scene sets (0.01 s per tick in [0x190c11])
#   [0x1a1484]  the scene's limit, compared against t - 0.5 (0x119385 / 0x119396)
#   [0x194380]  the counter the fade is computed from, [0x1c2bc0] the tick it started at
#
# Dumps, per driver frame: the clock inputs and the float32 it stored (0x11938d / 0x1193a0), whether the frame proceeded,
# and the fade's raw and final level (0x119552 / 0x119588).
#
# usage: drivref.py SECONDS OUT.json
import sys, os, json, struct
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import tick as T, emucore as E
from unicorn import *

secs = float(sys.argv[1]); out = sys.argv[2]
raw = lambda a, n: bytes(E.mu.mem_read(a, n))
u32 = lambda a: struct.unpack('<I', raw(a, 4))[0]
i32 = lambda a: struct.unpack('<i', raw(a, 4))[0]
f32 = lambda a: struct.unpack('<f', raw(a, 4))[0]

cur = [0.0]
sent = [0]
rows = []
rec = [None]
bad = [0]
MAXF = 120


class Done(Exception):
    pass


def probe(fn):
    def run(uc, addr, s, u):
        try:
            fn(addr)
        except Done:
            raise
        except Exception as e:
            if bad[0] < 3:
                bad[0] += 1
                print('probe failed at pc %#x vt %.3f: %r' % (addr, cur[0], e), flush=True)
    return run


def frame(addr):
    if len(rows) >= MAXF:
        raise Done()
    rec[0] = {'vt': round(cur[0], 4), 'tick': i32(0x19437c), 'rate': f32(0x1a1288), 'limit': f32(0x1a1484),
              'now': i32(0x194380), 'start': f32(0x1c2bc0)}
    rows.append(rec[0])


def clock(addr):
    """0x11939c: the frame proceeded, edi (the stack slot) holds the clock as float32."""
    if rec[0] is not None and 't' not in rec[0]:
        rec[0]['t'] = f32(E.ireg('ESP') + 0xc)
        rec[0]['t122c'] = f32(0x1a122c)


def fade(addr):
    """0x119552: the raw level after the truncation and the fistp."""
    if rec[0] is not None:
        rec[0]['raw'] = i32(E.ireg('ESP') + 0x8)
        rec[0]['now2'] = i32(0x194380)
        rec[0]['start2'] = f32(0x1c2bc0)


def level(addr):
    """0x119588: the level handed to 0x132e82."""
    if rec[0] is not None:
        rec[0]['level'] = i32(E.ireg('EAX'))


E.mu.hook_add(UC_HOOK_CODE, probe(frame), begin=0x119338, end=0x119338)
E.mu.hook_add(UC_HOOK_CODE, probe(clock), begin=0x11939c, end=0x11939c)
E.mu.hook_add(UC_HOOK_CODE, probe(fade), begin=0x119552, end=0x119552)
E.mu.hook_add(UC_HOOK_CODE, probe(level), begin=0x119588, end=0x119588)


def cb(vt, tk):
    cur[0] = vt
    if vt > 1.5 and not sent[0]:
        sent[0] = 1; E.keyq.extend([0x5000] * 10 + [0x1c0d])


try:
    T.go(secs, log=5.0, cb=cb)
except Done:
    pass
json.dump({'frames': rows}, open(out, 'w'))
print('%d driver frames -> %s' % (len(rows), out), flush=True)
for r in rows[:6] + rows[-4:]:
    print('  %r' % (r,), flush=True)
