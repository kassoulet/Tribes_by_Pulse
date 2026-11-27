# montage of golden thumbs: python3 montage.py golden/g3 assets/golden_montage.png [cols rows]  (labels order:row)
import sys,json,numpy as np
from PIL import Image,ImageDraw
d=sys.argv[1]; c,r=(int(sys.argv[3]),int(sys.argv[4])) if len(sys.argv)>4 else (6,8)
f=json.load(open(d+'/flips.json')); t=np.load(d+'/thumbs.npy'); n=min(len(f),len(t))
im=Image.new('RGB',(c*160,r*120)); dr=ImageDraw.Draw(im)
for k,i in enumerate(np.linspace(0,n-1,c*r).astype(int)):
    b=t[i].reshape(120,160); a=np.dstack([((b>>11)&31)*255//31,((b>>5)&63)*255//63,(b&31)*255//31]).astype('uint8')
    x,y=(k%c)*160,(k//c)*120; im.paste(Image.fromarray(a),(x,y)); dr.text((x+3,y+3),'%d:%d t%.0f'%(f[i][4],f[i][5],f[i][0]),fill=(255,255,0))
im.save(sys.argv[2]); print(n,'flips')
