# Split a multi-frame capture (re/fbwr2.py) into one single-frame JSON per frame, in the same format fbwr.py writes,
# so web/tools/test-frame.mjs checks each frame with the tool it already uses.
# usage: splitframes.py IN.json OUTDIR -> OUTDIR/frame0.json, frame1.json, ...
import sys, os, json
src = json.load(open(sys.argv[1])); outdir = sys.argv[2]
os.makedirs(outdir, exist_ok=True)
frames = src.get('frames') or []
for i, f in enumerate(frames):
    d = dict(f)
    d['tables'] = src['tables']; d['tex'] = src['tex']; d['pal'] = src['pal']
    d['vt'] = f.get('vt'); d['flips'] = src['flips']
    json.dump(d, open(os.path.join(outdir, 'frame%d.json' % i), 'w'))
    print('frame%d: vt %s, %d spans, %d blocks, %d runs, crc %08x'
          % (i, f.get('vt'), len(f['spans']), len(f['blocks']), len(f['runs']), f['frame']['crc']))
