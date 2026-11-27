import json,sys,numpy as np,struct
pre,f,lo,hi=sys.argv[1],sys.argv[2],int(sys.argv[3],16),int(sys.argv[4],16)
js=np.fromfile(f,dtype='u1'); j=json.load(open(pre+'.json')); b=np.fromfile(pre+'.bin',dtype='u1')
emu=np.zeros(len(js),dtype='u1')
for i,p in enumerate(j['pages']):
    if p<len(js): emu[p:p+4096]=b[i*4096:(i+1)*4096][:min(4096,len(js)-p)]
d=np.nonzero(emu[lo:hi]!=js[lo:hi])[0]+lo
for w in sorted({x&~3 for x in d}):
    e,s=emu[w:w+4].tobytes(),js[w:w+4].tobytes()
    print(hex(w),e.hex(),s.hex(),struct.unpack('<f',e)[0],struct.unpack('<f',s)[0])
