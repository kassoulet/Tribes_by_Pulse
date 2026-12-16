# The TitleParticles setup 0x110adc: the record 0x1165ec allocates, the fields 0x110adc fills, the 8 corners and box
# 0x116dd8 writes, the pixel sprites 0x117258 builds and the 9569 vertices the loop over tribes.pic creates.
#
# Hooks:
#   0x110adc   entry: vt, the previous frame time [0x1a1488], the mesh array ([0x1a1470], [0x1a1444]) and each mesh's
#              float at +0x00 before the 10000.0 add
#   0x110b73   just after 0x1165ec: the record pointer, the head 0x98 bytes
#   0x110e83   the ret of 0x110adc: the full 0x118-byte record, the vertices and the 0x7ce-byte pixel table, the RNG
#              index/seed, the meshes' +0x00 after the add, and the globals 0x110adc read
#
# usage: partinit.py OUT.json [SECONDS]
import sys, os, json, struct
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import tick as T, emucore as E
from unicorn import *

out = sys.argv[1]
secs = float(sys.argv[2]) if len(sys.argv) > 2 else 35.6
raw = lambda a, n: bytes(E.mu.mem_read(a, n))
u32 = lambda a: struct.unpack('<I', raw(a, 4))[0]
i32 = lambda a: struct.unpack('<i', raw(a, 4))[0]
f32 = lambda a: struct.unpack('<f', raw(a, 4))[0]

cur = [0.0]
sent = [0]
cap = {}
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
            if bad[0] < 4:
                bad[0] += 1
                print('probe failed at pc %#x vt %.3f: %r' % (addr, cur[0], e), flush=True)
    return run


def entry(addr):
    nmesh = i32(0x1a1470)
    base = u32(0x1a1444)
    cap['entry'] = {'vt': round(cur[0], 6), 'last_time': f32(0x1a1488), 'nmesh': nmesh, 'mesh_base': base,
                    'mesh0_before': [f32(base + 0x358 * i) for i in range(min(nmesh, 64))],
                    'limit': f32(0x1a1484), 'rate': f32(0x1a1288), 'tick': i32(0x19437c),
                    'flash': u32(0x1942f4), 'flag59a8': u32(0x1959a8),
                    'pcount': i32(0x1a1490), 'ptable': u32(0x1a1494),
                    'rng': u32(0x19599c), 'seed': u32(0x195d7c)}


def after_alloc(addr):
    p = u32(0x19d7d8)
    cap['after_alloc'] = {'vt': round(cur[0], 6), 'rec': p, 'table': u32(0x1a1494), 'count': i32(0x1a1490),
                          'head': raw(p, 0x98).hex()}


def done(addr):
    p = u32(0x19d7d8)
    rec = raw(p, 0x118)
    head = rec[:0x98]
    cnt = struct.unpack_from('<i', head, 0x88)[0]
    vbase = struct.unpack_from('<I', head, 0x8c)[0]
    pbase = struct.unpack_from('<I', head, 0x94)[0]
    verts = raw(vbase, cnt * 0x1c)
    pixels = raw(pbase, 0x7ce)
    nmesh = i32(0x1a1470)
    mbase = u32(0x1a1444)
    cap['done'] = {'vt': round(cur[0], 6), 'rec': p, 'record': rec.hex(), 'count': cnt,
                   'vbase': vbase, 'pbase': pbase, 'verts': verts.hex(), 'pixels': pixels.hex(),
                   'rng': u32(0x19599c), 'seed': u32(0x195d7c),
                   'mesh0_after': [f32(mbase + 0x358 * i) for i in range(min(nmesh, 64))],
                   'pcount': i32(0x1a1490), 'ptable': u32(0x1a1494), 'table_ptr': u32(0x1a1494),
                   'last_time': f32(0x1a1488), 'flash': u32(0x1942f4),
                   'limit': f32(0x1a1484), 'rate': f32(0x1a1288), 'tick': i32(0x19437c)}
    raise Done()


for a, fn in ((0x110adc, entry), (0x110b73, after_alloc), (0x110e83, done)):
    E.mu.hook_add(UC_HOOK_CODE, probe(fn), begin=a, end=a)


def cb(vt, tk):
    cur[0] = vt
    if vt > 1.5 and not sent[0]:
        sent[0] = 1
        E.keyq.extend([0x5000] * 10 + [0x1c0d])


try:
    T.go(secs, log=10.0, cb=cb)
except Done:
    pass
json.dump(cap, open(out, 'w'))
print('captured:', {k: (v.get('vt') if isinstance(v, dict) else None) for k, v in cap.items()}, flush=True)
if 'done' in cap:
    d = cap['done']
    print('record %d bytes, count %d, verts %d bytes, pixels %d bytes, rng %d seed %#x' %
          (len(d['record']) // 2, d['count'], len(d['verts']) // 2, len(d['pixels']) // 2, d['rng'], d['seed']), flush=True)
    rec = bytes.fromhex(d['record'])
    for off in range(0, 0x118, 4):
        print('  +%03x %s f %g i %d' % (off, rec[off:off + 4].hex(), struct.unpack_from('<f', rec, off)[0],
                                       struct.unpack_from('<i', rec, off)[0]), flush=True)
