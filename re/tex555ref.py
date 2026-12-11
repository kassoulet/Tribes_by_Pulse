# 0x136728, the 24-bit -> 16-bit row converter the texture loader 0x11d522 calls with eax = destination, edx = source,
# ebx = pixel count.  It is a pure routine (pusha/popa, no allocation), so it can be called directly on fixed rows:
#
#   out = ((r & 0xf8) << 8) | ((g & 0xfc) << 3) | (b >> 3)          stored as a 16-bit little-endian word
#
# Same harness style as matref.py.  usage: tex555ref.py OUT.json
import sys, os, json, struct, random
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import emucore as E
from unicorn import *

STK = 0x500000; SENT = 0x4f0000; SRC = 0x600000; DST = 0x610000
E.mu.mem_write(SENT, b'\xf4' + b'\x00' * 3)
E.mu.mem_write(0x1959d8, struct.pack('<I', 0x00200000))


def call(func, regs):
    E.mu.mem_write(STK, struct.pack('<I', SENT))
    for r in ('EAX', 'EBX', 'ECX', 'EDX', 'ESI', 'EDI', 'EBP'):
        E.w(r, 0)
    for r, v in regs.items():
        E.w(r, v)
    E.w('ESP', STK)
    E.mu.emu_start(func, SENT, count=400000)


rnd = random.Random(20261211)
cases = []
for n in (1, 2, 3, 5, 16, 64):
    src = bytes(rnd.randrange(256) for _ in range(3 * n))
    E.mu.mem_write(SRC, src)
    E.mu.mem_write(DST, b'\xcd' * (2 * n + 4))
    call(0x136728, {'EAX': DST, 'EDX': SRC, 'EBX': n})
    out = list(struct.unpack('<%dH' % n, bytes(E.mu.mem_read(DST, 2 * n))))
    cases.append({'n': n, 'src': list(src), 'out': out})
    # the guard word past the end must be untouched (the loop is `dec ebx / jne`)
    tail = bytes(E.mu.mem_read(DST + 2 * n, 4))
    assert tail == b'\xcd' * 4, tail

json.dump({'cases': cases}, open(sys.argv[1], 'w'))
print('cases', len(cases), 'pixels', sum(c['n'] for c in cases), '->', sys.argv[1])
