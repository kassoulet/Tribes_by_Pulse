# The chain walk 0x132a73..0x132bf2: which nodes a frame draws, and in which order.
#
# Two streams are merged by a 10-bit depth bucket, highest first:
#   * the bucket table at 0x1c3cf0 (0x400 heads), filled by 0x14c5b8 from the table at 0x1c2c30 - the object nodes,
#     node = { +0 = the object's context, +4 = its bucket, +8 = next in 0x1c2c30, +0xc = next in the bucket chain }
#   * the sorted list whose head is the walk's [esp+0xac] - the light and particle nodes this function inserts,
#     node = { +0 = a kind (1 light, 2 particle), +4 = the object record, +8 = the bucket, +0xc = next }
# For bucket index i from 0x3ff down: drain the list's nodes whose bucket is above i, then draw bucket i's chain
# (0x132ad5, skipping a node whose context stamp at +0x20 is not the current frame, 0x132aef), until i < 0; the rest
# of the list is drained after that (0x132aa7 with esi < 0).
#
# usage: chainref.py SECONDS OUT.json      -- the first three walks, their tables, nodes and visit order
import sys, os, json, struct
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import tick as T, emucore as E
from unicorn import *

secs = float(sys.argv[1]); out = sys.argv[2]
raw = lambda a, n: bytes(E.mu.mem_read(a, n))
u32 = lambda a: struct.unpack('<I', raw(a, 4))[0]

cur = [0.0]
sent = [0]
caps = []
rec = [None]
bad = [0]


def probe(fn):
    def run(uc, addr, s, u):
        try:
            fn(addr)
        except Exception as e:
            if bad[0] < 3:
                bad[0] += 1
                print('probe failed at pc %#x vt %.3f: %r' % (addr, cur[0], e), flush=True)
    return run


def node(n, table):
    d = {'t': table, 'next': u32(n + 0xc)}
    if table == 'o':
        d['bucket'] = u32(n + 4)
        d['srcnext'] = u32(n + 8)      # the 0x1c2c30 successor, what 0x14c5b8 reads at 0x14c5eb
        ctx = u32(n)
        d['ctx'] = ctx
        d['a0'] = u32(ctx)
        d['a10'] = u32(ctx + 0x10)
        d['stamp'] = u32(ctx + 0x20)
    else:
        d['kind'] = u32(n)
        d['obj'] = u32(n + 4)
        d['bucket'] = u32(n + 8)
    return d


def start(addr):
    esp = E.ireg('ESP')
    head = u32(esp + 0xac)
    cap = {'vt': round(cur[0], 4), 'stamp': u32(0x1a13ec), 'head': head,
           'buckets': [u32(0x1c3cf0 + 4 * i) for i in range(0x400)],
           'src': [u32(0x1c2c30 + 4 * i) for i in range(0x400)],
           'nodes': {}, 'visits': []}
    for i in range(0x400):
        n = cap['buckets'][i]
        while n and hex(n) not in cap['nodes']:
            cap['nodes'][hex(n)] = node(n, 'o')
            n = u32(n + 0xc)
    # the source chains too (a node can only be reached through 0x1c3cf0 if its bucket was visited, so walk both)
    for i in range(0x400):
        n = cap['src'][i]
        while n and hex(n) not in cap['nodes']:
            cap['nodes'][hex(n)] = node(n, 'o')
            n = u32(n + 8)
    n, seen = head, set()
    while n and n not in seen:
        seen.add(n)
        cap['nodes'][hex(n)] = node(n, 'l')
        n = u32(n + 0xc)
    if len(caps) < 3:
        caps.append(cap)
        rec[0] = cap
    else:
        rec[0] = None


def bucket(addr):
    # at 0x132ad9 esi holds the bucket index * 4 (0x132a90) as a value, not an address: no u32() here
    if rec[0] is not None:
        rec[0]['visits'].append(['bucket', E.ireg('ESI') >> 2])


def objectnode(addr):
    if rec[0] is not None:
        ecx = E.ireg('ECX')
        rec[0]['visits'].append(['object', ecx])


def listnode(addr):
    if rec[0] is not None:
        head = u32(E.ireg('ESP') + 0xac)
        rec[0]['visits'].append(['list', head])


E.mu.hook_add(UC_HOOK_CODE, probe(start), begin=0x132a73, end=0x132a73)
E.mu.hook_add(UC_HOOK_CODE, probe(bucket), begin=0x132ad9, end=0x132ad9)
E.mu.hook_add(UC_HOOK_CODE, probe(objectnode), begin=0x132ae7, end=0x132ae7)
E.mu.hook_add(UC_HOOK_CODE, probe(listnode), begin=0x132aa7, end=0x132aa7)


def cb(vt, tk):
    cur[0] = vt
    if vt > 1.5 and not sent[0]:
        sent[0] = 1; E.keyq.extend([0x5000] * 10 + [0x1c0d])


T.go(secs, log=1.0, cb=cb)
json.dump({'walks': caps, 'vt': cur[0]}, open(out, 'w'))
print('%d walks -> %s' % (len(caps), out), flush=True)
for c in caps:
    print('  vt %.3f stamp %#x head %#x: %d bucket heads, %d nodes, %d visits' %
          (c['vt'], c['stamp'], c['head'], sum(1 for x in c['buckets'] if x), len(c['nodes']), len(c['visits'])),
          flush=True)
