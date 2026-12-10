# The position-key tangent pass 0x12d64c..0x12d858 and its routine 0x130bd8, dumped from the running demo.
#
# The fill leaves each 13-float key's +0x10..+0x24 zero; this later pass calls 0x130bd8(index, array) for slots
# 1..count+1 of every mesh's position keys (+0x210), every object's position keys (+0xa4), the scene records' four
# arrays and the light records' array, and writes the in tangent (+0x10..+0x18) and the out tangent (+0x1c..+0x24).
# The object phase 0x13083c's Hermite block reads exactly those six floats, which is why a scene rebuilt without them
# poses 0.19 off in the translation.
#
# This probe prints the routine's constants ([0x191080], the double [0x191084], [0x19108c], [0x191090], and the ones
# already known) and, at 0x12d85a (the instruction after the pass, before the quaternion chaining at 0x12d8d2), the
# first slots of object 0's position array with the tangents the routine wrote.
#
# usage: tangentref.py SECONDS OUT.json
import sys, os, json, struct
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import tick as T, emucore as E
from unicorn import *
from unicorn.x86_const import *

secs = float(sys.argv[1]); out = sys.argv[2]
raw = lambda a, n: bytes(E.mu.mem_read(a, n))
u32 = lambda a: struct.unpack('<I', raw(a, 4))[0]
f32 = lambda a: struct.unpack('<f', raw(a, 4))[0]
f64 = lambda a: struct.unpack('<d', raw(a, 8))[0]

cur = [0.0]
dumps = []


def dump():
    counts = [u32(a) for a in (0x1a1470, 0x1a1474, 0x1a1478, 0x1a147c, 0x1a1480)]
    arrays = [u32(a) for a in (0x1a1444, 0x1a1448, 0x1a144c, 0x1a1458, 0x1a1450)]
    d = {
        'vt': round(cur[0], 4), 'counts': counts, 'arrays': arrays,
        'consts': {
            'f191074': f32(0x191074), 'f191078': f32(0x191078), 'f19107c': f32(0x19107c),
            'f191080': f32(0x191080), 'd191084': f64(0x191084),
            'f19108c': f32(0x19108c), 'f191090': f32(0x191090), 'f191094': f32(0x191094),
            'f191098': f32(0x191098), 'f19109c': f32(0x19109c), 'f1910a0': f32(0x1910a0),
            'f1910a4': f32(0x1910a4),
        },
        'objs': [], 'meshes': [],
    }
    nm, no = counts[0], counts[1]
    for i in range(min(no, 3)):
        o = arrays[1] + i * 0x1c0
        n = u32(o + 0x9c); arr = u32(o + 0xa4)
        d['objs'].append({'i': i, 'count': n, 'array': arr,
                          'keys': [[f32(arr + 0x34 * (1 + k) + 4 * j) for j in range(13)] for k in range(min(n, 5))]})
    for i in range(min(nm, 3)):
        m = arrays[0] + i * 0x358
        n = u32(m + 0x200); arr = u32(m + 0x210)
        d['meshes'].append({'i': i, 'count': n, 'array': arr,
                            'keys': [[f32(arr + 0x34 * (1 + k) + 4 * j) for j in range(13)] for k in range(min(n, 5))]})
    print('vt %.2f counts %r obj0 keys %r' % (cur[0], counts, d['objs'][0]['keys'][:2] if d['objs'] else None),
          flush=True)
    dumps.append(d)


seen = set()


def on_tangents_done(uc, addr, s, u):
    key = (u32(0x1a1480), u32(0x1a1470), u32(0x1a1474))
    if key in seen:
        return
    seen.add(key)
    dump()


sent = [0]


def cb(vt, tk):
    cur[0] = vt
    # the same key presses re/fillref.py uses: without them the demo sits in its title sequence and the first scene
    # load is well past 19 s
    if vt > 1.5 and not sent[0]:
        sent[0] = 1
        E.keyq.extend([0x5000] * 10 + [0x1c0d])


E.mu.hook_add(UC_HOOK_CODE, on_tangents_done, begin=0x12d85a, end=0x12d85a)
T.go(secs, log=20.0, cb=cb)
with open(out, 'w') as f:
    json.dump({'dumps': dumps}, f)
if not dumps:
    print('no tangent pass up to %.1fs' % secs, flush=True)
