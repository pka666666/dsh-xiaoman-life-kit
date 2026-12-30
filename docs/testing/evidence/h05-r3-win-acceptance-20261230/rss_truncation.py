import json
from pathlib import Path
R=Path('../wt-evidence/docs/testing/evidence/h05-r3-windows-local-20261230')
def dur(r): return r.get('durationSeconds') or r['quality']['durationSeconds']
for run in ['run3','run4']:
  for th in (1,2,4):
    w=json.load(open(R/f'raw-results-{run}/worker-{th}-threads.json',encoding='utf-8'))
    rows=w['rows']
    rss=[r['rssBytes'] for r in rows]
    diffs=[b-a for a,b in zip(rss,rss[1:])]
    inc=sum(1 for d in diffs if d>0); dec=sum(1 for d in diffs if d<0)
    d10=[diffs[i] for i,r in enumerate(rows[:-1]) if abs(dur(r)-10)<0.01]
    d20=[diffs[i] for i,r in enumerate(rows[:-1]) if dur(r)>15]
    dS=[diffs[i] for i,r in enumerate(rows[:-1]) if 12<dur(r)<16]
    d05=[diffs[i] for i,r in enumerate(rows[:-1]) if dur(r)<1]
    rep=w['resources']['repeatedRssSamplesBytes']; rd=[b-a for a,b in zip(rep,rep[1:])]
    print(f"{run} t{th}: rows rss {rss[0]/2**20:.1f}->{rss[-1]/2**20:.1f} MiB (+{(rss[-1]-rss[0])/2**20:.1f}); row-to-row inc {inc} dec {dec}; mean growth/row {sum(diffs)/len(diffs)/2**20:.3f} MiB; after 10s clips {sum(d10)/len(d10)/2**20:.3f} (n={len(d10)}); after 20s {sum(d20)/len(d20)/2**20:.3f} (n={len(d20)}); after SAPI {sum(dS)/len(dS)/2**20:.3f} (n={len(dS)}); after 0.5s {sum(d05)/len(d05)/2**20:.3f} (n={len(d05)}); 20-repeat inc {sum(1 for d in rd if d>0)}/{len(rd)} mean {sum(rd)/len(rd)/2**20:.3f} MiB; first-20-rows growth {(rss[19]-rss[0])/2**20:.1f} vs last-20 {(rss[-1]-rss[-21])/2**20:.1f}")
    if th==1 and run=='run3':
      big=sorted([(round(d/2**20,1),rows[i+1]['id'],dur(rows[i+1])) for i,d in enumerate(diffs)],reverse=True)[:5]
      print('   biggest row jumps (MiB, next row id, its duration):',big)
      print('   monotonic first 60:',all(d>0 for d in diffs[:60]))
  w=json.load(open(R/f'raw-results-{run}/worker-1-threads.json',encoding='utf-8'))
  rows=w['rows']
  def ub(r): return r['events'][-1]['prob']
  def grps(r): return [{'stream':'water'}.get(l,l) for l in r['expectedLabels']]
  for g in ['wind','rain','other','music']:
      pos=[r for r in rows if r['split']=='calibration' and g in grps(r)]
      print(f'  {g}: cal positives {len(pos)}; 5th-event prob min/max: {min(ub(r) for r in pos):.4f}/{max(ub(r) for r in pos):.4f}; top-5 names: {sorted({e["name"] for r in pos for e in r["events"]})}')
  weak=[r for r in rows if r['scenario']=='weak-background-music']
  print('  weak music: 5th-event prob max',round(max(ub(r) for r in weak),4),'(Music prob < this; threshold 0.3538)')
  for scn in ['rain-synthetic','wind-synthetic','other-synthetic','stream-synthetic']:
      v=[r for r in rows if r['scenario']==scn and r['split']=='test']
      print('  ',scn,'5th prob max',round(max(ub(r) for r in v),4),'top1',[(r['events'][0]['name'],round(r['events'][0]['prob'],3)) for r in v][:2])
