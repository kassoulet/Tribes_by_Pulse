# The scene setup 0x12b7a0: what the scene's struct says, and what the setup allocates from it.
#
# 0x114f64 returns a pointer to the scene's parsed struct.  Starting at struct+8 the setup reads one dword per object
# kind (0x12b7cc..0x12b828).  It keeps those counts in 0x1a1470 / 0x1a1474 / 0x1a1478 / 0x1a147c / 0x1a1480, the
# record sizes it multiplies them by are 0x358 / 0x1c0 / 0x138 / 0xf4 / 0xb9, one float from the struct goes to
# 0x1a1484, and each allocation is `call 0x1136cc` with edx = 0x190f78 (the arena) and a tag in ebx (0x4c..0x50).
# The addresses of the five arrays land in 0x1a1444 / 0x1a1448 / 0x1a144c / 0x1a1458 / 0x1a1450.
#
# Hooked: 0x12b7ba (right after the call), 0x12b900 (the fill loop's head), and each 0x1136cc call from this setup.
# Every call of the setup in the window is recorded with its virtual time, so a scene change can be told from a
# re-entry.
#
# usage: scenearr.py SECONDS OUT.json
import sys, os, json, struct
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import tick as T, emucore as E
from unicorn import *
from unicorn.x86_const import *

secs = float(sys.argv[1]); out = sys.argv[2]
raw = lambda a, n: bytes(E.mu.mem_read(a, n))
u32 = lambda a: struct.unpack('<I', raw(a, 4))[0]
f32 = lambda a: struct.unpack('<f', raw(a, 4))[0]

cur = [0.0]
calls = []
pending = [None]

def on_setup(uc, addr, s, u):
    # the hook fires *before* 0x12b7ba executes, so the return value of 0x114f64 is still in eax (the store into
    # [esp+0x10c] is that instruction); reading the slot there gives the previous call's value
    st = E.ireg('EAX')
    # the fields the setup reads are struct+4 .. struct+28, one dword each, the last of them a float
    c = {'vt': cur[0], 'struct': st,
         'hdr': [u32(st + 4 + 4 * k) for k in range(8)] if 0x10000 < st < 0x38000000 else None,
         'hdrf': [f32(st + 4 + 4 * k) for k in range(8)] if 0x10000 < st < 0x38000000 else None}
    calls.append(c)
    pending[0] = c

def on_alloc(uc, addr, s, u):
    if pending[0] is None:
        return
    pending[0].setdefault('allocs', []).append({
        'tag': E.ireg('EBX'), 'size': E.ireg('EAX'), 'arena': E.ireg('EDX'), 'ret': u32(E.ireg('ESP'))})

def on_fill(uc, addr, s, u):
    if pending[0] is None:
        return
    c = pending[0]
    c['counts'] = [u32(a) for a in (0x1a1470, 0x1a1474, 0x1a1478, 0x1a147c, 0x1a1480)]
    c['arrays'] = [u32(a) for a in (0x1a1444, 0x1a1448, 0x1a144c, 0x1a1458, 0x1a1450)]
    c['f1484'] = f32(0x1a1484)
    pending[0] = None

E.mu.hook_add(UC_HOOK_CODE, on_setup, begin=0x12b7ba, end=0x12b7ba)
E.mu.hook_add(UC_HOOK_CODE, on_alloc, begin=0x1136cc, end=0x1136cc)
E.mu.hook_add(UC_HOOK_CODE, on_fill, begin=0x12b900, end=0x12b900)

sent = [0]
def cb(vt, tk):
    cur[0] = vt
    if vt > 1.5 and not sent[0]:
        sent[0] = 1; E.keyq.extend([0x5000] * 10 + [0x1c0d])

try:
    T.go(secs, log=1.0, cb=cb)
finally:
    json.dump({'calls': calls, 'vt': cur[0]}, open(out, 'w'))
    print('%d setup calls' % len(calls), flush=True)
    for c in calls[:4]:
        print('vt %.2f struct %x hdr %r' % (c['vt'], c['struct'], c['hdr']), flush=True)
        print('   counts %r allocs %r' % (c.get('counts'), [(a['tag'], a['size']) for a in c.get('allocs', [])]), flush=True)
