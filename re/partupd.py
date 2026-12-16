# The particle update 0x1167d8 and its emitter 0x116674: every call's record before and after, the spawn count, the
# RNG seed and table, and the constants the two routines read.
#
# The demo has one particle (scene 1, after TitleParticles at ~35.3 s, see re/partref.py), so this runs to just past
# 35.3 s and dumps the first CALLS calls of 0x1167d8 (record fields 0x00..0x98, vertex array, RNG state before/after).
# Also dumps once: the 1024-float table 0x19499c, the double constants 0x190a2b / 0x190b43..0x190b60, the seed at
# 0x195d7c and the particle count/table 0x1a1490/0x1a1494.
#
# usage: partupd.py SECONDS OUT.json [CALLS]
import sys, os, json, struct
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import tick as T, emucore as E
from unicorn import *

secs = float(sys.argv[1]); out = sys.argv[2]
max_calls = int(sys.argv[3]) if len(sys.argv) > 3 else 16
raw = lambda a, n: bytes(E.mu.mem_read(a, n))
u32 = lambda a: struct.unpack('<I', raw(a, 4))[0]
i32 = lambda a: struct.unpack('<i', raw(a, 4))[0]
f32 = lambda a: struct.unpack('<f', raw(a, 4))[0]

cur = [0.0]
sent = [0]
calls = []
spawns = []
cur_rec = [None]
cur_call = [None]
cur_spawn = [None]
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
            if bad[0] < 5:
                bad[0] += 1
                print('probe failed at pc %#x vt %.3f: %r' % (addr, cur[0], e), flush=True)
    return run


def state(a):
    head = raw(a, 0x98).hex()
    n = i32(a + 0x88)
    base = u32(a + 0x8c)
    verts = ''
    if 0 < n <= 20000 and 0x10000 < base < 0x38000000:
        verts = raw(base, n * 0x1c).hex()
    d = {'head': head, 'count': n, 'base': base, 'verts': verts}
    for off in (0x4c, 0x50):
        p = u32(a + off)
        if 0x10000 < p < 0x38000000:
            d['p%02x' % off] = p
            d['m%02x' % off] = raw(p + 0x14, 0x310 - 0x14 + 4).hex() if off == 0x4c else raw(p + 0x14, 0x10).hex()
    return d


def entry(addr):
    if len(calls) >= max_calls:
        raise Done()
    rec = E.ireg('EAX')
    esp = E.ireg('ESP')
    time = f32(esp + 4)
    if [0x1a1490][0] is None:
        pass
    c = {'vt': round(cur[0], 6), 'rec': rec, 'time': time,
         'count': i32(0x1a1490), 'table': u32(0x1a1494),
         'seed': u32(0x195d7c), 'rng': u32(0x19599c),
         'before': state(rec)}
    for off in (0x4c, 0x50):
        p = u32(rec + off)
        if 0x10000 < p < 0x38000000:
            c['ptr%02x' % off] = raw(p, 0x340).hex()
    calls.append(c)
    cur_call[0] = c


def ret(addr):
    c = cur_call[0]
    if c is None:
        return
    rec = c['rec']
    c['after'] = state(rec)
    c['seed_after'] = u32(0x195d7c)
    c['rng_after'] = u32(0x19599c)
    cur_call[0] = None
    if os.environ.get('FORCE') and len(calls) == 1:
        # force the next update to emit vertices (particlesOn flag and the emission rate), to capture 0x116674
        E.wr32(0x194300, 1)
        E.mu.mem_write(rec + 0x54, struct.pack('<ff', 2.0, 0.5))
    if os.environ.get('FORCE_LIFE') and len(calls) == 1:
        # lower earlier vertices' countdowns so the next update's removal branch (life < 0) runs
        base = u32(rec + 0x8c)
        for tok in os.environ['FORCE_LIFE'].split(','):
            E.mu.mem_write(base + 0x1c * int(tok) + 0x18, struct.pack('<f', 0.5))


def spawn_entry(addr):
    c = cur_call[0]
    if c is not None:
        c['spawn'] = {'rec': E.ireg('EAX'), 'n': E.ireg('EDX'), 'seed': u32(0x195d7c), 'rng': u32(0x19599c)}
    if len(spawns) >= 6:
        return
    rec = E.ireg('EAX')
    s = {'vt': round(cur[0], 6), 'rec': rec, 'n': E.ireg('EDX'), 'seed': u32(0x195d7c), 'rng': u32(0x19599c),
         'flag': u32(0x194300), 'count': i32(rec + 0x88), 'base': u32(rec + 0x8c),
         'head': raw(rec, 0x98).hex()}
    spawns.append(s)
    cur_spawn[0] = s


def spawn_ret(addr):
    c = cur_call[0]
    if c is not None and 'spawn' in c:
        c['spawn']['seed_after'] = u32(0x195d7c)
        c['spawn']['rng_after'] = u32(0x19599c)
        a = c['spawn']['rec']
        c['spawn']['count'] = i32(a + 0x88)
        c['spawn']['base'] = u32(a + 0x8c)
    s = cur_spawn[0]
    if s is None:
        return
    cur_spawn[0] = None
    a = s['rec']
    s['seed_after'] = u32(0x195d7c)
    s['rng_after'] = u32(0x19599c)
    s['count_after'] = i32(a + 0x88)
    s['base_after'] = u32(a + 0x8c)
    n = i32(a + 0x88); base = u32(a + 0x8c)
    if 0 < n <= 20000 and 0x10000 < base < 0x38000000:
        s['verts'] = raw(base, n * 0x1c).hex()


def once(addr):
    c = cur_call[0]
    if c is None or 'consts' in c:
        return
    c['consts'] = {
        'table': raw(0x19499c, 4096).hex(),
        'dbl': raw(0x190a20, 0x48).hex(),
        'count': i32(0x1a1490), 'tableptr': u32(0x1a1494),
    }


for a, fn in ((0x1167d8, entry), (0x116ae0, ret), (0x116674, spawn_entry), (0x1167c7, spawn_ret),
              (0x1169ba, once)):
    E.mu.hook_add(UC_HOOK_CODE, probe(fn), begin=a, end=a)


def cb(vt, tk):
    cur[0] = vt
    if vt > 1.5 and not sent[0]:
        sent[0] = 1; E.keyq.extend([0x5000] * 10 + [0x1c0d])


try:
    T.go(secs, log=10.0, cb=cb)
except Done:
    print('captured %d calls, stopped at vt %.3f' % (len(calls), cur[0]), flush=True)
json.dump({'calls': calls, 'spawns': spawns, 'vt': cur[0]}, open(out, 'w'))
print('%d calls, %d spawns -> %s' % (len(calls), len(spawns), out), flush=True)
for s in spawns:
    print('  spawn vt %.4f rec %x n %d flag %d count %d -> %d seed %08x rng %d -> %08x %d' %
          (s['vt'], s['rec'], s['n'], s['flag'], s['count'], s['count_after'],
           s['seed'], s['rng'], s['seed_after'], s['rng_after']), flush=True)
for c in calls:
    print('  vt %.4f rec %x time %.6f count %d seed %08x rng %d -> count %d seed %08x rng %d%s' %
          (c['vt'], c['rec'], c['time'], c['before']['count'], c['seed'], c['rng'],
           c['after']['count'], c['seed_after'], c['rng_after'],
           ' spawn %d' % c['spawn']['n'] if 'spawn' in c else ''), flush=True)
