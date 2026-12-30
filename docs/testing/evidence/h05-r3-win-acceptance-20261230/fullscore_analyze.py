import json
GL={"wind":["Wind","Wind noise (microphone)","Rustling leaves"],"rain":["Rain","Raindrop","Rain on surface"],"water":["Water","Stream","Waterfall","Ocean","Waves, surf","Gurgling","Trickle, dribble","Liquid"],"speech":["Speech","Conversation","Narration, monologue","Male speech, man speaking","Female speech, woman speaking","Child speech, kid speaking"],"music":["Music","Background music","Song","Soundtrack music","Musical instrument","Piano","Guitar","Pop music","Rock music","Classical music"],"other":["Typing","Footsteps","Walk, footsteps","Door","Knock","Engine","Mechanical fan","Clapping","Applause"]}
L2G={"wind":"wind","rain":"rain","stream":"water","water":"water","speech":"speech","music":"music","other":"other"}
full=json.load(open('fullscore-results.json',encoding='utf-8'))
w=json.load(open('my-runB-results/worker-1-threads.json',encoding='utf-8'))
q={r['id']:r['quality'] for r in w['rows']}
full=[r for r in full if r['id'] in q]
for r in full:
    r['quality']=q[r['id']]
    r['scores_full']={g:max(r['scores'].get(l,0.0) for l in ls) for g,ls in GL.items()}
def groups(r): return {L2G[l] for l in r['expectedLabels'] if l in L2G}
def cal(rows,g):
    s=[r for r in rows if r['split']=='calibration' and r['quality']['ok']]
    pos=[r for r in s if g in groups(r)]
    cand=sorted({r['scores_full'][g] for r in s})+[1.000001]; best=None
    for t in cand:
        tp=sum(1 for r in s if r['scores_full'][g]>=t and g in groups(r)); fp=sum(1 for r in s if r['scores_full'][g]>=t and g not in groups(r))
        p=tp/(tp+fp) if tp+fp else 0; rc=tp/len(pos) if pos else 0
        if p>=0.9 and tp>0 and (best is None or rc>best[1] or (rc==best[1] and t<best[0])): best=(t,rc,p,tp,fp)
    return best, (min(r['scores_full'][g] for r in pos) if pos else None, max(r['scores_full'][g] for r in pos) if pos else None), max(r['scores_full'][g] for r in s if g not in groups(r))
thr={}
print('FULL-SCORE calibration (precision floor 0.9):')
for g in GL:
    b,prange,negmax=cal(full,g); thr[g]=b[0] if b else None
    print(f"  {g}: threshold={b[0] if b else None} calRecall={b[1] if b else None} tp/fp={b[3] if b else None}/{b[4] if b else None}; positive range={None if prange[0] is None else round(prange[0],4)}..{None if prange[1] is None else round(prange[1],4)}; max negative={round(negmax,4)}")
print('FULL-SCORE test metrics:')
test=[r for r in full if r['split']=='test']
for g in GL:
    t=thr[g]; tp=fp=fn=tn=0
    for r in test:
        e=g in groups(r); p=r['quality']['ok'] and t is not None and r['scores_full'][g]>=t
        if p and e: tp+=1
        elif p and not e: fp+=1
        elif not p and e: fn+=1
        else: tn+=1
    conf=[r for r in test if r['quality']['ok']]; P=sum(1 for r in conf if g in groups(r))
    srt=sorted(conf,key=lambda r:-r['scores_full'][g]); tp2=0; ap=0; prev=0; i=0
    while i<len(srt):
        sc=srt[i]['scores_full'][g]
        while i<len(srt) and srt[i]['scores_full'][g]==sc:
            if g in groups(srt[i]): tp2+=1
            i+=1
        rec=tp2/P; prec=tp2/i; ap+=(rec-prev)*prec; prev=rec
    print(f"  {g}: thr={t} TP={tp} FP={fp} FN={fn} TN={tn} P={round(tp/(tp+fp),4) if tp+fp else 0} R={round(tp/(tp+fn),4) if tp+fn else 0} AP(full)={round(ap,4)}")
weak=[r for r in test if r['scenario']=='weak-background-music']
print('weak music full Music score by dB:',{db:[round(r['scores_full']['music'],4) for r in weak if r['musicToBackgroundDb']==db] for db in (-12,-18,-24,-30,-36)})
tr={r['id']:r['scores'] for r in w['rows']}
changed=0; above5=0; music_changed=0
for r in full:
    for g in GL:
        t=tr[r['id']][g]; f=r['scores_full'][g]
        if abs(t-f)>1e-9: changed+=1
        if t==0 and f>0.05: above5+=1
print('group-scores changed by truncation:',changed,'of',len(full)*6,'; (row,group) pairs where truncated 0 but full >0.05:',above5)
det=[r['id'] for r in test if r['quality']['ok'] and any(thr[g] is not None and r['scores_full'][g]>=thr[g] for g in GL)]
print('test rows with any detection (full):',len(det),'of',len(test))
print('mean compute ms (527, t1):',round(sum(r['computeMs'] for r in full)/len(full),1),'max',max(r['computeMs'] for r in full))
# pure-music labels on weak
print('weak-12dB full top-5:',sorted(full[[i for i,r in enumerate(full) if r['id']=='weak-music-rain--12db-01'][0]]['scores'].items(),key=lambda x:-x[1])[:5])
