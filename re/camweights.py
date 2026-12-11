# The two vector tracks' Hermite weights and the three sum slots, read *after* the block has stored them.
#
# cammat.py's weights hook sits on the store instructions themselves (0x13162d), and UC_HOOK_CODE runs before the
# instruction, so it reads the previous block's values.  This probe hooks the instruction that follows the last store
# of each block instead:
#
#   0x131676  after the C block's three `fstp` stores: t [esp+0x188], t^2 [esp+0x178], t^3 [esp+0x174], the four
#             weights [esp+0x1c0] h0 / [esp+0x1bc] h1 / [esp+0x1c4] h2 / [esp+0x1c8] h3, and the three sums the block
#             narrowed into [esp+0x1a8] x / [esp+0x1a0] y / [esp+0x1ac] z
#   0x1317f6  the same for the D block, whose sums land in [esp+0x18c] x / [esp+0x194] y / [esp+0x190] z
#
# usage: camweights.py SECONDS OUT.json [MAX_CALLS]
import sys, os, json, struct
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import tick as T, emucore as E
from unicorn import *
from unicorn.x86_const import *

secs = float(sys.argv[1]); out = sys.argv[2]
MAX = int(sys.argv[3]) if len(sys.argv) > 3 else 3

raw = lambda a, n: bytes(E.mu.mem_read(a, n))
f32 = lambda a: struct.unpack('<f', raw(a, 4))[0]
f32s = lambda a, n: list(struct.unpack('<%df' % n, raw(a, 4 * n)))
u32 = lambda a: struct.unpack('<I', raw(a, 4))[0]

cur = [0.0]; sent = [0]; frames = []; CUR = [None]


def on_entry(uc, a, s, u):
    if len(frames) >= MAX:
        return
    esp = E.ireg('ESP')
    CUR[0] = {'vt': round(cur[0], 4), 'time': struct.unpack('<f', raw(esp + 4, 4))[0], 'ev': []}
    frames.append(CUR[0])


def keypair(ecx, off):
    """The two 13-float keys the block just multiplied, read at the same moment as its sums."""
    arr = u32(ecx + off)
    idx = u32(0x1c3c98)
    if not (0x10000 < arr < 0x38000000):
        return None
    return [f32s(arr + 52 * k, 13) for k in (idx, idx + 1)]


def at_131676(uc, a, s, u):
    if CUR[0] is None:
        return
    esp = E.ireg('ESP')
    CUR[0]['ev'].append({'at': 'C', 't': f32(esp + 0x188), 't2': f32(esp + 0x178), 't3': f32(esp + 0x174),
                         'h0': f32(esp + 0x1c0), 'h1': f32(esp + 0x1bc), 'h2': f32(esp + 0x1c4),
                         'h3': f32(esp + 0x1c8), 'sx': f32(esp + 0x1a8), 'sy': f32(esp + 0x1a0),
                         'sz': f32(esp + 0x1ac), 'keys': keypair(E.ireg('ECX'), 0x80)})


def at_1317f6(uc, a, s, u):
    if CUR[0] is None:
        return
    esp = E.ireg('ESP')
    CUR[0]['ev'].append({'at': 'D', 't': f32(esp + 0x188), 't2': f32(esp + 0x178), 't3': f32(esp + 0x174),
                         'h0': f32(esp + 0x1c0), 'h1': f32(esp + 0x1bc), 'h2': f32(esp + 0x1c4),
                         'h3': f32(esp + 0x1c8), 'sx': f32(esp + 0x18c), 'sy': f32(esp + 0x194),
                         'sz': f32(esp + 0x190), 'keys': keypair(E.ireg('ECX'), 0x84)})


def on_exit(uc, a, s, u):
    if CUR[0] is not None:
        eax = E.ireg('EAX')
        CUR[0]['ret'] = eax
        CUR[0] = None


def cb(vt, tk):
    cur[0] = vt
    if vt > 1.5 and not sent[0]:
        sent[0] = 1
        E.keyq.extend([0x5000] * 10 + [0x1c0d])


for addr, fn in ((0x1312d4, on_entry), (0x131676, at_131676), (0x1317f6, at_1317f6), (0x131ad2, on_exit)):
    E.mu.hook_add(UC_HOOK_CODE, fn, begin=addr, end=addr)

T.go(secs, log=20.0, cb=cb)
json.dump({'frames': frames}, open(out, 'w'))
print('camera calls %d' % len(frames), flush=True)
