# cmp.py OURPREFIX GOLD.frames.bin K OUT.png : side-by-side our frame (DUMP=prefix) / golden
import sys,numpy as np
from PIL import Image
def rgb(a): return np.stack([((a>>11)&31)<<3,((a>>5)&63)<<2,(a&31)<<3],-1).astype('u1')
k=int(sys.argv[3]); o=np.fromfile(sys.argv[1]+'%d.bin'%k,dtype='<u2').reshape(200,320)
g=np.fromfile(sys.argv[2],dtype='<u2')[k*64000:(k+1)*64000].reshape(200,320)
d=(o!=g); print('diff px',d.sum()); Image.fromarray(np.concatenate([rgb(o),rgb(g),np.stack([d*255]*3,-1).astype('u1')],1)).save(sys.argv[4])
