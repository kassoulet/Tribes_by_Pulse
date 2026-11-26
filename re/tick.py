import sys,time,struct
import emucore as E
from unicorn import *
from unicorn.x86_const import *
IPS=float(__import__('os').environ.get('IPS','50e6'))
TK=[0]
pit=[0x10000]; cmdlast=[0]; lo=[None]
def pout(p,v):
    if p==0x43: cmdlast[0]=v; lo[0]=None
    elif p==0x40 and cmdlast[0]&0x30==0x30:
        if lo[0] is None: lo[0]=v
        else: pit[0]=((v<<8)|lo[0]) or 0x10000; lo[0]=None
E.extra_out.append(pout)
def inject(h):
    esp=(E.ireg('ESP')-12)&0xffffffff
    E.mu.mem_write(esp,struct.pack('<III',E.ireg('EIP'),E.ireg('CS'),E.ireg('EFLAGS')))
    E.w('ESP',esp); E.w('EIP',h); E.mu.reg_write(UC_X86_REG_EFLAGS,E.ireg('EFLAGS')&~0x200)
def go(total_s,log=1.0,cb=None):
    t=0; vt=0.0; n=0; eip=E.ENTRY; first=True; t0=time.time(); lastlog=0; ticks=0
    while vt<total_s:
        hz=1193182/pit[0]; step=int(IPS/hz)
        if first: E.run(eip,n=step); first=False
        else:
            try: E.mu.emu_start(E.ireg('EIP'),0,count=step)
            except UcError as e: print('ERR',e,hex(E.ireg('EIP'))); break
        vt+=1/hz; ticks+=1; TK[0]=ticks
        h=E.vectors.get(('pm',8))
        if h and E.ireg('EFLAGS')&0x200: inject(h)
        if cb: cb(vt,ticks)
        if vt-lastlog>=log: lastlog=vt; v=bytes(E.mu.mem_read(0xa0000,64000)); print('vt %.1f ticks %d wall %ds eip %x pit %d vram nz %d 4b844=%x'%(vt,ticks,time.time()-t0,E.ireg('EIP'),pit[0],sum(1 for b in v if b),0),flush=True)
if __name__=='__main__': go(float(sys.argv[1]))
