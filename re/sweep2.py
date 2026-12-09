# Two questions in one sweep of the whole demo:
#
#  1. Does any frame reach the walk's level+affine entry 0x132038?  The kind switch calls it for a kind-1 material whose
#     context dword [ctx] is non-zero (0x132b29 / 0x132b2e), so both counts are logged: every drawing entry's call count
#     and, per kind, how often [ctx] / [ctx+0x10] are non-zero.
#  2. Does any animated object use a *moving* key pair?  The object phase's position track 0x130fd0 takes the key pair
#     around the frame time; every distinct (track, index) whose two key records differ is dumped with its times,
#     positions and tangents, so a capture can be aimed at it.
#
# usage: sweep2.py SECONDS OUT.json  (logs every LOG seconds, writes OUT at the end)
import sys, os, json, struct, collections
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import tick as T, emucore as E
from unicorn import *

secs = float(sys.argv[1]); out = sys.argv[2]
raw = lambda a, n: bytes(E.mu.mem_read(a, n))
u32 = lambda a: struct.unpack('<I', raw(a, 4))[0]
i32 = lambda a: struct.unpack('<i', raw(a, 4))[0]
f32 = lambda a: struct.unpack('<f', raw(a, 4))[0]

cur = [0.0]; sent = [0]; bad = [0]
entries = collections.Counter()
cases132038 = []
kinds = collections.Counter()          # (kind nibble, at0 != 0, at10 != 0)
kind_vt = {}
moving = []
seen = set()
anim_calls = [0]
MAXCASES = 6
MAXMOV = 64
REC = 0x34


class Done(Exception):
    pass


def probe(fn):
    def run(uc, addr, s, u):
        try:
            fn(addr)
        except Done:
            raise
        except Exception as e:
            if bad[0] < 6:
                bad[0] += 1
                print('probe failed at pc %#x vt %.3f: %r' % (addr, cur[0], e), flush=True)
    return run


ENTRY_ADDRS = (0x131f80, 0x132038, 0x132118, 0x13220e, 0x1322ac, 0x13236c, 0x132408, 0x132490, 0x132518,
               0x1325b4)


def entry_hook(name):
    def run(addr):
        entries[name] += 1
        if addr == 0x132038 and len(cases132038) < MAXCASES:
            # the list is in eax (the entry's own first argument, set by the walk at 0x132b2b)
            lst = E.ireg('EAX') & 0xffffffff
            d = {'vt': round(cur[0], 4), 'list': lst, 'at0': u32(lst), 'atc': u32(lst + 0xc),
                 'level': f32(lst + 8), 'args': [u32(lst + 0x30 + 4 * k) for k in range(3)],
                 'uv': [u32(lst + 0x24 + 4 * k) for k in range(3)],
                 'kind': raw(lst + 0x6c, 1)[0] if lst else None}
            cases132038.append(d)
            print('0x132038 TAKEN vt %.3f list %#x at0 %#x level %.2f' % (cur[0], lst, d['at0'], d['level']),
                  flush=True)
    return run


def obj(addr):
    """0x15a82d: the object loop of 0x15a824, esi = the 0x3c-byte object, [esi] = its context (material) record."""
    esi = E.ireg('ESI') & 0xffffffff
    ctx = u32(esi)
    if not (0x10000 < ctx < 0x38000000):
        return
    try:
        kind = raw(ctx + 0x6c, 1)[0] & 0xf
        at0 = u32(ctx) != 0
        at10 = u32(ctx + 0x10) != 0
    except Exception:
        return
    k = (kind, at0, at10)
    kinds[k] += 1
    if k not in kind_vt:
        kind_vt[k] = [round(cur[0], 3), round(cur[0], 3)]
    else:
        kind_vt[k][1] = round(cur[0], 3)


def anim(addr):
    """0x130fd0 entry: [esp+4] is the time argument (a code hook fires before the pushes)."""
    anim_calls[0] += 1
    esp = E.ireg('ESP')
    o = E.ireg('EAX') & 0xffffffff
    if len(moving) >= MAXMOV:
        return
    try:
        time = f32(esp + 4)
        idx = u32(o + 0x5c) & 0x7fffffff
        track = u32(o + 0x60)
        if not (0x10000 < track < 0x38000000) or idx > 0x1000:
            return
        a = track + REC * idx
        b = a + REC
        ka = raw(a, REC)
        kb = raw(b, REC)
    except Exception:
        return
    # the time at +0x0 differs for the two sentinel keys even in a static pose, so only the pose itself decides
    if ka[4:] == kb[4:]:
        return
    key = (track, idx)
    if key in seen:
        return
    seen.add(key)
    fa = struct.unpack('<13f', ka)
    fb = struct.unpack('<13f', kb)
    moving.append({'vt': round(cur[0], 4), 'time': time, 'obj': o, 'track': track, 'idx': idx,
                   'keys': [list(fa), list(fb)]})
    print('MOVING vt %.3f track %#x idx %d  t %.3f..%.3f  pos %s -> %s' %
          (cur[0], track, idx, fa[0], fb[0], ['%.3f' % v for v in fa[1:4]], ['%.3f' % v for v in fb[1:4]]),
          flush=True)


for a in ENTRY_ADDRS:
    E.mu.hook_add(UC_HOOK_CODE, probe(entry_hook('%x' % a)), begin=a, end=a)
E.mu.hook_add(UC_HOOK_CODE, probe(obj), begin=0x15a82d, end=0x15a82d)
E.mu.hook_add(UC_HOOK_CODE, probe(anim), begin=0x130fd0, end=0x130fd0)


def cb(vt, tk):
    cur[0] = vt
    if vt > 1.5 and not sent[0]:
        sent[0] = 1; E.keyq.extend([0x5000] * 10 + [0x1c0d])


T.go(secs, log=20.0, cb=cb)
json.dump({'vt': cur[0], 'entries': entries, 'cases132038': cases132038,
           'kinds': [{'kind': k[0], 'at0': k[1], 'at10': k[2], 'n': n, 'vt': kind_vt[k]} for k, n in
                     sorted(kinds.items())],
           'anim_calls': anim_calls[0], 'moving': moving}, open(out, 'w'))
print('done vt %.2f: %d anim calls, %d distinct moving key pairs, %d kind combinations' %
      (cur[0], anim_calls[0], len(moving), len(kinds)), flush=True)
print('entries: %s' % dict(entries), flush=True)
for q in sorted(kinds.items()):
    print('  kind %2d at0 %d at10 %d: %d objects, vt %.2f..%.2f' %
          (q[0][0], q[0][1], q[0][2], q[1], kind_vt[q[0]][0], kind_vt[q[0]][1]), flush=True)
print('0x132038 cases: %d' % len(cases132038), flush=True)
