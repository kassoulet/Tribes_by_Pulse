# The flat polygon filler 0x142876, dumped call by call: what it is given, and the runs it writes.
#
# The flat entry 0x131f80 hands this address to the prep 0x131b00 as the rasteriser (mov ecx,0x142876 at
# 0x131fe6 / 0x132012), so it is reached through a function pointer - there is no `call 0x142876` in the code.
# The prep calls it with eax, edx, ebx = three vertex records and ecx = material.  It reads only the screen fields:
#   +0x20 x, +0x24 y  (float32, already projected), and writes pixels itself through the row table at 0x1c4cf0
#   indexed by scanline, colour taken from 0x196100 (set by the entry) and duplicated into both halves of eax.
#
# Hooked, for one frame:
#   0x142876  entry   the three records, and the constants the routine reads (0x196154 the +0.5 bias, 0x19615c the
#                     row stride, the first 16 row table entries, 0x196100 the colour)
#   0x142c65  the first half's run (edi = destination byte address, ecx = pixel count, 0x196164 = scanline)
#   0x142d54  the second half's run, same shape
# The two hooks are the exact place the run is painted: `lea edi,[ebx+edx*2]` has just computed the start from the
# row pointer and the left column, and the count is the guarded (<= 1000) width.
#
# usage: flatref.py SECONDS OUT.json [FROM_VT]
import sys, os, json, struct
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import tick as T, emucore as E
from unicorn import *
from unicorn.x86_const import *

secs = float(sys.argv[1]); out = sys.argv[2]
from_vt = float(sys.argv[3]) if len(sys.argv) > 3 else 44.45

raw = lambda a, n: bytes(E.mu.mem_read(a, n))
def u32(a): return E.u32(a)
f32 = lambda a: struct.unpack('<f', raw(a, 4))[0]

def rec(p):
    return {'p': p, 'sx': f32(p + 0x20), 'sy': f32(p + 0x24), 'hex': raw(p, 0x60).hex()}

cur = [0.0]; state = [0]; flips = [0]
calls = []

def on_flat(uc, addr, s, u):
    if state[0] != 1:
        return
    r = {'recs': [rec(E.ireg('EAX')), rec(E.ireg('EDX')), rec(E.ireg('EBX'))],
         'mat': E.ireg('ECX'), 'ret': u32(E.ireg('ESP')),
         'colour': u32(0x196100) & 0xffff,
         'bias': f32(0x196154), 'stride': u32(0x19615c),
         'table': [u32(0x1c4cf0 + 4 * k) for k in range(16)],
         'runs': []}
    calls.append(r)

def on_run(uc, addr, s, u):
    if state[0] != 1 or not calls:
        return
    calls[-1]['runs'].append({'dst': E.ireg('EDI'), 'count': E.ireg('ECX'),
                              'scan': E.ireg('EBX') if False else u32(0x196164),
                              'colour': u32(0x196100) & 0xffff})

def flip(uc, a, s, u):
    flips[0] += 1
    if state[0] == 0 and cur[0] >= from_vt:
        state[0] = 1
    elif state[0] == 1:
        state[0] = 2
        E.mu.emu_stop()

E.mu.hook_add(UC_HOOK_CODE, flip, begin=0x180880, end=0x180880)
E.mu.hook_add(UC_HOOK_CODE, on_flat, begin=0x142876, end=0x142876)
for a in (0x142c65, 0x142d54):
    E.mu.hook_add(UC_HOOK_CODE, on_run, begin=a, end=a)

sent = [0]
def cb(vt, tk):
    cur[0] = vt
    if vt > 1.5 and not sent[0]:
        sent[0] = 1; E.keyq.extend([0x5000] * 10 + [0x1c0d])

try:
    T.go(max(secs, from_vt + 2.0), log=1.0, cb=cb)
finally:
    json.dump({'calls': calls, 'vt': cur[0], 'flips': flips[0]}, open(out, 'w'))
    n = sum(len(c['runs']) for c in calls)
    print('vt %.2f flips %d: %d flat fills, %d runs' % (cur[0], flips[0], len(calls), n), flush=True)
    if calls:
        c = calls[0]
        print('first: colour %04x bias %r stride %d recs y %r %r %r' % (
            c['colour'], c['bias'], c['stride'], c['recs'][0]['sy'], c['recs'][1]['sy'], c['recs'][2]['sy']),
            flush=True)
