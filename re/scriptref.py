# The script timeline: what the demo's own dispatcher sees, sampled once per call.
#
#   0x111368  the per-frame script dispatch.  It compares the XM player's order word (0x172a46) and row word
#             (0x172a4a) against the *next* table entry and moves [0x1a1234] on when the position has passed it; the
#             table at 0x198790 is stride 20: +0 order, +4 row, +8 start, +0xc loop, +0x10 end.  Each call records
#             (order, row, entry index, vt) so web/tools/test-timeline.mjs can check the ported clock and dispatcher.
#   the table is dumped in the end-of-run dump: 64 entries, with their three function pointers, so the parsed
#   SCRIPT.UNR can be compared with the loader's own table.
# usage: scriptref.py SECONDS OUT.json
import sys, os, json, struct
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import tick as T, emucore as E
from unicorn import *
from unicorn.x86_const import *

secs = float(sys.argv[1]); out = sys.argv[2]
u16 = lambda a: struct.unpack('<H', bytes(E.mu.mem_read(a, 2)))[0]
u32 = lambda a: struct.unpack('<I', bytes(E.mu.mem_read(a, 4)))[0]

samples = []
cur = [0.0]; sent = [0]


def at_dispatch(uc, a, s, u):
    samples.append({'vt': cur[0], 'order': u16(0x172a46), 'row': u16(0x172a4a),
                    'cur': u32(0x1a1234), 'changed': E.mu.mem_read(0x1a12c9, 1)[0]})


E.mu.hook_add(UC_HOOK_CODE, at_dispatch, begin=0x111368, end=0x111368)


def cb(vt, tk):
    cur[0] = vt
    if vt > 1.5 and not sent[0]:
        sent[0] = 1; E.keyq.extend([0x5000] * 10 + [0x1c0d])


table = []
try:
    T.go(secs, log=5.0, cb=cb)
finally:
    load = E.mu.mem_read(0x1a1234 - 0x1a1234 + 0x1a1234, 0)  # noqa - keep the import of E alive for clarity
    for i in range(64):
        a = 0x198790 + 20 * i
        table.append({'order': u32(a), 'row': u32(a + 4), 'start': u32(a + 8),
                      'loop': u32(a + 12), 'end': u32(a + 16)})
    json.dump({'vt': cur[0], 'samples': samples, 'table': table}, open(out, 'w'))
    moves = [s for i, s in enumerate(samples) if i and s['cur'] != samples[i - 1]['cur']]
    print('vt %.2f: %d dispatcher calls, %d entry changes, orders %d..%d' % (
        cur[0], len(samples), len(moves), samples[0]['order'] if samples else -1,
        samples[-1]['order'] if samples else -1), flush=True)
    for m in moves[:12]:
        print('  vt %.3f order %d row %d -> entry %d' % (m['vt'], m['order'], m['row'], m['cur']), flush=True)
