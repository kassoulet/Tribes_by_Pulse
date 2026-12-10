# The vertex morph 0x12fbb8, driven on the scene's real meshes with a synthetic track.
#
# 0x12fbb8 is never reached by the production: its only caller (0x1305b8) sits behind `if (0x12fa88(this, time) != 0)`
# and every 0x358 record the scene builds has a 0-count track at +0x20c, so the search returns 0 and the call is
# skipped (measured: all 200 track calls in the classref captures have n = 0).  It also reads [mesh+0xc], which the
# scene loader never writes: measured at vt 18.5, all 32 meshes of scene 1 have +0xc = 0 (printed below).
#
# So the capture forces the two things the routine needs and nothing else:
#   - the track: two 9-float records at a scratch +0x21c, their +0x04 tags 0 and 1, index +0x240 = 0, count +0x20c = 2;
#   - each blended mesh's +0xc, set to that mesh's own +0x210 array (its 6-float-per-vertex source data; the loader
#     allocates it right after the key array) on a *copy* of the 0x358 record, so the demo's own memory is untouched.
# [0x1a1444] is pointed at the two copies for the duration, which is how the routine finds them.
#
# `this` is a third copy of a real mesh record: its +0x8 (destination), +0x10 (vertex count) and +0x1e8..+0x1f0
# (translation) come from the demo; the destination is redirected to scratch and the translation is varied.
#
# usage: morphref.py SECONDS OUT.json
import sys, os, json, struct
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import tick as T, emucore as E
from unicorn import *

secs = float(sys.argv[1]); out = sys.argv[2]

raw = lambda a, n: bytes(E.mu.mem_read(a, n))
u32 = lambda a: struct.unpack('<I', raw(a, 4))[0]
i32 = lambda a: struct.unpack('<i', raw(a, 4))[0]
f32s = lambda a, n: list(struct.unpack('<%df' % n, raw(a, 4 * n)))

cur = [0.0]; sent = [0]


def cb(vt, tk):
    cur[0] = vt
    if vt > 1.5 and not sent[0]:
        sent[0] = 1; E.keyq.extend([0x5000] * 10 + [0x1c0d])


T.go(secs, log=10.0, cb=cb)

REAL = u32(0x1a1444)
N = u32(0x1a1470)
print('meshes at %#x, count %d' % (REAL, N), flush=True)

OFFS = (0x0, 0x4, 0x8, 0xc, 0x10, 0x14, 0x18, 0x1c, 0x20, 0x24, 0x28, 0x4c,
        0x200, 0x204, 0x208, 0x20c, 0x210, 0x214, 0x21c, 0x240)
heads = [{'i': i,
          'name': bytes(E.mu.mem_read(REAL + i * 0x358 + 0x344, 16)).split(b'\0')[0].decode('latin1'),
          'd': {hex(o): u32(REAL + i * 0x358 + o) for o in OFFS},
          'tr': f32s(REAL + i * 0x358 + 0x1e8, 3)} for i in range(N)]
withsrc = [h['i'] for h in heads if 0x10000 < h['d']['0x210'] < 0x40000000 and h['d']['0x10'] > 0]
print('meshes with a +0x210 source array: %s' % withsrc, flush=True)
for h in heads[:4]:
    print('  mesh %2d %-14s n %3d +8 %#x +c %#x +210 %#x keys %d/%d' %
          (h['i'], h['name'], h['d']['0x10'], h['d']['0x8'], h['d']['0xc'], h['d']['0x210'],
           h['d']['0x200'], h['d']['0x204']), flush=True)

RET = 0x30000000
STACK = 0x30001000
FPUCLEAR = 0x30002000
COPY = 0x30100000                        # two 0x358 mesh copies that [0x1a1444] will point at
THIS = 0x30180000                        # the synthesised `this` record
RECS = 0x30190000
DEST = 0x30200000
E.mu.mem_write(RET, b'\xf4')
E.mu.mem_write(FPUCLEAR, b'\xdd\xd8' * 8)


def call(t):
    E.w('ESP', STACK); E.w('EAX', FPUCLEAR)
    E.mu.emu_start(FPUCLEAR, FPUCLEAR + 16, count=64)
    E.mu.mem_write(STACK, struct.pack('<I', RET))
    E.mu.mem_write(STACK + 4, struct.pack('<f', t))
    E.w('ESP', STACK); E.w('EAX', THIS)
    E.mu.emu_start(0x12fbb8, RET, count=4000000)


pairs = [(0, 0), (0, 1), (1, 2), (2, 0), (9, 10)] if not withsrc else \
        [(withsrc[0], withsrc[0])] + [(withsrc[0], withsrc[k]) for k in (1, 2, 3) if k < len(withsrc)]
ts = [0.0, 0.25, 0.5, 0.999, -0.75, 1.5]
TRS = [[None, None, None], [1.5, -2.25, 0.75]]

trials = []
for ia, ib in pairs:
    if max(ia, ib) >= N:
        continue
    ra, rb = REAL + ia * 0x358, REAL + ib * 0x358
    sa, sb = u32(ra + 0x210), u32(rb + 0x210)
    nv = min(u32(ra + 0x10), u32(rb + 0x10), 64)
    if nv <= 0 or not (0x10000 < sa < 0x40000000) or not (0x10000 < sb < 0x40000000):
        print('mesh pair %d/%d unusable: nv %d sa %#x sb %#x' % (ia, ib, nv, sa, sb), flush=True)
        continue
    for tr in TRS:
        for t in ts:
            E.mu.mem_write(COPY, raw(ra, 0x358))
            E.mu.mem_write(COPY + 0x358, raw(rb, 0x358))
            E.mu.mem_write(COPY + 0xc, struct.pack('<I', sa))
            E.mu.mem_write(COPY + 0x358 + 0xc, struct.pack('<I', sb))
            E.mu.mem_write(0x1a1444, struct.pack('<I', COPY))
            E.mu.mem_write(THIS, raw(ra, 0x358))
            E.mu.mem_write(THIS + 0x8, struct.pack('<I', DEST))
            E.mu.mem_write(THIS + 0x10, struct.pack('<I', nv))
            E.mu.mem_write(THIS + 0x20c, struct.pack('<I', 2))
            E.mu.mem_write(THIS + 0x21c, struct.pack('<I', RECS))
            E.mu.mem_write(THIS + 0x240, struct.pack('<I', 0))
            use = tr if tr[0] is not None else f32s(ra + 0x1e8, 3)
            E.mu.mem_write(THIS + 0x1e8, struct.pack('<3f', *use))
            # the original indexes the second record at records + 9*(i+1) + 4 *bytes* (0x12fbf2..0x12fbfb: `lea eax,[edx*8]`
            # then `add eax,edx`, used unscaled), so the two tags sit 9 bytes apart, not 36.  Measured with the probe:
            # with tags at +4 and +0x28 the routine read 0 for both and blended a mesh with itself.
            E.mu.mem_write(RECS, bytes(0x2c))
            E.mu.mem_write(RECS + 4, struct.pack('<I', 0))
            E.mu.mem_write(RECS + 13, struct.pack('<I', 1))
            E.mu.mem_write(DEST, bytes(0x60 * nv))
            call(t)
            trials.append({'a': ia, 'b': ib, 'count': nv, 't': t, 'tr': use, 'srcA': f32s(sa, 6 * nv),
                           'srcB': f32s(sb, 6 * nv), 'dst': f32s(DEST, 24 * nv)})

E.mu.mem_write(0x1a1444, struct.pack('<I', REAL))
json.dump({'vt': cur[0], 'base': REAL, 'n': N, 'heads': heads, 'trials': trials}, open(out, 'w'))
print('%d trials -> %s' % (len(trials), out), flush=True)
for d in trials[:2]:
    print('  mesh %d->%d count %d t %s tr %s dst[0..5] %s' % (d['a'], d['b'], d['count'], d['t'], d['tr'], d['dst'][:6]),
          flush=True)
