import sys,tick as T,emucore as E
def dump():
    m=bytes(E.mu.mem_read(0xb8000,4000))
    for r in range(25): print(''.join(chr(m[(r*80+c)*2]) if 32<=m[(r*80+c)*2]<127 else '.' for c in range(80)).rstrip())
T.go(float(sys.argv[1]),log=100); dump()
