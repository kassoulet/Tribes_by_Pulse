# The original's per-mesh animation results in part 2: every call of 0x130434 (its time, position, basis, the two mesh matrices)
# and every mesh/camera product of 0x14c49f, as JSON for web/tools/test-part2mesh.mjs.
# usage: [JUMP=ORDER] part2mesh.py SECONDS OUT.json [EVERY]      (EVERY: log one frame time out of so many)
import sys, os, json, struct
ARGS = sys.argv[:]
HERE = os.path.dirname(os.path.abspath(__file__)); sys.path.insert(0, HERE)
sys.argv = [sys.argv[0], ARGS[1], ARGS[2] + '.ref', '0', '0']        # part2ref.py stores no page
head, tail = open(os.path.join(HERE, 'part2ref.py')).read().split('def save():')
exec(head)
EVERY = int(ARGS[3]) if len(ARGS) > 3 else 1
log = []; times = {}
fl = lambda a, n: list(struct.unpack('<%df' % n, raw(a, 4 * n)))
name = lambda m: raw(m + 0x344, 16).split(b'\0')[0].decode('latin1')

def wanted(t): return part2[0] and times.setdefault(t, len(times)) % EVERY == 0

def mesh_done(uc, a, s, u):
    m = E.ireg('ECX'); t = f32(E.ireg('ESP') + 0xf8)
    if wanted(t): log.append(['anim', len(moves), t, name(m), f32(m + 0x25c), fl(m + 0x318, 3), fl(m + 0x2e8, 16), fl(m + 0x268, 16), fl(m + 0x2a8, 16), m])

def product(uc, a, s, u):
    if part2[0]: log.append(['view', E.ireg('ECX'), fl(E.ireg('EDX'), 16), fl(E.ireg('EAX'), 16)]) if times and max(times.values()) % EVERY == 0 else None

E.mu.hook_add(UC_HOOK_CODE, mesh_done, begin=0x130820, end=0x130820)
E.mu.hook_add(UC_HOOK_CODE, product, begin=0x14c49f, end=0x14c49f)
exec('def save():' + tail)
json.dump(log, open(ARGS[2], 'w')); print('logged', len(log), 'times', len(times))
