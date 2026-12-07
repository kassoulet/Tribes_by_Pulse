# Run the original's LZSS decoder (0x11db00) on one TP7 entry, directly, and log its own match copies.
# usage: lzprobe.py FILE [NLOG]   -> writes decoded bytes to stdout, log to stderr
import sys, os, struct
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, 'rc')); sys.path.insert(0, HERE)
import emucore as E
from unicorn import *
from unicorn.x86_const import *

path = sys.argv[1]; NLOG = int(sys.argv[2]) if len(sys.argv) > 2 else 60
d = open(path, 'rb').read()
BUF = 0x400000; DST = 0x600000; STK = 0x500000; SENT = 0x4f0000
E.mu.mem_write(BUF, d)
E.mu.mem_write(DST, bytes(0x400000))
E.mu.mem_write(SENT, b'\xf4')
E.w('ESP', STK); E.mu.mem_write(STK, struct.pack('<I', SENT))
E.w('EAX', BUF); E.w('EBX', len(d)); E.w('EDX', DST)
log = []
def hk(uc, a, s, u):
    if a == 0x11dbf5:                       # match copy: bx = signed distance, cl = length
        off = E.ireg('EDI') - DST
        bx = E.ireg('EBX') & 0xffff
        if bx & 0x8000: bx -= 0x10000
        log.append(('m', off, bx, E.ireg('ECX') & 0xffff))
    elif a == 0x11dc0f:                     # literal copy
        log.append(('l', E.ireg('EDI') - DST, E.mu.mem_read(E.ireg('ESI'), 1)[0], 0))
fin=[0]
def hk2(uc, a, s, u):
    fin[0] = E.ireg('EDI') - DST
E.mu.hook_add(UC_HOOK_CODE, hk2, begin=0x11dc3f, end=0x11dc3f)
for pc in (0x11dbf5, 0x11dc0f):
    E.mu.hook_add(UC_HOOK_CODE, hk, begin=pc, end=pc)
try:
    E.mu.emu_start(0x11db00, SENT, count=2000000000)
except UcError as e:
    sys.stderr.write('stop %s eip=%x\n' % (e, E.ireg('EIP')))
n = fin[0]
sys.stderr.write('%s: %d bytes decoded, esi consumed %d/%d\n' % (path, n, E.ireg('ESI') - BUF, len(d)))
for k, rec in enumerate(log[:NLOG]):
    sys.stderr.write('%3d %s off=%d %s\n' % (k, rec[0], rec[1], ('dist=%d len=%d' % (rec[2], rec[3])) if rec[0] == 'm' else 'byte=%02x' % rec[2]))
sys.stderr.write('total codes logged %d, matches reading before the output start: %d\n' % (len(log), sum(1 for r in log if r[0] == 'm' and -r[2] > r[1])))
if os.environ.get('LZJSON'): import json; json.dump(log, open(os.environ['LZJSON'], 'w'))
sys.stdout.buffer.write(bytes(E.mu.mem_read(DST, n)))
