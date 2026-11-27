# snap.py K OUT : run emulator to K-th flip (memcpy 0x180880 with edi==0x30000000, 320x200), dump regs + non-zero 4K pages + the next flips' tick/crc/frame (golden for the JS diff)
import sys,os,struct,json,zlib
sys.path.insert(0,os.path.join(os.path.dirname(os.path.abspath(__file__)),'..'))
import tick as T, emucore as E
from unicorn import *
K=int(sys.argv[1]); out=sys.argv[2]; n=[0]; NF=int(sys.argv[3]) if len(sys.argv)>3 else 12; ev=[]; fr=bytearray(); sent=[0]
def cb(vt,tk):
    if vt>1.5 and not sent[0]: sent[0]=1; E.keyq.extend([0x5000]*10+[0x1c0d])
def hk(uc,a,s,u):
    if E.ireg('EDI')!=0x30000000 or E.ireg('ECX')!=128000: return
    if n[0]>=K and not ev:
        regs={r:E.ireg(r) for r in 'EAX ECX EDX EBX ESP EBP ESI EDI EIP EFLAGS'.split()}
        regs['tick']=T.TK[0]; pages=[]; blob=bytearray()
        for base,end in ((0x100000,0x1d1710+0x100000+0x100000),(0x10000000,E.arena_ptr[0])):
            for p in range(base,end,4096):
                b=bytes(E.mu.mem_read(p,4096))
                if any(b): pages.append(p); blob+=b
        st=[E.u32(regs['ESP']+4*i) for i in range(64)]
        json.dump({'regs':regs,'pages':pages,'stack':st,'vec8':E.vectors.get(('pm',8)),'pit':T.pit[0]},open(out+'.json','w'))
        open(out+'.bin','wb').write(blob); print('SNAP',K,{k:hex(v) for k,v in regs.items()},len(pages),[hex(x) for x in st if 0x110000<=x<0x187000],flush=True)
    if n[0]>=K:
        ev.append(T.TK[0]); fr.extend(bytes(E.mu.mem_read(E.ireg('ESI'),128000)))
        if len(ev)>NF:
            json.dump(ev,open(out+'.ev.json','w')); open(out+'.frames.bin','wb').write(fr); print('DONE',ev,flush=True); os._exit(0)
    n[0]+=1
E.mu.hook_add(UC_HOOK_CODE,hk,begin=0x180880,end=0x180880)
T.go(300,log=20,cb=cb)
