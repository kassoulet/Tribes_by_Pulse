import sys,os,tick as T,emucore as E
import numpy as np
from PIL import Image
out=sys.argv[2]; every=float(sys.argv[3]); os.makedirs(out,exist_ok=True)
sent=[0]; last=[-1]
def shot(k):
    b=np.frombuffer(bytes(E.mu.mem_read(0x30000000,640*480*2)),'<u2').reshape(480,640)
    nz=int((b!=0).sum())
    r=((b>>11)&31)*255//31; g=((b>>5)&63)*255//63; bl=(b&31)*255//31
    Image.fromarray(np.dstack([r,g,bl]).astype('uint8')).save('%s/%04d.png'%(out,k)); return nz
def cb(vt,tk):
    if vt>1.5 and not sent[0]: sent[0]=1; E.keyq.extend([0x5000]*10+[0x1c0d])
    k=int(vt/every)
    if k!=last[0]:
        last[0]=k; print('shot',k,'nz',shot(k),flush=True)
T.go(float(sys.argv[1]),log=10,cb=cb)
