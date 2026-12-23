# Turn a gold2.py run into the player's fallback filmstrip: one 320x200 PNG per captured flip time.
#
#   ~/venv/bin/python re/goldframes.py ~/tmp/claude/tribes-agent/gold60 web/frames/gold
#
# gold2.py saves every 25th flip as `full/NNNNN.png` in the *screen* mode it is in (640x480 for mode 0x111),
# with `flips.json` listing every flip as [vt, tick, crc, bytes, order, row].  The demo's own page is 320x200, so a
# 640x480 frame is halved (it is the same picture doubled); anything else is resized to 320x200 with nearest sampling.
# The manifest keeps each frame's flip time (the demo's virtual clock) and the USS order/row at that flip, so the page
# can say where in the script the picture belongs.
import json, os, sys
from PIL import Image

src, out = sys.argv[1], sys.argv[2]
os.makedirs(out, exist_ok=True)
flips = json.load(open(os.path.join(src, 'flips.json')))
frames = []
for name in sorted(os.listdir(os.path.join(src, 'full'))):
    n = int(name.split('.')[0])
    im = Image.open(os.path.join(src, 'full', name)).convert('RGB')
    if im.size != (320, 200):
        im = im.resize((320, 200), Image.NEAREST)
    dst = name
    im.save(os.path.join(out, dst), optimize=True)
    vt, tick, crc, ecx, order, row = flips[n][:6]
    frames.append({'t': vt, 'file': dst, 'order': order, 'row': row})
frames.sort(key=lambda f: f['t'])
json.dump({'width': 320, 'height': 200, 'aspect': '4:3',
           'note': 'frames copied from the emulator (gold2.py): one per second of the demo, not the port\'s renderer',
           'frames': frames}, open(os.path.join(out, 'manifest.json'), 'w'), indent=1)
print('%d frames -> %s' % (len(frames), out))
