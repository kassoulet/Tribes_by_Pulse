# The walk's particle phase (0x1329af) and the billboard draw it produces nodes for (0x116ae4).
#
# Scene 1 has no particles ([0x1a1490] = 0), so this probe runs until it has captured the first walks that do, and dumps
# everything the port needs to rebuild them:
#   * at 0x1329af: the count, the pointer table, the list head before the phase, the frame context's matrix and the
#     globals the depth key uses, and every record of the table (position, bias, sprite fields, vertices)
#   * at 0x132a73 (the chain walk): the list as the phase left it - kind / object / bucket / next per node
#   * at 0x116ae4: the record and frame context of every billboard the walk reaches, every vertex iteration
#     (0x116b8e mode 1, 0x116cad mode 2), the ints the projection stored (0x116c5d / 0x116d7c) and the blitter call
#     arguments (0x116c8d / 0x116dc2)
#
# usage: partref.py SECONDS OUT.json
import sys, os, json, struct
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import tick as T, emucore as E
from unicorn import *

secs = float(sys.argv[1]); out = sys.argv[2]
raw = lambda a, n: bytes(E.mu.mem_read(a, n))
u32 = lambda a: struct.unpack('<I', raw(a, 4))[0]
i32 = lambda a: struct.unpack('<i', raw(a, 4))[0]
f32 = lambda a: struct.unpack('<f', raw(a, 4))[0]

cur = [0.0]
sent = [0]
caps = []
rec = [None]          # the frame being captured, or None
bad = [0]


class Done(Exception):
    pass


def probe(fn):
    def run(uc, addr, s, u):
        try:
            fn(addr)
        except Done:
            raise
        except Exception as e:
            if bad[0] < 3:
                bad[0] += 1
                print('probe failed at pc %#x vt %.3f: %r' % (addr, cur[0], e), flush=True)
    return run


def record(a):
    n = i32(a + 0x88)
    verts = []
    base = u32(a + 0x8c)
    for i in range(max(0, min(n, 16384))):
        v = base + 0x1c * i
        verts.append([f32(v), f32(v + 4), f32(v + 8), f32(v + 0x18)])
    return {'addr': a, 'bias': f32(a), 'pos': [f32(a + 0x28), f32(a + 0x2c), f32(a + 0x30)],
            'count': n, 'verts': verts, 'pixels': u32(a + 0x94), 'size': i32(a + 0x98), 'mode': i32(a + 0x9c)}


def phase(addr):
    """0x1329af: the particle phase starts here for a frame."""
    if len(caps) >= 3:
        raise Done()
    esp = E.ireg('ESP')
    ctx = u32(esp + 0xa0)
    count = i32(0x1a1490)
    if count <= 0:
        rec[0] = None                     # nothing to port on this frame
        return
    f = {'vt': round(cur[0], 4), 'stamp': u32(0x1a13ec), 'ctx': ctx, 'count': count,
         'table': u32(0x1a1494), 'head': u32(esp + 0xac),
         'matrix': [f32(ctx + 0xa8 + 4 * i) for i in range(15)],
         'depthBias': f32(0x1a1498), 'depthScale': f32(0x1a149c), 'near': f32(0x1a1404),
         'focalX': f32(0x1a13f4), 'focalY': f32(0x1a13f8),
         'centreX': f32(0x1a1400), 'centreY': f32(0x1a13fc),
         'width': i32(ctx + 0x24), 'height': i32(ctx + 0x28), 'stride': i32(ctx + 0x2c),
         'recs': [record(u32(u32(0x1a1494) + 4 * i)) for i in range(min(count, 32))],
         'list': None, 'bills': []}
    caps.append(f)
    rec[0] = f


def listdump(addr):
    """0x132a73: the chain walk starts, so the list is what the particle phase left."""
    f = rec[0]
    if f is None:
        return
    nodes, n, seen = [], u32(E.ireg('ESP') + 0xac), set()
    while n and n not in seen and len(nodes) < 64:
        seen.add(n)
        nodes.append({'addr': n, 'kind': u32(n), 'obj': u32(n + 4), 'bucket': u32(n + 8), 'next': u32(n + 0xc)})
        n = u32(n + 0xc)
    f['list'] = nodes


def bill(addr):
    """0x116ae4: a kind-2 node reaches the billboard draw."""
    f = rec[0]
    if f is None:
        return
    r, ctx = E.ireg('EAX'), E.ireg('EDX')
    f['bills'].append({'rec': r, 'ctx': ctx, 'verts': [], 'calls': []})


def vstart(addr):
    f = rec[0]
    if f is None or not f['bills']:
        return
    f['bills'][-1]['verts'].append({'at': E.ireg('EDI')})


def vproj(addr):
    f = rec[0]
    if f is None or not f['bills'] or not f['bills'][-1]['verts']:
        return
    esp = E.ireg('ESP')
    f['bills'][-1]['verts'][-1].update({'x': i32(esp + 0x14), 'y': i32(esp), 'Y': f32(esp + 0x20),
                                        'invW': f32(esp + 0x1c)})


def vcall(addr):
    f = rec[0]
    if f is None or not f['bills']:
        return
    f['bills'][-1]['calls'].append({'x': E.ireg('EAX'), 'y': E.ireg('EDX'),
                                    'stride2': E.ireg('EBX'), 'pixels': E.ireg('ECX')})


for a, fn in ((0x1329af, phase), (0x132a73, listdump), (0x116ae4, bill), (0x116b8e, vstart),
              (0x116cad, vstart), (0x116c5d, vproj), (0x116d7c, vproj), (0x116c8d, vcall), (0x116dc2, vcall)):
    E.mu.hook_add(UC_HOOK_CODE, probe(fn), begin=a, end=a)


def cb(vt, tk):
    cur[0] = vt
    if vt > 1.5 and not sent[0]:
        sent[0] = 1; E.keyq.extend([0x5000] * 10 + [0x1c0d])


try:
    T.go(secs, log=10.0, cb=cb)
except Done:
    print('captured %d frames, stopped at vt %.3f' % (len(caps), cur[0]), flush=True)
json.dump({'frames': caps, 'vt': cur[0]}, open(out, 'w'))
print('%d frames -> %s' % (len(caps), out), flush=True)
for f in caps:
    print('  vt %.4f: %d particles, %d recs, %d list nodes, %d billboards, %d blits' %
          (f['vt'], f['count'], len(f['recs']), len(f['list'] or []), len(f['bills']),
           sum(len(b['calls']) for b in f['bills'])), flush=True)
