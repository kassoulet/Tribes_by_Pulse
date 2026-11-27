# vtrace.py K OUT PC[,PC..] NHITS : after the dispatcher entry following flip K, log regs + x87 stack (as floats) + dwords at 0x19633c/0x196344 at the first NHITS executions of each PC
import sys,os,json,struct
sys.path.insert(0,os.path.join(os.path.dirname(os.path.abspath(__file__)),'..'))
import tick as T, emucore as E
from unicorn import *
from unicorn.x86_const import *
K=int(sys.argv[1]); out=sys.argv[2]; PCS=[int(x,16) for x in sys.argv[3].split(',')]; NH=int(sys.argv[4]); n=[0]; st=[0]; log=[]; sent=[0]; hits={p:0 for p in PCS}
def cb(vt,tk):
    if vt>1.5 and not sent[0]: sent[0]=1; E.keyq.extend([0x5000]*10+[0x1c0d])
def f80(m,e):
    s=-1 if e&0x8000 else 1; ex=e&0x7fff
    return 0.0 if m==0 else s*m*2.0**(ex-16383-63)
def hk(uc,a,s,u):
    if a==0x111368:
        if st[0]==0 and n[0]>=K: st[0]=1
        return
    if a==0x180880:
        if E.ireg('EDI')==0x30000000 and E.ireg('ECX')==128000:
            n[0]+=1
            if st[0]==1: json.dump(log,open(out,'w')); print('done',flush=True); os._exit(0)
        return
    if st[0]==1 and a in hits and hits[a]<NH:
        hits[a]+=1
        top=(E.mu.reg_read(UC_X86_REG_FPSW)>>11)&7
        fp=[f80(*E.mu.reg_read(UC_X86_REG_FP0+((top+i)&7))) for i in range(2)]
        log.append({'pc':a,'regs':{r:E.ireg(r) for r in 'EAX ECX EDX EBX ESP EBP ESI EDI'.split()},'fp':fp,'top':top,'m':[E.u32(x) for x in (0x1963f4,0x1963fc,0x196440,0x196448,0x196438,0x1963cc,0x1963c4,0x19640c,0x1963e8,0x196454,0x196458,0x19645c,0x196460)],'tick':T.TK[0],'p':[E.u32(x) for x in (0x14527a,0x14530c,0x145368,0x145ebb,0x145ec1)]})
E.mu.hook_add(UC_HOOK_CODE,hk,begin=0x111368,end=0x111368)
E.mu.hook_add(UC_HOOK_CODE,hk,begin=0x180880,end=0x180880)
for p in PCS: E.mu.hook_add(UC_HOOK_CODE,hk,begin=p,end=p)
T.go(300,log=20,cb=cb)
