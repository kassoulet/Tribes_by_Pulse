# What the class slot's own update function is: the call at 0x1307a7.
#
# 0x130785..0x1307bd (inside the class animation 0x130434) is the only place that calls through [slot+0x49]:
#
#   0x130793  ebx = class * 0x4d
#   0x13079c  eax = [[0x1a145c] + ebx + 0x45]      pushed as the first argument
#   0x1307a0  the caller's time ([esp+0xf8] at the call) pushed as the second
#   0x1307a7  call [[0x1a145c] + ebx + 0x49]       <- first arg = the slot's +0x45 dword, second = time
#   0x1307bd  0x133b2c(basis, slot+5, basis)       basis = basis * class matrix (the post-update matrix)
#
# So the slot is 0x4d bytes: a 16-float matrix at +0x05, a pointer-sized first argument at +0x45, a function pointer
# at +0x49.  This probe logs the pair, the function's first bytes and the slot matrix around the call, so the routine
# behind the pointer can be named and its effect measured.  The class word is forced (re/classref.py's 0x131137 hook)
# because no scene object in the production belongs to a class.
#
# usage: classslot.py SECONDS OUT.json [FROM_VT] [CLASS] [MAX]
import sys, os, json, struct
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import tick as T, emucore as E
from unicorn import *

secs = float(sys.argv[1]); out = sys.argv[2]
from_vt = float(sys.argv[3]) if len(sys.argv) > 3 else 17.0
force_class = int(sys.argv[4], 0) if len(sys.argv) > 4 else 1
MAX = int(sys.argv[5]) if len(sys.argv) > 5 else 60

raw = lambda a, n: bytes(E.mu.mem_read(a, n))
u32 = lambda a: struct.unpack('<I', raw(a, 4))[0]
f32 = lambda a: struct.unpack('<f', raw(a, 4))[0]
f32s = lambda a, n: list(struct.unpack('<%df' % n, raw(a, 4 * n)))

cur = [0.0]; sent = [0]; bad = [0]; calls = [0]
rows = []
act = [None]


def probe(fn):
    def run(uc, addr, s, u):
        try:
            fn(addr)
        except Exception as e:
            if bad[0] < 5:
                bad[0] += 1
                print('probe failed at %#x vt %.3f: %r' % (addr, cur[0], e), flush=True)
    return run


def force(addr):
    o = E.ireg('EDX') & 0xffffffff
    E.mu.mem_write(o + 0xf0, struct.pack('<I', ((force_class & 0xffff) << 16) | (u32(o + 0xf0) & 0xffff)))


def entry(addr):
    """0x130434 with a class attached: the routine is about to run the class branch."""
    if cur[0] < from_vt or len(rows) >= MAX:
        act[0] = None
        return
    this = E.ireg('EAX') & 0xffffffff
    cls = struct.unpack('<i', raw(this + 0x354, 4))[0] >> 16     # sar 0x10, as 0x1307fb does
    if cls == -1 or cls < 0:
        act[0] = None
        return
    esp = E.ireg('ESP') & 0xffffffff
    calls[0] += 1
    base = u32(0x1a145c)
    slot = base + cls * 0x4d
    rows.append({'vt': round(cur[0], 4), 'this': this, 'cls': cls, 'slot': slot, 'time': f32(esp + 4),
                 'expect_mat': f32s(this + 0x2e8, 16), 'expect_basis': f32s(this + 0x2e8, 16),
                 'slot_at_entry': f32s(slot + 5, 16), 'at45': u32(slot + 0x45), 'fn': u32(slot + 0x49)})
    act[0] = rows[-1]


def at_call(addr):
    """0x1307a7: the arguments are pushed, the function is in the slot.  Snapshot the slot."""
    d = act[0]
    if d is None:
        return
    esp = E.ireg('ESP') & 0xffffffff
    slot = d['slot']
    d['call'] = {'esp': esp, 'arg1': u32(esp), 'arg2': f32(esp + 4), 'ret': u32(esp + 8),
                 'fn': u32(slot + 0x49), 'at45': u32(slot + 0x45),
                 'mat': f32s(slot + 5, 16), 'record_basis': f32s(d['this'] + 0x2e8, 16),
                 'record_at268': f32s(d['this'] + 0x268, 16),
                 'record_fields': {hex(o): u32(d['this'] + o) for o in (0x204, 0x214, 0x248, 0x24c, 0x25c, 0x264)}}


def after(addr):
    """0x1307ab: the update returned, before the multiply."""
    d = act[0]
    if d is None or 'call' not in d:
        return
    this = d['this']
    d['after'] = {'mat': f32s(d['slot'] + 5, 16), 'record_basis': f32s(this + 0x2e8, 16),
                  'record_at268': f32s(this + 0x268, 16),
                  'record_fields': {hex(o): u32(this + o) for o in (0x204, 0x214, 0x248, 0x24c, 0x25c, 0x264)}}
    act[0] = None


for a, fn in ((0x131137, force), (0x130434, entry), (0x1307a7, at_call), (0x1307ab, after)):
    E.mu.hook_add(UC_HOOK_CODE, probe(fn), begin=a, end=a)


def cb(vt, tk):
    cur[0] = vt
    if vt > 1.5 and not sent[0]:
        sent[0] = 1; E.keyq.extend([0x5000] * 10 + [0x1c0d])


T.go(secs, log=10.0, cb=cb)

fns = {}
code = {}
for d in rows:
    f = d['fn']
    fns[f] = fns.get(f, 0) + 1
    if f not in code and 0x1000 < f < 0x40000000:
        code[f] = raw(f, 48).hex()
json.dump({'rows': rows, 'fns': sorted(fns.items()), 'code': code, 'vt': cur[0], 'forced': force_class},
          open(out, 'w'))
print('%d class-branch entries, function pointers %r' % (len(rows), fns), flush=True)
for f, h in code.items():
    print('  fn %#x first bytes %s' % (f, h), flush=True)
for d in rows[:3]:
    print('  vt %.3f this %#x cls %d slot %#x arg1 %#x call %s' %
          (d['vt'], d['this'], d['cls'], d['slot'], d['at45'], d.get('call') is not None), flush=True)
