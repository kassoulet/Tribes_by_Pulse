# Who fills the 0x1c2c30 table the bucket split reads, and with what key.
#
#   0x12e058  called by the walk (0x132634) before the camera: clears all 0x400 heads and resets the node arena
#             [0x1c3c30] = [0x1c3c34]
#   0x12e07c  insert: eax = the depth key, edx = the payload (the walk's node context).  bucket = eax & 0x3ff,
#             depth = eax >> 10, node = 16 bytes from [0x1c3c30]: {+0 payload, +4 depth, +8 next-in-table};
#             the node is pushed onto its bucket's head (0x12e0c2) and [0x195e78] / [0x195e74] keep the max / min depth
#   call site 0x15ad14 (eax = fold of the object's depth, edx = the payload, stride 0x3c)
#
# Dumps the insert sequence of the first frames, the table 0x14c5b8 then reads, and (for vt > 23) the level 0x132e82
# is actually handed, so the fade's unexplained tail can be read directly.
#
# usage: fillref.py SECONDS OUT.json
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
frames = []
rec = [None]
fades = []
bad = [0]
MAXF = 3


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


def clear(addr):
    if len(frames) >= MAXF:
        rec[0] = None
        return
    f = {'vt': round(cur[0], 4), 'stamp': u32(0x1a13ec), 'arena': u32(0x1c3c30), 'ins': [], 'table': None}
    frames.append(f)
    rec[0] = f


def insert(addr):
    f = rec[0]
    if f is not None:
        f['ins'].append([E.ireg('EAX'), E.ireg('EDX')])


def split(addr):
    """0x14c5b8: the split starts, so the table is exactly what the inserts left."""
    f = rec[0]
    if f is None:
        return
    heads = [u32(0x1c2c30 + 4 * i) for i in range(0x400)]
    nodes = {}
    for i in range(0x400):
        n = heads[i]
        while n and hex(n) not in nodes:
            nodes[hex(n)] = {'ctx': u32(n), 'depth': u32(n + 4), 'next': u32(n + 8), 'chain': u32(n + 0xc)}
            n = u32(n + 8)
    f['table'] = {'heads': heads, 'nodes': nodes, 'arena_end': u32(0x1c3c30),
                  'max': i32(0x195e78), 'min': i32(0x195e74)}
    rec[0] = None


def fade(addr):
    if cur[0] > 23.0 and len(fades) < 60:
        now = i32(0x194380)
        start = f32(0x1c2bc0)
        fades.append({'vt': round(cur[0], 4), 'eax': i32(E.ireg('EAX')), 'raw': i32(int((now - start) * 2.0)),
                      'now': now, 'start': start})


for a, fn in ((0x12e058, clear), (0x12e07c, insert), (0x14c5b8, split), (0x132e82, fade)):
    E.mu.hook_add(UC_HOOK_CODE, probe(fn), begin=a, end=a)


def cb(vt, tk):
    cur[0] = vt
    if vt > 1.5 and not sent[0]:
        sent[0] = 1; E.keyq.extend([0x5000] * 10 + [0x1c0d])


T.go(secs, log=10.0, cb=cb)
json.dump({'frames': frames, 'fades': fades}, open(out, 'w'))
print('%d frames, %d fades -> %s' % (len(frames), len(fades), out), flush=True)
for f in frames:
    t = f['table'] or {}
    print('  vt %.4f: %d inserts, arena %#x..%#x, %d heads, %d nodes, depth %d..%d' %
          (f['vt'], len(f['ins']), f['arena'], t.get('arena_end', 0),
           sum(1 for h in t.get('heads', []) if h), len(t.get('nodes', {})), t.get('min', 0), t.get('max', 0)),
          flush=True)
    if f['ins']:
        print('    first inserts %s' % ([[hex(a), hex(b)] for a, b in f['ins'][:3]],), flush=True)
for x in fades[:8]:
    print('  fade vt %.3f level %d raw %d (now %d start %.1f)' % (x['vt'], x['eax'], x['raw'], x['now'], x['start']),
          flush=True)
