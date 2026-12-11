# 0x140270, the flat material's 0x200-byte shade table: 12 cdecl arguments and eax = destination, returning with
# `ret 0x30`.  It accumulates three float32 sums over 256 entries and packs each entry with 0x115242 (the float magic
# constants 0x194750 / 0x194754).  Called directly on fixed arguments, as in tex555ref.py:
#
#   args: (c95, c99, base_r, base_g, base_b, add_r, add_g, add_b, mul_r, mul_g, mul_b, power)
#
# usage: rampref.py OUT.json
import sys, os, json, struct
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import emucore as E
from unicorn import *
from unicorn.x86_const import *

STK = 0x500000; SENT = 0x4f0000; DST = 0x610000
E.mu.mem_write(SENT, b'\xf4' + b'\x00' * 3)
E.mu.mem_write(0x1959d8, struct.pack('<I', 0x00200000))
E.mu.reg_write(UC_X86_REG_FPCW, 0x127f)          # the demo's own control word: PC53, round to nearest


def f32(x): return struct.unpack('<f', struct.pack('<f', x))[0]
def bits(x): return struct.unpack('<I', struct.pack('<f', x))[0]


def call(func, args, eax, nwords=0x80):
    """cdecl call: [esp] = sentinel return, then the arguments; eax is set as the destination."""
    for i, a in enumerate(args):
        E.mu.mem_write(STK + 4 * (i + 1), struct.pack('<I', a & 0xffffffff))
    E.mu.mem_write(STK, struct.pack('<I', SENT))
    for r in ('EAX', 'EBX', 'ECX', 'EDX', 'ESI', 'EDI', 'EBP'):
        E.w(r, 0)
    E.w('EAX', eax)
    E.w('ESP', STK)
    E.mu.reg_write(UC_X86_REG_FPCW, 0x127f)
    E.mu.emu_start(func, SENT, count=2000000)


cases = []
# (c95, c99, base rgb, add rgb, ramp rgb, power) - cases that stay inside the clamp, that saturate it, and that never
# leave it (c95 past the end, so every factor is 0), with power 1 (linear) and 2 (the usual ramp).
specs = [
    (0.0, 256.0, (0.0, 0.0, 0.0), (0.0, 0.0, 0.0), (1.0, 1.0, 1.0), 1.0),
    (0.0, 256.0, (0.0, 0.0, 0.0), (0.5, 0.25, 0.125), (1.0, 1.0, 1.0), 2.0),
    (16.0, 240.0, (0.0625, 0.125, 0.25), (0.001953125, 0.00390625, 0.0078125), (3.0, 4.0, 5.0), 2.0),
    (300.0, 240.0, (0.5, 0.5, 0.5), (1.0, 1.0, 1.0), (1.0, 1.0, 1.0), 1.0),
    (0.0, 1.0, (0.25, 0.5, 0.75), (0.0, 0.0, 0.0), (0.0, 0.0, 0.0), 1.0),
    # three uneven cases, to check the rounding of the pack and the float32 narrowing of f
    (37.5, 191.25, (0.03125, 0.09375, 0.15625), (0.21875, 0.34375, 0.46875), (1.0, 2.0, 3.0), 0.5),
    (0.0, 255.0, (0.1, 0.2, 0.3), (0.7, 0.11, 0.13), (1.0, 1.0, 1.0), 3.0),
    (12.0, 137.0, (0.004, 0.006, 0.008), (0.9, 0.85, 0.8), (2.0, 2.0, 2.0), 0.7),
]

for c95, c99, base, add, mul, power in specs:
    floats = [c95, c99] + list(base) + list(add) + list(mul) + [power]
    E.mu.mem_write(DST, b'\xcd' * 0x200)
    call(0x140270, [bits(v) for v in floats], DST)
    raw = bytes(E.mu.mem_read(DST, 0x200))
    cases.append({'args': floats, 'words': list(struct.unpack('<%dH' % 0x100, raw)), 'raw': raw.hex()})

json.dump({'fpcw': 0x127f, 'cases': cases}, open(sys.argv[1], 'w'))
print('cases', len(cases), 'words', len(cases[0]['words']))
for c in cases:
    print(' args', [round(v, 6) for v in c['args']])
    print('  first 8', [hex(w) for w in c['words'][:8]], 'last 4', [hex(w) for w in c['words'][-4:]])
