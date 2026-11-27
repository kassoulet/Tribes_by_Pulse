import sys,struct,tick as T,emucore as E
sent=[0];done=[0]
def cb(vt,tk):
    if vt>1.5 and not sent[0]: sent[0]=1; E.keyq.extend([0x5000]*10+[0x1c0d])
    if vt>=float(sys.argv[1]) and not done[0]:
        done[0]=1
        for i in range(4):
            b=bytes(E.mu.mem_read(0x177ae6+i*0x12,0x12)); print(i,struct.unpack('<IIIIBB',b[:18]) if False else b.hex(), 'cb=%x'%struct.unpack('<I',b[12:16])[0])
        T.go.__globals__['vt']=0
        raise SystemExit
T.go(100,log=60,cb=cb)
