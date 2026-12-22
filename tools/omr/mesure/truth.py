# Vérité : MIDI de l'édition numérique → suite (hauteur du dessus, durée en noires, étude)
import mido,glob,json
out=[]
for f in sorted(glob.glob('truth/sitt/w/all-*.mid*')):
    k=int(f.split('all-')[1][:2]); m=mido.MidiFile(f); tpb=m.ticks_per_beat; t=0; on={}; ev=[]
    for msg in mido.merge_tracks(m.tracks):
        t+=msg.time
        if msg.type=='note_on' and msg.velocity>0: on[msg.note]=t
        elif msg.type in('note_off','note_on') and msg.note in on: s=on.pop(msg.note); ev.append((s,msg.note,t-s))
    by={}
    for s,n,d in ev:
        if s not in by or n>by[s][0]: by[s]=(n,d)
    ks=sorted(by); out+=[[by[s][0],round(by[s][1]/tpb,3),k,round(s/tpb,3)] for s in ks]
    print(k,len(ks),end=' ; ')
json.dump(out,open('truth/truth.json','w')); print('\ntotal',len(out))
