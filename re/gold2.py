# flips.json rows: [vt,tick,crc32,bytes,order,row] (order=word@0x172a46,row=word@0x172a4a: USS player state)
# long golden capture. usage: gold2.py SECS OUTDIR   (every flip: vt,tick,crc + 160x120 thumb; full PNG every 25th; snapshots of data+heap each 1 vs)
import sys,os,json,zlib,numpy as np,tick as T,emucore as E
from PIL import Image
from unicorn import *
out=sys.argv[2]; os.makedirs(out+'/full',exist_ok=True); os.makedirs(out+'/snap',exist_ok=True)
sent=[0]; fl=[]; th=[]; cur=[0.0,0]; ns=[0]
def rgb(b): return np.dstack([((b>>11)&31)*255//31,((b>>5)&63)*255//63,(b&31)*255//31]).astype('uint8')
def cb(vt,tk):
    cur[0]=vt; cur[1]=tk
    if vt>1.5 and not sent[0]: sent[0]=1; E.keyq.extend([0x5000]*10+[0x1c0d])
    if vt>=ns[0]:
        ns[0]+=1
        d=bytes(E.mu.mem_read(0x190000,0x41710))+bytes(E.mu.mem_read(0x10000000,0x100000))
        open('%s/snap/%04d.z'%(out,ns[0]),'wb').write(zlib.compress(d,1))
    if len(fl)%200==0 and cb.saved!=len(fl): cb.saved=len(fl); save()
cb.saved=-1
def save():
    json.dump(fl,open(out+'/flips.json','w')); np.save(out+'/thumbs.npy',np.array(th,dtype='<u2'))
def hk(uc,a,s,u):
    if E.ireg('EDI')==0x30000000:
        n=len(fl)
        ec=E.ireg('ECX'); W,H=(640,480) if ec==614400 else (320,200) if ec==128000 else (0,0)
        if not W: fl.append((round(cur[0],3),cur[1],-1,ec,0,0)); th.append(np.zeros(160*120,'<u2')); return
        b=np.frombuffer(bytes(E.mu.mem_read(E.ireg('ESI'),W*H*2)),'<u2').reshape(H,W)
        t=np.zeros((120,160),'<u2'); s=W//160; t[:H//s]=b[::s,::s]; th.append(t.ravel())
        if n%25==0: Image.fromarray(rgb(b)).save('%s/full/%05d.png'%(out,n))
        fl.append((round(cur[0],3),cur[1],zlib.crc32(b.tobytes()),ec,E.mu.mem_read(0x172a46,2)[0]|E.mu.mem_read(0x172a47,1)[0]<<8,E.mu.mem_read(0x172a4a,1)[0]|E.mu.mem_read(0x172a4b,1)[0]<<8))
E.mu.hook_add(UC_HOOK_CODE,hk,begin=0x180880,end=0x180880)
try: T.go(float(sys.argv[1]),log=30,cb=cb)
finally: save(); print('FLIPS',len(fl))
