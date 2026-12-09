# The 0xf4-byte light records as the fill 0x12d283 leaves them (records + their key arrays) and as the scene walk
# 0x132606 reads them, plus the light loop's own numbers (the transform at 0x13285e..0x1328d5, the projection
# 0x14c718, the size clamp 0x132924, the screen fields the entry body writes at 0x1328ff..0x132921 and the bucket).
#
# re/keyrec.py found the fill and logged its 29 stores but never reached the walk (17 s is too early).  This probe
# covers both ends: it dumps the array right after the fill's last store (0x12d4e3) with every record's key array, and
# then, at each walk, the records and the light loop's per-record values.
#
# usage: lightref.py SECONDS OUT.json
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
arr = [0]; cnt = [0]
fills = []          # one entry per scene setup: the records and their key arrays
walks = []          # one entry per 0x132606 call: the records + the light loop's numbers
lights = []         # per light-loop record: what the loop computed
sent = [0]; state = {'walk': 0}

def on_setup(uc, addr, s, u):
    c = u32(0x1a147c)
    if c and not arr[0]:
        cnt[0] = c
        arr[0] = u32(0x1a1458)

def records():
    recs = []
    for k in range(cnt[0]):
        b = raw(arr[0] + k * 0xf4, 0xf4)
        n = struct.unpack('<I', b[0x58:0x5c])[0]
        kp = struct.unpack('<I', b[0x60:0x64])[0]
        keys = raw(kp, (n + 3) * 0x34).hex() if 0x100000 < kp < 0x14000000 else None
        recs.append({'hex': b.hex(), 'keys': keys})
    return recs

def on_filled(uc, addr, s, u):
    if not arr[0]:
        return
    fills.append({'vt': round(cur[0], 4), 'arr': arr[0], 'count': cnt[0], 'records': records()})

warned = [0]

def guard(where, fn):
    # a probe read that lands outside the mapped image must not kill the run: report it once and go on
    def run(uc, addr, s, u):
        try:
            fn(uc, addr, s, u)
        except Exception as e:
            if warned[0] < 4:
                warned[0] += 1
                try:
                    regs = {r: E.ireg(r) for r in ('EAX', 'EBX', 'ECX', 'EDX', 'ESP', 'EBP')}
                except Exception:
                    regs = {}
                print('probe %s failed at vt %.3f pc %#x: %r %s' % (where, cur[0], addr, e,
                      ' '.join('%s=%#x' % kv for kv in regs.items())), flush=True)
    return run

def on_walk(uc, addr, s, u):
    if not arr[0]:
        return
    if len(walks) >= 6:
        return
    state['walk'] = 1
    walks.append({'vt': round(cur[0], 4), 'stamp': u32(0x1a13ec), 'ctx': E.ireg('EAX'), 'edx': E.ireg('EDX'),
                  'records': records(),
                  'globals': {'f4': f32(0x1a13f4), 'f8': f32(0x1a13f8), 'fc': f32(0x1a13fc), '100': f32(0x1a1400),
                              'dc': f32(0x1a13dc), 'e0': f32(0x1a13e0), '1464': f32(0x1a1464),
                              'w24': u32(E.ireg('EAX') + 0x24), 'h28': u32(E.ireg('EAX') + 0x28),
                              'stride2c': u32(E.ireg('EAX') + 0x2c), 'buf': u32(E.ireg('EAX') + 0x4),
                              'near': f32(0x1a1404),
                              '988': f32(0x1a1498), '99c': f32(0x1a149c), '488': u32(0x1a1488),
                              'arr': u32(0x1a1458), 'cnt': u32(0x1a147c)},
                  'ctxfields': {hex(off): f32(E.ireg('EAX') + off) for off in
                                (0x24, 0x28, 0x2c, 0x38, 0x3c, 0xa8, 0xac, 0xb0, 0xb8, 0xbc, 0xc0, 0xc8, 0xcc, 0xd0,
                                 0xd8, 0xdc, 0xe0)}})

def on_light(uc, addr, s, u):
    # 0x13298f: the light loop's insert, just before 0x1325b4.  ebx = the 0xf4 record, ecx = the new node, esp = the
    # function's local frame (the projection's stack work at +0x18..+0x3c).
    if len(lights) >= 400:
        return
    esp = E.ireg('ESP'); ecx = E.ireg('ECX')
    # at 0x13298f eax = ecx = the node and ebx holds the depth key's bits, so the record comes from the node's +0x4
    ebx = u32(ecx + 4)
    ctx = u32(esp + 0xa0)
    lights.append({
        'vt': round(cur[0], 4), 'stamp': u32(0x1a13ec), 'rec': ebx, 'node': ecx, 'ctx': ctx,
        'kind': u32(ecx), 'obj': u32(ecx + 4), 'bucket': u32(ecx + 8),
        'pos': [f32(ebx + 0x14), f32(ebx + 0x18), f32(ebx + 0x1c)],
        'out': [f32(ebx + 0x44), f32(ebx + 0x48), f32(ebx + 0x4c), f32(ebx + 0x50)],
        'stack': {hex(o): [u32(esp + o), f32(esp + o)] for o in (0x18, 0x1c, 0x20, 0x24, 0x28)},
        'flags': u32(esp + 0x3c),
        # the constants are live by the time the light loop runs (the walk entry is before they are computed)
        'globals': {'1464': f32(0x1a1464), 'f4': f32(0x1a13f4), 'f8': f32(0x1a13f8), 'fc': f32(0x1a13fc),
                    '100': f32(0x1a1400), 'dc': f32(0x1a13dc), 'e0': f32(0x1a13e0), 'near': f32(0x1a1404),
                    '988': f32(0x1a1498), '99c': f32(0x1a149c), 'stamp': u32(0x1a13ec),
                    'w24': u32(ctx + 0x24), 'h28': u32(ctx + 0x28), 'stride2c': u32(ctx + 0x2c),
                    'buf': u32(ctx + 0x4)},
        'mat': [f32(ctx + 0xa8 + 4 * i) for i in range(16)],
        'ctxw': f32(ctx + 0x24), 'ctxh': f32(ctx + 0x28),
    })

E.mu.hook_add(UC_HOOK_CODE, on_setup, begin=0x12b900, end=0x12b900)
firstpcs = {}

def on_any(uc, addr, s, u):
    # nothing in the code object calls 0x132606 (no `call 0x132606` anywhere): the walk is reached through a pointer, and
    # this records which addresses of the walk first execute, so its real entry shows up
    if addr not in firstpcs and len(firstpcs) < 80:
        firstpcs[addr] = round(cur[0], 3)
        print('pc %#x first at vt %.3f' % (addr, firstpcs[addr]), flush=True)

# 0x132606 (`mov eax,eax`, a 2-byte pad) never executes: the pointer the demo calls holds 0x132608, which the range hook
# below showed as the first address of the walk to run.  Hook that one for the walk dumps.
E.mu.hook_add(UC_HOOK_CODE, guard('walk', on_walk), begin=0x132608, end=0x132608)
E.mu.hook_add(UC_HOOK_CODE, guard('any', on_any), begin=0x1325b4, end=0x132c02)
E.mu.hook_add(UC_HOOK_CODE, guard('light', on_light), begin=0x13298f, end=0x13298f)
E.mu.hook_add(UC_HOOK_CODE, guard('fill', on_filled), begin=0x12d4e3, end=0x12d4e3)

def cb(vt, tk):
    cur[0] = vt
    if vt > 1.5 and not sent[0]:
        sent[0] = 1; E.keyq.extend([0x5000] * 10 + [0x1c0d])

T.go(secs, log=1.0, cb=cb)

json.dump({'arr': arr[0], 'count': cnt[0], 'fills': fills, 'walks': walks, 'lights': lights,
           'firstpcs': {hex(k): v for k, v in firstpcs.items()}, 'vt': cur[0]}, open(out, 'w'))
print('array %#x count %d, %d fills, %d walks, %d light records -> %s' %
      (arr[0], cnt[0], len(fills), len(walks), len(lights), out), flush=True)
for f in fills:
    print('  fill at vt %.3f: %d records' % (f['vt'], len(f['records'])), flush=True)
for w in walks:
    print('  walk at vt %.3f stamp %#x ctx %#x: %d records' % (w['vt'], w['stamp'], w['ctx'], len(w['records'])),
          flush=True)
