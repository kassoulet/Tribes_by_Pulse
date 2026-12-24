# Every polygon the original draws in chosen frames of part 2, and which one last changed each of the frame's pixels.
#
# The run is part2ref.py's (same shortcut, same hooks on the clock), so its flips are the same.  In the frames that MISSES names
# (test-part2.mjs --misses) each rasteriser entry is logged with the three vertex records as the rasteriser receives them,
# and the page is read before each one: a pixel whose value has changed was written by the draw before.
#
# OUT is a sequence of zlib blocks: json header {flip, vt, draws: [[address, control word], ...], writes: [[pixel, draw, value], ...]} and a
# binary block of 3 x 0x40 bytes per draw (record bytes 0x20..0x5f).  Flares (0x129808) and particle records (0x116ae4) are logged as
# draws with zeros.
# usage: [JUMP=ORDER] part2tri.py SECONDS OUT MISSES.json
import sys, os, json, struct, zlib
ARGS = sys.argv[:]
HERE = os.path.dirname(os.path.abspath(__file__)); sys.path.insert(0, HERE)
want = {m['flip']: [p[0] for p in m['pixels']] for m in json.load(open(ARGS[3]))}
sys.argv = [sys.argv[0], ARGS[1], ARGS[2] + '.ref', '0', '0']        # part2ref.py stores no page
src = open(os.path.join(HERE, 'part2ref.py')).read()
head, tail = src.split('def save():')
exec(head)
RASTERS = (0x142876, 0x1438da, 0x14437e, 0x145386, 0x149fa6, 0x14ac82, 0x142e32, 0x1414de, 0x145eea, 0x1494e2, 0x14b6e6)
page = [0]; prev = [None]; draws = []; recs = []; writes = []; outf = open(ARGS[2], 'wb'); done = [0]
import numpy as np

def scan(flip):
    now = np.frombuffer(raw(page[0], 128000), dtype='<u2')
    px = want[flip]
    if prev[0] is not None:
        for p in px:
            if now[p] != prev[0][p]: writes.append([p, len(draws) - 1, int(now[p])])
    prev[0] = now

def draw(uc, a, s, u):
    if len(flips) not in want or not part2[0]: return
    if not page[0]: return
    scan(len(flips))
    draws.append([a, E.mu.reg_read(UC_X86_REG_FPCW)])
    b = b''
    if a in RASTERS:
        for r in ('EAX', 'EDX', 'EBX'): b += raw(E.ireg(r) + 0x20, 0x40)
    recs.append(b or b'\0' * 192)

def before_flip(uc, a, s, u):
    global draws, recs, writes
    if E.ireg('ECX') != 128000: return
    flip = len(flips) - 1                       # part2ref.py's hook on the same address has counted this one
    if flip in want and page[0]:
        scan(flip)
        h = zlib.compress(json.dumps({'flip': flip, 'vt': cur[0], 'draws': draws, 'writes': writes}).encode())
        b = zlib.compress(b''.join(recs))
        outf.write(struct.pack('<II', len(h), len(b)) + h + b); outf.flush(); done[0] += 1
    draws = []; recs = []; writes = []; prev[0] = None
    page[0] = E.ireg('ESI')

for a in RASTERS + (0x129808, 0x116ae4): E.mu.hook_add(UC_HOOK_CODE, draw, begin=a, end=a)
E.mu.hook_add(UC_HOOK_CODE, before_flip, begin=0x180880, end=0x180880)
exec('def save():' + tail)
print('frames logged', done[0], 'of', len(want))
