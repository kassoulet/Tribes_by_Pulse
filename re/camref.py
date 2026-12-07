# Where the camera lives, found from the scene-start callback that `SetCam` registers (0x1100c8):
#   [0x1a13e8] = current camera record, = [0x1a144c] + 0x138 * cameraIndex
#   [0x1a1288] = the command's second number (only when its low 31 bits are non-zero)
#   [0x19437c] = (third number * [0x190004] / [0x1a1288]) through 0x11338e, stored as an int - the frame count the
#                scene clock multiplies by ([0x1a1288] * [0x190c11] * [0x19437c])
# usage: camref.py SECONDS OUTDIR      -- dumps every distinct camera record and the change log
import sys, os, struct, json
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import tick as T, emucore as E

secs = float(sys.argv[1]); out = sys.argv[2]; os.makedirs(out, exist_ok=True)
u32 = lambda a: struct.unpack('<I', bytes(E.mu.mem_read(a, 4)))[0]
f32 = lambda a: struct.unpack('<f', bytes(E.mu.mem_read(a, 4)))[0]
sent = [0]; last = [-1]; log = []; seen = {}; tick = [-1]

def cb(vt, tk):
    if vt > 1.5 and not sent[0]:
        sent[0] = 1; E.keyq.extend([0x5000] * 10 + [0x1c0d])
    if int(vt * 2) != tick[0]:
        tick[0] = int(vt * 2)
        print('t %.1f cam %08x base %08x speed %d count %d hdr %g' %
              (vt, u32(0x1a13e8), u32(0x1a144c), u32(0x1a1288), u32(0x19437c), f32(0x1a1484)), flush=True)
    p = u32(0x1a13e8)
    if 0x10000 < p < 0x38000000 and p != last[0]:
        last[0] = p
        base = u32(0x1a144c); idx = (p - base) // 0x138 if base and p >= base else -1
        rec = bytes(E.mu.mem_read(p, 0x138))
        log.append({'t': round(vt, 4), 'ptr': p, 'index': idx, 'speed': u32(0x1a1288),
                    'count': u32(0x19437c), 'hdr': f32(0x1a1484)})
        if idx not in seen:
            seen[idx] = rec
            open('%s/cam_%02d.bin' % (out, idx), 'wb').write(rec)
        print('cam %.3f ptr %08x idx %d speed %d count %d hdr %g' %
              (vt, p, idx, u32(0x1a1288), u32(0x19437c), f32(0x1a1484)), flush=True)

T.go(secs, log=20, cb=cb)
json.dump(log, open(out + '/changes.json', 'w'), indent=1)
print('cameras %d, changes %d -> %s' % (len(seen), len(log), out))
