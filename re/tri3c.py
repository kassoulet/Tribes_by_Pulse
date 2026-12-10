# Which routine writes the 0x3c-byte triangle records?
#
# scene.js's object stage walks records of 0x3c bytes ([rec] the material, [rec+0x30/0x34/0x38] the three vertex
# records, +0x14 the normal, +0x20 the frame stamp).  They are a mesh's triangle array: [mesh+0x18] points at them and
# [mesh+0x1c] is their count (fillref.py already dumps the first ones as raw bytes).  This probe answers who writes
# them, and when, without a code-wide hook: it watches stores into the mesh array for the two words that name the
# array (+0x18 / +0x1c), adds each array to a watch list as soon as both are known, and then logs every write that
# lands inside one, with the writing instruction's EIP, the virtual time and the value.
#
# The mesh array is found the way mesh356.py finds it: [0x1a1444] and [0x1a1470] at the fill head 0x12b900.
#
# usage: tri3c.py SECONDS OUT.json [FROM_VT]
import sys, os, json, struct
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import tick as T, emucore as E
from unicorn import *

secs = float(sys.argv[1]); out = sys.argv[2]
from_vt = float(sys.argv[3]) if len(sys.argv) > 3 else 0.0
raw = lambda a, n: bytes(E.mu.mem_read(a, n))
u32 = lambda a: struct.unpack('<I', raw(a, 4))[0]

cur = [0.0]; sent = [0]
mesh = [0, 0]                 # base, count of the current fill
ranges = []                   # (start, end, mesh index, triangles)
lo = [0]; hi = [0]
log = []                      # every write into a triangle record
hist = {}                     # eip -> writes
first = {}                    # eip -> one sample
seen = set()                  # (start, end) already watched
fills = []


def on_fill_head(uc, addr, size, u):
    """0x12b900: the fill starts.  [0x1a1444] / [0x1a1470] are this scene's mesh array."""
    base, n = u32(0x1a1444), u32(0x1a1470)
    mesh[0], mesh[1] = base, min(n, 256)
    ranges.clear(); seen.clear()
    lo[0] = hi[0] = 0
    if 0x10000 < base < 0x40000000:
        fills.append({'vt': round(cur[0], 4), 'base': base, 'count': n})


def consider(i, pv=None, cv=None):
    """Add mesh i's triangle array to the watch list.  A Unicorn write hook runs *before* the store lands, so the
    value the store is about to write is passed in; the other word is read from memory as it stands."""
    b = mesh[0] + i * 0x358
    p = pv if pv is not None else u32(b + 0x18)
    c = cv if cv is not None else u32(b + 0x1c)
    if not (0x10000 < p < 0x40000000 and 0 < c < 100000):
        return
    key = (p, p + 0x3c * c)
    if key in seen:
        return
    seen.add(key)
    ranges.append((key[0], key[1], i, c))
    lo[0] = min(r[0] for r in ranges); hi[0] = max(r[1] for r in ranges)
    log.append({'vt': round(cur[0], 4), 'pc': None, 'watch': [key[0], key[1], i, c]})


def on_mesh_loop_end(uc, addr, size, u):
    """0x12c56e: the mesh fill is over, so every record's +0x18 / +0x1c are final.  Backstop for an array the
    per-store detection missed (the pointer can also arrive by a copy of the whole record)."""
    for i in range(mesh[1]):
        consider(i)


def on_write(uc, access, addr, size, value, u):
    base, n = mesh
    if not base:
        return
    # a store that covers the triangle pointer (+0x18) or the count (+0x1c) of a mesh record names a new array
    if base <= addr < base + n * 0x358 and size <= 8:
        off = (addr - base) % 0x358
        i = (addr - base) // 0x358
        if size == 4 and off == 0x18:
            consider(i, pv=value)
        elif size == 4 and off == 0x1c:
            consider(i, cv=value)
        elif off < 0x20 and off + size > 0x18:
            consider(i)
    if not (lo[0] <= addr < hi[0]):
        return
    for (s, e, i, c) in ranges:
        if s <= addr < e and addr + size > s:
            pc = E.ireg('EIP') & 0xffffffff
            hist[pc] = hist.get(pc, 0) + 1
            if pc not in first:
                first[pc] = {'vt': round(cur[0], 4), 'pc': pc, 'mesh': i, 'rec': i, 'addr': addr,
                             'off': addr - s, 'tri': (addr - s) // 0x3c, 'value': value, 'size': size}
            if len(log) < 6000:
                log.append({'vt': round(cur[0], 4), 'pc': pc, 'addr': addr, 'off': addr - s,
                            'tri': (addr - s) // 0x3c, 'value': value, 'size': size})
            break


def cb(vt, tk):
    cur[0] = vt
    if vt > 1.5 and not sent[0]:
        sent[0] = 1; E.keyq.extend([0x5000] * 10 + [0x1c0d])


E.mu.hook_add(UC_HOOK_CODE, on_fill_head, begin=0x12b900, end=0x12b900)
E.mu.hook_add(UC_HOOK_CODE, on_mesh_loop_end, begin=0x12c56e, end=0x12c56e)
E.mu.hook_add(UC_HOOK_MEM_WRITE, on_write)
T.go(secs, log=20.0, cb=cb)

writes = [e for e in log if e['pc'] is not None]
pts = [(e['pc'], e['value'], e.get('size')) for e in writes]
json.dump({'fills': fills, 'ranges': dedup if False else [[r[0], r[1], r[2], r[3]] for r in ranges],
           'hist': sorted(hist.items(), key=lambda kv: -kv[1]),
           'first': first, 'log': log[:4000], 'vt': cur[0]}, open(out, 'w'))

print('%d fills, %d triangle arrays watched, %d writes into them' % (len(fills), len(seen), len(writes)), flush=True)
for f in fills[:4]:
    print('  fill vt %.3f base %#x meshes %d' % (f['vt'], f['base'], f['count']), flush=True)
print('distinct writing instruction addresses: %d' % len(hist), flush=True)
for pc, n in sorted(hist.items(), key=lambda kv: -kv[1])[:20]:
    e = first[pc]
    print('  pc %#08x  %6d writes  first at vt %.3f  rec %#x +%#x  value %#x  size %d' %
          (pc, n, e['vt'], e['addr'], e['off'], e['value'], e['size']), flush=True)
