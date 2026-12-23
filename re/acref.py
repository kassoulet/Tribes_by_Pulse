# Reference decodes of the arithmetic-coded ('3') entries of TRIBES.TP7 with the original's own decoder (0x11dc41),
# so the readable port (web/js/data/arith.js) is checked against the original.  Also logs the decoder's model array
# right after init and the node indices of the first symbols (ARITHLOG=1), for the port's implementation notes.
# usage: acref.py OUTDIR [ENTRY...]      (default: BEGIN.XM ALEX.XM and the five RGB pictures)
import sys, os, struct
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, 'rc')); sys.path.insert(0, HERE)
import emucore as E
from unicorn import *
from unicorn.x86_const import *

BUF = 0x400000; DST = 0x600000; STK = 0x500000; SENT = 0x4f0000
E.mu.mem_write(SENT, b'\xf4')
E.mu.mem_write(DST, bytes(0x400000))
fin = [0]
def hk(uc, a, s, u):
    fin[0] = E.ireg('EDI') - DST
E.mu.hook_add(UC_HOOK_CODE, hk, begin=0x11dd7a, end=0x11dd7a)

# log the first symbols: node index at the decode entry and the symbol returned
LOG = os.environ.get('ARITHLOG') == '1'
NLOG = int(os.environ.get('SYMLOG', '0'))
nodes = []
syms = []
def hk2(uc, a, s, u):
    nodes.append((a, E.ireg('EBX')))
def hk3(uc, a, s, u):
    if len(syms) < NLOG: syms.append((E.ireg('EAX') & 0xff, struct.unpack('<H', bytes(E.mu.mem_read(0x11e048, 2)))[0]))
    if len(syms) == NLOG and NLOG and not os.environ.get('DUMPDONE'):
        os.environ['DUMPDONE'] = '1'
        import json as J
        d = {'sym': E.ireg('EAX') & 0xff, 'bits': E.ireg('EAX'), 'src': struct.unpack('<I', bytes(E.mu.mem_read(0x11e04a, 4)))[0], 'models': []}
        for off in (0, 0xdfc, 0x1bf8, 0x29f4, 0x37f0):
            d['models'].append({
              'freq': [struct.unpack('<H', bytes(E.mu.mem_read(off + 0x11e052 + 2*i, 2)))[0] for i in range(512)],
              'cum': [struct.unpack('<H', bytes(E.mu.mem_read(off + 0x11ea50 + 2*i, 2)))[0] for i in range(511)],
              'symmap': [struct.unpack('<H', bytes(E.mu.mem_read(off + 0x11e850 + 2*i, 2)))[0] for i in range(256)]})
        open(os.environ.get('DUMPTO', os.path.expanduser('~/tmp/claude/tribes-agent/orig_model.json')), 'w').write(J.dumps(d))
raw=[]
def hkr(uc, a, s, u):
    if len(raw) < 8:
        raw.append((struct.unpack('<I', bytes(E.mu.mem_read(0x11e044, 4)))[0],
                    struct.unpack('<I', bytes(E.mu.mem_read(0x11e04a, 4)))[0] - BUF))
E.mu.hook_add(UC_HOOK_CODE, hkr, begin=0x11dd48, end=0x11dd48)
if NLOG:
    E.mu.hook_add(UC_HOOK_CODE, hk3, begin=0x11df8b, end=0x11df8b)
if LOG:
    E.mu.hook_add(UC_HOOK_CODE, hk2, begin=0x11df27, end=0x11df27)
    E.mu.hook_add(UC_HOOK_CODE, hk2, begin=0x11df6b, end=0x11df6b)

def decode(d, name):
    E.mu.mem_write(BUF, d)
    E.w('ESP', STK); E.mu.mem_write(STK, struct.pack('<I', SENT))
    E.w('EAX', BUF); E.w('EBX', len(d)); E.w('EDX', DST); fin[0] = 0
    nodes.clear()
    E.mu.emu_start(0x11dc41, SENT, count=4000000000)
    if NLOG: print(name, 'SYMS', syms)
    if NLOG: print(name, 'RAW', raw)
    if LOG:
        print(name, 'first nodes', [(hex(a), hex(b)) for a, b in nodes[:24]])
        # dump the model region after the run (state of model 0 only as a sample)
        print('model0 words 0..8', [struct.unpack('<H', bytes(E.mu.mem_read(0x11e052 + 2 * i, 2)))[0] for i in range(9)])
    return bytes(E.mu.mem_read(DST, fin[0]))

out = sys.argv[1]; os.makedirs(out, exist_ok=True)
d = open(os.path.join(os.path.dirname(HERE), 'TRIBES.TP7'), 'rb').read()
want = set(sys.argv[2:])
p = 0x18
while True:
    end = struct.unpack_from('<I', d, p - 4)[0]
    t = d[p:p + 1].decode(); nm = d[p + 1:d.index(0, p)].decode(); ds = d.index(0, p) + 1
    if t == '3' and (not want or nm in want):
        o = decode(d[ds:end], nm)
        open(os.path.join(out, nm + '.bin'), 'wb').write(o)
        print('%-14s %8d -> %8d' % (nm, end - ds, len(o)), flush=True)
    if end >= len(d) - 1: break
    p = end + 0x18
