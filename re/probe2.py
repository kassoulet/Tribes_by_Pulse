# log TP7 reads (offset,size,caller) + LFB writer EIP histogram + file names touched
import sys,collections,tick as T,emucore as E
from unicorn import *
mark=[]; sent=[0]; c=collections.Counter(); reads=[]
def cb(vt,tk):
    mark.append((round(vt,1),len(E.TP7LOG)))
    if vt>1.5 and not sent[0]: sent[0]=1; E.keyq.extend([0x5000]*10+[0x1c0d])
def hk(uc,acc,a,s,v,u): c[E.ireg('EIP')]+=1
E.mu.hook_add(UC_HOOK_MEM_WRITE,hk,begin=0x30000000,end=0x30000000+640*480*2)
def rd(uc,a,s,u):
    f=E.files.get(E.ireg('EBX'))
    if f: reads.append((round(T.TK[0]/70,1),f[2],f[1],E.ireg('ECX'),hex(E.ireg('EIP'))))
E.mu.hook_add(UC_HOOK_CODE,lambda uc,a,s,u:None,begin=0,end=0)
T.go(float(sys.argv[1]),log=10,cb=cb)
for e,n in c.most_common(8): print('LFBW',hex(e),n)
L=E.TP7LOG; print('TP7 reads',len(L))
last=0
for vt,n in mark[::50]:
    pass
for i,(fd,off,n,eip) in enumerate(L[:60]): print(i,hex(off),n,hex(eip))
print(mark[-1])
