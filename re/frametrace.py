# One frame of scene 1, traced: for each probe, how often it runs and the first few backtraces (return addresses on the
# stack that land in the code object), plus - at the triangle entry 0x131b00 - the triangle record and the three vertex
# records it is handed, and the camera record.  This is the ground truth a readable renderer port has to reproduce.
# usage: frametrace.py SECONDS OUT.json [FROM_VT]
import sys, os, json, struct
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import tick as T, emucore as E
from unicorn import *
from unicorn.x86_const import *

secs = float(sys.argv[1]); out = sys.argv[2]
from_vt = float(sys.argv[3]) if len(sys.argv) > 3 else 18.0
u32 = lambda a: struct.unpack('<I', bytes(E.mu.mem_read(a, 4)))[0]
u16 = lambda a: struct.unpack('<H', bytes(E.mu.mem_read(a, 2)))[0]
u8 = lambda a: E.mu.mem_read(a, 1)[0]
raw = lambda a, n: bytes(E.mu.mem_read(a, n))

PROBES = {              # address -> label
    0x130434: 'mesh update',
    0x1312d4: 'camera/scene update',
    0x131b00: 'triangle entry',
    0x131f80: 'draw material 0x6c=1?',
    0x132118: 'draw material 0x6c=3',
    0x1322ac: 'draw material 0x6c=4',
    0x144378: 'span: init',
    0x1451b7: 'span loop A',
    0x145eb7: 'span loop B',
    0x142370: '2d: begin',
    0x142ddc: '2d: end',
    0x1228cc: 'object draw',
    0x15ad14: 'queue insert caller',
    0x132608: '2d pass',
    0x142870: 'span: setup',
    0x145380: 'span: clip',
}
cnt = {a: 0 for a in PROBES}
stacks = {a: [] for a in PROBES}
tridump = []
cur = [0.0]; flips = [0]; state = [0]; sent = [0]; sign = [0]

def bt():
    esp = E.ireg('ESP')
    words = struct.unpack('<64I', raw(esp, 256))
    return [w for w in words if 0x110000 <= w < 0x188000][:8]

def hk(uc, a, s, u):
    if state[0] != 1:
        return
    cnt[a] += 1
    if len(stacks[a]) < 4:
        stacks[a].append({'bt': bt(), 'eax': E.ireg('EAX'), 'edx': E.ireg('EDX'),
                          'ebx': E.ireg('EBX'), 'ecx': E.ireg('ECX')})
    if a == 0x131b00 and len(tridump) < 10:
        tri = E.ireg('ESI'); e = {'tri': tri, 'mat': E.ireg('EDX'), 'flags': E.ireg('EBX'), 'fn': E.ireg('ECX'),
                                  'trihex': raw(tri, 0x54).hex(), 'verts': []}
        for o in (0x30, 0x34, 0x38):
            p = u32(tri + o)
            e['verts'].append({'p': p, 'hex': raw(p, 0x60).hex() if 0x10000 < p < 0x38000000 else '',
                               'x': struct.unpack('<f', raw(p + 0x2c, 4))[0] if 0x10000 < p < 0x38000000 else None,
                               'y': struct.unpack('<f', raw(p + 0x30, 4))[0] if 0x10000 < p < 0x38000000 else None})
        cam = u32(0x1a13e8)
        e['cam'] = cam
        e['camhex'] = raw(cam, 0x138).hex() if 0x10000 < cam < 0x38000000 else ''
        tridump.append(e)

def flip(uc, a, s, u):
    flips[0] += 1
    if state[0] == 0 and cur[0] >= from_vt:
        state[0] = 1
        print('collecting from flip %d at vt %.3f' % (flips[0], cur[0]), flush=True)
    elif state[0] == 1:
        state[0] = 2
        E.mu.emu_stop()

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
    json.dump({'vt': cur[0], 'flips': flips[0],
               'probes': {PROBES[a]: {'addr': a, 'count': cnt[a], 'stacks': stacks[a]} for a in PROBES},
               'tris': tridump}, open(out, 'w'))
    print('done vt %.2f flips %d' % (cur[0], flips[0]), flush=True)
    for a in PROBES:
        if cnt[a]:
            print('  %-28s %08x %6d  bt %s' % (PROBES[a], a, cnt[a], ' '.join('%x' % x for x in (stacks[a][0]['bt'] if stacks[a] else []))), flush=True)
