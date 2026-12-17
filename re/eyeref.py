# The last two scenes (eyetun.exp, eyepeop.exp) and the hand pictures: what the drivers 0x1195a0 / 0x118a30 feed the
# page passes, plus flip captures.
#
#   * 0x1312d4  camera calls after FROM (vt, time, tick, rate, record), like clocksref.py;
#   * 0x115958  the cross-fade setup: eax (16-bit picture A), edx (24-bit picture B), ebx, ecx (tables), and B's
#               first 192000 bytes (zlib + hex) the first time each B is seen, A's address;
#   * 0x1159c0  each cross-fade call: level (eax), dest (edx), count (ebx), the tick counter [0x19437c];
#   * 0x118d17  each feedback blend (eyepeop): vt, tick;
#   * 0x110940 / 0x110a24 / 0x111310  InitHandy0 / ShowHandy1 / TheEnd starts;
#   * 0x118de8 / 0x118e20  the music-sync handlers (hand on / off), with the XM order/row at the call;
#   * 0x180880  the page flip: every flip from FROM on whose vt is within 0.06 s after one of the TARGETS, and the
#               source page address (to see whether the render page is single).
#
# usage: eyeref.py SECONDS OUT.json FROM VT[,VT...]
import sys, os, json, struct, zlib
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import tick as T, emucore as E
from unicorn import *
from unicorn.x86_const import *

secs = float(sys.argv[1]); out = sys.argv[2]; frm = float(sys.argv[3])
targets = sorted(float(x) for x in sys.argv[4].split(','))
raw = lambda a, n: bytes(E.mu.mem_read(a, n))
u32 = lambda a: struct.unpack('<I', raw(a, 4))[0]
i32 = lambda a: struct.unpack('<i', raw(a, 4))[0]
f32 = lambda a: struct.unpack('<f', raw(a, 4))[0]

cur = [0.0]; sent = [0]; flips = [0]
cams = []; setups = []; blends = []; feedbacks = []; events = []; frames = []; seenB = set(); ti = [0]

def hook(uc, a, s, u):
    vt = cur[0]
    if vt < frm:
        return
    if a == 0x1312d4:
        ptr = u32(0x1a13e8); base = u32(0x1a144c)
        cams.append({'vt': vt, 'time': f32(E.ireg('ESP') + 4), 'tick': i32(0x19437c), 'rate': f32(0x1a1288),
                     'rec': (ptr - base) // 0x138 if ptr >= base else -1})
    elif a == 0x115958:
        d = {'vt': vt, 'eax': E.ireg('EAX'), 'edx': E.ireg('EDX'), 'ebx': E.ireg('EBX'), 'ecx': E.ireg('ECX'),
             't1254': u32(0x1a1254), 't1258': u32(0x1a1258)}
        b = E.ireg('EDX')
        if b not in seenB:
            seenB.add(b)
            data = raw(b, 192000)
            d['b_zhex'] = zlib.compress(data, 9).hex(); d['b_crc'] = zlib.crc32(data) & 0xffffffff
        setups.append(d)
    elif a == 0x1159c0:
        blends.append({'vt': vt, 'level': E.ireg('EAX'), 'dest': E.ireg('EDX'), 'count': E.ireg('EBX'),
                       'tick': i32(0x19437c), 'f2f8': u32(0x1942f8), 't0': f32(0x1a1264)})
    elif a == 0x118d17:
        feedbacks.append({'vt': vt, 'tick': i32(0x19437c), 'page': u32(0x1c2ba8)})
    elif a in (0x118de8, 0x118e20):
        events.append({'vt': vt, 'what': 'hand_on' if a == 0x118de8 else 'hand_off', 'tick': i32(0x19437c),
                       'order': u32(0x172a46) & 0xffff, 'row': u32(0x172a4a) & 0xffff})
    elif a in (0x110940, 0x110a24, 0x111310):
        events.append({'vt': vt, 'what': {0x110940: 'inithandy0', 0x110a24: 'showhandy1', 0x111310: 'theend'}[a],
                       'tick': i32(0x19437c), 'page': u32(u32(0x1a13e8) + 4) if u32(0x1a13e8) else 0})

for a in (0x1312d4, 0x115958, 0x1159c0, 0x118d17, 0x110940, 0x110a24, 0x111310, 0x118de8, 0x118e20):
    E.mu.hook_add(UC_HOOK_CODE, hook, begin=a, end=a)

def flip(uc, a, s, u):
    flips[0] += 1
    vt = cur[0]
    if vt < frm or E.ireg('ECX') != 128000:
        return
    while ti[0] < len(targets) and vt > targets[ti[0]] + 0.06:
        ti[0] += 1
    if ti[0] >= len(targets) or vt < targets[ti[0]]:
        return
    src = E.ireg('ESI')
    b = raw(src, 128000)
    frames.append({'target': targets[ti[0]], 'vt': vt, 'flip': flips[0], 'src': src,
                   'crc': zlib.crc32(b) & 0xffffffff, 'hex': b.hex()})
    print('captured target %.2f at vt %.4f flip %d src %x' % (targets[ti[0]], vt, flips[0], src), flush=True)

E.mu.hook_add(UC_HOOK_CODE, flip, begin=0x180880, end=0x180880)

def cb(vt, tk):
    cur[0] = vt
    if vt > 1.5 and not sent[0]:
        sent[0] = 1; E.keyq.extend([0x5000] * 10 + [0x1c0d])

try:
    T.go(secs, log=10.0, cb=cb)
finally:
    json.dump({'vt': cur[0], 'cams': cams, 'setups': setups, 'blends': blends, 'feedbacks': feedbacks,
               'events': events, 'frames': frames}, open(out, 'w'))
    print('done vt %.2f: %d cams, %d setups, %d blends, %d feedbacks, %d events, %d frames' % (
        cur[0], len(cams), len(setups), len(blends), len(feedbacks), len(events), len(frames)), flush=True)
