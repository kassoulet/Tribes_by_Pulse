import json,sys,numpy as np
pre=sys.argv[1]; js=np.fromfile(sys.argv[2],dtype='u1')
j=json.load(open(pre+'.json')); b=np.fromfile(pre+'.bin',dtype='u1')
emu=np.zeros(len(js),dtype='u1')
for i,p in enumerate(j['pages']):
    if p<len(js): emu[p:p+4096]=b[i*4096:(i+1)*4096][:min(4096,len(js)-p)]
d=np.nonzero(emu!=js)[0]
print(len(d),'differing bytes')
# group in ranges (gap 64)
rs=[];s=None
for x in d:
    if s is None: s=l=x
    elif x-l>64: rs.append((s,l)); s=l=x
    else: l=x
if s is not None: rs.append((s,l))
print(len(rs),'ranges')
import collections
big=[(hex(a),hex(b),int(((emu[a:b+1]!=js[a:b+1]).sum()))) for a,b in rs]
for r in big[:int(sys.argv[3]) if len(sys.argv)>3 else 60]: print(r)
