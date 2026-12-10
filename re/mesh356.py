# Who writes the mesh record's +0x356 word?
#
# The object fill stores 0xffff there (0x12bc18), yet both captures end up with 0x0020 / 0x0000 / 0x0021 / 0x0003 ...
# (the dword at +0x354 is (word << 16) | mesh index, so the word is the high half).  The listing has exactly one other
# writer, 0x147d6e, and this probe settles whether that is the one: it watches every write into the two bytes and logs
# the writing instruction with the value, so the answer is measured rather than read off the code.
#
# usage: mesh356.py SECONDS [OUT.json]
import sys, os, json, struct
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import tick as T, emucore as E
from unicorn import *
from unicorn.x86_const import *

secs = float(sys.argv[1]); out = sys.argv[2] if len(sys.argv) > 2 else None
raw = lambda a, n: bytes(E.mu.mem_read(a, n))
u32 = lambda a: struct.unpack('<I', raw(a, 4))[0]

watch = {}          # address of each mesh's +0x356 -> mesh index
log = []
cur = [0.0]; sent = [0]


def on_fill_head(uc, addr, s, u):
    base = u32(0x1a1444)
    n = u32(0x1a1470)
    watch.clear()
    for i in range(min(n, 64)):
        watch[base + i * 0x358 + 0x356] = i


def on_write(uc, access, addr, size, value, u):
    # the word is written as two bytes, one word or a dword covering it; catch all three
    for a, i in watch.items():
        if addr <= a + 1 and addr + size > a:
            log.append({'vt': round(cur[0], 3), 'pc': E.ireg('EIP'), 'mesh': i, 'addr': a, 'at': addr,
                        'before': struct.unpack('<H', raw(a, 2))[0], 'value': value, 'size': size})


def cb(vt, tk):
    cur[0] = vt
    if vt > 1.5 and not sent[0]:
        sent[0] = 1; E.keyq.extend([0x5000] * 10 + [0x1c0d])


E.mu.hook_add(UC_HOOK_CODE, on_fill_head, begin=0x12b900, end=0x12b900)
E.mu.hook_add(UC_HOOK_MEM_WRITE, on_write)
T.go(secs, log=20.0, cb=cb)

print('%d writes into the +0x356 words' % len(log), flush=True)
for e in log[:40]:
    print('  vt %7.3f  pc %#x  mesh %2d  at %#x +%d  before %#06x  wrote %#x (%d byte%s)' %
          (e['vt'], e['pc'], e['mesh'], e['at'], e['at'] - e['addr'], e['before'], e['value'], e['size'],
           '' if e['size'] == 1 else 's'), flush=True)
if out:
    json.dump(log, open(out, 'w'))
