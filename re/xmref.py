# What the demo's own XM loader decodes, dumped pattern by pattern.
#
# 0x177e.. is the pattern loader: it reads a 9-byte pattern header into 0x177d32, allocates `rows*channels*5 + 0xc`
# for the decoded cells and `size` for the packed source, reads the source, then decodes cells (0x178188) into
# 5-byte cells until the destination is full.  Hooking 0x1781ec (right after the cell loop) gives, for every pattern
# it loads: the pattern number, the 9 header bytes, how many source bytes the decode actually consumed, and every
# decoded cell - i.e. the ground truth for both the packing and the effect columns.
#
# usage: xmref.py OUT.json [SECS]
import sys, os, json
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import tick as T, emucore as E
from unicorn import *
from unicorn.x86_const import *

out = sys.argv[1]
secs = float(sys.argv[2]) if len(sys.argv) > 2 else 6.0
raw = lambda a, n: bytes(E.mu.mem_read(a, n))
u16 = lambda a: E.u32(a) & 0xffff
pats = []
stop = [False]

def hook(uc, addr, s, u):
    n = u16(0x177d1e)                    # the pattern being decoded
    hdr = raw(0x177d32, 9)
    dst = E.u32(0x177d22); dsize = E.u32(0x177d2a)
    src = E.u32(0x177d2e)
    used = E.ireg('ESI') - src
    cells = raw(dst, dsize)
    pats.append({'n': n, 'hdr': hdr.hex(), 'used': used, 'src': src, 'dsize': dsize,
                 'cells': cells.hex(), 'channels': u16(0x17c82e), 'rows': u16(0x177d37),
                 'size': u16(0x177d39), 'srcstart': src})
    if len(pats) >= 40:
        stop[0] = True
        E.mu.emu_stop()

E.mu.hook_add(UC_HOOK_CODE, hook, begin=0x1781ec, end=0x1781ec)

sent = [0]
def cb(vt, tk):
    if vt > 1.5 and not sent[0]:
        sent[0] = 1; E.keyq.extend([0x5000] * 10 + [0x1c0d])

try:
    T.go(secs, log=1.0, cb=cb)
finally:
    json.dump({'pats': pats}, open(out, 'w'))
    print('%d patterns dumped' % len(pats))
    for p in pats[:6]:
        print('pat %2d hdr %s used %d declared %d channels %d rows %d cells %d' %
              (p['n'], p['hdr'], p['used'], p['size'], p['channels'], p['rows'], len(p['cells']) // 2))
