# Who writes the colour pass's two tables (0x04069c10 dither, 0x04079c30 colour, 0x20020 bytes together)?  Hooks every
# write into that range from boot, then prints the writing EIPs with counts and a few sample (address, value, size) triples,
# so the builder can be read without guessing where it lives.
# usage: tabprobe.py SECONDS OUT.json
import sys, os, json, struct, collections
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import tick as T, emucore as E
from unicorn import *
from unicorn.x86_const import *

secs = float(sys.argv[1]); out = sys.argv[2]
import sys as _s
LO, HI = int(_s.argv[3], 16), int(_s.argv[4], 16)
cnt = collections.Counter(); samples = collections.defaultdict(list); total = [0]
sent = [0]; cur = [0.0]

late = []
def wr(uc, access, a, s, v, u):
    e = uc.reg_read(UC_X86_REG_EIP)
    cnt[e] += 1; total[0] += 1
    if len(samples[e]) < 6:
        samples[e].append([a, v & 0xffffffff, s])
    if cur[0] > 18.0 and len(late) < 400000:
        late.append([round(cur[0], 2), e, a - LO, v & 0xffffffff, s])

def cb(vt, tk):
    cur[0] = vt
    if vt > 1.5 and not sent[0]:
        sent[0] = 1; E.keyq.extend([0x5000] * 10 + [0x1c0d])

E.mu.hook_add(UC_HOOK_MEM_WRITE, wr, begin=LO, end=HI - 1)
try:
    T.go(secs, log=5.0, cb=cb)
finally:
    top = cnt.most_common(24)
    json.dump({'vt': cur[0], 'total': total[0], 'eips': {('%x' % k): [v, samples[k]] for k, v in top}, 'late': late[:20000]}, open(out, 'w'))
    lc = collections.Counter(e for _, e, _, _, _ in late)
    print('writes after vt 18: %d from %d EIPs' % (len(late), len(lc)))
    for e, n in lc.most_common(12):
        ex = [x for x in late if x[1] == e][:3]
        print('  %06x  %7d   %s' % (e, n, ' '.join('vt%.2f %x>>%x(%d)' % (t, o, v, s) for t, _, o, v, s in ex)))
    print('vt %.2f: %d writes into the tables from %d distinct EIPs' % (cur[0], total[0], len(cnt)), flush=True)
    for e, n in top:
        print('  %06x  %8d   %s' % (e, n, ' '.join('%x>>%x(%d)' % (a - LO, v, s) for a, v, s in samples[e][:3])), flush=True)
