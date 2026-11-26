# TRIBES.TP7 = chain of entries: 16B pre [size,size,namelen,dataoff] + [nameoff,end] + type byte + name\0 + data (to `end`); next entry's type byte at end+0x18
import struct,sys,os
d=open('../TRIBES.TP7','rb').read(); p=0x18; out='tp7'; L=[]
while True:
    end=struct.unpack_from('<I',d,p-4)[0]; nm=d[p+1:d.index(0,p)].decode(); ds=d.index(0,p)+1
    if end>len(d): end=len(d)
    L.append((d[p:p+1].decode(),nm,ds,end)); open(os.path.join(out,'%02d_%s'%(len(L),nm)),'wb').write(d[ds:end])
    if end>=len(d)-1: break
    p=end+0x18
for t,n,a,b in L: print(t,n,hex(a),b-a)
