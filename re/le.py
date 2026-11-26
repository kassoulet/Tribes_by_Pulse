"""le.py - parse the LE (DOS/4GW-style) executable inside 303.EXE: header, objects, page map, fixups."""
import struct,sys
import os; d=open(os.path.join(os.path.dirname(os.path.abspath(__file__)),'..','Tribes.exe'),'rb').read()
LE=d.find(b'LE\0\0',3000) if False else 0x2c90
u=lambda o,f='<I':struct.unpack_from(f,d,LE+o)[0]
H=dict(cpu=u(8,'<H'),os=u(10,'<H'),flags=u(0x10),pages=u(0x14),eipobj=u(0x18),eip=u(0x1c),espobj=u(0x20),esp=u(0x24),pgsize=u(0x28),lastpg=u(0x2c),fixsz=u(0x30),
 objtab=u(0x40),nobj=u(0x44),pagemap=u(0x48),iterpg=u(0x4c),rsrc=u(0x50),nres=u(0x54),resname=u(0x58),entry=u(0x5c),fixpg=u(0x68),fixrec=u(0x6c),imp=u(0x70),nimp=u(0x74),impproc=u(0x78),
 datapg=u(0x80),preload=u(0x84),nonres=u(0x88),nonrsz=u(0x8c),debug=u(0x98),debugsz=u(0x9c))
if __name__=='__main__':
    for k,v in H.items(): print(k,hex(v))
    for i in range(H['nobj']):
        o=LE+H['objtab']+i*24; vs,base,fl,pi,np,_=struct.unpack_from('<IIIIII',d,o); print('obj',i+1,'size',hex(vs),'base',hex(base),'flags',hex(fl),'pageidx',pi,'n',np)
    print(d[LE+H['pagemap']:LE+H['pagemap']+32].hex())

def pages_of_obj(i):
    o=LE+H['objtab']+i*24; vs,base,fl,pi,np,_=struct.unpack_from('<IIIIII',d,o); return base,vs,pi,np
def load(base_of=None):
    """returns (mem dict base->bytearray, list of fixup stats). Pages are file offsets datapg+(n-1)*pgsize (relative to the MZ start for bound LE)."""
    ps=H['pgsize']; img={}
    objs=[pages_of_obj(i) for i in range(H['nobj'])]
    bases=[b for b,*_ in objs] if not base_of else base_of
    for k,(b,vs,pi,np) in enumerate(objs):
        buf=bytearray(max(vs,np*ps))
        for j in range(np):
            pg=pi+j; me=LE+H['pagemap']+(pg-1)*4; pn=(d[me]<<16)|(d[me+1]<<8)|d[me+2]; ty=d[me+3]
            fo=H['datapg']+(pn-1)*ps; n=ps if pn!=H['pages'] else H['lastpg']
            if ty==0: buf[j*ps:j*ps+n]=d[fo:fo+n]
            else: print('page type',ty,'pg',pg)
        img[k]=buf
    return objs,img
SEL=0x20; SELS=[]
def fixups(objs,img,bases):
    ps=H['pgsize']; fp=LE+H['fixpg']; fr=LE+H['fixrec']
    pgtab=[struct.unpack_from('<I',d,fp+4*i)[0] for i in range(H['pages']+1)]
    # map global page -> (obj, idx)
    pg2o={}
    for k,(b,vs,pi,np) in enumerate(objs):
        for j in range(np): pg2o[pi+j]=(k,j)
    n=0; kinds={}
    for pg in range(1,H['pages']+1):
        p=fr+pgtab[pg-1]; end=fr+pgtab[pg]; k,j=pg2o[pg]
        while p<end:
            src,flg=d[p],d[p+1]; p+=2
            if src&0x20: cnt=d[p]; p+=1; so=None
            else: so=struct.unpack_from('<h',d,p)[0]; p+=2; cnt=1
            tt=flg&3
            if tt!=0: raise SystemExit('target type %d src %x'%(tt,src))
            if flg&0x40: obj=struct.unpack_from('<H',d,p)[0]; p+=2
            else: obj=d[p]; p+=1
            if src&0xf==2 and False: pass
            sk=src&0xf
            if sk==2: off=None   # selector (16-bit) fixup, no offset
            elif flg&0x10: off=struct.unpack_from('<I',d,p)[0]; p+=4
            else: off=struct.unpack_from('<H',d,p)[0]; p+=2
            sos=[so] if so is not None else [struct.unpack_from('<h',d,p+2*q)[0] for q in range(cnt)]
            if so is None: p+=2*cnt
            kinds[(sk,flg&0x10!=0)]=kinds.get((sk,flg&0x10!=0),0)+1
            for s in sos:
                a=j*ps+s; tv=bases[obj-1]+(off or 0)
                buf=img[k]
                if sk==7: buf[a:a+4]=struct.pack('<I',tv&0xffffffff)
                elif sk==5: buf[a:a+2]=struct.pack('<H',off&0xffff)
                elif sk==8: buf[a:a+4]=struct.pack('<i',tv-(bases[k]+a+4))
                elif sk==2: buf[a:a+2]=struct.pack('<H',SEL); SELS.append(bases[k]+a)
                elif sk==6: raise SystemExit('16:32 ptr fixup %x'%(bases[k]+a))
                else: raise SystemExit('src kind %x'%src)
                n+=1
    return n,kinds
if __name__=='__main__':
    objs,img=load(); b=[o[0] for o in objs]
    print(fixups(objs,img,b))
