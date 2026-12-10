# The object phase 0x130018 / 0x13083c, dumped stage by stage.
#
# 0x130018 runs once per object when a scene is built (the loaders call it: 0x117b7f, 0x1180a4, 0x1183ea, 0x119ccb).
# It primes the animation state and then calls 0x13083c(obj, 0) - the object's own pose evaluation:
#
#   0x130842  frame of 0xdc
#   0x13084a  if [obj+0xe4] == time: return                    (the stamp, the same shape as 0x130434's +0x264)
#   0x130861  0x130248(obj, time)                              the quaternion key search: sets +0xcc (key index),
#                                                              +0xac/+0xbc (the two cached quaternions) and
#                                                              +0xd8/+0xdc/+0xd4 (key times, span)
#   0x1308b4  0x12f180(...)                                    slerp of chunk[i] +0x04.. and +0x44..
#   0x1308f7  0x12f180(...)                                    slerp of chunk[i] +0x30.. and +0x60..
#   0x13096e  0x12f180(out, ..., out3, t3)                     t3 = frac*((1-frac)*[0x19106c])
#   0x130994  0x134aa0(...)                                    the quaternion -> the matrix at +0x168
#   0x1309ae  0x12f90c([obj+0xa4], [obj+0xd0], time)            the 13-float key search
#   0x130a61  the Hermite block                                +0x198/+0x19c/+0x1a0 = the position, +0x1a4 = 1
#   0x130ae1  0x1334dc                                       identity(esp), row 3 = -[obj+0x84..+0x8c]
#   0x130b06  0x1334dc(esp+0x40)                             identity, diagonal = [obj+0x90], [+0x94], [+0x98]
#   0x130b53  [slot+0x49]([slot+0x45], time)                  the second class slot at [obj+0x1bc]
#   0x130b7d  0x133b2c([obj+0xe8] = [obj+0x168] * [obj+0x44])
#   0x130b8a  0x133b2c([obj+0x168] = [obj+0x168] * (esp+0x40))
#   0x130ba7  0x1339b0([obj+0x168] -> the class matrix at [slot+5])
#   0x130bb4  0x13416c([obj+0x128] = inverse([obj+0xe8]))
#   0x130bc0  [obj+0xe4] = time
#
# The frame arithmetic is the part a port cannot guess: the original passes its vectors through stack slots whose
# offsets it re-uses (0x130920 pushes t3 from the slot the second slerp's output tail overlaps), so this probe dumps
# the whole 0xdc frame - the same ESP0-relative window at every stage - next to the current esp.  With those numbers
# the argument order of each call is read off, not inferred.
#
# 0x13083c re-enters itself when the class slot at +0x1bc points back at it (the class code calls 0x13083c on the
# same object), so every call is tracked on a stack keyed by its own frame base, not by a single "current" row.
#
# The record is 0x1c0 bytes (the scene's object block, [0x1a1448] + index*0x1c0):
#   +0x44  4x4  the input orientation        +0x84/+0x88/+0x8c  translation (negated into the frame)
#   +0x90/+0x94/+0x98  scale (the frame's diagonal)
#   +0xa4  ptr  13-float position keys       +0xa8  ptr  0x40-byte quaternion chunks
#   +0xac/+0xbc  4+4 floats  the two cached quaternions       +0xcc int key index   +0xd0 int position index
#   +0xd4  float span   +0xd8/+0xdc  int key times   +0xe0 float fraction   +0xe4 float stamp
#   +0xe8/+0x128/+0x168  4x4  the pose, its inverse, the working matrix
#   +0x1b9 byte flag (bit 4)   +0x1ba/+0x1bc/+0x1f0 class words
#
# TIMES=1.3,4.7 rewrites the time argument of the first calls and clears the stamp, so the routine evaluates at real
# fractions of its keys and not only at the load-time 0.
#
# usage: objphase.py SECONDS OUT.json [FROM_VT] [MAX_ROWS] [MAX_INIT]
import sys, os, json, struct
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import tick as T, emucore as E
from unicorn import *

secs = float(sys.argv[1]); out = sys.argv[2]
FROM_VT = float(sys.argv[3]) if len(sys.argv) > 3 else 14.0
MAX = int(sys.argv[4]) if len(sys.argv) > 4 else 10
MAXI = int(sys.argv[5]) if len(sys.argv) > 5 else 10
TIMES = [float(x) for x in os.environ['TIMES'].split(',')] if os.environ.get('TIMES') else []
# FLIPS=N: also dump the live object records and the class table at every Nth flip (the golden frames).  This is the
# check that does not need the stage hooks: at a flip the demo has already posed every object, so the record carries
# the phase's output as the frame draws with it.
FLIPS = int(os.environ.get('FLIPS', '0'))
FLIP_MAX = int(os.environ.get('FLIP_MAX', '400'))
FLIP_FROM = float(os.environ.get('FLIP_FROM', '14.0'))
flipn = [0]
flips = []

raw = lambda a, n: bytes(E.mu.mem_read(a, n))
u32 = lambda a: struct.unpack('<I', raw(a, 4))[0]
i32 = lambda a: struct.unpack('<i', raw(a, 4))[0]
f32 = lambda a: struct.unpack('<f', raw(a, 4))[0]
f32s = lambda a, n: list(struct.unpack('<%df' % n, raw(a, 4 * n)))
u32s = lambda a, n: list(struct.unpack('<%dI' % n, raw(a, 4 * n)))

cur = [0.0]; sent = [0]; bad = [0]
rows = []; inits = []
stack = []                 # the 0x13083c calls in progress, innermost last
nforced = [0]
FRAME = 0xdc


def ok(a):
    return 0x10000 < a < 0x38000000


def pointers(this):
    """The two key arrays the routine walks, plus their addresses."""
    a = u32(this + 0xa4); k = u32(this + 0xa8)
    return {'posKeys': f32s(a, 13 * 24) if ok(a) else None,
            'chunks': f32s(k, 16 * 8) if ok(k) else None,
            'posKeyPtr': a, 'chunkPtr': k}


def slots(this):
    """The two class words and the slots they select ([0x1a145c] + class*0x4d): +0x1ba's matrix is written by the
    routine (0x1339b0), +0x1bc's function is called (0x130b53)."""
    # +0x1ba and +0x1bc are the two halves of one dword (u32 at 0x1bc: low word 0x1ba, high word 0x1bc),
    # so 0x130b8f's [obj+0x1ba] >> 16 and 0x130b31's [obj+0x1bc] >> 16 read the low and high halves of it.
    base = u32(0x1a145c)
    w = u32(this + 0x1bc)
    sx = lambda v: v - 0x10000 if v & 0x8000 else v             # the sar 0x10 the code does
    d = {'a': {'cls': sx(w & 0xffff)},                               # 0x130b8f
         'b': {'cls': sx(w >> 16)}}                                 # 0x130b31
    for name, e in d.items():
        c = e['cls']
        if c != -1 and ok(base):
            s = base + c * 0x4d
            e['arg'] = u32(s + 0x45); e['fn'] = u32(s + 0x49); e['mat'] = f32s(s + 5, 16)
        d[name] = e
    return d


def probe(fn):
    def run(uc, addr, s, u):
        try:
            fn(addr)
        except Exception as e:
            if bad[0] < 8:
                bad[0] += 1
                print('probe failed at %#x vt %.3f: %r' % (addr, cur[0], e), flush=True)
    return run


# ---- 0x130018: the object initialisation -------------------------------------------------------------------------
def init_entry(addr):
    if len(inits) >= MAXI:
        return
    o = E.ireg('EAX') & 0xffffffff
    d = {'vt': round(cur[0], 4), 'obj': o, 'f0': f32s(o, 0x1c0 // 4), 'u0': u32s(o, 0x1c0 // 4),
         'ptrs': pointers(o), 'e4': f32(o + 0xe4), 'cls': {'1ba': i32(o + 0x1ba) >> 16, '1bc': i32(o + 0x1bc) >> 16}}
    inits.append(d)


def init_end(addr):
    if not inits or 'after' in inits[-1]:
        return
    o = inits[-1]['obj']
    inits[-1]['after'] = {'f': f32s(o, 0x1c0 // 4), 'u': u32s(o, 0x1c0 // 4), 'e4': f32(o + 0xe4),
                          'ac': f32s(o + 0xac, 4), 'bc': f32s(o + 0xbc, 4), 'cc': i32(o + 0xcc),
                          'd0': i32(o + 0xd0), 'd4': f32(o + 0xd4), 'd8': i32(o + 0xd8), 'dc': i32(o + 0xdc),
                          'e0': f32(o + 0xe0), 'at44': f32s(o + 0x44, 16), 'at168': f32s(o + 0x168, 16),
                          'at128': f32s(o + 0x128, 16), 'slots': slots(o)}


# ---- 0x13083c ----------------------------------------------------------------------------------------------------
def entry(addr):
    o = E.ireg('EAX') & 0xffffffff
    esp = E.ireg('ESP') & 0xffffffff
    if cur[0] < FROM_VT or len(rows) >= MAX:
        stack.append(None)
        return
    forced = None
    if nforced[0] < len(TIMES):
        t = TIMES[nforced[0]]; nforced[0] += 1
        E.mu.mem_write(esp + 4, struct.pack('<f', t))
        E.mu.mem_write(o + 0xe4, struct.pack('<I', 0xbf800000))
        forced = t
    d = {'vt': round(cur[0], 4), 'obj': o, 'time': f32(esp + 4), 'forced': forced, 'depth': len(stack),
         'esp_entry': esp, 'stages': [], 'seek': [], 'classcalls': [],
         'entry': {'f': f32s(o, 0x1c0 // 4), 'u': u32s(o, 0x1c0 // 4)}, 'ptrs': pointers(o),
         'slots': slots(o)}
    rows.append(d)
    stack.append(d)


def frame_base(addr):
    """0x130848: the frame is allocated.  ESP0 is the base every stage of this call is dumped against."""
    d = stack[-1] if stack else None
    if d is not None:
        d['esp0'] = E.ireg('ESP') & 0xffffffff


def stage(name):
    def fn(addr):
        d = stack[-1] if stack else None
        if d is None or 'esp0' not in d:
            return
        esp = E.ireg('ESP') & 0xffffffff
        e0 = d['esp0']
        o = d['obj']
        st = {'at': name, 'pc': addr, 'vt': round(cur[0], 4), 'esp': esp,
              'frame': f32s(e0, FRAME // 4), 'frame_u': u32s(e0, FRAME // 4),
              'd44': f32s(o + 0x44, 16), 'd168': f32s(o + 0x168, 16),
              'de8': f32s(o + 0xe8, 16), 'd128': f32s(o + 0x128, 16),
              'fields': {'cc': i32(o + 0xcc), 'd0': i32(o + 0xd0), 'd4': f32(o + 0xd4), 'd8': i32(o + 0xd8),
                         'dc': i32(o + 0xdc), 'e0': f32(o + 0xe0), 'e4': f32(o + 0xe4),
                         'ac': f32s(o + 0xac, 4), 'bc': f32s(o + 0xbc, 4)},
              'slots': slots(o)}
        if name == 'stamp':
            st['rec'] = u32s(o, 0x1c0 // 4)
        d['stages'].append(st)
    return fn


def leave(addr):
    """0x130bc6: the frame is released - this call is over."""
    if stack:
        stack.pop()


def seek_entry(addr):
    """0x130248(obj, time): the quaternion key search, with the state it reads and the state it leaves."""
    d = stack[-1] if stack else None
    if d is None:
        return
    esp = E.ireg('ESP') & 0xffffffff
    o = u32(esp + 8)          # 0x130860 pushes the object first, the time second: the time is at [esp+4]
    if o != d['obj']:
        return
    q = {'vt': round(cur[0], 4), 'time': f32(esp + 4),
         'before': {'cc': i32(o + 0xcc), 'd0': i32(o + 0xd0), 'd4': f32(o + 0xd4), 'd8': i32(o + 0xd8),
                    'dc': i32(o + 0xdc), 'e0': f32(o + 0xe0), 'ac': f32s(o + 0xac, 4), 'bc': f32s(o + 0xbc, 4),
                    'count9c': i32(o + 0x9c), 'a0': u32(o + 0xa0), 'a8': u32(o + 0xa8),
                    'flag1b9': raw(o + 0x1b9, 1)[0], 'global1c3cc4': i32(0x1c3cc4), 'keys': pointers(o)['chunks']}}
    d['seek'].append(q)


def seek_ret(addr):
    d = stack[-1] if stack else None
    if d is None or not d['seek'] or 'after' in d['seek'][-1]:
        return
    o = d['obj']
    d['seek'][-1]['after'] = {'cc': i32(o + 0xcc), 'd0': i32(o + 0xd0), 'd4': f32(o + 0xd4), 'd8': i32(o + 0xd8),
                              'dc': i32(o + 0xdc), 'e0': f32(o + 0xe0), 'ac': f32s(o + 0xac, 4),
                              'bc': f32s(o + 0xbc, 4), 'global1c3cc4': i32(0x1c3cc4)}


# The calls the routine makes, logged at the callee's entry: [esp] is the return address and [esp+4..] the arguments,
# so the argument order (which the frame dump cannot disambiguate when every quaternion is the same value) is read
# straight off the machine.  Registers are logged too, for the helpers that take their arguments there.
CALLS = [(0x12f180, 'slerp'), (0x134aa0, 'quat2basis'), (0x12f90c, 'keysearch'), (0x134ce4, 'quatcopy'),
         (0x133b2c, 'mul4'), (0x1339b0, 'matcopy'), (0x13416c, 'inverse'), (0x1334dc, 'identity'),
         (0x11338e, 'trunc')]
calls = []


def call_hook(name):
    def fn(addr):
        if len(calls) >= 900 or not stack or stack[-1] is None or 'esp0' not in stack[-1]:
            return                      # only the calls made from a captured 0x13083c frame
        esp = E.ireg('ESP') & 0xffffffff
        d = {'at': name, 'vt': round(cur[0], 4), 'esp': esp, 'depth': len(stack),
             'stk': u32s(esp, 14), 'eax': E.ireg('EAX') & 0xffffffff, 'edx': E.ireg('EDX') & 0xffffffff,
             'ebx': E.ireg('EBX') & 0xffffffff, 'ecx': E.ireg('ECX') & 0xffffffff,
             'stkf': f32s(esp, 14)}
        if stack and stack[-1] is not None:
            d['obj'] = stack[-1]['obj']
        calls.append(d)
    return fn


def classcall(addr):
    """0x130b53: [slot+0x49]([slot+0x45], time) - the object's own class update, logged with the slot."""
    d = stack[-1] if stack else None
    if d is None:
        return
    esp = E.ireg('ESP') & 0xffffffff
    slot = (E.ireg('EBX') + E.ireg('EDX')) & 0xffffffff
    d['classcalls'].append({'vt': round(cur[0], 4), 'slot': slot,
                            'arg': E.ireg('EAX') & 0xffffffff, 'fn': u32(slot + 0x49),
                            'time': f32(esp), 'mat': f32s(slot + 5, 16),
                            'obj168': f32s(d['obj'] + 0x168, 16), 'target168': f32s(E.ireg('EAX') + 0x168, 16)
                            if ok(E.ireg('EAX') & 0xffffffff) else None})


STAGES = [(0x13086d, 'keys'), (0x1308b9, 'slerp1'), (0x1308fc, 'slerp2'), (0x130973, 'slerp3'),
          (0x130999, 'quat2mat'), (0x1309b3, 'posseek'), (0x130ae1, 'hermite'), (0x130b06, 'ident1'),
          (0x130b13, 'ident2'), (0x130b31, 'scaled'), (0x130b6a, 'clsslot'), (0x130b82, 'e8'),
          (0x130b8f, 'm168'), (0x130bac, 'clsmat'), (0x130bb9, 'inverse'), (0x130bc0, 'stamp')]

_hooks = [(0x130018, init_entry), (0x1300ee, init_end), (0x13083c, entry), (0x130848, frame_base),
          (0x130bc6, leave), (0x130248, seek_entry), (0x13086d, seek_ret), (0x130b53, classcall)]
for a, name in CALLS:
    _hooks.append((a, call_hook(name)))
for a, name in STAGES:
    _hooks.append((a, stage(name)))
for a, fn in _hooks:
    E.mu.hook_add(UC_HOOK_CODE, probe(fn), begin=a, end=a)


def flip(addr):
    """0x180880: the PTC frame copy into the LFB.  One dump per N-th flip after FLIP_FROM."""
    if not FLIPS or E.ireg('EDI') != 0x30000000 or cur[0] < FLIP_FROM:
        return
    flipn[0] += 1
    if (flipn[0] - 1) % FLIPS or len(flips) >= FLIP_MAX:
        return
    counts = [u32(a) for a in (0x1a1470, 0x1a1474, 0x1a1478, 0x1a147c, 0x1a1480)]
    mb, ob, cm = u32(0x1a1444), u32(0x1a1448), u32(0x1a145c)
    d = {'vt': round(cur[0], 4), 'flip': flipn[0], 'counts': counts, 'mb': mb, 'ob': ob, 'cm': cm,
         'mcls': [], 'mmat': [], 'slots': [], 'objs': []}
    for i in range(min(counts[0], 128)):
        m = mb + i * 0x358
        d['mcls'].append([i32(m + 0x354), i32(m + 0x352)])       # the class it calls, the class it publishes to
        d['mmat'].append(f32s(m + 0x2e8, 16))
    for i in range(min(counts[0] + counts[1], 128)):
        s = cm + i * 0x4d
        d['slots'].append({'kind': raw(s + 4, 1)[0], 'fn': u32(s + 0x49), 'arg': u32(s + 0x45),
                           'index': u32(s), 'mat': f32s(s + 5, 16)})
    for i in range(min(counts[1], 64)):
        o = ob + i * 0x1c0
        d['objs'].append({'at': o, 'rec': u32s(o, 0x1c0 // 4), 'a4': u32(o + 0xa4), 'a8': u32(o + 0xa8)})
    flips.append(d)


if FLIPS:
    E.mu.hook_add(UC_HOOK_CODE, probe(flip), begin=0x180880, end=0x180880)


def cb(vt, tk):
    cur[0] = vt
    if vt > 1.5 and not sent[0]:
        sent[0] = 1; E.keyq.extend([0x5000] * 10 + [0x1c0d])


T.go(secs, log=10.0, cb=cb)


def clean(v):
    if isinstance(v, float):
        return v if v == v and v not in (float('inf'), float('-inf')) else str(v)
    if isinstance(v, list):
        return [clean(x) for x in v]
    if isinstance(v, dict):
        return {k: clean(x) for k, x in v.items()}
    return v


consts = {'k19106c': struct.unpack('<d', raw(0x19106c, 8))[0], 'f191074': f32(0x191074),
          'f191078': f32(0x191078), 'f19107c': f32(0x19107c), 'f191024': struct.unpack('<d', raw(0x191024, 8))[0]}
json.dump(clean({'rows': rows, 'inits': inits, 'calls': calls, 'consts': consts, 'vt': cur[0], 'times': TIMES,
                 'flips': flips}), open(out, 'w'))
print('%d object phases, %d initialisations, %d flips' % (len(rows), len(inits), len(flips)), flush=True)
if flips:
    f = flips[-1]
    print('  last flip vt %.3f counts %r slots %d objs %d' % (f['vt'], f['counts'], len(f['slots']), len(f['objs'])),
          flush=True)
for d in rows[:6]:
    print('  vt %.3f depth %d obj %#x t %.4f cls %d/%d stages %d seeks %d at168 %s' %
          (d['vt'], d['depth'], d['obj'], d['time'], d['slots']['a']['cls'], d['slots']['b']['cls'],
           len(d['stages']), len(d['seek']),
           ['%.4f' % v for v in (d['stages'][-1]['d168'][12:16] if d['stages'] else [])]),
          flush=True)
for d in inits[:4]:
    print('  init vt %.3f obj %#x cc %d d0 %d d4 %.4f d8 %d dc %d' %
          (d['vt'], d['obj'], i32(d['obj'] + 0xcc), i32(d['obj'] + 0xd0), f32(d['obj'] + 0xd4),
           i32(d['obj'] + 0xd8), i32(d['obj'] + 0xdc)), flush=True)
