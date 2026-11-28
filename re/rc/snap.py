# snap.py K OUT [NF]: snapshot at the first dispatcher entry 0x111368 after the K-th flip (clean 2-frame stack: main loop 0x113119). Old doc: snap.py K OUT : run emulator to K-th flip (memcpy 0x180880 with edi==0x30000000, 320x200), dump regs + non-zero 4K pages + the next flips' tick/crc/frame (golden for the JS diff)
import sys,os,struct,json,zlib
sys.path.insert(0,os.path.join(os.path.dirname(os.path.abspath(__file__)),'..'))
import tick as T, emucore as E
from unicorn import *
from unicorn.x86_const import *
K=int(sys.argv[1]); out=sys.argv[2]; n=[0]; NF=int(sys.argv[3]) if len(sys.argv)>3 else 12; ev=[]; fr=bytearray(); sent=[0]
def dslimit():
    b=bytes(E.mu.mem_read(E.GDT+0x10,8)); l=b[0]|(b[1]<<8)|((b[6]&15)<<16); return (l+1)*4096-1 if b[6]&0x80 else l
def cb(vt,tk):
    if vt>1.5 and not sent[0]: sent[0]=1; E.keyq.extend([0x5000]*10+[0x1c0d])
def snap():
    regs={r:E.ireg(r) for r in 'EAX ECX EDX EBX ESP EBP ESI EDI EIP EFLAGS'.split()}
    regs['tick']=T.TK[0]; pages=[]; blob=bytearray()
    for base,end in ((0x100000,0x14000000),(0x14000000,max(0x14000000,E.arena_ptr[0]))):
        for p in range(base,end,4096):
            b=bytes(E.mu.mem_read(p,4096))
            if any(b): pages.append(p); blob+=b
    st=[E.u32(regs['ESP']+4*i) for i in range(64)]
    fpu={'top':(E.mu.reg_read(UC_X86_REG_FPSW)>>11)&7,'cw':E.mu.reg_read(UC_X86_REG_FPCW),'fp':[list(E.mu.reg_read(UC_X86_REG_FP0+i)) for i in range(8)]}
    json.dump({'fpu':fpu,'regs':regs,'pages':pages,'stack':st,'vec8':E.vectors.get(('pm',8)),'arena':E.arena_ptr[0],'nextfd':E.nextfd[0],'files':{str(k):[E.FN.get(k),v[1]] for k,v in E.files.items()},'dosptr':E.dosptr[0],'limit':dslimit(),'pit':T.pit[0]},open(out+'.json','w'))
    open(out+'.bin','wb').write(blob); print('SNAP max page',hex(max(pages)),'arena',hex(E.arena_ptr[0]),K,{k:hex(v) for k,v in regs.items()},len(pages),[hex(x) for x in st if 0x110000<=x<0x187000],flush=True)
    ev.append(T.TK[0])

def hk(uc,a,s,u):
    if a==0x111368:
        if n[0]>=K and not ev: snap()
        return
    if E.ireg('EDI')!=0x30000000 or E.ireg('ECX')!=128000: return
    n[0]+=1
    if ev:
        ev.append(T.TK[0]); fr.extend(bytes(E.mu.mem_read(E.ireg('ESI'),128000)))
        if len(ev)>NF+1:
            json.dump(ev,open(out+'.ev.json','w')); open(out+'.frames.bin','wb').write(fr); print('DONE',ev,flush=True); os._exit(0)
E.mu.hook_add(UC_HOOK_CODE,hk,begin=0x111368,end=0x111368)
E.mu.hook_add(UC_HOOK_CODE,hk,begin=0x180880,end=0x180880)
T.go(300,log=20,cb=cb)
