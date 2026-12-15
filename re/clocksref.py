# How a demo time becomes (scene, camera record, camera time, credit step): the script's own clock.
#
#   * 0x111368  the dispatcher: log each entry change (vt, order, row, entry index, the entry's order/row, fnStart/loop).
#   * 0x1100c8  SetCam's start function: sets [0x1a13e8] = camera record, [0x1a1288] = rate, [0x19437c] = int(start*[0x190004]/rate).
#   * 0x110f0c  showcredit's start function: increments [0x194308].
#   * 0x119350 / 0x1187f4  the one-time tick reset inside the two scene driver copies ([0x1959a8] == 0).
#   * 0x1312d4  the camera routine: vt (full float), its time argument, the tick counter, the rate and the record pointer.
#   * 0x119588  the colour pass call 0x132e82: vt, the fade counter r, the step start t0, the level and the step.
#   * at the end: the constants the clock multiplies by and the four timer-table entries of the PIT ISR (0x177ae6).
#
# usage: clocksref.py SECONDS OUT.json
import sys, os, json, struct
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import tick as T, emucore as E
from unicorn import *
from unicorn.x86_const import *

secs = float(sys.argv[1]); out = sys.argv[2]
raw = lambda a, n: bytes(E.mu.mem_read(a, n))
u32 = lambda a: struct.unpack('<I', raw(a, 4))[0]
i32 = lambda a: struct.unpack('<i', raw(a, 4))[0]
f32 = lambda a: struct.unpack('<f', raw(a, 4))[0]
f64 = lambda a: struct.unpack('<d', raw(a, 8))[0]

cur = [0.0]; sent = [0]
events = []; cams = []; fades = []; moves = []; lastcur = [-1]
def hook(uc, a, s, u):
    vt = cur[0]
    if a == 0x111368:
        c = u32(0x1a1234)
        if c != lastcur[0]:
            lastcur[0] = c
            e = 0x198790 + 20 * c
            moves.append({'vt': vt, 'cur': c, 'order': u32(0x172a46) & 0xffff, 'row': u32(0x172a4a) & 0xffff,
                          'e_order': u32(e), 'e_row': u32(e + 4), 'start': u32(e + 8), 'loop': u32(e + 12),
                          'end': u32(e + 16)})
    elif a == 0x1100c8:
        i = u32(0x194314)
        events.append({'vt': vt, 'what': 'setcam', 'i': i,
                       'rec': i32(0x19efe0 + 4 * i), 'start': f32(0x19ebe0 + 4 * i), 'rate': f32(0x19e7e0 + 4 * i),
                       'tick': i32(0x19437c), 'k100': f32(0x190004), 'rate_a1288': f32(0x1a1288)})
    elif a == 0x110147:                     # SetCam start's ret: the values after its stores
        events.append({'vt': vt, 'what': 'setcam_after', 'ptr': u32(0x1a13e8), 'tick': i32(0x19437c),
                       'rate': f32(0x1a1288)})
    elif a == 0x110f0c:
        events.append({'vt': vt, 'what': 'showcredit', 'count_before': u32(0x194308)})
    elif a == 0x111372:                     # just after the increment at 0x111370? (ret 0x110f25 is the real one)
        pass
    elif a == 0x110f25:
        events.append({'vt': vt, 'what': 'showcredit_after', 'count': u32(0x194308)})
    elif a == 0x119350 or a == 0x1187f4:
        events.append({'vt': vt, 'what': 'driver_reset' if a == 0x119350 else 'driver_reset_play',
                       'flag': u32(0x1959a8), 'tick_before': i32(0x19437c)})
    elif a == 0x1312d4:
        ptr = u32(0x1a13e8); base = u32(0x1a144c)
        cams.append({'vt': vt, 'time': f32(E.ireg('ESP') + 4), 'tick': i32(0x19437c), 'rate': f32(0x1a1288),
                     'rec': (ptr - base) // 0x138 if ptr >= base else -1, 'step': u32(0x194308),
                     'r': u32(0x194380), 't0': f32(0x1c2bc0)})
    elif a == 0x119588:
        fades.append({'vt': vt, 'r': u32(0x194380), 't0': f32(0x1c2bc0), 'level': E.ireg('EAX'),
                      'step': u32(0x1959bc), 'count': u32(0x194308)})

E.mu.hook_add(UC_HOOK_CODE, hook, begin=0x111368, end=0x111368)
E.mu.hook_add(UC_HOOK_CODE, hook, begin=0x1100c8, end=0x1100c8)
E.mu.hook_add(UC_HOOK_CODE, hook, begin=0x110147, end=0x110147)
E.mu.hook_add(UC_HOOK_CODE, hook, begin=0x110f0c, end=0x110f0c)
E.mu.hook_add(UC_HOOK_CODE, hook, begin=0x110f25, end=0x110f25)
E.mu.hook_add(UC_HOOK_CODE, hook, begin=0x119350, end=0x119350)
E.mu.hook_add(UC_HOOK_CODE, hook, begin=0x1187f4, end=0x1187f4)
E.mu.hook_add(UC_HOOK_CODE, hook, begin=0x1312d4, end=0x1312d4)
E.mu.hook_add(UC_HOOK_CODE, hook, begin=0x119588, end=0x119588)

def cb(vt, tk):
    cur[0] = vt
    if vt > 1.5 and not sent[0]:
        sent[0] = 1; E.keyq.extend([0x5000] * 10 + [0x1c0d])

timers = []
try:
    T.go(secs, log=5.0, cb=cb)
finally:
    for i in range(4):
        a = 0x177ae6 + 0x12 * i
        timers.append({'period': u32(a), 'acc': u32(a + 4), 'last': u32(a + 8), 'cb': u32(a + 0xc),
                       'enabled': raw(a + 0x10, 1)[0]})
    consts = {'k100_190004': f32(0x190004), 'f190c11': f32(0x190c11), 'd190c15': f64(0x190c15),
              'd190c25': f64(0x190c25), 'f190b43': f32(0x190b43), 'd190b47': f64(0x190b47),
              'div_177b2e': u32(0x177b2e)}
    json.dump({'vt': cur[0], 'moves': moves, 'events': events, 'cams': cams, 'fades': fades, 'consts': consts,
               'timers': timers, 'ticks': T.TK[0]}, open(out, 'w'))
    print('vt %.3f ticks %d: %d entry moves, %d events, %d camera calls, %d colour-pass calls' %
          (cur[0], T.TK[0], len(moves), len(events), len(cams), len(fades)), flush=True)
    print('consts %r' % (consts,), flush=True)
    print('timers %r' % (timers,), flush=True)
    for m in moves[:14]:
        print('  move vt %.4f cur %d order %d row %d (entry %d,%d start %x loop %x)' % (
            m['vt'], m['cur'], m['order'], m['row'], m['e_order'], m['e_row'], m['start'], m['loop']), flush=True)
    for e in events[:20]:
        print('  ev %r' % (e,), flush=True)
    for c in cams[:6] + cams[-4:]:
        print('  cam %r' % (c,), flush=True)
