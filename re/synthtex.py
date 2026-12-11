# Serve synthetic texture records at 0x115de4, so 0x12e40e (the material binding) can be run against known inputs.
#
# 0x115de4 is the texture cache: it walks the list at [0x194970] and returns the first node whose name matches
# (0x11a1d0) and whose [node+0x10] mask intersects its second argument, after incrementing [record+0x14].  This probe
# builds that list itself - one node per synthetic record - and calls 0x12e40e directly, so the binding can be checked
# without the archive decoders being involved at all:
#
#   record  +0x00 name pointer, +0x04 texel table, +0x08 colours (0x300 for an 8-bit record), +0x0c palette (written
#           by 0x116148), +0x10 format (2 = 16-bit, 1 = 8-bit; the lookup's `test [rec+0x10], mask` is a type filter),
#           +0x14 refcount, +0x18 width, +0x1c height, +0x20 next record
#
# The cache node and the texture record are the same 0x24-byte struct in this build: 0x115de4 reads [rec+0] as the
# name string to compare, [rec+0x10] as the accepted-type mask and [rec+0x20] as the next link, and returns the record
# pointer itself (0x116136 `mov eax,edx`), while 0x116148 / 0x12e40e then read +4 / +8 / +0xc / +0x10 / +0x18 / +0x1c.
#   material (the runtime layout 0x12e40e reads) +0x00 base, +0x10 palette, +0x14 the flat table, +0x2c the add-colour
#           pointer, +0x44 / +0x51 / +0x5e the three 13-byte names, +0x6b flags, +0x6c type, +0x70..+0x90 nine floats,
#           +0x94 the shade exponent
#
# 0x1136ac (the allocator) is stubbed: it takes the size in eax and returns a pointer, with no stack arguments, so the
# hook places a bump pointer in eax and returns.  Nothing else of the demo is booted - both routines are pure enough to
# call on the loaded image.
#
# usage: synthtex.py OUT.json
import sys, os, json, struct
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import emucore as E
from unicorn import *
from unicorn.x86_const import *

STK = 0x500000; SENT = 0x4f0000
BASE = 0x38000000                      # inside emucore's flat mapping, above the program's own image and the LFB
NAMES = BASE + 0x0000
RECS = BASE + 0x1000
NODES = BASE + 0x2000
MATS = BASE + 0x3000
TEXELS = BASE + 0x4000                      # record i's texels at TEXELS + i*0x20000 (0x4000..0x34000)
COLOURS = BASE + 0x40000                    # clear of the texel blocks
SCRATCH = [BASE + 0x50000]
MATSZ = 0xb9

E.mu.mem_write(SENT, b'\xf4' + b'\x00' * 3)
E.mu.mem_write(0x1959d8, struct.pack('<I', 0x00200000))
E.mu.reg_write(UC_X86_REG_FPCW, 0x127f)

raw = lambda a, n: bytes(E.mu.mem_read(a, n))
u32 = lambda a: struct.unpack('<I', raw(a, 4))[0]
f32 = lambda x: struct.unpack('<f', struct.pack('<f', x))[0]


def call(func, args, eax=0, n=20000000):
    for i, a in enumerate(args):
        E.mu.mem_write(STK + 4 * (i + 1), struct.pack('<I', a & 0xffffffff))
    E.mu.mem_write(STK, struct.pack('<I', SENT))
    for r in ('EAX', 'EBX', 'ECX', 'EDX', 'ESI', 'EDI', 'EBP'):
        E.w(r, 0)
    E.w('EAX', eax)
    E.w('ESP', STK)
    E.mu.reg_write(UC_X86_REG_FPCW, 0x127f)
    try:
        E.mu.emu_start(func, SENT, count=n)
    except UcError as e:
        print('ERR', e, 'eip', hex(E.ireg('EIP')), 'esp', hex(E.ireg('ESP')), flush=True)
        raise


def alloc(uc, a, s, u):
    """0x1136ac: size in eax, pointer out, plain `ret` - so return on the spot."""
    n = E.ireg('EAX')
    p = SCRATCH[0]
    SCRATCH[0] += (n + 0x3f) & ~0x3f
    E.w('EAX', p)
    esp = E.ireg('ESP')
    ret = struct.unpack('<I', raw(esp, 4))[0]
    E.w('ESP', esp + 4)
    E.w('EIP', ret)


E.mu.hook_add(UC_HOOK_CODE, alloc, begin=0x1136ac, end=0x1136ac)





def name_at(i, s):
    E.mu.mem_write(NAMES + i * 16, s.encode() + b'\x00')


# ---- the synthetic records -------------------------------------------------
# 16-bit 256x256: the material's [mat+0] is the record's own texel table (0x12e684) and [mat+0x10] is [rec+0xc], which
# the 16-bit path never writes (0x11616c).
def record(i, w, h, fmt, colours_ptr, name_off):
    p = RECS + i * 0x40
    texels = TEXELS + i * 0x20000
    E.mu.mem_write(p, b'\x00' * 0x40)
    E.mu.mem_write(p + 0x00, struct.pack('<I', name_off))
    E.mu.mem_write(p + 0x04, struct.pack('<I', texels))
    E.mu.mem_write(p + 0x08, struct.pack('<I', colours_ptr))
    E.mu.mem_write(p + 0x0c, struct.pack('<I', 0))
    E.mu.mem_write(p + 0x10, struct.pack('<I', fmt))
    E.mu.mem_write(p + 0x18, struct.pack('<I', w))
    E.mu.mem_write(p + 0x1c, struct.pack('<I', h))
    if fmt == 2:
        E.mu.mem_write(texels, bytes(range(256)) * 0x200)          # a 256x256 16-bit table, distinguishable
    else:
        E.mu.mem_write(texels, bytes(range(256)) * 0x100)          # 256x256 8-bit indices
    return p


COLOURS_ENT = bytes([(i * 7) & 0xff for i in range(0x300)])[:0x300]


def material(i, type_, name, floats, exponent):
    p = MATS + i * MATSZ
    E.mu.mem_write(p, b'\x00' * MATSZ)
    E.mu.mem_write(p + 0x2c, struct.pack('<I', 0))
    E.mu.mem_write(p + 0x44, name.encode() + b'\x00')
    E.mu.mem_write(p + 0x6b, b'\x00')
    E.mu.mem_write(p + 0x6c, bytes([type_]))
    E.mu.mem_write(p + 0x70, struct.pack('<9f', *floats))
    E.mu.mem_write(p + 0x94, bytes([exponent]))
    return p


name_at(0, 'SYNTH1')
name_at(1, 'SYNTH2')
E.mu.mem_write(COLOURS, COLOURS_ENT)
r0 = record(0, 256, 256, 2, 0, NAMES + 0)
r1 = record(1, 256, 256, 1, COLOURS, NAMES + 16)
E.mu.mem_write(r0 + 0x20, struct.pack('<I', r1))            # the chain 0x115de4 walks, record to record
E.mu.mem_write(r1 + 0x20, struct.pack('<I', 0))
E.mu.mem_write(0x194970, struct.pack('<I', r0))

FLAT = [0.25, 0.5, 0.75, 0.5, 0.25, 0.125, 1.0, 1.0, 1.0]   # base rgb, add rgb, multiplier rgb
mats = [
    material(0, 1, '', FLAT, 2),                             # the flat path
    material(1, 3, 'SYNTH1', [0.0] * 9, 0),                  # 16-bit 256x256
    material(2, 3, 'SYNTH2', [0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 1.0, 1.0, 1.0], 3),   # 8-bit palette
    material(3, 7, '', [0.0] * 9, 0),                        # a type outside 1..4 with no name: writes nothing
]

before = [raw(p, MATSZ) for p in mats]
# The routine also walks a second array ([0x1a1458], [0x1a147c] entries of 0xf4 bytes) calling 0x12e208; the demo's own
# startup leaves it empty, and this harness never boots, so clear the whole material globe first.
E.mu.mem_write(0x1a1400, b'\x00' * 0x100)
E.mu.mem_write(0x1a1450, struct.pack('<I', MATS))
E.mu.mem_write(0x1a1480, struct.pack('<i', len(mats)))
call(0x12e40c, [0, 0, 0, 0])            # the function proper starts at 0x12e40c (push ebx; push ecx); 0x12e40e is two bytes in

out = {'materials': [], 'records': {'SYNTH1': r0, 'SYNTH2': r1}}
for i, p in enumerate(mats):
    after = raw(p, MATSZ)
    ent = {'index': i, 'type': after[0x6c], 'name': after[0x44:0x51].split(b'\x00')[0].decode('latin1'),
           'before': before[i].hex(), 'after': after.hex()}
    base = u32(p + 0x00)
    ent['base'] = base
    ent['palette'] = u32(p + 0x10)
    ent['scratch'] = u32(p + 0x14)
    ent['w'] = struct.unpack('<i', after[0xa9:0xad])[0]
    ent['h'] = struct.unpack('<i', after[0xad:0xb1])[0]
    ent['su'] = struct.unpack('<f', after[0xb1:0xb5])[0]
    ent['sv'] = struct.unpack('<f', after[0xb5:0xb9])[0]
    ent['c95'] = struct.unpack('<f', after[0x95:0x99])[0]
    ent['c99'] = struct.unpack('<f', after[0x99:0x9d])[0]
    ent['ca5'] = struct.unpack('<f', after[0xa5:0xa9])[0]
    ent['flags'] = after[0x6b]
    if 0x10000 < ent['scratch'] < 0x40000000:
        ent['table'] = list(struct.unpack('<256H', raw(ent['scratch'], 0x200)))
    if 0x10000 < ent['palette'] < 0x40000000:
        ent['palwords'] = list(struct.unpack('<256I', raw(ent['palette'], 0x400)))
    if 0x10000 < base < 0x40000000:
        ent['baseWords'] = list(struct.unpack('<8H', raw(base, 16)))
    out['materials'].append(ent)

out['flatArgs'] = {'c95': 16.0, 'c99': 224.0, 'floats': FLAT, 'exponent': 2}
json.dump(out, open(sys.argv[1], 'w'))
for m in out['materials']:
    print('mat %d type %d name %-7r path base %s palette %s scratch %s w %d h %d su %.4f sv %.4f c95 %s c99 %s' %
          (m['index'], m['type'], m['name'], hex(m['base']), hex(m['palette']), hex(m['scratch']),
           m['w'], m['h'], m['su'], m['sv'], m['c95'], m['c99']))
    if 'table' in m:
        print('   table first 8', [hex(x) for x in m['table'][:8]], 'last', hex(m['table'][-1]))
    if 'palwords' in m:
        print('   palette first 4', [hex(x) for x in m['palwords'][:4]])
