# fsintrace.py K OUT NHITS : log ST0/ST1 (exact 80-bit mantissa, exponent) at the slerp (0x12f180) acos/fsin sites and inside acos 0x140c12 for the frame after the dispatcher entry following flip K (used to prove JS Math.sin/atan2 differ from the glibc doubles QEMU uses)
import sys,os,json
sys.path.insert(0,os.path.join(os.path.dirname(os.path.abspath(__file__)),'..'))
import tick as T, emucore as E
from unicorn import *
from unicorn.x86_const import *
K=int(sys.argv[1]); out=sys.argv[2]; NH=int(sys.argv[3]); n=[0]; st=[0]; log=[]; sent=[0]; cnt=[0]
PCS=[0x12f249,0x12f24e,0x140c14,0x140c16,0x140c18,0x140c1a,0x140c1c,0x140c21,0x15a660,0x15a662,0x140c32,0x140c34]
def cb(vt,tk):
    if vt>1.5 and not sent[0]: sent[0]=1; E.keyq.extend([0x5000]*10+[0x1c0d])
def hk(uc,a,s,u):
    if a==0x111368:
        if st[0]==0 and n[0]>=K: st[0]=1
        return
    if a==0x180880:
        if E.ireg('EDI')==0x30000000 and E.ireg('ECX')==128000:
            n[0]+=1
            if st[0]==1: json.dump(log,open(out,'w')); print('done',len(log),flush=True); os._exit(0)
        return
    if st[0]==1 and len(log)<NH:
        top=(E.mu.reg_read(UC_X86_REG_FPSW)>>11)&7
        m,e=E.mu.reg_read(UC_X86_REG_FP0+top)
        m1,e1=E.mu.reg_read(UC_X86_REG_FP0+((top+1)&7)); log.append([a,m,e,top,m1,e1])
E.mu.hook_add(UC_HOOK_CODE,hk,begin=0x111368,end=0x111368)
E.mu.hook_add(UC_HOOK_CODE,hk,begin=0x180880,end=0x180880)
for p in PCS: E.mu.hook_add(UC_HOOK_CODE,hk,begin=p,end=p)
T.go(300,log=20,cb=cb)
