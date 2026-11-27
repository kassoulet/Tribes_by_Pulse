# bbtrace.py K OUT : basic-block start addresses (code obj) executed between the dispatcher entry after flip K and the next flip -> OUT.json {addr: count}
import sys,os,json
sys.path.insert(0,os.path.join(os.path.dirname(os.path.abspath(__file__)),'..'))
import tick as T, emucore as E
from unicorn import *
K=int(sys.argv[1]); out=sys.argv[2]; n=[0]; st=[0]; cnt={}; sent=[0]
def cb(vt,tk):
    if vt>1.5 and not sent[0]: sent[0]=1; E.keyq.extend([0x5000]*10+[0x1c0d])
def hk(uc,a,s,u):
    if st[0]==1: cnt[a]=cnt.get(a,0)+1
def pc(uc,a,s,u):
    if a==0x111368 and st[0]==0 and n[0]>=K: st[0]=1
    elif a==0x180880 and E.ireg('EDI')==0x30000000 and E.ireg('ECX')==128000:
        n[0]+=1
        if st[0]==1: json.dump({hex(k):v for k,v in cnt.items()},open(out,'w')); print('done',flush=True); os._exit(0)
E.mu.hook_add(UC_HOOK_CODE,pc,begin=0x111368,end=0x111368)
E.mu.hook_add(UC_HOOK_CODE,pc,begin=0x180880,end=0x180880)
E.mu.hook_add(UC_HOOK_BLOCK,hk,begin=0x110000,end=0x187000)
T.go(300,log=20,cb=cb)
