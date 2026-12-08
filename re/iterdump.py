# Per-iteration state of the colour pass 0x132e82, for a chosen set of pixels - used to see what the loop's registers
# actually hold where the port's model disagrees with the framebuffer.
# usage: iterdump.py SECONDS OUT.json FROM_VT PIXEL[,PIXEL...]
import sys, os, json, struct
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import tick as T, emucore as E
from unicorn import *
from unicorn.x86_const import *

secs = float(sys.argv[1]); out = sys.argv[2]
from_vt = float(sys.argv[3]) if len(sys.argv) > 3 else 19.0
PIX = set(int(x) for x in sys.argv[4].split(',')) if len(sys.argv) > 4 else set()
u32 = lambda a: struct.unpack('<I', bytes(E.mu.mem_read(a, 4)))[0]
raw = lambda a, n: bytes(E.mu.mem_read(a, n))
cur = [0.0]; state = [0]; flips = [0]; sent = [0]
rec = []; meta = {}

def flip(uc, a, s, u):
    flips[0] += 1
    if state[0] == 0 and cur[0] >= from_vt:
        state[0] = 1
    elif state[0] == 1:
        state[0] = 2
        E.mu.emu_stop()

E.mu.hook_add(UC_HOOK_CODE, flip, begin=0x180880, end=0x180880)

def ent(uc, a, s, u):
    if state[0] != 1:
        return
    meta.update({'eax': E.ireg('EAX'), 'ebx': E.ireg('EBX'), 'edx': E.ireg('EDX'),
                 'fb': u32(0x132eed), 'src': u32(0x132eb7), 't1': u32(0x132ed0), 't2': u32(0x132ede)})

E.mu.hook_add(UC_HOOK_CODE, ent, begin=0x132e82, end=0x132e82)

def head(uc, a, s, u):
    if state[0] != 1 or not meta:
        return
    ebp = E.ireg('EBP') - 0x100000000 if E.ireg('EBP') & 0x80000000 else E.ireg('EBP')
    i = ebp + 0xfa00
    if i in PIX:
        base = meta['fb'] + 2 * ebp
        rec.append({'i': i, 'esi': E.ireg('ESI'), 'eax': E.ireg('EAX'), 'ebx': E.ireg('EBX'),
                    'ecx': E.ireg('ECX'), 'edx': E.ireg('EDX'), 'ebp': ebp,
                    'fb4': raw(base, 4).hex(), 'src3': raw(meta['src'] + E.ireg('ESI'), 3).hex()})

E.mu.hook_add(UC_HOOK_CODE, head, begin=0x132ecd, end=0x132ecd)

def cb(vt, tk):
    cur[0] = vt
    if vt > 1.5 and not sent[0]:
        sent[0] = 1; E.keyq.extend([0x5000] * 10 + [0x1c0d])

try:
    T.go(max(secs, from_vt + 2.0), log=1.0, cb=cb)
finally:
    json.dump({'meta': meta, 'rec': rec, 'vt': cur[0], 'flips': flips[0]}, open(out, 'w'))
    print('vt %.2f flips %d: %d iterations recorded, meta %s' % (cur[0], flips[0], len(rec), meta), flush=True)
