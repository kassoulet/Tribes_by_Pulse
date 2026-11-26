# flip sample: PTC copies each frame with libc memcpy (0x180880) into the LFB; edi==0x30000000 marks the start of a frame copy.
# records flip times (virtual s) in flips.json and saves every Nth flip as PNG.
import sys,os,json,numpy as np,tick as T,emucore as E
from PIL import Image
from unicorn import *
out=sys.argv[2]; N=int(sys.argv[3]); os.makedirs(out,exist_ok=True)
sent=[0]; fl=[]; vtc=[0.0]
def cb(vt,tk):
    vtc[0]=vt
    if vt>1.5 and not sent[0]: sent[0]=1; E.keyq.extend([0x5000]*10+[0x1c0d])
def hk(uc,a,s,u):
    if E.ireg('EDI')==0x30000000:
        if fl and len(fl)%N==0:
            b=np.frombuffer(bytes(E.mu.mem_read(0x30000000,640*480*2)),'<u2').reshape(480,640)
            Image.fromarray(np.dstack([((b>>11)&31)*255//31,((b>>5)&63)*255//63,(b&31)*255//31]).astype('uint8')).save('%s/%05d.png'%(out,len(fl)))
        fl.append(round(vtc[0],3))
E.mu.hook_add(UC_HOOK_CODE,hk,begin=0x180880,end=0x180880)
T.go(float(sys.argv[1]),log=10,cb=cb)
json.dump(fl,open(out+'/flips.json','w')); print('FLIPS',len(fl))
