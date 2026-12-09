# Two things the walk depends on, in one run:
#
# 1. the per-object phase 0x13110c - what it does to a record and what its transform produces (this is where the object's
#    +0x14/+0x18/+0x1c become the world position the walk later projects), and
# 2. **who writes the 0x1c2c30 table** the bucket split reads: every store into 0x1c2c30..0x1c3c30 (the 0x400 heads) and
#    into the node arena (0x3ff0000..0x4200000), summarised per instruction pointer.
#
# Also records 0x132e82's arguments (the palette fade) so the level it is handed can be read directly.
#
# usage: objref.py SECONDS OUT.json
import sys, os, json, struct, collections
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
objs = []
cur_obj = [None]
heads = []            # (pc, addr, value) stores into 0x1c2c30..0x1c3c30
arena = []            # the same for the node arena, capped
fades = []
per_pc = collections.Counter()
bad = [0]
MAXH, MAXA, MAXO = 4000, 3000, 60


class Done(Exception):
    pass


def probe(fn):
    def run(uc, addr, s, u):
        try:
            fn(addr)
        except Done:
            raise
        except Exception as e:
            if bad[0] < 5:
                bad[0] += 1
                print('probe failed at pc %#x vt %.3f: %r' % (addr, cur[0], e), flush=True)
    return run


def entry(addr):
    """0x13110c: one object, with the frame time pushed.  The code hook fires before the pushes, so the
    argument is at [esp+4] (inside the body it is [esp+0x18] only after push ebx/edx and sub esp,0xc)."""
    if len(objs) >= MAXO:
        return
    esp = E.ireg('ESP')
    o = E.ireg('EAX')
    d = {'vt': round(cur[0], 4), 'obj': o, 'time': f32(esp + 4), 'at6c': f32(o + 0x6c),
         'before': [f32(o + 0x14), f32(o + 0x18), f32(o + 0x1c)],
         'at14': f32(o + 0x14), 'f0': u32(o + 0xf0), 'kind': i32(o + 0xf0) >> 16}
    objs.append(d)
    cur_obj[0] = d


anims = []
cur_anim = [None]


def anim_entry(addr):
    """0x130fd0: the per-object animation, also called straight from the driver.  Argument at [esp+4]."""
    if len(anims) >= MAXO * 4:
        return
    esp = E.ireg('ESP')
    o = E.ireg('EAX')
    d = {'vt': round(cur[0], 4), 'obj': o, 'time': f32(esp + 4), 'idx': u32(o + 0x5c),
         'track': u32(o + 0x60), 'rec4': raw(o + 4, 2).hex(),
         'before': [f32(o + 0x14), f32(o + 0x18), f32(o + 0x1c)], 'stamp': f32(o + 0x6c),
         'counter': u32(0x1c3c98)}
    d['keys'] = [[f32(d['track'] + 0x34 * (d['idx'] + k) + 4 * j) for j in range(13)] for k in (0, 1)]
    d['consts'] = [f32(0x191094), f32(0x191098), f32(0x19109c), f32(0x1910a0), f32(0x1910a4)]
    anims.append(d)
    cur_anim[0] = d


def anim_weights(addr):
    """0x13109f: the four coefficients 0x130fd0 just stored at [esp+0x14], [esp+0x10], [esp+0x18], [esp+0x1c].
    They are the only part of the evaluation a static key track can still exercise."""
    d = cur_anim[0]
    if d is None:
        return
    esp = E.ireg('ESP')
    d['weights'] = [f32(esp + 0x14), f32(esp + 0x10), f32(esp + 0x18), f32(esp + 0x1c)]


def anim_after(addr):
    d = cur_anim[0]
    if d is None:
        return
    o = d['obj']
    d['after'] = [f32(o + 0x14), f32(o + 0x18), f32(o + 0x1c)]
    d['stamp_after'] = f32(o + 0x6c)
    d['idx_after'] = u32(o + 0x5c)
    d['counter_after'] = u32(0x1c3c98)
    cur_anim[0] = None


def after(addr):
    """0x13122c: the phase's ret, so the record is what it left."""
    d = cur_obj[0]
    if d is None:
        return
    o = d['obj']
    d['after'] = [f32(o + 0x14), f32(o + 0x18), f32(o + 0x1c)]
    d['a0'] = [f32(o + 0xa0), f32(o + 0xa4), f32(o + 0xa8)]
    d['at6c_after'] = f32(o + 0x6c)
    d['model'] = u32(0x1a145c)
    m = None
    try:
        mp = u32(0x1a145c) + (d['kind'] * 0x4d if d['kind'] not in (-1, 0xffff) else 0) + 0x45
        if d['kind'] not in (-1, 0xffff):
            mp = u32(mp)
            m = [f32(mp + 0x2e8 + 4 * i) for i in range(14)]
        d['mptr'] = mp
        d['matrix'] = m
    except Exception:
        d['matrix'] = None


def fade(addr):
    """0x132e82: the palette ramp."""
    if len(fades) < 40:
        fades.append({'vt': round(cur[0], 4), 'eax': i32(E.ireg('EAX')), 'ebx': u32(E.ireg('EBX')),
                      'edx': u32(E.ireg('EDX')), 'now': i32(0x194380), 'start': f32(0x1c2bc0),
                      'raw': i32(0x1c2bc4) if True else 0})


def mem(uc, access, addr, size, value, u):
    try:
        if 0x1c2c30 <= addr < 0x1c3c30:
            if len(heads) < MAXH:
                heads.append([E.ireg('EIP'), addr, value & 0xffffffff])
            per_pc[E.ireg('EIP')] += 1
        elif 0x3ff0000 <= addr < 0x4200000:
            if len(arena) < MAXA:
                arena.append([E.ireg('EIP'), addr, value & 0xffffffff, round(cur[0], 3)])
    except Exception:
        pass


for a, fn in ((0x13110c, entry), (0x13122c, after), (0x132e82, fade),
              (0x130fd0, anim_entry), (0x13109f, anim_weights), (0x131100, anim_after)):
    E.mu.hook_add(UC_HOOK_CODE, probe(fn), begin=a, end=a)
E.mu.hook_add(UC_HOOK_MEM_WRITE, mem)


def cb(vt, tk):
    cur[0] = vt
    if vt > 1.5 and not sent[0]:
        sent[0] = 1; E.keyq.extend([0x5000] * 10 + [0x1c0d])


T.go(secs, log=10.0, cb=cb)
json.dump({'objs': objs, 'anims': anims, 'heads': heads, 'arena': arena, 'fades': fades,
           'perpc': [[p, n] for p, n in per_pc.most_common(20)], 'vt': cur[0]}, open(out, 'w'))
print('%d object phases, %d anims, %d head stores, %d arena stores, %d fades -> %s' %
      (len(objs), len(anims), len(heads), len(arena), len(fades), out), flush=True)
for d in anims[:4]:
    print('  anim %#x vt %.3f t %.4f idx %d -> idx %d: %s -> %s (stamp %.4f)' %
          (d['obj'], d['vt'], d['time'], d['idx'], d.get('idx_after', -1), d['before'], d.get('after'),
           d.get('stamp_after', 0)), flush=True)
print('head stores per pc:', [(hex(p), n) for p, n in per_pc.most_common(8)], flush=True)
for d in objs[:4]:
    print('  obj %#x kind %d t %.3f: %s -> %s' % (d['obj'], d['kind'], d['time'], d['before'], d.get('after')),
          flush=True)
for f in fades[:6]:
    print('  fade vt %.3f level %d (now %d start %.1f)' % (f['vt'], f['eax'], f['now'], f['start']), flush=True)
