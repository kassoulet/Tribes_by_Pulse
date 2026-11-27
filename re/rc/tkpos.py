# tkpos.py K NF OUT : place the emulator's timer ticks exactly. Pass 1 (no OUT.eips.json) records the EIP at which each tick is injected after the snapshot point (first dispatcher entry after flip K); pass 2 counts executions of those EIPs since the snapshot, giving [eip, nth] per tick -> OUT.tk.json (JS fires the ISR before the nth execution of eip).
import sys,os,json
sys.path.insert(0,os.path.join(os.path.dirname(os.path.abspath(__file__)),'..'))
import tick as T, emucore as E
from unicorn import *
K=int(sys.argv[1]); NF=int(sys.argv[2]); out=sys.argv[3]
st=[0]; n=[0]; sent=[0]; eips=[]; res=[]; cnt={}
p2=os.path.exists(out+'.eips.json')
want=set(json.load(open(out+'.eips.json'))) if p2 else set()
def cb(vt,tk):
    if vt>1.5 and not sent[0]: sent[0]=1; E.keyq.extend([0x5000]*10+[0x1c0d])
orig=T.inject
def inj(h):
    if st[0]:
        e=E.ireg('EIP')
        if p2: res.append([e,cnt.get(e,0)])
        else: eips.append(e)
    orig(h)
T.inject=inj
def hk(uc,a,s,u):
    if a==0x111368:
        if n[0]>=K and not st[0]: st[0]=1
        return
    if a==0x180880:
        if E.ireg('EDI')==0x30000000 and E.ireg('ECX')==128000:
            n[0]+=1
            if st[0] and n[0]>K+NF:
                if p2: json.dump(res,open(out+'.tk.json','w'))
                else: json.dump(sorted(set(eips)),open(out+'.eips.json','w'))
                print('done',len(eips),len(res),flush=True); os._exit(0)
        return
    if st[0]: cnt[a]=cnt.get(a,0)+1
E.mu.hook_add(UC_HOOK_CODE,hk,begin=0x111368,end=0x111368)
E.mu.hook_add(UC_HOOK_CODE,hk,begin=0x180880,end=0x180880)
for a in want: E.mu.hook_add(UC_HOOK_CODE,hk,begin=a,end=a)
T.go(300,log=20,cb=cb)
