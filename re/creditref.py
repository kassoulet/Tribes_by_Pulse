# Which credit picture the colour pass composites, and when: the step that selects it (0x119509) and the fade level
# the pass is called with (0x119588).
#
#   0x1194d9..0x119509  eax = [0x194308] - 1 (the step index), [0x19430c] the "no credit" flag, [0x1959bc] the step the
#                      previous frame used; when the index changed, edx = [0x19d7c0 + 4*eax] is the picture and
#                      0x132e04 patches the pass's operands with it.  One record per step change.
#   0x119588            the pass itself, eax = the fade level, edx = the page, ebx = 0xfa00 pixels.  One record per frame.
#
# The picture behind every pointer the select used is dumped at the end (OUT.picN), so the mapping step -> TP7 entry can
# be checked against the port's own decode instead of trusted.
# usage: creditref.py SECONDS OUT.json [FROM_VT]
import sys, os, json, struct
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import tick as T, emucore as E
from unicorn import *
from unicorn.x86_const import *

secs = float(sys.argv[1]); out = sys.argv[2]
from_vt = float(sys.argv[3]) if len(sys.argv) > 3 else 18.0
u32 = lambda a: struct.unpack('<I', bytes(E.mu.mem_read(a, 4)))[0]
raw = lambda a, n: bytes(E.mu.mem_read(a, n))
cur = [0.0]; flips = [0]; sent = [0]
steps = []; calls = []; boot = []
PICS = []          # distinct picture pointers, in the order the select used them

def hook(uc, addr, s, u):
    if cur[0] < from_vt:                 # the credit only exists once the script has entered it
        return
    if addr == 0x119509:
        idx = E.ireg('EAX')
        ptr = u32(0x19d7c0 + 4 * idx) if 0 <= idx < 8 else 0
        steps.append({'vt': round(cur[0], 4), 'flips': flips[0], 'step': idx,
                      'count': u32(0x194308), 'flag': u32(0x19430c), 'prev': u32(0x1959bc), 'pic': ptr})
        if ptr and ptr not in PICS:
            PICS.append(ptr)
    elif addr == 0x119588:
        # the level's arguments: the demo's own frame/tick counter [0x194380], the counter it was at when the step
        # changed (0x1c2bc0, stored as a float32), and the rate constant the multiply uses (0x190c25, a double)
        t0 = struct.unpack('<f', raw(0x1c2bc0, 4))[0]
        calls.append({'vt': round(cur[0], 4), 'flips': flips[0], 'level': E.ireg('EAX'),
                      'page': E.ireg('EDX'), 'pixels': E.ireg('EBX'), 'step': u32(0x1959bc),
                      'r': u32(0x194380), 't0': t0})
    elif addr == 0x110f0e:
        boot.append({'vt': round(cur[0], 4), 'count': u32(0x194308)})

E.mu.hook_add(UC_HOOK_CODE, hook, begin=0x119509, end=0x119509)
E.mu.hook_add(UC_HOOK_CODE, hook, begin=0x119588, end=0x119588)
E.mu.hook_add(UC_HOOK_CODE, hook, begin=0x110f0e, end=0x110f0e)

def flip(uc, a, s, u):
    flips[0] += 1
E.mu.hook_add(UC_HOOK_CODE, flip, begin=0x180880, end=0x180880)

def cb(vt, tk):
    cur[0] = vt
    if vt > 1.5 and not sent[0]:
        sent[0] = 1; E.keyq.extend([0x5000] * 10 + [0x1c0d])

try:
    T.go(max(secs, from_vt + 2.0), log=1.0, cb=cb)
finally:
    k = struct.unpack('<d', raw(0x190c25, 8))[0]
    json.dump({'steps': steps, 'calls': calls, 'boot': boot, 'vt': cur[0], 'flips': flips[0],
               'pics': PICS, 'k': k}, open(out, 'w'))
    for i, p in enumerate(PICS):
        open('%s.pic%d' % (out, i), 'wb').write(raw(p, 192000) if 0x10000 < p < 0x38000000 else b'')
    print('rate constant 0x190c25 = %.17g' % struct.unpack('<d', raw(0x190c25, 8))[0], flush=True)
    print('vt %.2f flips %d: %d step changes, %d pass calls, %d pictures, boot counts %s' % (
        cur[0], flips[0], len(steps), len(calls), len(PICS), [b['count'] for b in boot]), flush=True)
    for s in steps:
        print('  step %d at vt %.2f (flip %d) count %d flag %d prev %d pic %08x' % (
            s['step'], s['vt'], s['flips'], s['count'], s['flag'], s['prev'], s['pic']), flush=True)
    if calls:
        lv = [c['level'] for c in calls]
        print('  pass levels: %d calls, %d distinct, first %s last %s' % (
            len(calls), len(set(lv)), lv[:6], lv[-3:]), flush=True)
