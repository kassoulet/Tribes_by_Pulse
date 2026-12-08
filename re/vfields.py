# Per-record field trace of one scene-1 frame: every write that lands inside a 0x60-byte vertex record that the draw
# stage uses, keyed by (record, offset), with the writing EIP, the old and the new value, and the record's contents at
# the start and the end of the frame.  Records are discovered at the triangle entry 0x131b00 (the three pointers at
# [tri+0x30], [tri+0x34], [tri+0x38]); writes are also collected for the records' heap neighbours by watching
# 0x4000000..0x4210000 for a backtrace per writer.  usage: vfields.py SECONDS OUT.json [FROM_VT]
import sys, os, json, struct
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import tick as T, emucore as E
from unicorn import *
from unicorn.x86_const import *

secs = float(sys.argv[1]); out = sys.argv[2]
FIELDS = int(os.environ.get('VFIELDS', '1'))
from_vt = float(sys.argv[3]) if len(sys.argv) > 3 else 20.0
LO, HI = 0x4000000, 0x4210000
u32 = lambda a: struct.unpack('<I', bytes(E.mu.mem_read(a, 4)))[0]
raw = lambda a, n: bytes(E.mu.mem_read(a, n))
recset = {}          # byte address -> record base
recs = []            # record bases, in discovery order
W = []
FIRST = {}
SNAP = {}

def bt():
    esp = E.ireg('ESP')
    words = struct.unpack('<48I', raw(esp, 192))
    return [w for w in words if 0x110000 <= w < 0x188000][:6]

def addrec(p):
    if 0x10000 < p < 0x38000000 and p not in recs:
        recs.append(p)
        for i in range(0x60):
            recset[p + i] = p

def onwrite(uc, access, addr, size, val, u):
    base = recset.get(addr)
    if base is None:
        return
    off = addr - base
    if off >= 0x18 and not (off in (0x24, 0x28) and FIELDS == 2):
        return
    eip = E.ireg('EIP')
    old = int.from_bytes(raw(addr, size), 'little')
    W.append([base, off, size, old, val & 0xffffffff, eip])
    if eip not in FIRST:
        FIRST[eip] = {'bt': bt(), 'eax': E.ireg('EAX'), 'ebx': E.ireg('EBX'), 'ecx': E.ireg('ECX'),
                      'edx': E.ireg('EDX'), 'esi': E.ireg('ESI'), 'edi': E.ireg('EDI'),
                      'esp': E.ireg('ESP'), 'ebp': E.ireg('EBP')}

def hk(uc, a, s, u):
    if a == 0x131b00:
        tri = E.ireg('ESI')
        if 0x10000 < tri < 0x38000000:
            for o in (0x30, 0x34, 0x38):
                addrec(u32(tri + o))

state = [0]; cur = [0.0]; flips = [0]; sent = [0]

def flip(uc, a, s, u):
    flips[0] += 1
    if state[0] == 0 and cur[0] >= from_vt:
        state[0] = 1
        print('frame starts at vt %.3f (flip %d)' % (cur[0], flips[0]), flush=True)
    elif state[0] == 1:
        state[0] = 2
        SNAP['end'] = {('%x' % p): raw(p, 0x60).hex() for p in recs}
        E.mu.emu_stop()
    elif state[0] == 2:
        pass

E.mu.hook_add(UC_HOOK_MEM_WRITE, onwrite, begin=LO, end=HI)
E.mu.hook_add(UC_HOOK_CODE, flip, begin=0x180880, end=0x180880)
E.mu.hook_add(UC_HOOK_CODE, hk, begin=0x131b00, end=0x131b00)

def cb(vt, tk):
    cur[0] = vt
    if vt > 1.5 and not sent[0]:
        sent[0] = 1; E.keyq.extend([0x5000] * 10 + [0x1c0d])

try:
    T.go(max(secs, from_vt + 2.0), log=1.0, cb=cb)
finally:
    json.dump({'vt': cur[0], 'flips': flips[0], 'recs': ['%x' % p for p in recs], 'writes': W,
               'writers': [{'eip': e, **v} for e, v in FIRST.items()], 'end': SNAP.get('end', {})},
              open(out, 'w'))
    print('done vt %.2f flips %d: %d records, %d field writes, %d writers'
          % (cur[0], flips[0], len(recs), len(W), len(FIRST)), flush=True)
