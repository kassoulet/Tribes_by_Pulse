# dlog.py K [NFLIPS]: log every INT 21h/31h/10h/16h after flip K (emulator), used to compare DOS traffic with js/dos.mjs (DOSLOG=1)
import sys,os
sys.path.insert(0,os.path.join(os.path.dirname(os.path.abspath(__file__)),'..'))
import tick as T, emucore as E
from unicorn import *
K=int(sys.argv[1]); n=[0]; on=[0]; sent=[0]
def cb(vt,tk):
    if vt>1.5 and not sent[0]: sent[0]=1; E.keyq.extend([0x5000]*10+[0x1c0d])
def hi(no=0x21):
    r=lambda x:E.ireg(x)
    if on[0]:
        ah=(r('EAX')>>8)&255
        if no==0x21 and ah not in (0x40,):
            print('INT21 %x eax=%x ebx=%x ecx=%x edx=%x'%(ah,r('EAX'),r('EBX'),r('ECX'),r('EDX')),flush=True)
        elif no==0x31: print('INT31',hex(r('EAX')&0xffff),flush=True)
        elif no!=0x21: print('INT',hex(no),hex(r('EAX')&0xffff),flush=True)
    return False
for no in (0x21,0x31,0x10,0x16): E.hooks_int[no]=(lambda no: lambda: hi(no))(no)
def hk2(uc,a,s,u):
    if on[0]:
        b=E.u32(E.ireg('ESP')+0x400); open(os.environ.get('TR',os.path.expanduser('~/tmp/claude/tr'))+'/pic_emu.bin','wb').write(bytes(E.mu.mem_read(b,0x8000))); print('dumped',hex(b),flush=True); os._exit(0)
if os.environ.get('PICDUMP'): E.mu.hook_add(UC_HOOK_CODE,hk2,begin=0x110b39,end=0x110b39)   # dump the TRIBES.PIC buffer (session 9) and stop
def hk3(uc,a,s,u):
    if on[0]: print('DISP',hex(E.ireg('EDX')&255),hex(E.ireg('EAX')),bytes(E.mu.mem_read(E.ireg('EAX'),32)).hex(' '),flush=True)
E.mu.hook_add(UC_HOOK_CODE,hk3,begin=0x114f7d,end=0x114f7d)
def hk4(uc,a,s,u):
    if on[0]: print('DEC in',hex(E.ireg('EAX')),hex(E.ireg('EDX')),hex(E.ireg('EBX')),bytes(E.mu.mem_read(E.ireg('EAX'),24)).hex(' '),flush=True)
def hk5(uc,a,s,u):
    if on[0]: print('DEC out',hex(E.ireg('EDI')),bytes(E.mu.mem_read(E.ireg('EDI')+4044,16)).hex(' '),flush=True)
E.mu.hook_add(UC_HOOK_CODE,hk4,begin=0x1150b7,end=0x1150b7)
E.mu.hook_add(UC_HOOK_CODE,hk5,begin=0x1150bc,end=0x1150bc)
def hk(uc,a,s,u):
    if a==0x111368:
        if n[0]>=K: on[0]=1
        return
    if E.ireg('EDI')==0x30000000 and E.ireg('ECX')==128000:
        n[0]+=1; 
        if on[0]: print('flip',n[0],flush=True)
        if n[0]>=K+int(sys.argv[2] if len(sys.argv)>2 else 3): os._exit(0)
E.mu.hook_add(UC_HOOK_CODE,hk,begin=0x111368,end=0x111368)
E.mu.hook_add(UC_HOOK_CODE,hk,begin=0x180880,end=0x180880)
T.go(300,log=20,cb=cb)
