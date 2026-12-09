# Several consecutive frames of the post-credit sequence, captured at the framebuffer - the multi-frame version of
# fbwr.py, same per-frame format so test-frame.mjs can check each of them, plus what the fade level is derived from.
#
# Every flip that copies the 16-bit page out ends one frame and begins the next: the writes logged between two flips
# are the frame the second flip copies, so frame k of the output is one whole demo frame with its spans, its per-pixel
# block iterations, its run fills and its colour pass.  The row-address table at 0x1c4cf0 is re-read at every frame
# start, so a page flip between frames moves the hooked window instead of being logged as a page-sized gap.
#
# What is added over fbwr.py: `r` ([0x194380], the demo's own frame counter), `t0` ([0x1c2bc0], the counter value the
# credit step started at) and the colour pass's level (eax at 0x132e82) per frame and per pass, so the level can be
# *computed* from the ported curve (web/js/render/creditFade.js) and only then compared with the original's.
# usage: fbwr2.py SECONDS OUT.json [FROM_VT] [FRAMES]
import sys, os, json, struct, zlib, base64
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import tick as T, emucore as E
from unicorn import *
from unicorn.x86_const import *

secs = float(sys.argv[1]); out = sys.argv[2]
from_vt = float(sys.argv[3]) if len(sys.argv) > 3 else 44.2
want = int(sys.argv[4]) if len(sys.argv) > 4 else 4
u32 = lambda a: struct.unpack('<I', bytes(E.mu.mem_read(a, 4)))[0]
f32 = lambda a: struct.unpack('<f', bytes(E.mu.mem_read(a, 4)))[0]
raw = lambda a, n: bytes(E.mu.mem_read(a, n))
SPAN_ENTRIES = (0x142876, 0x142e32, 0x1438da, 0x14437e, 0x145386, 0x145eea)
LOOPS = (0x145276, 0x145308, 0x145364, 0x145eb7)
cur = [0.0]; flips = [0]; state = [0]; sent = [0]
frames = []; S = [None]; active = [-1]
tables = {}; TEXS = {}; PALS = {}
H = [None]; RANGE = [0, 0]


def hooks_state():
    return state[0] == 1 and S[0] is not None


def wr(uc, access, a, s, v, u):
    if not hooks_state() or not (RANGE[0] <= a < RANGE[1]):
        return
    f = S[0]
    lo = f['fb']['lo']
    if s == 2:
        f['writes'].append([active[0], a - lo, v & 0xffff, 2, uc.reg_read(UC_X86_REG_EIP)])
        if f['blocks'] and f['blocks'][-1]['px'] is None:
            f['blocks'][-1]['px'] = [a - lo, v & 0xffff]
    elif s == 4:
        f['writes'].append([active[0], a - lo, v & 0xffffffff, 4, uc.reg_read(UC_X86_REG_EIP)])
    else:
        for i in range(s):
            f['writes'].append([active[0], a - lo + i, (v >> (8 * i)) & 0xff, 1])


def vrec(p):
    if not (0x10000 < p < 0x38000000):
        return None
    return {'p': p, 'hex': raw(p, 0x60).hex()}


def ent(uc, a, s, u):
    if not hooks_state():
        return
    f = S[0]
    active[0] = len(f['spans'])
    ecx = E.ireg('ECX')
    t = u32(ecx) if ecx < 0x38000000 else 0
    if 0x10000 < t < 0x38000000:
        tables[t] = 1
    f['spans'].append({'entry': a, 'tab': t, 'eax': E.ireg('EAX'), 'edx': E.ireg('EDX'), 'ebx': E.ireg('EBX'),
                       'ecx': ecx, 'verts': [vrec(E.ireg(r)) for r in ('EAX', 'EDX', 'EBX')],
                       'mat': raw(ecx, 0x40).hex() if ecx < 0x38000000 else ''})


def flat(uc, a, s, u):
    if not hooks_state():
        return
    f = S[0]
    f['runs'].append({'at': len(f['writes']), 'kind': 'flat', 'eip': a, 'sid': active[0],
                      'dst': (E.ireg('EBX') + 2 * (E.ireg('EDX') | 0)) & 0xffffffff,
                      'count': E.ireg('ECX'), 'colour': E.ireg('EAX') & 0xffff})


def aff(uc, a, s, u):
    if not hooks_state():
        return
    f = S[0]
    tex = u32(0x144348); pal = u32(0x144361)
    if 0x10000 < tex < 0x38000000:
        TEXS[tex] = 1
    if 0x10000 < pal < 0x38000000:
        PALS[pal] = 1
    f['runs'].append({'at': len(f['writes']), 'kind': 'affine8', 'eip': a, 'sid': active[0],
                      'edi': E.ireg('EDI'), 'x0': E.ireg('EDX'),
                      'u': E.ireg('ESI'), 'ebx': E.ireg('EBX'), 'ecx': E.ireg('ECX'),
                      'tex': tex, 'pal': pal,
                      'step': raw(0x14434e, 4).hex() + raw(0x144354, 1).hex() +
                              raw(0x144357, 4).hex() + raw(0x14435d, 1).hex()})


# The affine rasterisers' global block (0x145386 at 0x1963c4, 0x1438da at 0x196228 -- the same routine 0x19c lower):
# what the setup wrote before the row loop started.  Captured at the row loop's first iteration so the port's own
# coefficients can be compared with the original's value for value, not only through the rows they produce.
AFF_BASE = {0x145bf2: 0x1963c4, 0x14407d: 0x196228}
AFF_OFF = {0x0: 'ad', 0x4: 'c8', 0x8: 'X', 0x24: 'ab', 0x28: 'slopeL', 0x2c: 'duMB', 0x30: 'uPx', 0x38: 'vPx',
           0x40: 'duL', 0x44: 'dvMB', 0x48: 'db', 0x4c: 'dvL', 0x50: 'uRow', 0x58: 'vRow', 0x60: 'slopeMB_?',
           0x64: 'BIAS', 0x68: 'config', 0x70: 'slopeR', 0x74: 'row', 0x7c: 'rowMid', 0x84: 'rowBot',
           0x8c: 'mat', 0x90: 'uTop', 0x94: 'uMid', 0x98: 'vTop', 0x9c: 'vMid'}


def rowstate(uc, a, s, u):
    if not hooks_state() or active[0] < 0:
        return
    f = S[0]
    sp = f['spans'][active[0]]
    if sp.get('aff'):
        return
    base = AFF_BASE[a]
    sp['aff'] = {name: u32(base + off) for off, name in AFF_OFF.items()}
    sp['affQ'] = {'uPx': raw(base + 0x30, 8).hex(), 'vPx': raw(base + 0x38, 8).hex(),
                  'x1': raw(base + 0x38 - 8, 8).hex(), 'x2': raw(base + 0x30 + 8, 8).hex()}


def blk(uc, a, s, u):
    if not hooks_state():
        return
    f = S[0]
    f['blocks'].append({'sid': active[0], 'loop': a, 'at': len(f['writes']),
                        'imm': raw(0x145ec1, 4).hex() + raw(0x145ec7, 1).hex() +
                               raw(0x145ece, 4).hex() + raw(0x145ed4, 1).hex(),
                        'esi': E.ireg('ESI'), 'ebp': E.ireg('EBP'), 'ecx': E.ireg('ECX'),
                        'eax': E.ireg('EAX'), 'ebx': E.ireg('EBX'), 'edi': E.ireg('EDI'),
                        'edx': E.ireg('EDX'), 'px': None})


def lo(uc, a, s, u):
    if not hooks_state():
        return
    f = S[0]
    k = '%x' % a
    if len(f['loops'][k]) < 24:
        f['loops'][k].append({'eax': E.ireg('EAX'), 'ebx': E.ireg('EBX'), 'ecx': E.ireg('ECX'),
                              'esi': E.ireg('ESI'), 'ebp': E.ireg('EBP'), 'edx': E.ireg('EDX'),
                              'edi': E.ireg('EDI'), 'ax': struct.unpack('<H', raw(a + 4, 2))[0]})


def dith(uc, a, s, u):
    if not hooks_state():
        return
    f = S[0]
    if len(f['dith']) >= 3:
        return

    def dump(a, n):
        try:
            return base64.b64encode(zlib.compress(raw(a, n), 6)).decode()
        except Exception:
            return ''

    src = u32(0x132eb7); t1 = u32(0x132ed0); t2 = u32(0x132ede)
    f['dith'].append({'at': len(f['writes']), 'n': len(f['dith']) + 1,
                      'regs': {r: E.ireg(r) for r in ('EAX', 'EBX', 'ECX', 'EDX', 'ESI', 'EDI', 'EBP')},
                      'r': u32(0x194380), 't0': f32(0x1c2bc0),
                      'step': u32(0x1959bc), 'pic': u32(0x19d7c0 + 4 * min(u32(0x1959bc), 4)),
                      'code': raw(0x132e82, 0x109).hex(),
                      'src': dump(src, 3 * 0xfa00), 'srcA': src,
                      'tab': dump(t2, t1 - t2 + 0x10000), 'tabA': t2, 't1Off': t1 - t2,
                      'fb': dump(f['fb']['lo'], f['fb']['hi'] - f['fb']['lo']), 'fbA': f['fb']['lo']})


def start():
    """Begin one frame: re-read the page's row table, keep the write hook on it, reset the per-frame logs."""
    tbl = [u32(0x1c4cf0 + 4 * y) for y in range(0x200)]
    good = [t for t in tbl if 0x100000 <= t < 0x38000000]
    lo, hi = min(good), max(good) + 0x400
    if H[0] is not None and (lo, hi) != tuple(RANGE):
        E.mu.hook_del(H[0])
        H[0] = None
    if H[0] is None:
        H[0] = E.mu.hook_add(UC_HOOK_MEM_WRITE, wr, begin=lo, end=hi - 1)
    RANGE[0], RANGE[1] = lo, hi
    active[0] = -1
    S[0] = {'fb': {'lo': lo, 'hi': hi, 'tbl': tbl}, 'spans': [], 'writes': [], 'blocks': [], 'runs': [],
            'dith': [], 'loops': {('%x' % a): [] for a in LOOPS},
            'r': u32(0x194380), 't0': f32(0x1c2bc0), 'flip': flips[0], 'vt': cur[0]}
    print('frame %d starts at flip %d, vt %.2f: buffer 0x%x..0x%x, row0 0x%x, stride %d'
          % (len(frames), flips[0], cur[0], lo, hi, tbl[0], tbl[1] - tbl[0]), flush=True)


def flip(uc, a, s, u):
    flips[0] += 1
    if state[0] == 0:
        if cur[0] >= from_vt:
            state[0] = 1
            start()
        return
    if state[0] != 1:
        return
    f = S[0]
    src = E.ireg('ESI'); n = E.ireg('ECX')
    b = raw(src, 128000)
    f['frame'] = {'src': src, 'crc': zlib.crc32(b) & 0xffffffff, 'hex': b.hex(), 'n': n}
    frames.append(f)
    S[0] = None
    print('frame %d done: %d spans, %d writes, %d blocks, %d runs, crc %08x'
          % (len(frames) - 1, len(f['spans']), len(f['writes']), len(f['blocks']), len(f['runs']), f['frame']['crc']),
          flush=True)
    if len(frames) >= want:
        state[0] = 2
        E.mu.emu_stop()
    else:
        start()


E.mu.hook_add(UC_HOOK_CODE, flip, begin=0x180880, end=0x180880)
for a in SPAN_ENTRIES:
    E.mu.hook_add(UC_HOOK_CODE, ent, begin=a, end=a)
for a in LOOPS:
    E.mu.hook_add(UC_HOOK_CODE, lo, begin=a, end=a)
    E.mu.hook_add(UC_HOOK_CODE, blk, begin=a, end=a)
E.mu.hook_add(UC_HOOK_CODE, dith, begin=0x132e82, end=0x132e82)
for a in (0x142c5d, 0x142d4c):
    E.mu.hook_add(UC_HOOK_CODE, flat, begin=a, end=a)
for a in (0x14414f, 0x1442e7):
    E.mu.hook_add(UC_HOOK_CODE, aff, begin=a, end=a)
for a in AFF_BASE:
    E.mu.hook_add(UC_HOOK_CODE, rowstate, begin=a, end=a)


def cb(vt, tk):
    cur[0] = vt
    if vt > 1.5 and not sent[0]:
        sent[0] = 1; E.keyq.extend([0x5000] * 10 + [0x1c0d])


try:
    T.go(max(secs, from_vt + 1.0), log=5.0, cb=cb)
finally:
    tabs = {}
    for t in list(tables):
        try:
            tabs['%x' % t] = base64.b64encode(zlib.compress(raw(t, 0x20000), 6)).decode()
        except Exception:
            pass
    texs = {}; pals = {}
    for t in list(TEXS):
        try:
            texs['%x' % t] = base64.b64encode(zlib.compress(raw(t, 0x10000), 6)).decode()
        except Exception:
            pass
    for p in list(PALS):
        try:
            pals['%x' % p] = base64.b64encode(zlib.compress(raw(p, 0x400), 6)).decode()
        except Exception:
            pass
    json.dump({'tables': tabs, 'tex': texs, 'pal': pals, 'vt': cur[0], 'flips': flips[0],
               'from_vt': from_vt, 'frames': frames}, open(out, 'w'))
    print('done vt %.2f flips %d: %d frames' % (cur[0], flips[0], len(frames)), flush=True)
