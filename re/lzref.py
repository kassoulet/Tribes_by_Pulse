# Reference decodes of every LZSS-packed ('2') entry of TRIBES.TP7, made by running the original's own decoder (0x11db00) under
# Unicorn on the entry's bytes, so the readable port (web/js/data/lz.js) can be checked against the original and not against itself.
# usage: lzref.py OUTDIR      -> OUTDIR/<NAME>.bin for each '2' entry of ../TRIBES.TP7 (~2 min for all 18)
import sys, os, struct
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, 'rc')); sys.path.insert(0, HERE)
import emucore as E
from unicorn import *
from unicorn.x86_const import *

BUF = 0x400000; DST = 0x600000; STK = 0x500000; SENT = 0x4f0000
E.mu.mem_write(SENT, b'\xf4')
E.mu.mem_write(DST, bytes(0x400000))
fin = [0]
def hk(uc, a, s, u):                 # popa at 0x11dc3f ends the decoder; record the output end before it restores edi
    fin[0] = E.ireg('EDI') - DST
E.mu.hook_add(UC_HOOK_CODE, hk, begin=0x11dc3f, end=0x11dc3f)

def decode(d):
    E.mu.mem_write(BUF, d)
    E.w('ESP', STK); E.mu.mem_write(STK, struct.pack('<I', SENT))
    E.w('EAX', BUF); E.w('EBX', len(d)); E.w('EDX', DST); fin[0] = 0
    E.mu.emu_start(0x11db00, SENT, count=4000000000)
    return bytes(E.mu.mem_read(DST, fin[0]))

out = sys.argv[1]; os.makedirs(out, exist_ok=True)
d = open(os.path.join(os.path.dirname(HERE), 'TRIBES.TP7'), 'rb').read()
p = 0x18
while True:
    end = struct.unpack_from('<I', d, p - 4)[0]
    t = d[p:p + 1].decode(); nm = d[p + 1:d.index(0, p)].decode(); ds = d.index(0, p) + 1
    if t == '2':
        o = decode(d[ds:end])
        open(os.path.join(out, nm + '.bin'), 'wb').write(o)
        print('%-14s %8d -> %8d' % (nm, end - ds, len(o)), flush=True)
    if end >= len(d) - 1: break
    p = end + 0x18
