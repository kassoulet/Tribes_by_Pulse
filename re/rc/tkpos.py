# tkpos.py K NF OUT : place the emulator's timer ticks exactly. Single fast pass (no per-EIP hooks): every tick injected after the snapshot point (first dispatcher entry after flip K) is recorded as [eip, eax,ecx,edx,ebx,esp,ebp,esi,edi] (eax is ignored when matching: its low word holds fnstsw bits that the JS x87 does not model)
# -> OUT.tk.json. JS (x86rt.tk) fires the ISR before the first execution of `eip` that has exactly these registers, in queue order. (The old 2-pass "nth execution of eip" method needed ~150 hooked EIPs, ~20 min for 40 flips.)
import sys,os,json
sys.path.insert(0,os.path.join(os.path.dirname(os.path.abspath(__file__)),'..'))
import tick as T, emucore as E
K=int(sys.argv[1]); NF=int(sys.argv[2]); out=sys.argv[3]
from unicorn import *
st=[0]; n=[0]; sent=[0]; res=[]
def cb(vt,tk):
    if vt>1.5 and not sent[0]: sent[0]=1; E.keyq.extend([0x5000]*10+[0x1c0d])
orig=T.inject
def inj(h):
    if st[0]: res.append([E.ireg('EIP')]+[E.ireg(r) for r in 'EAX ECX EDX EBX ESP EBP ESI EDI'.split()]+[n[0]-K,T.TK[0]])   # +[flips since the snapshot flip K, tick number] (diagnostics; JS matches on [0..8])
    orig(h)
T.inject=inj
def hk(uc,a,s,u):
    if a==0x111368:
        if n[0]>=K and not st[0]: st[0]=1
        return
    if E.ireg('EDI')==0x30000000 and E.ireg('ECX')==128000:
        n[0]+=1
        if st[0] and n[0]>K+NF: json.dump(res,open(out+'.tk.json','w')); print('done',len(res),flush=True); os._exit(0)
E.mu.hook_add(UC_HOOK_CODE,hk,begin=0x111368,end=0x111368)
E.mu.hook_add(UC_HOOK_CODE,hk,begin=0x180880,end=0x180880)
T.go(300,log=20,cb=cb)
