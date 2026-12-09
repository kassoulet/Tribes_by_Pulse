# One scene-1 frame, captured at the framebuffer.  The drawing buffer is reached through the row-address table at
# 0x1c4cf0 (row y of the span is [0x1c4cf0 + 4y]) - 320x200 16-bit, so the table is read first, then every write into
# [tbl[0], tbl[199] + 640) is logged with the EIP that made it and the span entry it belongs to (2-byte and 4-byte
# stores keep their EIP; 1- and 8-byte stores are split into bytes).  At each of the six
# span library entries the three vertex records, the material pointer and the span constants are dumped; the frame the
# flip copies out is saved too, with its crc32.  Plus the first iterations of the two inner loops with their registers,
# and one record per horizontal run fill (0x142c5d / 0x142d4c) and per call of the byte-texture span loop (0x144346),
# with the immediates patched into that loop and its texture and palette.
# usage: fbwr.py SECONDS OUT.json [FROM_VT]
import sys, os, json, struct, zlib
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import tick as T, emucore as E
from unicorn import *
from unicorn.x86_const import *

secs = float(sys.argv[1]); out = sys.argv[2]
from_vt = float(sys.argv[3]) if len(sys.argv) > 3 else 18.0
u32 = lambda a: struct.unpack('<I', bytes(E.mu.mem_read(a, 4)))[0]
raw = lambda a, n: bytes(E.mu.mem_read(a, n))
SPAN_ENTRIES = (0x142876, 0x142e32, 0x1438da, 0x14437e, 0x145386, 0x145eea)
LOOPS = (0x145276, 0x145308, 0x145364, 0x145eb7)
cur = [0.0]; flips = [0]; state = [0]; sent = [0]
spans = []; writes = []; peri = {}; loops = {('%x' % a): [] for a in LOOPS}
blocks = []
tables = {}


def blk(uc, a, s, u):
    if state[0] != 1:
        return
    blocks.append({'sid': active[0], 'loop': a, 'at': len(writes),
                   'imm': raw(0x145ec1, 4).hex() + raw(0x145ec7, 1).hex() + raw(0x145ece, 4).hex() + raw(0x145ed4, 1).hex(), 'esi': E.ireg('ESI'), 'ebp': E.ireg('EBP'), 'ecx': E.ireg('ECX'),
                   'eax': E.ireg('EAX'), 'ebx': E.ireg('EBX'), 'edi': E.ireg('EDI'),
                   'edx': E.ireg('EDX'), 'px': None})
active = [-1]; fb = {}; frame = {}

def vrec(p):
    if not (0x10000 < p < 0x38000000):
        return None
    b = raw(p, 0x60)
    return {'p': p, 'hex': b.hex()}

def wr(uc, access, a, s, v, u):
    if state[0] != 1:
        return
    if s == 2:
        writes.append([active[0], a - fb['lo'], v & 0xffff, 2, uc.reg_read(UC_X86_REG_EIP)])
        if blocks and blocks[-1]['px'] is None:
            blocks[-1]['px'] = [a - fb['lo'], v & 0xffff]
    elif s == 4:
        writes.append([active[0], a - fb['lo'], v & 0xffffffff, 4, uc.reg_read(UC_X86_REG_EIP)])
    else:
        for i in range(s):
            writes.append([active[0], a - fb['lo'] + i, (v >> (8 * i)) & 0xff, 1])
    e = uc.reg_read(UC_X86_REG_EIP)
    peri[e] = peri.get(e, 0) + 1

def ent(uc, a, s, u):
    if state[0] != 1:
        return
    active[0] = len(spans)
    t = u32(E.ireg('ECX')) if E.ireg('ECX') < 0x38000000 else 0
    if 0x10000 < t < 0x38000000:
        tables[t] = 1
    spans.append({'entry': a, 'tab': t, 'eax': E.ireg('EAX'), 'edx': E.ireg('EDX'), 'ebx': E.ireg('EBX'), 'ecx': E.ireg('ECX'),
                  'verts': [vrec(E.ireg(r)) for r in ('EAX', 'EDX', 'EBX')],
                  'mat': raw(E.ireg('ECX'), 0x40).hex() if E.ireg('ECX') < 0x38000000 else ''})

# The two small span variants: 0x142876 fills a horizontal run of one colour (its block A at 0x142c5d, block B at
# 0x142d4c - `lea edi,[ebx+edx*2]`, so the run starts at ebx + 2*edx, ecx pixels long, colour ax); 0x1438da calls the
# byte-texture span loop 0x144346 at 0x14414f / 0x1442e7 with the accumulator in esi:cl, ebx:ch, edx = x (negative,
# counts up to 0), and the loop's texture base, two 40-bit steps and palette base patched into its code by
# 0x143d4d..0x143dd3.  One record per run, at the point it starts writing.
RUNS = []
TEXS = {}; PALS = {}

# The flat filler 0x142876 is reached through a function pointer (the prep's rasteriser register), so it is hooked at
# its entry: the three vertex records and the colour.  One record per triangle, taken at the same `at` as its first run,
# so that a port which computes the runs from these vertices keeps the original's place in the frame.
def flatpoly(uc, a, s, u):
    if state[0] != 1:
        return
    RUNS.append({'at': len(writes), 'kind': 'flatpoly', 'eip': a, 'sid': active[0],
                 'colour': u32(0x196100) & 0xffff,
                 'recs': [list(struct.unpack('<2f', raw(p + 0x20, 8)))
                          for p in (E.ireg('EAX'), E.ireg('EDX'), E.ireg('EBX'))]})

def flat(uc, a, s, u):
    if state[0] != 1:
        return
    RUNS.append({'at': len(writes), 'kind': 'flat', 'eip': a, 'sid': active[0],
                 'dst': (E.ireg('EBX') + 2 * (E.ireg('EDX') | 0)) & 0xffffffff,
                 'count': E.ireg('ECX'), 'colour': E.ireg('EAX') & 0xffff})

def aff(uc, a, s, u):
    if state[0] != 1:
        return
    tex = u32(0x144348); pal = u32(0x144361)
    if 0x10000 < tex < 0x38000000:
        TEXS[tex] = 1
    if 0x10000 < pal < 0x38000000:
        PALS[pal] = 1
    RUNS.append({'at': len(writes), 'kind': 'affine8', 'eip': a, 'sid': active[0],
                 'edi': E.ireg('EDI'), 'x0': E.ireg('EDX'),      # raw dword: 0xffffffff = -1, one pixel
                 'u': E.ireg('ESI'), 'ebx': E.ireg('EBX'), 'ecx': E.ireg('ECX'),
                 'tex': tex, 'pal': pal,
                 'step': raw(0x14434e, 4).hex() + raw(0x144354, 1).hex() +
                         raw(0x144357, 4).hex() + raw(0x14435d, 1).hex()})

PROBES = {0x1448fa: 'A scan', 0x144eec: 'A end', 0x144a11: 'A span1', 0x144b15: 'A span2', 0x1455e0: 'B scan'}
probe = {n: {} for n in PROBES.values()}

def pr(uc, a, s, u):
    if state[0] != 1:
        return
    k = PROBES[a]
    if active[0] not in probe[k]:
        probe[k][active[0]] = raw(0x1962c0, 0x110).hex()

def lo(uc, a, s, u):
    if state[0] != 1:
        return
    k = ('%x' % a)
    if len(loops[k]) < 24:
        loops[k].append({'eax': E.ireg('EAX'), 'ebx': E.ireg('EBX'), 'ecx': E.ireg('ECX'), 'esi': E.ireg('ESI'),
                         'ebp': E.ireg('EBP'), 'edx': E.ireg('EDX'), 'edi': E.ireg('EDI'),
                         'ax': struct.unpack('<H', raw(a + 4, 2))[0]})

def flip(uc, a, s, u):
    flips[0] += 1
    if state[0] == 0 and cur[0] >= from_vt:
        tbl = [u32(0x1c4cf0 + 4 * y) for y in range(0x200)]
        good = [t for t in tbl if 0x100000 <= t < 0x38000000]
        fb['lo'] = min(good); fb['hi'] = max(good) + 0x400
        fb['tbl'] = tbl[:0x200]
        print('frame starts: buffer 0x%x..0x%x, row0 0x%x, stride %d' % (fb['lo'], fb['hi'], tbl[0], tbl[1] - tbl[0]), flush=True)
        E.mu.hook_add(UC_HOOK_MEM_WRITE, wr, begin=fb['lo'], end=fb['hi'])
        state[0] = 1
    elif state[0] == 1:
        src = E.ireg('ESI'); n = E.ireg('ECX')
        b = raw(src, 128000)
        frame['src'] = src; frame['crc'] = zlib.crc32(b) & 0xffffffff
        frame['hex'] = b.hex(); frame['n'] = n
        state[0] = 2
        E.mu.emu_stop()

E.mu.hook_add(UC_HOOK_CODE, flip, begin=0x180880, end=0x180880)
for a in SPAN_ENTRIES:
    E.mu.hook_add(UC_HOOK_CODE, ent, begin=a, end=a)
for a in LOOPS:
    E.mu.hook_add(UC_HOOK_CODE, lo, begin=a, end=a)
    E.mu.hook_add(UC_HOOK_CODE, blk, begin=a, end=a)

# The colour pass 0x132e82 (one caller, 0x119588, with ebx = 0xfa00 pixels and edx = the video page) member-loads its
# tables and stores through displacements patched into its own code, so at each call its whole body (0x132e82..0x132f8a)
# is dumped along with the arguments and the memory window around the framebuffer that it reads.  Dumping the window at
# the call also saves the framebuffer *before* the pass, which is what it converts.
DITH = []
NCALL = [0]

def dith(uc, a, s, u):
    NCALL[0] += 1
    if state[0] != 1:
        return
    if len(DITH) >= 3:
        return
    import base64
    def dump(a, n):
        try:
            return base64.b64encode(zlib.compress(raw(a, n), 6)).decode()
        except Exception:
            return ''
    # the arrays the pass indexes: its three source bytes (a 24-bit image, 3 bytes per pixel for 0xfa00 pixels), the
    # two 64 KiB fade tables (dumped as one contiguous buffer, because after a skipped pixel the dither index keeps
    # the green field in bits 8..10 - the shift at 0x132f04 is on the store path only - so a lookup can read up to
    # ~500 bytes past a table, through the 32-byte gap and into the start of the next), and the framebuffer as it is
    # before the pass (the pass reads it in place).
    src = u32(0x132eb7); t1 = u32(0x132ed0); t2 = u32(0x132ede)
    DITH.append({'at': len(writes), 'n': NCALL[0], 'regs': {r: E.ireg(r) for r in ('EAX', 'EBX', 'ECX', 'EDX', 'ESI', 'EDI', 'EBP')},
                 # which credit picture this call composites: [0x1959bc] is the step 0x1194fb stored, and the picture
                 # the select at 0x119509 took out of 0x19d7c0 is [0x19d7c0 + 4*step]
                 'step': u32(0x1959bc), 'pic': u32(0x19d7c0 + 4 * min(u32(0x1959bc), 4)),
                 'code': raw(0x132e82, 0x109).hex(),
                 'src': dump(src, 3 * 0xfa00), 'srcA': src,
                 'tab': dump(t2, t1 - t2 + 0x10000), 'tabA': t2, 't1Off': t1 - t2,
                 'fb': dump(fb['lo'], fb['hi'] - fb['lo']), 'fbA': fb['lo']})

E.mu.hook_add(UC_HOOK_CODE, dith, begin=0x132e82, end=0x132e82)
for a in (0x142c5d, 0x142d4c):
    E.mu.hook_add(UC_HOOK_CODE, flat, begin=a, end=a)
for a in (0x14414f, 0x1442e7):
    E.mu.hook_add(UC_HOOK_CODE, aff, begin=a, end=a)
for a in PROBES:
    E.mu.hook_add(UC_HOOK_CODE, pr, begin=a, end=a)

def cb(vt, tk):
    cur[0] = vt
    if vt > 1.5 and not sent[0]:
        sent[0] = 1; E.keyq.extend([0x5000] * 10 + [0x1c0d])

try:
    T.go(max(secs, from_vt + 2.0), log=1.0, cb=cb)
finally:
    import base64, zlib as z
    tabs = {}
    for t in list(tables):
        try:
            tabs['%x' % t] = base64.b64encode(z.compress(raw(t, 0x20000), 6)).decode()
        except Exception:
            pass
    texs = {}; pals = {}
    for t in list(TEXS):
        try:
            texs['%x' % t] = base64.b64encode(z.compress(raw(t, 0x10000), 6)).decode()
        except Exception:
            pass
    for p in list(PALS):
        try:
            pals['%x' % p] = base64.b64encode(z.compress(raw(p, 0x400), 6)).decode()
        except Exception:
            pass
    json.dump({'tables': tabs, 'dith': DITH, 'dithCalls': NCALL[0], 'vt': cur[0], 'flips': flips[0], 'spans': spans, 'writes': writes, 'fb': fb, 'frame': frame,
               'runs': RUNS, 'tex': texs, 'pal': pals,
               'loops': loops, 'blocks': blocks, 'probe': {k: {str(s): v for s, v in m.items()} for k, m in probe.items()},
               'wperi': {('%x' % k): v for k, v in sorted(peri.items(), key=lambda kv: -kv[1])[:16]},
               'k': {n: u32(k) for k, n in ((0x1962d4, 'K2d4'), (0x1962d8, 'K2d8'), (0x1962e0, 'stride'),
                                            (0x1962ec, 'dyA'), (0x1962f0, 'dyB'), (0x1962f4, 'dyC'))}},
              open(out, 'w'))
    rows = {}
    for w in writes:
        rows[w[0]] = rows.get(w[0], 0) + 1
    print('done vt %.2f flips %d: %d spans, %d byte writes in %d spans-sets, frame crc %08x'
          % (cur[0], flips[0], len(spans), len(writes), len(rows), frame.get('crc', 0)), flush=True)
    for k, v in sorted(peri.items(), key=lambda kv: -kv[1])[:12]:
        print('  write from %08x: %6d' % (k, v), flush=True)
