# The camera routine 0x1312d4: what it reads and what it leaves, frame by frame.
#
# 0x1312d4 is called once per frame by the scene walk (0x1326xx) with eax = the camera record ([0x1a13e8], = the scene
# record base [0x1a144c] + 0x138 * cameraIndex) and one stack argument, the frame time: the routine ends with
# `ret 4` (0x131ad2) and its first test compares [eax+0xa4] with that argument (0x1312e7..0x1312f3), i.e. +0xa4 is the
# stamp, exactly like the mesh record's +0x264 and the object's +0xe4.
#
# What the listing shows it does (read off the instructions, not yet measured):
#
#   +0x68 count / +0x88 array / +0x78 index   0x12f9c8 -> a scalar, compared with the double 0x1910a8
#   +0x6c count / +0x8c array / +0x7c index   the same, and its own Hermite (constants 0x1910b0/b4/b8) -> +0x40
#   +0x70 count / +0x80 array / +0x74 index   0x12f90c (the 13-float key search) + the Hermite -> three floats
#   +0x74? ...                                 a fourth track through 0x12f90c at 0x131684
#   +0x38 / +0x3c                              the two focals, from an `fptan` curve over the first scalar
#   +0xa8                                      the 16-float view matrix the walk's projections read
#
# This probe dumps the whole 0x138-byte record at entry and after the routine (`before` / `after`) plus the four track
# arrays' counts, pointers, indices and first slots, so a port can be checked against what the original actually left.
#
# usage: camwalk.py SECONDS OUT.json [MAX_FRAMES]
import sys, os, json, struct
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import tick as T, emucore as E
from unicorn import *
from unicorn.x86_const import *

secs = float(sys.argv[1]); out = sys.argv[2]
MAX = int(sys.argv[3]) if len(sys.argv) > 3 else 40
raw = lambda a, n: bytes(E.mu.mem_read(a, n))
u32 = lambda a: struct.unpack('<I', raw(a, 4))[0]
f32 = lambda a: struct.unpack('<f', raw(a, 4))[0]
f32s = lambda a, n: list(struct.unpack('<%df' % n, raw(a, 4 * n)))
f64 = lambda a: struct.unpack('<d', raw(a, 8))[0]

cur = [0.0]
frames = []
sent = [0]
curframe = [None]


def record(ptr):
    return {
        'fields': f32s(ptr, 0x138 // 4),
        'raw': raw(ptr, 0x138).hex(),
    }


def tracks(ptr):
    out = []
    for base in (0x64, 0x68, 0x6c, 0x70, 0x74):
        count = u32(ptr + base)
        index = u32(ptr + base + 0x10)
        arr = u32(ptr + base + 0x20)
        out.append({'at': base, 'count': count, 'index': index, 'array': arr,
                    'keys': [f32s(arr + 0x34 * k, 13) for k in range(3)] if 0x10000 < arr < 0x38000000 else None})
    return out


def on_entry(uc, addr, s, u):
    if len(frames) >= MAX:
        return
    ptr = E.ireg('EAX')
    time = struct.unpack('<f', raw(E.ireg('ESP') + 4, 4))[0]
    if not (0x10000 < ptr < 0x38000000):
        return
    curframe[0] = {'vt': round(cur[0], 4), 'ptr': ptr, 'time': time, 'before': record(ptr), 'tracks': tracks(ptr)}
    frames.append(curframe[0])


def on_exit(uc, addr, s, u):
    f = curframe[0]
    if f is None:
        return
    f['after'] = record(f['ptr'])
    curframe[0] = None


def cb(vt, tk):
    cur[0] = vt
    if vt > 1.5 and not sent[0]:
        sent[0] = 1
        E.keyq.extend([0x5000] * 10 + [0x1c0d])


E.mu.hook_add(UC_HOOK_CODE, on_entry, begin=0x1312d4, end=0x1312d4)
E.mu.hook_add(UC_HOOK_CODE, on_exit, begin=0x131ad2, end=0x131ad2)
T.go(secs, log=20.0, cb=cb)
consts = {
    'd1910a8': f64(0x1910a8), 'f1910b0': f32(0x1910b0), 'f1910b4': f32(0x1910b4),
    'f1910b8': f32(0x1910b8), 'd1910bc': f64(0x1910bc), 'd1910c4': f64(0x1910c4), 'd1910cc': f64(0x1910cc),
    'd1910d4': f64(0x1910d4), 'd1910dc': f64(0x1910dc), 'd1910e4': f64(0x1910e4),
}
json.dump({'consts': consts, 'frames': frames}, open(out, 'w'))
print('camera calls %d, consts %r' % (len(frames), consts), flush=True)
