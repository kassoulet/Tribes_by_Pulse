# How 0x15abcc derives an object's depth, before 0x12e07c turns it into a table key.
#
# 0x15a824 walks a scene object (esi) whose three sub-records are at [esi+0x30], [esi+0x34], [esi+0x38].  Each of them is
# transformed to view space and its +0x28 is the view-space z.  The routine keeps one x87 accumulator live from
# 0x15a87c (`fld [0x196c74]`) through the three records (`fadd [eax+0x28]` at 0x15aa8d) and the object-phase branches,
# and at 0x15ace9 adds the bias [0x196c8c] (`[ecx] + [0x1a1498]`, stored at 0x14c5aa right before the call), multiplies
# by [0x1a149c], and stores the float32 at 0x196c88 - which 0x15acfb folds into the key passed to 0x12e07c at 0x15ad14.
#
# This dumps, per insertion: the three +0x28 values, the base, the bias, the scale, the stored depth and the key the
# fold produces, so the port can be checked against the original's own numbers.
#
# usage: depthref.py SECONDS OUT.json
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
pending = [None]
bad = [0]
MAXR = 400


class Done(Exception):
    pass


def probe(fn):
    def run(uc, addr, s, u):
        try:
            fn(addr)
        except Done:
            raise
        except Exception as e:
            if bad[0] < 5:
                bad[0] += 1
                print('probe failed at pc %#x vt %.3f: %r' % (addr, cur[0], e), flush=True)
    return run


def depth(addr):
    """0x15acfb: the float32 at 0x196c88 is the object's depth, just stored by 0x15acf5."""
    if len(rows) >= MAXR:
        pending[0] = None
        return
    esi = E.ireg('ESI')
    recs = []
    for k in range(3):
        try:
            r = u32(esi + 0x30 + 4 * k)
            # the record's world xyz is the vertex stage's input, so the port can rebuild +0x28 from it; the stamp and
            # the flags are the original's own, so the check can also agree with its skip and insert decisions.
            recs.append({'rec': r, 'z': f32(r + 0x28), 'xyz': [f32(r), f32(r + 4), f32(r + 8)],
                         'stamp': u32(r + 0x40), 'flags': u32(r + 0x3c)})
        except Exception:
            recs.append({'rec': 0, 'z': None, 'xyz': None, 'stamp': None, 'flags': None})
    d = {'vt': round(cur[0], 4), 'obj': esi, 'recs': recs, 'base': f32(0x196c74),
         'bias': f32(0x196c8c), 'scale': f32(0x1a149c), 'depth': f32(0x196c88),
         'raw': u32(0x196c88), 'key': None, 'payload': None,
         'stamp': u32(0x1a13ec), 'mat': raw(0x1c61b0, 0x40).hex()}
    rows.append(d)
    pending[0] = d


def insert(addr):
    """0x15ad12, the call site: eax = the key the fold produced, esi = the payload (moved to edx next)."""
    if pending[0] is not None:
        pending[0]['key'] = E.ireg('EAX') & 0xffffffff
        pending[0]['payload'] = E.ireg('ESI') & 0xffffffff
        pending[0] = None


for a, fn in ((0x15acfb, depth), (0x15ad12, insert)):
    E.mu.hook_add(UC_HOOK_CODE, probe(fn), begin=a, end=a)


def cb(vt, tk):
    cur[0] = vt
    if vt > 1.5 and not sent[0]:
        sent[0] = 1; E.keyq.extend([0x5000] * 10 + [0x1c0d])


T.go(secs, log=10.0, cb=cb)
json.dump({'rows': rows, 'vt': cur[0]}, open(out, 'w'))
print('%d depth keys -> %s' % (len(rows), out), flush=True)
for d in rows[:6]:
    print('  vt %.3f obj %#x zs %s base %.4f bias %.4f scale %.8f depth %.6f (bits %#x) key %s' %
          (d['vt'], d['obj'], [r['z'] for r in d['recs']], d['base'], d['bias'], d['scale'], d['depth'],
           d['raw'], hex(d['key']) if d['key'] is not None else '-'), flush=True)
