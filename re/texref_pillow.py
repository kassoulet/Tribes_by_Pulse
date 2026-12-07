# Reference decode of every texture the demo ships, using the same libraries the executable links (IJG libjpeg, libpng):
# Pillow's JPEG path is libjpeg-turbo's IJG-compatible integer decoder (islow IDCT, fancy upsampling), which is bit-exact
# to libjpeg 6b for baseline files, and its PNG path is libpng.
# usage: texref_pillow.py OUTDIR  -> OUTDIR/<NAME>.rgb (u32 w, u32 h, then w*h*3 raw RGB)
import sys, os, io, struct
from PIL import Image

TP = open(os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), 'TRIBES.TP7'), 'rb').read()
outdir = sys.argv[1]
os.makedirs(outdir, exist_ok=True)

p = 0x18
while True:
    end = struct.unpack_from('<I', TP, p - 4)[0]
    t = TP[p:p + 1].decode()
    nm = TP[p + 1:TP.index(0, p)].decode()
    ds = TP.index(0, p) + 1
    data = TP[ds:end]
    if t in 'jp':
        im = Image.open(io.BytesIO(data)).convert('RGB')
        w, h = im.size
        with open(os.path.join(outdir, nm + '.rgb'), 'wb') as f:
            f.write(struct.pack('<II', w, h)); f.write(im.tobytes())
        print('%-14s %c %dx%d' % (nm, t, w, h))
    if end >= len(TP) - 1:
        break
    p = end + 0x18
