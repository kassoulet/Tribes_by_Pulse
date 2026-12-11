# What 0x140270 and 0x115242 do once a colour passes 1.0, and what the exponent argument really is.
#
# re/rampref.py calls 0x140270 with float powers (1.0, 2.0, 0.5, 0.7) for its 12th argument, which is why its tables
# went to 0 after a few entries: that argument is NOT a float.  The loop at 0x1402ce calls 0x11a8fc with eax = the raw
# argument dword, and 0x11a8fc is integer exponentiation by squaring (`shr eax,1` / `fmul` / `shr eax,1` / `jne`), so a
# float bit pattern becomes an exponent of ~1.06e9.  The flat path's call site (0x12e9bd) pushes `mov al,[ebp+0x94]` as
# that argument: a one-byte integer count.  So this probe feeds integers.
#
# Per entry it dumps, from the original's own frame at the pack call (0x14048f, just before the two `fld`s that feed
# 0x115242), the three float32 colours, the ramp value and the i counter, and after the call the packed word.  It also
# runs a Python model of the listing (0x140270's two loops plus 0x11a8fc and 0x115242) against every entry.
#
# usage: rampdeep.py OUT.json [CASES.json]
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

raw = lambda a, n: bytes(E.mu.mem_read(a, n))
f32 = lambda x: struct.unpack('<f', struct.pack('<f', x))[0]
bits = lambda x: struct.unpack('<I', struct.pack('<f', x))[0]


def call(func, args, eax, n=4000000):
    """cdecl call: [esp] = sentinel return, then the arguments; eax is set as the destination."""
    for i, a in enumerate(args):
        E.mu.mem_write(STK + 4 * (i + 1), struct.pack('<I', a & 0xffffffff))
    E.mu.mem_write(STK, struct.pack('<I', SENT))
    for r in ('EAX', 'EBX', 'ECX', 'EDX', 'ESI', 'EDI', 'EBP'):
        E.w(r, 0)
    E.w('EAX', eax)
    E.w('ESP', STK)
    E.mu.reg_write(UC_X86_REG_FPCW, 0x127f)
    E.mu.emu_start(func, SENT, count=n)


# ---- the per-entry dump ----
entries = []


def pre(uc, a, s, u):
    rsp = E.ireg('ESP')
    # [esp+0x434] is already incremented (0x14041b) when the pack is reached, and the fmuls read [esp+4*(i-1)]:
    # this iteration is the ramp's entry i-1.
    i = struct.unpack('<i', raw(rsp + 0x434, 4))[0] - 1
    if not 0 <= i < 256:
        return
    r, g, b = struct.unpack('<3f', raw(rsp + 0x400, 12))
    ramp = struct.unpack('<f', raw(rsp + 4 * i, 4))[0]
    entries.append({'i': i, 'ramp': ramp, 'r': r, 'g': g, 'b': b})


def post(uc, a, s, u):
    if entries:
        entries[-1]['word'] = E.ireg('EAX') & 0xffff


E.mu.hook_add(UC_HOOK_CODE, pre, begin=0x14048f, end=0x14048f)
E.mu.hook_add(UC_HOOK_CODE, post, begin=0x14049b, end=0x14049b)


# ---- Python model of 0x11a8fc / 0x115242 / 0x140270 ----
def pow_int(x, n):
    """0x11a8fc: integer power by squaring.  Entry: st0 = x, st1 = 1.0 (the routine `fld`s 1.0 and swaps)."""
    base = x
    acc = 1.0
    e = n & 0xffffffff
    cf = e & 1
    e >>= 1
    while True:
        if cf:
            acc *= base
        base *= base
        cf = e & 1
        e >>= 1
        if e == 0:
            break
    return acc * base


MAGIC_R = 211106232532992.0        # 0x194750, 3 * 2**46 -> low dword counts 1/32
MAGIC_G = 105553116266496.0        # 0x194754, 3 * 2**45 -> low dword counts 1/64


def low_dword(v):
    return struct.unpack('<I', struct.pack('<d', v)[:4])[0]


def pack(r, g, b):
    """0x115242: (st0, st1, st2) = (r, g, b) -> word.

    The three magic-double adds are r+=0x194750 (1/32 steps), g+=0x194754 (1/64 steps), b+=0x194750; the fstp order
    puts r in [0x194734] (5 bits at 11), g in [0x19473c] (6 bits at 5) and b in [0x194744] (5 bits at 0), each
    compared unsigned against 0x1f / 0x3f / 0x1f and clamped to it.  So it is RGB565: red 5, green 6, blue 5."""
    ir, ig, ib = low_dword(r + MAGIC_R), low_dword(g + MAGIC_G), low_dword(b + MAGIC_R)
    if ir > 0x1f: ir = 0x1f
    if ig > 0x3f: ig = 0x3f
    if ib > 0x1f: ib = 0x1f
    return ((ir << 11) | (ig << 5) | ib) & 0xffff


def table(c95, c99, base, add, mul, n):
    ramp = []
    t = []
    for i in range(256):
        ti = f32((i - c95) / c99) if i >= c95 else 0.0
        t.append(ti)
        ramp.append(f32(pow_int(ti, n)))
    words = []
    for i in range(256):
        br = f32(f32(add[0] * t[i]) + base[0])
        bg = f32(f32(add[1] * t[i]) + base[1])
        bb = f32(f32(add[2] * t[i]) + base[2])
        r = f32(f32(mul[0] * ramp[i]) + br)
        g = f32(f32(mul[1] * ramp[i]) + bg)
        b = f32(f32(mul[2] * ramp[i]) + bb)
        words.append(pack(r, g, b))
    return ramp, words


# (c95, c99, base rgb, add rgb, mul rgb, exponent) - the demo's own c95/c99, then ones that push colours past 1.0,
# reach Infinity in the ramp (big exponent, t > 1), and the byte-exponent range 0..4 the demo's +0x94 can hold.
CASES = [
    (16.0, 224.0, (0.0, 0.0, 0.0), (1.0, 1.0, 1.0), (0.0, 0.0, 0.0), 1),
    (16.0, 224.0, (0.25, 0.5, 0.75), (0.5, 0.25, 0.125), (1.0, 1.0, 1.0), 2),
    (16.0, 224.0, (0.5, 0.5, 0.5), (0.9, 0.9, 0.9), (2.0, 2.0, 2.0), 2),     # past 1.0: saturates
    (16.0, 224.0, (1.0, 0.5, 0.0), (0.0, 1.0, 2.0), (0.0, 0.0, 0.0), 3),
    (16.0, 224.0, (0.0, 0.0, 0.0), (1.0, 1.0, 1.0), (1.0, 1.0, 1.0), 0),     # exponent 0
    (16.0, 224.0, (0.125, 0.25, 0.5), (0.001953125, 0.00390625, 0.0078125), (3.0, 4.0, 5.0), 4),
    (0.0, 256.0, (0.0, 0.0, 0.0), (0.0, 0.0, 0.0), (2.0, 2.0, 2.0), 8),      # ramp reaches Inf at t = 256
    (12.0, 137.0, (0.004, 0.006, 0.008), (0.9, 0.85, 0.8), (2.0, 2.0, 2.0), 2),
    (37.5, 191.25, (0.03125, 0.09375, 0.15625), (0.21875, 0.34375, 0.46875), (1.0, 2.0, 3.0), 1),
]

out = {'fpcw': 0x127f, 'magic': [MAGIC_R, MAGIC_G], 'cases': []}
for c95, c99, base, add, mul, n in CASES:
    floats = [c95, c99] + list(base) + list(add) + list(mul)
    entries.clear()
    E.mu.mem_write(DST, b'\xcd' * 0x200)
    call(0x140270, [bits(v) for v in floats] + [n], DST)
    table_words = list(struct.unpack('<256H', raw(DST, 0x200)))
    model_ramp, model_words = table(c95, c99, base, add, mul, n)
    got = [{'i': e['i'], 'ramp': e['ramp'], 'r': e['r'], 'g': e['g'], 'b': e['b'],
            'word': e.get('word', -1)} for e in entries]
    diff = [i for i in range(256) if table_words[i] != model_words[i]]
    rdiff = [e['i'] for e in entries if bits(e['ramp']) != bits(model_ramp[e['i']])]
    out['cases'].append({'c95': c95, 'c99': c99, 'base': list(base), 'add': list(add), 'mul': list(mul),
                         'n': n, 'words': table_words, 'entries': got,
                         'model': {'words': model_words, 'mismatch': diff, 'rampMismatch': rdiff}})
    print('c95 %-6g c99 %-7g n %d  words differ %d, ramp differ %d  first/last %s %s' %
          (c95, c99, n, len(diff), len(rdiff), hex(table_words[0]), hex(table_words[255])))

json.dump(out, open(sys.argv[1], 'w'))
print('cases', len(out['cases']))
