# Reference run of the demo's second part (SCRIPT2.UNR on ALEX.XM), entered by a shortcut: the first dispatcher call of
# part 1 (0x113114 `call 0x111368`) is overwritten with `jmp 0x11311d`, the instruction after part 1's loop.  The menu,
# the start-up code, part 1's loads (SCRIPT.UNR, BEGIN.XM, the tables of 0x1103b8/0x110800/0x11082c/0x110e8c) and the
# start of BEGIN.XM run as in the original; none of part 1's scenes does.  From 0x11311d on everything is the EXE's own
# path.  So whatever part 1's scenes leave behind (heap layout, random-number state, texture cache, tick phase, script
# list indices) may differ from an uninterrupted run.
#
# Every page flip (0x180880) is written as it happens to OUT.pages (zlib, one after the other); OUT.json has the index
# (vt, order, row, offset, length, crc32), the dispatcher's moves, the camera calls, the 0x1159c0 blends and the SetCams.
# usage: part2ref.py SECONDS OUT [FIRST_VT LAST_VT]     (pages are stored only in [FIRST_VT, LAST_VT]; default all)
#
# Two more departures from a real run:
#   * GIRL's fade to black clears and reads the 0x2ee00-byte block [0x1a1290], which only part 1's scenes allocate.  Here
#     it is 0, and the driver's memset of it wipes low memory: the first capture died there (INT 0Dh, vt 249.29).  A
#     block outside the heap is supplied at 0x119b06 when the pointer is 0.
#   * JUMP=ORDER sets the module position when ALEX.XM starts, so the dispatcher runs through the earlier entries at once
#     and the capture reaches the last scenes sooner.  The particle random state at girl.exp's start is stored ('girl').
import sys, os, json, struct, zlib
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import tick as T, emucore as E
from unicorn import *
from unicorn.x86_const import *

secs = float(sys.argv[1]); out = sys.argv[2]
lo, hi = (float(sys.argv[3]), float(sys.argv[4])) if len(sys.argv) > 4 else (0.0, 1e9)
raw = lambda a, n: bytes(E.mu.mem_read(a, n))
u32 = lambda a: struct.unpack('<I', raw(a, 4))[0]
i32 = lambda a: struct.unpack('<i', raw(a, 4))[0]
f32 = lambda a: struct.unpack('<f', raw(a, 4))[0]
pos = lambda: (u32(0x172a46) & 0xffff, u32(0x172a4a) & 0xffff)

JUMP = os.environ.get('JUMP')
SPARE = 0x2f000000                                  # inside the emulated memory, far above the heap (0x4000000)

assert raw(0x113114, 5) == b'\xe8\x4f\xe2\xff\xff', raw(0x113114, 5).hex()
E.mu.mem_write(0x113114, b'\xeb\x07')               # jmp 0x11311d

cur = [0.0]; sent = [0]; lastcur = [None]; part2 = [0]; off = [0]
jumped = []; flips = []; moves = []; cams = []; blends = []; events = []
pages = open(out + '.pages', 'wb')

def hook(uc, a, s, u):
    vt = cur[0]
    if a == 0x180880:
        n = E.ireg('ECX')
        b = raw(E.ireg('ESI'), n) if n <= 2000000 else b''
        z = zlib.compress(b, 1) if part2[0] and lo <= vt <= hi else b''
        o, r = pos()
        flips.append([round(vt, 6), o, r, off[0], len(z), n, zlib.crc32(b) & 0xffffffff, len(cams), len(blends)])
        pages.write(z); off[0] += len(z)
    elif a == 0x111368:
        if JUMP and not jumped and any(e['what'] == 'music' for e in events) and pos() >= (0, 1):
            jumped.append(vt); E.mu.mem_write(0x172a46, struct.pack('<H', int(JUMP)))
        c = u32(0x1a1234)
        if c != lastcur[0]:
            lastcur[0] = c; e = 0x198790 + 20 * c; o, r = pos()
            m = {'vt': vt, 'cur': c, 'order': o, 'row': r, 'e_order': u32(e), 'e_row': u32(e + 4),
                 'start': u32(e + 8), 'loop': u32(e + 12), 'end': u32(e + 16), 'flips': len(flips)}
            moves.append(m)
            print('move vt %.3f cur %d at %d:%d entry %d:%d start %x loop %x end %x flips %d' % (vt, c, o, r, m['e_order'],
                  m['e_row'], m['start'], m['loop'], m['end'], len(flips)), flush=True)
    elif a == 0x11319e:
        part2[0] = 1; events.append({'vt': vt, 'what': 'part2'}); print('part 2 entered at vt %.3f' % vt, flush=True)
    elif a == 0x113222 and not any(e['what'] == 'music' for e in events):
        events.append({'vt': vt, 'what': 'music'}); print('ALEX.XM started at vt %.3f' % vt, flush=True)
    elif a == 0x119b06:
        if not u32(0x1a1290):
            E.mu.mem_write(0x1a1290, struct.pack('<I', SPARE)); print('fade block supplied at vt %.3f' % vt, flush=True)
    elif a == 0x118194:
        events.append({'vt': vt, 'what': 'girl', 'index': u32(0x19599c), 'seed': u32(0x195d7c)}); print(events[-1], flush=True)
    elif a == 0x11322b:
        events.append({'vt': vt, 'what': 'end'}); print('part 2 left at vt %.3f' % vt, flush=True)
    elif a == 0x110147:
        events.append({'vt': vt, 'what': 'setcam_after', 'ptr': u32(0x1a13e8), 'tick': i32(0x19437c), 'rate': f32(0x1a1288)})
    elif a == 0x1312d4:
        ptr = u32(0x1a13e8); base = u32(0x1a144c); o, r = pos()
        cams.append({'vt': vt, 'time': f32(E.ireg('ESP') + 4), 'tick': i32(0x19437c), 'rate': f32(0x1a1288),
                     'rec': (ptr - base) // 0x138 if ptr >= base else -1, 'o': o, 'r': r,
                     'ret': u32(E.ireg('ESP'))})
    elif a == 0x1159c0:
        blends.append({'vt': vt, 'tick': i32(0x19437c), 'eax': E.ireg('EAX'), 'edx': E.ireg('EDX'),
                       'ebx': E.ireg('EBX'), 'ecx': E.ireg('ECX'), 'ret': u32(E.ireg('ESP'))})

for a in (0x180880, 0x111368, 0x11319e, 0x113222, 0x11322b, 0x110147, 0x1312d4, 0x1159c0, 0x119b06, 0x118194):
    E.mu.hook_add(UC_HOOK_CODE, hook, begin=a, end=a)

def save():
    pages.flush()
    json.dump({'vt': cur[0], 'flips': flips, 'moves': moves, 'cams': cams, 'blends': blends, 'events': events},
              open(out + '.json.new', 'w'))
    os.replace(out + '.json.new', out + '.json')

nextsave = [20.0]
def cb(vt, tk):
    cur[0] = vt
    if vt > 1.5 and not sent[0]:
        sent[0] = 1; E.keyq.extend([0x5000] * 10 + [0x1c0d])
    if vt > nextsave[0]: nextsave[0] = vt + 10.0; save()       # so the comparison can start while this still runs

try:
    T.go(secs, log=5.0, cb=cb)
finally:
    save()
    print('done vt %.2f, %d flips, %d camera calls, %d blends' % (cur[0], len(flips), len(cams), len(blends)), flush=True)
