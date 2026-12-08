# Targeted writer capture for the object-space half of the vertex records.  The broad write hook is far too slow over
# seconds of emulation, so hooks are installed on the watched records only (one 0x18-byte range per record, plus +0x24
# and +0x28 if asked) and only while the virtual clock is inside [FROM_VT, TO_VT].
# usage: vorigin.py SECONDS OUT.json TARGETS.json FROM_VT TO_VT [FIELDS]
#   FIELDS: "obj" (default, +0x00..+0x17) or "all" (+0x00..+0x5f)
import sys, os, json, struct
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import tick as T, emucore as E
from unicorn import *
from unicorn.x86_const import *

secs = float(sys.argv[1]); out = sys.argv[2]; tg = json.load(open(sys.argv[3]))
lo_vt = float(sys.argv[4]); hi_vt = float(sys.argv[5])
mode = sys.argv[6] if len(sys.argv) > 6 else 'obj'
raw = lambda a, n: bytes(E.mu.mem_read(a, n))
WATCH = [int(x, 16) for x in tg]
W = []; H = []; FIRST = {}; ARMED = [False]
cur = [0.0]; flips = [0]; sent = [0]
RANGES = [(0x00, 0x17)] if mode == 'obj' else [(0x00, 0x5f), (0x24, 0x27), (0x28, 0x2b)]

def bt():
    esp = E.ireg('ESP')
    words = struct.unpack('<64I', raw(esp, 256))
    return [w for w in words if 0x110000 <= w < 0x188000][:6]

def onwrite(uc, access, addr, size, val, u):
    eip = E.ireg('EIP')
    old = int.from_bytes(raw(addr, size), 'little')
    # which watched record / offset
    best = None
    for b in WATCH:
        if b <= addr < b + 0x60:
            best = b; break
    if best is None:
        return
    d = addr - best
    W.append([best, d, size, old, val & 0xffffffff, eip, round(cur[0], 3)])
    if eip not in FIRST:
        FIRST[eip] = {'bt': bt(), 'eax': E.ireg('EAX'), 'ebx': E.ireg('EBX'), 'ecx': E.ireg('ECX'),
                      'edx': E.ireg('EDX'), 'esi': E.ireg('ESI'), 'edi': E.ireg('EDI'),
                      'ebp': E.ireg('EBP'), 'esp': E.ireg('ESP'), 'vt': round(cur[0], 3)}

def arm():
    if ARMED[0]:
        return
    ARMED[0] = True
    for b in WATCH:
        for a, z in RANGES:
            for addr in range(b + a, b + z + 1, 4):
                h = E.mu.hook_add(UC_HOOK_MEM_WRITE, onwrite, begin=addr, end=addr + 3)
                H.append(h)
    print('armed %d hooks at vt %.3f' % (len(H), cur[0]), flush=True)

def disarm():
    if not ARMED[0]:
        return
    ARMED[0] = False
    for h in H:
        E.mu.hook_del(h)
    H.clear()
    print('disarmed at vt %.3f: %d writes' % (cur[0], len(W)), flush=True)

def flip(uc, a, s, u):
    flips[0] += 1
    if cur[0] >= secs - 0.05:
        E.mu.emu_stop()

E.mu.hook_add(UC_HOOK_CODE, flip, begin=0x180880, end=0x180880)

def cb(vt, tk):
    cur[0] = vt
    if lo_vt <= vt <= hi_vt:
        arm()
    elif ARMED[0]:
        disarm()
    if vt > 1.5 and not sent[0]:
        sent[0] = 1; E.keyq.extend([0x5000] * 10 + [0x1c0d])

try:
    T.go(max(secs, 2.0), log=1.0, cb=cb)
finally:
    disarm()
    json.dump({'vt': cur[0], 'flips': flips[0], 'writes': W,
               'writers': [{'eip': e, **v} for e, v in FIRST.items()]}, open(out, 'w'))
    print('done vt %.2f flips %d: %d writes, %d writers' % (cur[0], flips[0], len(W), len(FIRST)), flush=True)
