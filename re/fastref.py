# The original on a fast machine: the emulator runs at tick.py's 50 MIPS, but at FAST (default 1000) MIPS inside the given time windows, where
# it then draws more than one picture per 100 Hz tick and loads scenes almost at once.  Every flip in a window is kept, with what it was drawn from.
#
#   * 0x1312d4  camera calls (vt, record, time, tick, rate, the fade counter [0x194380]);
#   * 0x1159c0  page cross-fades (level, tick, whether InitHandy0 runs, its t0); 0x132e82 the credit fade's level;
#   * 0x118d17  eyepeop's trail blends; 0x118de8 / 0x118e20 the hand on / off; InitHandy0, ShowHandy1;
#   * 0x13d933  the graphics library's wait for the vertical retrace: how often it is called;
#   * 0x180880  the flips.
#
# usage: [FAST=1000e6] fastref.py SECONDS OUT.jsonl A-B[,A-B...]      (one JSON object per line: {"k": "cam" | "blend" | ...})
import sys, os, json, struct, zlib, base64
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import tick as T, emucore as E
from unicorn import *

secs = float(sys.argv[1]); out = open(sys.argv[2], 'w')
windows = [tuple(float(x) for x in w.split('-')) for w in sys.argv[3].split(',')]
SLOW, FAST = T.IPS, float(os.environ.get('FAST', '1000e6'))
raw = lambda a, n: bytes(E.mu.mem_read(a, n))
u32 = lambda a: struct.unpack('<I', raw(a, 4))[0]
i32 = lambda a: struct.unpack('<i', raw(a, 4))[0]
f32 = lambda a: struct.unpack('<f', raw(a, 4))[0]
cur = [0.0]; sent = [0]; waits = [0]; flips = [0]; inside = [False]
put = lambda k, **d: out.write(json.dumps({'k': k, 'vt': cur[0], **d}) + '\n')
EVENTS = {0x118de8: 'hand_on', 0x118e20: 'hand_off', 0x110940: 'inithandy0', 0x110a24: 'showhandy1', 0x111310: 'theend'}

def hook(uc, a, s, u):
    if a == 0x1312d4:
        ptr = u32(0x1a13e8); base = u32(0x1a144c)
        put('cam', time=f32(E.ireg('ESP') + 4), tick=i32(0x19437c), r=i32(0x194380), rate=f32(0x1a1288),
            rec=(ptr - base) // 0x138 if ptr >= base else -1)
    elif a == 0x1159c0:
        put('blend', level=E.ireg('EAX'), tick=i32(0x19437c), handy=u32(0x1942f8), t0=f32(0x1a1264))
    elif a == 0x132e82:
        put('credit', level=E.ireg('EBX'), regs=[E.ireg(r) for r in ('EAX', 'EBX', 'ECX', 'EDX')])
    elif a == 0x118d17:
        put('trail', tick=i32(0x19437c))
    elif a == 0x13d933:
        waits[0] += 1
    else:
        put('event', what=EVENTS[a], tick=i32(0x19437c), order=u32(0x172a46) & 0xffff, row=u32(0x172a4a) & 0xffff)

for a in (0x1312d4, 0x1159c0, 0x132e82, 0x118d17, 0x13d933, *EVENTS):
    E.mu.hook_add(UC_HOOK_CODE, hook, begin=a, end=a)

def flip(uc, a, s, u):
    flips[0] += 1
    if not inside[0] or E.ireg('ECX') != 128000: return
    b = raw(E.ireg('ESI'), 128000)
    put('flip', n=flips[0], waits=waits[0], z=base64.b64encode(zlib.compress(b, 1)).decode())
E.mu.hook_add(UC_HOOK_CODE, flip, begin=0x180880, end=0x180880)

def cb(vt, tk):
    cur[0] = vt
    if vt > 1.5 and not sent[0]:
        sent[0] = 1; E.keyq.extend([0x5000] * 10 + [0x1c0d])
    now = any(a <= vt < b for a, b in windows)
    if now != inside[0]:
        inside[0] = now; T.IPS = FAST if now else SLOW; out.flush()
        print('%s at vt %.3f, flips %d, retrace waits %d' % ('fast' if now else 'slow', vt, flips[0], waits[0]), flush=True)

T.go(secs, log=20.0, cb=cb)
print('done vt %.2f flips %d, retrace waits %d' % (cur[0], flips[0], waits[0]), flush=True)
