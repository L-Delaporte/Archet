# Compare la lecture des 17 pages de Sitt op. 32 (scan) à l'édition numérique, note par note.
import json,sys,numpy as np
root=sys.argv[1]; T=json.load(open(root+'/truth.json')); D=json.load(open(root+'/read.json')); R=[]
for p in sorted(D):
    for si,s in enumerate(D[p]):
        for i,n in enumerate(s['notes']):
            if n.get('isRest'): continue
            tie=n.get('tiedFromPrevious') or n.get('tieFromPrevious')
            if tie and R: R[-1][1]+=n['durationBeats']; continue
            R.append([n['midi'],n['durationBeats'],p,si,n['measure'],i,s['places'][i] if i<len(s['places']) else None])
a=np.array([t[0] for t in T]); ad=np.array([t[1] for t in T]); b=np.array([r[0] for r in R]); bd=np.array([r[1] for r in R]); n,m=len(a),len(b)
print('référence',n,'lues',m)
# alignement global ; insertions en bloc bon marché (variantes imprimées absentes de l'édition)
GAP=1.0; INF=1e9
C=np.arange(m+1)*GAP*.6; back=np.zeros((n+1,m+1),np.uint8); back[0,1:]=2
for i in range(1,n+1):
    sub=np.where(b==a[i-1],0,np.where(abs(b-a[i-1])<=2,1.1,1.7))+np.where(abs(bd-ad[i-1])<.02,0,.3)
    diag=C[:-1]+sub; up=C[1:]+GAP; best=np.minimum(diag,up); bk=np.where(diag<=up,1,3).astype(np.uint8)
    # insertion : balayage
    N=np.empty(m+1); N[0]=C[0]+GAP; g=.6
    x=np.concatenate([[N[0]],best]); idx=np.arange(m+1)*g; run=np.minimum.accumulate(x-idx)+idx; N=run
    back[i,1:]=np.where(run[1:]<best-1e-9,2,bk); back[i,0]=3; C=N
i,j=n,m; pairs=[]; miss=[]; extra=[]
while i or j:
    k=back[i,j]
    if k==1: pairs.append((i-1,j-1)); i-=1; j-=1
    elif k==2: extra.append(j-1); j-=1
    else: miss.append(i-1); i-=1
pairs.reverse(); miss.reverse(); extra.reverse()
wp=[(i,j) for i,j in pairs if a[i]!=b[j]]; wd=[(i,j) for i,j in pairs if a[i]==b[j] and abs(ad[i]-bd[j])>.02]
print(f'hauteur juste {len(pairs)-len(wp)}/{n} = {100*(len(pairs)-len(wp))/n:.2f} %  ; hauteur et durée {100*(len(pairs)-len(wp)-len(wd))/n:.2f} % ; fausses {len(wp)} oubliées {len(miss)} en trop {len(extra)} durées fausses {len(wd)}')
N='C C# D D# E F F# G G# A A# B'.split(); nm=lambda x:N[x%12]+str(x//12-1)
from collections import Counter
print('oubliées par étude',Counter(T[i][2] for i in miss)); print('en trop par page',Counter(R[j][2] for j in extra)); print('fausses par étude',Counter(T[i][2] for i,_ in wp)); print('écarts',Counter(int(b[j]-a[i]) for i,j in wp).most_common(12)); print('durées',Counter(T[i][2] for i,_ in wd))
if len(sys.argv)>2:
    for i,j in wp[:int(sys.argv[2])]: print('étude',T[i][2],'temps',T[i][3],nm(a[i]),'lu',nm(b[j]),R[j][2:6])
    for i,j in wd[:int(sys.argv[2])]: print('durée étude',T[i][2],'temps',T[i][3],nm(a[i]),ad[i],'lu',bd[j],R[j][2:6])
json.dump(dict(wp=[(int(i),int(j)) for i,j in wp],wd=[(int(i),int(j)) for i,j in wd],miss=[int(x) for x in miss],extra=[int(x) for x in extra],R=R),open(root+'/cmp.json','w'))
