# Where in the demo does the walk's particle phase have anything to do?  Hooks the walk (0x132608) once per frame and
# logs the counts the particle phase and the object phase work from, so a frame with particles can be found before
# writing a probe for it.
#
#   [0x1a1490] particles (the 0x1329af loop's count)
#   [0x1a1458] the object records (stride 0xf4, [0x1a147c] of them)
#   [0x1a1470] the 0x358 records
#   [0x1a128c], [0x1a1288] the scene id / time the driver 0x119338 advances
#
# usage: scanparts.py SECONDS OUT.json
import sys, os, json, struct
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import tick as T, emucore as E
from unicorn import *

secs = float(sys.argv[1]); out = sys.argv[2]
i32 = lambda a: struct.unpack('<i', bytes(E.mu.mem_read(a, 4)))[0]

cur = [0.0]
rows = []
sent = [0]


def walk(uc, addr, size, u):
    rows.append({'vt': round(cur[0], 4), 'particles': i32(0x1a1490), 'objs': i32(0x1a147c),
                 'rec358': i32(0x1a1470), 'scene': i32(0x1a128c)})


E.mu.hook_add(UC_HOOK_CODE, walk, begin=0x132608, end=0x132608)


def cb(vt, tk):
    cur[0] = vt
    if vt > 1.5 and not sent[0]:
        sent[0] = 1; E.keyq.extend([0x5000] * 10 + [0x1c0d])


T.go(secs, log=5.0, cb=cb)
json.dump({'frames': rows, 'vt': cur[0]}, open(out, 'w'))
# collapse to runs of the same (particles, objs, rec358, scene)
runs = []
for r in rows:
    k = (r['particles'], r['objs'], r['rec358'], r['scene'])
    if runs and runs[-1]['k'] == k:
        runs[-1]['n'] += 1; runs[-1]['vt1'] = r['vt']
    else:
        runs.append({'k': k, 'vt0': r['vt'], 'vt1': r['vt'], 'n': 1})
print('%d frames, %d runs -> %s' % (len(rows), len(runs), out), flush=True)
for q in runs:
    print('  vt %.3f..%.3f x%d  particles %d objs %d rec358 %d scene %d' %
          (q['vt0'], q['vt1'], q['n'], *q['k']), flush=True)
