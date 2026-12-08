# The colour pass's per-pixel registers, for one call: what the dither indices actually are.
#
# The pass 0x132e82 walks the page with ebp counting up from -0xfa00 (so the pixel index is ebp + 0xfa00) and keeps
# its table indices in ebx (split into bl/bh), edx and eax.  One record per iteration: the pixel index, the registers
# at the loop top, and the pixel word before the pass.  Printed as JSON so a model can be diffed against it pixel by
# pixel instead of guessed from a table's ambiguity.
# usage: dithref.py OUT.json LEVEL SECONDS [FROM_VT]
import sys, os, json, struct
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import tick as T, emucore as E
from unicorn import *
from unicorn.x86_const import *

out = sys.argv[1]; level = int(sys.argv[2], 0); secs = float(sys.argv[3])
from_vt = float(sys.argv[4]) if len(sys.argv) > 4 else 22.0
u16 = lambda a: struct.unpack('<H', bytes(E.mu.mem_read(a, 2)))[0]
cur = [0.0]; flips = [0]; sent = [0]
arm = [False]; recs = []; calls = []
page = [0]

def entry(uc, a, s, u):
    if arm[0] or cur[0] < from_vt:
        return
    if E.ireg('EAX') != level:
        return
    arm[0] = True
    calls.append({'vt': round(cur[0], 4), 'level': E.ireg('EAX'), 'page': E.ireg('EDX'), 'count': E.ireg('EBX')})
    page[0] = E.ireg('EDX')

def top(uc, a, s, u):
    if not arm[0]:
        return
    ebp = E.ireg('EBP')
    if ebp >= 0x80000000:
        ebp -= 0x100000000
    i = ebp + 0xfa00
    try:
        px = u16(page[0] + 2 * i)
    except Exception as ex:
        print('READ FAIL i=%d ebp=%x page=%x eip=%x err=%s' % (i, E.ireg('EBP'), page[0], E.ireg('EIP'), ex), flush=True)
        arm[0] = False
        return
    recs.append({'i': i, 'ebx': E.ireg('EBX'), 'eax': E.ireg('EAX'), 'ecx': E.ireg('ECX'), 'edx': E.ireg('EDX'),
                 'esi': E.ireg('ESI'), 'edi': E.ireg('EDI'), 'px': px})
    if len(recs) >= 64000:
        arm[0] = False

E.mu.hook_add(UC_HOOK_CODE, entry, begin=0x132e82, end=0x132e82)
E.mu.hook_add(UC_HOOK_CODE, top, begin=0x132ecd, end=0x132ecd)

def cb(vt, tk):
    cur[0] = vt
    if vt > 1.5 and not sent[0]:
        sent[0] = 1; E.keyq.extend([0x5000] * 10 + [0x1c0d])

try:
    T.go(max(secs, from_vt + 2.0), log=5.0, cb=cb)
finally:
    json.dump({'calls': calls, 'recs': recs, 'vt': cur[0], 'level': level}, open(out, 'w'))
    print('vt %.2f: %d pass calls, %d iterations recorded (level %d)' % (cur[0], len(calls), len(recs), level), flush=True)
    for c in calls:
        print('  call at vt %.3f page %08x count %d' % (c['vt'], c['page'], c['count']), flush=True)
