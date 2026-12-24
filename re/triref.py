# The original's triangle rasterisers on given triangles: called directly, one triangle at a time, on an empty page.
#
# IN is a JSON list of {at, v: [[x, y, w, u, v, level] x 3]} in the caller's register order (eax, edx, ebx); every triangle is drawn
# with a 256x256 16-bit texture whose texel (u, v) is unique (the byte routines read the first 64 KB of it as bytes), and OUT gets the changed pixels as [[address / 2, value], ...].  The page is 512 lines of 320 with 156 lines of margin either side.
# Triangles are drawn in list order, so a routine that leaves an old value in its globals sees the previous triangle's.
# usage: triref.py IN.json OUT.json
import sys, os, json, struct
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
ARGS = sys.argv[:]; sys.argv = sys.argv[:1]
import emucore as E
import numpy as np
from unicorn import *
from unicorn.x86_const import *

STK = 0x500000; SENT = 0x4f0000; REC = 0x600000; MAT = 0x601000; TEX = 0x620000; PAL = 0x660000; PAGE = 0x700000; MARGIN = 156
E.mu.mem_write(SENT, b'\xf4' + b'\0' * 3)
E.mu.mem_write(0x1c4cf0, struct.pack('<512I', *[(PAGE + 640 * (i + MARGIN)) & 0xffffffff for i in range(512)]))
for f in (0x144378, 0x1414d8, 0x145380, 0x142870, 0x145ee4, 0x1438d4, 0x142e2c, 0x149fa0, 0x14ac7c, 0x14b6e0, 0x1494dc):   # the row stride (0x1326a1..)
    E.mu.mem_write(STK, struct.pack('<I', SENT)); E.w('EAX', 640); E.w('ESP', STK); E.mu.emu_start(f, SENT, count=100)
E.mu.mem_write(0x196100, struct.pack('<I', 0xffffffff))                                        # the flat colour
u, v = np.meshgrid(np.arange(256), np.arange(256))
E.mu.mem_write(TEX, ((v * 256 + u) ^ 0x5a5a).astype('<u2').tobytes())
E.mu.mem_write(PAL, ((np.arange(256) * 0x101) ^ 0x5a5a).astype('<u4').tobytes())
E.mu.mem_write(MAT, struct.pack('<8I', TEX, 0, 0, 0, PAL, TEX, 0, 0))
blank = b'\0' * (640 * 512)
out = []; bad = 0
for t in json.load(open(ARGS[1])):
    for j, (x, y, w, tu, tv, lv) in enumerate(t['v']):
        r = bytearray(0x60); struct.pack_into('<5f', r, 0x20, x, y, w, tu, tv); struct.pack_into('<f', r, 0x44, lv)
        E.mu.mem_write(REC + 0x60 * j, bytes(r))
    E.mu.mem_write(PAGE, blank)
    E.mu.mem_write(STK, struct.pack('<I', SENT))
    E.mu.reg_write(UC_X86_REG_FPCW, 0x127f); E.mu.reg_write(UC_X86_REG_FPTAG, 0xffff); E.mu.reg_write(UC_X86_REG_FPSW, 0)
    for r, x in (('EAX', REC), ('EDX', REC + 0x60), ('EBX', REC + 0xc0), ('ECX', MAT), ('ESP', STK)): E.w(r, x)
    try: E.mu.emu_start(t['at'], SENT, count=3000000)
    except UcError as e: bad += 1; out.append(None); continue
    p = np.frombuffer(bytes(E.mu.mem_read(PAGE, len(blank))), '<u2'); k = np.nonzero(p)[0]
    out.append([[int(i) - 320 * MARGIN, int(p[i])] for i in k])
    if len(ARGS) > 3:
        g = lambda a: struct.unpack('<f', bytes(E.mu.mem_read(a, 4)))[0]
        print({hex(a): g(a) for a in range(0x1963c4, 0x196438, 4)}, out[-1])
json.dump(out, open(ARGS[2], 'w')); print('triangles', len(out), 'failed', bad)
