# The flat materials' shade tables as the demo itself builds them: hook 0x140270 in a real run, keep its twelve
# arguments and the 0x200 bytes it wrote, and let the port be checked against the archive's own materials.
#
# The flat path (0x12e8ec) calls 0x140270(eax = the +0x14 table, c95 = +0x95 = 16.0, c99 = +0x99 = 224.0,
# base = +0x70/+0x74/+0x78, add = +0x7c/+0x80/+0x84, mul = +0x88/+0x8c/+0x90, n = the byte at +0x94) and the destination
# is in eax.  The next instruction after the call is 0x12e9c2, so the table is read there.
#
# usage: flatref.py SECONDS OUT.json [MAX]
import sys, os, json, struct
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import tick as T, emucore as E
from unicorn import *
from unicorn.x86_const import *

secs = float(sys.argv[1]); out = sys.argv[2]
MAX = int(sys.argv[3]) if len(sys.argv) > 3 else 200

raw = lambda a, n: bytes(E.mu.mem_read(a, n))
u32 = lambda a: struct.unpack('<I', raw(a, 4))[0]
f32 = lambda b, o: struct.unpack('<f', b[o:o + 4])[0]
cur = [0.0]

calls = []
PEND = [None]
sent = [0]


def on_entry(uc, a, s, u):
    esp = E.ireg('ESP')
    args = list(struct.unpack('<12I', raw(esp + 4, 48)))
    PEND[0] = {'vt': round(cur[0], 3), 'dest': E.ireg('EAX'), 'args': args,
               'floats': list(struct.unpack('<12f', raw(esp + 4, 48)))[:11]}


def on_after(uc, a, s, u):
    c = PEND[0]
    if c is None or len(calls) >= MAX:
        return
    d = c['dest']
    if not (0x10000 < d < 0x40000000):
        PEND[0] = None
        return
    c['words'] = list(struct.unpack('<256H', raw(d, 0x200)))
    calls.append(c)
    PEND[0] = None


E.mu.hook_add(UC_HOOK_CODE, on_entry, begin=0x140270, end=0x140270)
E.mu.hook_add(UC_HOOK_CODE, on_after, begin=0x12e9c2, end=0x12e9c2)


def cb(vt, tk):
    cur[0] = vt
    if vt > 1.5 and not sent[0]:
        sent[0] = 1
        E.keyq.extend([0x5000] * 10 + [0x1c0d])     # press through the intro, as the other probes do


T.go(secs, log=20.0, cb=cb)
json.dump({'calls': calls}, open(out, 'w'))
print('0x140270 calls %d' % len(calls), flush=True)
for c in calls[:6]:
    f = c['floats']
    print('  vt %.1f base %s add %s mul %s n %d  words %s .. %s' %
          (c['vt'], ['%.4g' % v for v in f[2:5]], ['%.4g' % v for v in f[5:8]],
           ['%.4g' % v for v in f[8:11]], struct.unpack('<I', struct.pack('<f', f[11]))[0] & 0xff,
           hex(c['words'][0]), hex(c['words'][-1])))
