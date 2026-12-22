import sys,glob; sys.path.insert(0,'train')
import torch,cv2,numpy as np
from model import Net,split1
from data import *
ck,out=sys.argv[1],sys.argv[2]; names=sys.argv[3:]
net=Net(); d=torch.load(ck,map_location='cpu'); net.load_state_dict(d['net']); net.eval(); print('it',d['it']); R=[]
for n in names:
    im=cv2.imread(f'crops/{n}.pgm',0); x=torch.from_numpy(1-im.astype(np.float32)/255)[None,None]
    with torch.no_grad(): two,one=net(x)
    o=split1(one[0][None]); o={k:v[0] for k,v in o.items()}; hp=two[0,:5].softmax(0); s,t=hp[1:].max(0); ac=two[0,5:].argmax(0)
    es,et=o['ev'].softmax(0)[1:].max(0); V=cv2.cvtColor(im,8); T=es.shape[0]
    pad=np.full((56,im.shape[1],3),255,np.uint8); V=np.vstack([V,pad])
    for r in range(36):
        for c in range(T):
            if s[r,c]>.4 and s[r,c]>=s[r,max(0,c-1):c+2].max():
                cv2.circle(V,(c*8+4,r*8+4),3,[(0,0,255),(0,170,0),(255,0,0),(200,0,200)][t[r,c]],-1)
                if ac[r,c]: cv2.putText(V,' #bnx='[ac[r,c]],(c*8-4,r*8-8),0,.5,(200,100,0),2)
    k=0
    for c in range(T):
        if es[c]>.4 and es[c]>=es[max(0,c-1):c+2].max():
            e=EV[et[c]+1]; g=lambda k:int(o[k][:,c].argmax())
            f=(o['fl'][:,c]>0).tolist()
            tx={'note':lambda:f"{g('log')}{'.'*g('dots')}{'T' if g('tup') else ''}",'rest':lambda:f"R{g('log')}{'.'*g('dots')}",'mrest':lambda:f"M{g('mr')}",'bar':lambda:BARS[g('bar')],'clef':lambda:CLEFS[g('clef')][-1],'key':lambda:f"K{g('key')-7}",'time':lambda:TIMES[g('time')]}[e]()
            y=288+14+14*(k%2); k+=1; cv2.putText(V,tx,(c*8-6,y),0,.45,(0,0,255),1)
            if e=='note':
                z=''.join(q for q,b in zip(['s','>','-','(',')','~','tr','^'],f) if b)+(str(g('finger')-1) if g('finger') else '')+['','d','u'][g('bow')]
                cv2.putText(V,z,(c*8-6,288+48),0,.4,(200,0,0),1)
    R.append(V)
W=max(r.shape[1] for r in R); cv2.imwrite(out,np.vstack([cv2.copyMakeBorder(r,0,6,0,W-r.shape[1],cv2.BORDER_CONSTANT,value=(120,120,120)) for r in R]))
