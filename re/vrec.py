# Exact-address write trace of one scene 1 frame: every heap write in 0x4000000..0x4200000 with its real address (not masked
# to the 0x60-byte record grid), plus a register/backtrace snapshot per writing EIP, plus the triangle records the drawer
# gets and the vertex records before/after the frame.  vertrace.py grouped by addr&0x3f, which cannot tell a vertex record
# field from a matrix cell; this one keeps the address so the fields can be attributed.
# usage: vrec.py SECONDS OUT.json [FROM_VT]
import sys, os, json, struct
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import tick as T, emucore as E
from unicorn import *
from unicorn.x86_const import *

secs = float(sys.argv[1]); out = sys.argv[2]
from_vt = float(sys.argv[3]) if len(sys.argv) > 3 else 20.0
LO, HI = 0x4000000, 0x4200000
u32 = lambda a: struct.unpack('<I', bytes(E.mu.mem_read(a, 4)))[0]
raw = lambda a, n: bytes(E.mu.mem_read(a, n))
PROBES = (0x130434, 0x1228cc, 0x131b00, 0x132118, 0x1322ac, 0x12e07c)
W = []
FIRST = {}
TRIS = []
FRAME = {'start': None, 'end': None}
cur = [0.0]; flips = [0]; state = [0]; sent = [0]

def bt():
    esp = E.ireg('ESP')
    words = struct.unpack('<48I', raw(esp, 192))
    return [w for w in words if 0x110000 <= w < 0x188000][:6]

def onwrite(uc, access, addr, size, val, u):
    if state[0] != 1:
        return
    eip = E.ireg('EIP')
    W.append([eip, addr, size, val & 0xffffffff])
    if eip not in FIRST:
        FIRST[eip] = {'bt': bt(), 'eax': E.ireg('EAX'), 'ebx': E.ireg('EBX'), 'ecx': E.ireg('ECX'),
                      'edx': E.ireg('EDX'), 'esi': E.ireg('ESI'), 'edi': E.ireg('EDI'), 'ebp': E.ireg('EBP'),
                      'esp': E.ireg('ESP')}

def dump_recs(tag):
    # the vertex records of the triangles collected so far, as hex, at two points in time
    res = []
    for t in TRIS:
        e = {'tri': t['tri'], 'recs': []}
        for p in t['recs']:
            ok = 0x10000 < p < 0x38000000
            e['recs'].append({'p': p, 'hex': raw(p, 0x60).hex() if ok else ''})
        res.append(e)
    return res

def hk(uc, a, s, u):
    if state[0] != 1:
        return
    if a == 0x131b00 and len(TRIS) < 24:
        tri = E.ireg('ESI')
        if 0x10000 < tri < 0x38000000:
            e = {'tri': tri, 'trihex': raw(tri, 0x54).hex(),
                 'recs': [u32(tri + o) for o in (0x30, 0x34, 0x38)],
                 'lists': {}}
            for o in (0x24, 0x28, 0x2c):
                p = u32(tri + o)
                e['lists']['%02x' % o] = {'p': p, 'hex': raw(p, 0x30).hex() if 0x10000 < p < 0x38000000 else ''}
            TRIS.append(e)
    elif a in (0x130434, 0x1228cc):
        k = '%x' % a
        n = sum(1 for x in TRIS if x.get('ctx') and k in x['ctx'])
        if n < 2:
            regs = {r: E.ireg(r) for r in ('EAX', 'EBX', 'ECX', 'EDX', 'ESI', 'EDI', 'EBP')}
            ctx = {'bt': bt(), 'regs': regs, 'dumps': {}}
            for r in ('EAX', 'EDX', 'ESI'):
                p = regs[r]
                if 0x10000 < p < 0x38000000:
                    ctx['dumps'][r] = {'p': p, 'hex': raw(p, 0x140).hex()}
            TRIS.append({'tri': None, 'recs': [], 'ctx': {k: ctx}})
    elif a == 0x12e07c and len(TRIS) < 30:
        TRIS.append({'tri': None, 'recs': [], 'ctx': {'12e07c': {'eax': E.ireg('EAX'), 'edx': E.ireg('EDX'), 'bt': bt()}}})

def flip(uc, a, s, u):
    flips[0] += 1
    if state[0] == 0 and cur[0] >= from_vt:
        state[0] = 1
        FRAME['start'] = {'flip': flips[0], 'vt': cur[0]}
        print('collecting from flip %d at vt %.3f' % (flips[0], cur[0]), flush=True)
    elif state[0] == 1:
        state[0] = 2
        FRAME['end'] = {'flip': flips[0], 'vt': cur[0], 'recs': dump_recs('end')}
        E.mu.emu_stop()

E.mu.hook_add(UC_HOOK_MEM_WRITE, onwrite, begin=LO, end=HI)
E.mu.hook_add(UC_HOOK_CODE, flip, begin=0x180880, end=0x180880)
for a in PROBES:
    E.mu.hook_add(UC_HOOK_CODE, hk, begin=a, end=a)

def cb(vt, tk):
    cur[0] = vt
    if vt > 1.5 and not sent[0]:
        sent[0] = 1; E.keyq.extend([0x5000] * 10 + [0x1c0d])

try:
    T.go(max(secs, from_vt + 2.0), log=1.0, cb=cb)
finally:
    json.dump({'vt': cur[0], 'flips': flips[0], 'frame': FRAME, 'writes': W,
               'writers': [{'eip': e, **v} for e, v in FIRST.items()],
               'start_recs': dump_recs('start'), 'tris': [t for t in TRIS if t.get('tri')],
               'ctx': [t['ctx'] for t in TRIS if t.get('ctx')]}, open(out, 'w'))
    print('done vt %.2f flips %d writes %d writers %d' % (cur[0], flips[0], len(W), len(FIRST)), flush=True)
