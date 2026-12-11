# 0x13083c's five call sites, with their stack slots dumped instead of read off the `fxch` ladders.
#
#   0x1308b9  after 0x12f180 (slerp)  11 args: a[4], b[4], out, t, phase
#   0x1308fc  after the second 0x12f180
#   0x130973  after the third 0x12f180 - the blend of the first two, weight t*(2-2t) at [esp+0xbc]
#   0x130999  after 0x134aa0 (quaternion -> 3x4 basis)  5 args: x, y, z, w, out
#   0x1309b3  after 0x12f90c (position key search)      3 args: time, index, track
#
# cdecl: each callee's `ret n` leaves its arguments in place below esp, so at the instruction after the call the n
# argument dwords are at [esp-n*4 .. esp-4], arg0 at [esp-n*4].  The out buffer is dumped too (arg2 for 0x12f180,
# arg4 for 0x134aa0).  Each dump is attached to the 0x13083c invocation it belongs to, whose record bytes are in/out
# as in objinstref.py.
#
# usage: objstack.py SECONDS OUT.json [MAX_CALLS] [MAX_FRAMES]
import sys, os, json, struct
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import tick as T, emucore as E
from unicorn import *
from unicorn.x86_const import *

secs = float(sys.argv[1]); out = sys.argv[2]
MAX = int(sys.argv[3]) if len(sys.argv) > 3 else 60
MAXF = int(sys.argv[4]) if len(sys.argv) > 4 else 4

raw = lambda a, n: bytes(E.mu.mem_read(a, n))
u32 = lambda a: struct.unpack('<I', raw(a, 4))[0]
ok = lambda p: 0x10000 < p < 0x38000000
f32s = lambda a, n: list(struct.unpack('<%df' % n, raw(a, 4 * n)))

cur = [0.0]; sent = [0]
cases = []; CUR = [None]; FRAME = [None]; CURSOR = [None]

# (post-call address, tag, argument count, index of the out pointer or -1, bytes of output)
# For 0x12f180 the first eight arguments are floats by value, so the out pointer is argument 8; for 0x134aa0 the four
# quaternion components are arguments 0..3 and the out pointer is argument 4.
SITES = [(0x1308b9, 'slerp1', 11, 8, 16), (0x1308fc, 'slerp2', 11, 8, 16),
         (0x130973, 'slerp3', 11, 8, 16), (0x130999, 'basis', 5, 4, 0x30),
         (0x1309b3, 'keysearch', 3, -1, 0)]


def on_cursor(uc, a, s, u):
    """0x130248(time, rec): dump the time argument and the record's cursor state on both sides."""
    esp = E.ireg('ESP')
    t = struct.unpack('<f', raw(esp + 4, 4))[0]
    rec = struct.unpack('<I', raw(esp + 8, 4))[0]
    if not ok(rec):
        CURSOR[0] = None
        return
    CURSOR[0] = {'time': t, 'rec': rec,
                 'cc': u32(rec + 0xcc), 'e0': struct.unpack('<f', raw(rec + 0xe0, 4))[0],
                 'd4': struct.unpack('<f', raw(rec + 0xd4, 4))[0],
                 'd8': struct.unpack('<i', raw(rec + 0xd8, 4))[0],
                 'dc': struct.unpack('<i', raw(rec + 0xdc, 4))[0], 'flag': raw(rec + 0x1b9, 1)[0]}


def on_cursor_exit(uc, a, s, u):
    c = CURSOR[0]
    if c is None:
        return
    rec = c['rec']
    c['out'] = {'cc': u32(rec + 0xcc), 'e0': struct.unpack('<f', raw(rec + 0xe0, 4))[0],
                'd4': struct.unpack('<f', raw(rec + 0xd4, 4))[0],
                'd8': struct.unpack('<i', raw(rec + 0xd8, 4))[0],
                'dc': struct.unpack('<i', raw(rec + 0xdc, 4))[0]}
    # keep it with the 0x13083c call it precedes, if there is one
    if CUR[0] is not None:
        CUR[0].setdefault('cursor', []).append(c)
    CURSOR[0] = None


STACK = []          # every 0x13083c entry, nested ones too: the class call at 0x130b53 can re-enter this routine


def on_entry(uc, a, s, u):
    # The record arrives in eax and the prologue copies it to ecx at 0x130848 (`mov ecx,eax`), so reading eax at the
    # entry point is right; ecx still holds the caller's value there.
    rec = E.ireg('EAX')
    STACK.append(rec)
    if len(cases) >= MAX or CUR[0] is not None or not ok(rec):
        return
    esp = E.ireg('ESP')
    c = {'vt': round(cur[0], 4), 'rec': rec, 'eax': E.ireg('EAX'),
         'arg': struct.unpack('<i', raw(esp + 4, 4))[0],
         'in': raw(rec, 0x1c0).hex(), 'calls': []}
    n = u32(rec + 0x9c)
    kb = u32(rec + 0xa8)
    if ok(kb) and 0 < n <= 64:
        c["keys"] = raw(kb, (n + 2) * 0x40).hex()
    # The position track is its own key array at [rec+0xa4]; the rotation array's count ([rec+0x9c]) says nothing
    # about how many keys it has, so dump a generous run (64 records of 0x34 bytes) rather than (n+2).
    tb = u32(rec + 0xa4)
    if ok(tb):
        c['track'] = raw(tb, 64 * 0x34).hex()
    cases.append(c)
    CUR[0] = c


def on_exit(uc, a, s, u):
    rec = STACK.pop() if STACK else None
    c = CUR[0]
    if c is None or rec != c['rec']:
        return
    c['out'] = raw(c['rec'], 0x1c0).hex()
    tb2 = u32(c['rec'] + 0xa4)          # the tail re-reads [rec+0xa4] at 0x1309f6: dump it as it is at exit
    if ok(tb2):
        c['track2'] = raw(tb2, 64 * 0x34).hex()
    CUR[0] = None


def on_keypair(uc, a, s, u):
    """0x130a45, right after `add eax,ebx`: eax = &key[i] and esi = &key[i+1] are the two 13-float records the
    position Hermite is about to read (0x130a4c `fmul [eax+0x4]`, 0x130a6e `fmul [esi+0x10]`)."""
    c = CUR[0]
    if c is None:
        return
    eax = E.ireg('EAX')
    esi = E.ireg('ESI')
    if ok(eax) and ok(esi):
        c['keypair'] = {'i': raw(eax, 0x34).hex(), 'i1': raw(esi, 0x34).hex(),
                        'addr': [eax, esi], 'records': f32s(eax, 13) + f32s(esi, 13)}


def on_weights(uc, a, s, u):
    """0x130a73, just before the x store: the four coefficients the ladder left in [esp+0xcc..0xd8] are the ones it
    used (0xcc = key i's weight, 0xd0 = key i+1's, 0xd4 = key i's out tangent, 0xd8 = key i+1's in tangent)."""
    c = CUR[0]
    if c is None:
        return
    esp = E.ireg('ESP')
    c['weights'] = f32s(esp + 0xcc, 4)


# The four loads the position evaluation opens each coordinate group with, with the register and displacement the
# instruction uses: 0x130a4c `fmul [eax+0x4]`, 0x130a6e `fmul [esi+0x10]`, 0x130a82 `fmul [esi+0x8]`,
# 0x130a9c `fmul [eax+0x20]`.  Logging base, effective address and value shows which key and which field each tap is.
LOAD_SITES = [(0x130a4c, 'EAX', 0x4), (0x130a6e, 'ESI', 0x10), (0x130a82, 'ESI', 0x8), (0x130a9c, 'EAX', 0x20)]


def mk_load(addr, reg, off):
    def hook(uc, a, s, u):
        c = CUR[0]
        if c is None:
            return
        base = E.ireg(reg)
        ea = base + off
        val = struct.unpack('<f', raw(ea, 4))[0] if ok(ea) else None
        c.setdefault('loads', []).append({'at': addr, 'reg': reg, 'base': base, 'ea': ea, 'val': val})

    return hook


def on_store(uc, a, s, u):
    """0x130a79, the instruction after `fstp [ecx+0x198]`: the x the routine actually stored, before anything else can
    touch the record."""
    c = CUR[0]
    if c is None:
        return
    rec = E.ireg('ECX')
    if ok(rec):
        c['stored'] = f32s(rec + 0x198, 3)


def on_class(uc, a, s, u):
    """0x130b53, the vtable call: its presence in a call is the reliable "this record has a class" flag, since the
    `cmp eax,0xffffffff` at 0x130b3a reads [rec+0x1bc]>>16 after the instancing stage may have changed it.

    The dump is everything 0x130b57..0x130b65 needs: the slot's matrix as the call finds it, its +0x45 argument and
    +0x49 function, and the record's working matrix +0x168.  The call's own time is at [esp] - 0x130b4c pushed it and
    the `call` has not run yet."""
    c = CUR[0]
    if c is None:
        return
    c['classCall'] = True
    rec = c['rec']
    ebx = E.ireg('EBX') & 0xffffffff
    edx = E.ireg('EDX') & 0xffffffff
    slot = (ebx + edx) & 0xffffffff
    if not ok(slot):
        return
    esp = E.ireg('ESP')
    c['cls'] = {'index': struct.unpack('<i', raw(rec + 0x1bc, 4))[0] >> 16, 'slot': slot,
                'arg': u32(slot + 0x45), 'fn': u32(slot + 0x49), 'eax': E.ireg('EAX') & 0xffffffff,
                'time': struct.unpack('<f', raw(esp, 4))[0],
                'matrix': f32s(slot + 5, 16), 'm168': f32s(rec + 0x168, 16)}


def on_class_ret(uc, a, s, u):
    """0x130b65, the multiply's entry: the class function has returned, so this is the slot matrix the product uses -
    a mesh slot's update (0x1307bd) and its publish (0x13080e) rewrite it during the call."""
    c = CUR[0]
    if c is None or 'cls' not in c:
        return
    c['cls']['matrixAfter'] = f32s(c['cls']['slot'] + 5, 16)


def on_class_mul(uc, a, s, u):
    """0x130b6a, right after 0x133b2c: the record's working matrix is `[rec+0x168] * [slot+5]` now."""
    c = CUR[0]
    if c is None or 'cls' not in c:
        return
    c['cls']['m168After'] = f32s(c['rec'] + 0x168, 16)


def on_tail(uc, a, s, u):
    """The tail's stores: 0x130b8f (after both 0x133b2c products) dumps +0xe8 and +0x168, 0x130bb9 (after
    0x13416c) dumps +0x128, and 0x130bac (after the 0x1339b0 copy) dumps +0x168 again - if it changed, the class
    matrix was copied *onto* the record and not the other way round."""
    c = CUR[0]
    if c is None:
        return
    rec = E.ireg('ECX')
    if not ok(rec):
        return
    c.setdefault('tail', {})[{0x130b8f: 'prod', 0x130bac: 'copy', 0x130bb9: 'inv'}[a]] = {
        'e8': f32s(rec + 0xe8, 16), 'm168': f32s(rec + 0x168, 16), 'm128': f32s(rec + 0x128, 16)}


def mk(site):
    addr, tag, nargs, outidx, outlen = site

    def hook(uc, a, s, u):
        c = CUR[0]
        if c is None:
            return
        esp = E.ireg('ESP')
        args = list(struct.unpack('<%dI' % nargs, raw(esp - 4 * nargs, 4 * nargs)))
        d = {'at': tag, 'args': args}
        if tag.startswith('slerp'):
            d['floats'] = [struct.unpack('<f', struct.pack('<I', v))[0] for v in args[:8]]
            d['weight'] = struct.unpack('<f', struct.pack('<I', args[9]))[0]
            if tag == 'slerp1':
                # the record's state as 0x130248 (called at 0x130868, before the slerps) left it
                rec = c['rec']
                d['cc'] = u32(rec + 0xcc)
                d['e0'] = struct.unpack('<f', raw(rec + 0xe0, 4))[0]
                d['d4'] = struct.unpack('<f', raw(rec + 0xd4, 4))[0]
                d['flag'] = raw(rec + 0x1b9, 1)[0]
        elif tag == 'basis':
            d['floats'] = [struct.unpack('<f', struct.pack('<I', v))[0] for v in args[:4]]
        else:
            d['float0'] = struct.unpack('<f', struct.pack('<I', args[0]))[0]
        if outidx >= 0 and ok(args[outidx]):
            d['out'] = f32s(args[outidx], outlen // 4)
        if tag == 'keysearch':
            d['cursor'] = u32(0x1c3c98)
        c['calls'].append(d)

    return hook


def cb(vt, tk):
    cur[0] = vt
    if vt > 1.5 and not sent[0]:
        sent[0] = 1
        E.keyq.extend([0x5000] * 10 + [0x1c0d])


E.mu.hook_add(UC_HOOK_CODE, on_cursor, begin=0x130248, end=0x130248)
E.mu.hook_add(UC_HOOK_CODE, on_cursor_exit, begin=0x1303af, end=0x1303af)
E.mu.hook_add(UC_HOOK_CODE, on_entry, begin=0x13083c, end=0x13083c)
E.mu.hook_add(UC_HOOK_CODE, on_exit, begin=0x130bc6, end=0x130bc6)
E.mu.hook_add(UC_HOOK_CODE, on_keypair, begin=0x130a45, end=0x130a45)
E.mu.hook_add(UC_HOOK_CODE, on_weights, begin=0x130a73, end=0x130a73)
E.mu.hook_add(UC_HOOK_CODE, on_store, begin=0x130a79, end=0x130a79)
E.mu.hook_add(UC_HOOK_CODE, on_store, begin=0x130ae1, end=0x130ae1)   # x, y and z are all stored by now
E.mu.hook_add(UC_HOOK_CODE, on_class, begin=0x130b53, end=0x130b53)
E.mu.hook_add(UC_HOOK_CODE, on_class_ret, begin=0x130b65, end=0x130b65)
E.mu.hook_add(UC_HOOK_CODE, on_class_mul, begin=0x130b6a, end=0x130b6a)
for _a in (0x130b8f, 0x130bac, 0x130bb9):
    E.mu.hook_add(UC_HOOK_CODE, on_tail, begin=_a, end=_a)
for _addr, _reg, _off in LOAD_SITES:
    E.mu.hook_add(UC_HOOK_CODE, mk_load(_addr, _reg, _off), begin=_addr, end=_addr)
for site in SITES:
    E.mu.hook_add(UC_HOOK_CODE, mk(site), begin=site[0], end=site[0])

T.go(secs, log=20.0, cb=cb)
json.dump({'cases': cases}, open(out, 'w'))
print('cases %d (%d with output), %d with all five call sites' %
      (len(cases), sum(1 for c in cases if 'out' in c),
       sum(1 for c in cases if len(c['calls']) >= 5)), flush=True)
