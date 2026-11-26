import sys,tick as T,emucore as E
sent=[0]
def cb(vt,tk):
    if vt>1.5 and not sent[0]:
        sent[0]=1; E.keyq.extend([0x5000]*10+[0x1c0d])
def dump():
    m=bytes(E.mu.mem_read(0xb8000,4000))
    for r in range(25): print(''.join(chr(m[(r*80+c)*2]) if 32<=m[(r*80+c)*2]<127 else '.' for c in range(80)).rstrip())
T.go(float(sys.argv[1]),log=2,cb=cb); dump()
