import test from 'node:test'
import assert from 'node:assert/strict'
import {existsSync,mkdtempSync,readFileSync,rmSync,writeFileSync,lstatSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {agreementScope,createLifeAgreementKernel,AGREEMENT_FILE} from '../overlay/dsh-dafeiyu-life/lib/life-agreement-kernel.mjs'
import {createOwnerAgreementApplication} from '../overlay/dsh-dafeiyu-life/lib/life-agreement-application.mjs'

const binding={accountTag:'a'.repeat(16),characterId:'xiao-test',ownerUid:'123456',ownerQQ:'789012',generation:1,policyRevision:1}
const initial='碰到合适的空站台、只有风声无配乐素材帮我留一个，不用特意搜索，今晚别推视频了，现在做清单'
const accept={action:'accept',expectedRevision:0,subject:'空站台',sound:'风声',music:'exclude',quietChange:'pause-tonight',evidence:'碰到合适的空站台、只有风声无配乐素材帮我留一个，不用特意搜索，今晚别推视频了'}
const revise={action:'revise',expectedRevision:1,sound:'雨声',evidence:'改成雨声'}
const revoke={action:'revoke',expectedRevision:2,evidence:'不要再留了'}
const localTime=()=>new Date(2026,11,29,21,0,0).getTime()
function fixture(t){
  const dir=mkdtempSync(join(tmpdir(),'xiaoman-agreement-')),file=join(dir,AGREEMENT_FILE)
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  let clock=localTime(), b={...binding}, lockDepth=0
  // Test storage is isolated. Production supplies existing Life plan lock and
  // local path validator; no running host/plugin or external action is loaded.
  const validateDataPath=p=>{assert.equal(p,dir);assert.ok(lstatSync(p).isDirectory());return p}
  const make=()=>createLifeAgreementKernel({dataDir:dir,now:()=>clock,validateDataPath,withLock:fn=>{
    assert.equal(lockDepth++,0)
    try{return fn()}finally{lockDepth--}
  }})
  const scope=agreementScope(binding),context={scope,isCurrent:()=>true}
  let k=make()
  const apply=()=>createOwnerAgreementApplication({kernel:k,getBinding:()=>b,now:()=>clock})
  const turn=(id,request,changes={})=>Object.assign(()=>true,{mode:'life',messageId:id,request,...changes})
  return {dir,file,turn,context,make,get k(){return k},restart(){k=make()},apply:(...args)=>apply()(...args),clock:n=>clock=n,bind:v=>b=v}
}

test('S01 conditional, no scheduling, restart, quiet until host midnight and S04 precise correction',t=>{
  const f=fixture(t)
  assert.deepEqual(f.apply({action:'status'},f.turn('q1',initial)),{ok:true,agreement:null})
  assert.equal(existsSync(f.file),false)
  const first=f.apply(accept,f.turn('q1',initial))
  assert.equal(first.ok,true);assert.equal(first.revision,1)
  assert.equal(existsSync(join(f.dir,'owner-todos.json')),false)
  assert.equal(readFileSync(f.file,'utf8').includes(initial),false)
  f.restart()
  const state=f.apply({action:'status'},f.turn('q2','现在的约定是啥')).agreement
  assert.deepEqual(state,{id:first.id,revision:1,status:'active',subject:'空站台',sound:'风声',excludeMusic:true,
    trigger:'passive-encounter',quietUntil:new Date(2026,11,30,0,0,0).getTime()})
  const observation={id:first.id,revision:1,observationId:'sim-obs-wind',source:'passive-encounter',verified:true,matched:true}
  assert.deepEqual(f.k.checkOpportunity(f.context,observation),{ok:true,agreementId:first.id,revision:1,observationId:'sim-obs-wind',mayRetain:true,quiet:true})
  f.clock(new Date(2026,11,30,9).getTime())
  assert.equal(f.k.checkOpportunity(f.context,observation).quiet,false)
  const second=f.apply(revise,f.turn('m1','改成雨声'))
  assert.equal(second.id,first.id);assert.equal(second.revision,2)
  assert.deepEqual(f.k.current(f.context).agreement,{...state,revision:2,sound:'雨声'})
  assert.equal(f.k.checkOpportunity(f.context,observation).reason,'agreement-not-current')
  assert.equal(f.k.checkOpportunity(f.context,{...observation,revision:2,matched:false}).reason,'opportunity-not-verified')
})

test('duplicate original event and stale candidate cannot resurrect revoked agreement',t=>{
  const f=fixture(t),one=f.turn('original',initial)
  const first=f.apply(accept,one),repeat=f.apply(accept,one)
  assert.equal(repeat.duplicate,true);assert.equal(repeat.revision,1)
  assert.equal(f.apply({...accept,sound:'音乐'},one).ok,false)
  assert.equal(f.apply(revise,f.turn('changed','改成雨声')).revision,2)
  assert.equal(f.apply(revoke,f.turn('removed','不要再留了')).revision,3)
  f.restart()
  assert.deepEqual(f.k.current(f.context).agreement,{id:first.id,revision:3,status:'revoked',quietUntil:new Date(2026,11,30,0,0,0).getTime(),endedBy:'owner-revoked'})
  const retry=f.apply(accept,one)
  assert.equal(retry.status,'revoked');assert.equal(retry.currentRevision,3)
  assert.equal(f.apply({...revise,expectedRevision:3},f.turn('later','改成雨声')).reason,'agreement-state-conflict')
  assert.equal(f.apply({...accept,expectedRevision:0},f.turn('new','碰到合适的空站台、只有风声无配乐素材帮我留一个，不用特意搜索，今晚别推视频了')).reason,'agreement-version-conflict')
  assert.equal(f.k.checkOpportunity(f.context,{id:first.id,revision:2,observationId:'old',source:'passive-encounter',verified:true,matched:true}).reason,'agreement-not-current')
  assert.equal(readFileSync(f.file,'utf8').includes('雨声'),false)
})

test('revoking material does not remove a separate tonight-no-video constraint',t=>{
  const f=fixture(t)
  const first=f.apply(accept,f.turn('original',initial))
  assert.equal(first.ok,true)
  assert.equal(f.apply({...revoke,expectedRevision:1},f.turn('removed','不要再留了')).revision,2)
  const quiet=f.k.current(f.context).agreement.quietUntil
  assert.equal(quiet,new Date(2026,11,30,0,0,0).getTime())
  const {quietChange,...again}=accept
  const fresh=f.apply({...again,expectedRevision:2},f.turn('fresh',initial))
  assert.equal(fresh.ok,true)
  assert.equal(f.k.current(f.context).agreement.quietUntil,quiet)
})

test('S05: missing, revoked, aborted and changed owner turn cannot read or write; model scope is rejected',t=>{
  const f=fixture(t)
  const early=f.turn('original',initial),invalid=Object.assign(()=>false,early)
  assert.equal(f.apply(accept,invalid).ok,false)
  assert.equal(f.apply(accept,f.turn('other',initial,{mode:'work'})).ok,false)
  assert.equal(f.apply(accept,f.turn('',initial)).ok,false)
  assert.equal(f.apply(accept,early,{signal:{aborted:true}}).ok,false)
  assert.equal(f.apply({...accept,scope:f.context.scope},early).ok,false)
  assert.equal(f.apply(accept,f.turn('unrelated','今天吃什么')).ok,false)
  assert.equal(existsSync(f.file),false)
  assert.equal(f.apply(accept,early).ok,true)
  f.bind({...binding,ownerQQ:'789013'})
  assert.equal(f.apply({action:'status'},f.turn('new','看一下')).agreement,null)
  f.bind({...binding,accountTag:''})
  assert.equal(f.apply({action:'status'},f.turn('new','看一下')).ok,false)
  let live=true
  const racing={...f.context,isCurrent:()=>{const old=live;live=false;return old}}
  assert.equal(f.k.current(racing).ok,false)
})

test('main Session and QQ owner message IDs occupy separate idempotency namespaces',t=>{
  const f=fixture(t)
  const samePlatformId='42'
  const main=f.turn(samePlatformId,initial,{channel:'main'})
  const first=f.apply(accept,main)
  assert.equal(first.ok,true)
  const qq=f.turn(samePlatformId,'改成雨声',{channel:'qq'})
  const changed=f.apply(revise,qq)
  assert.equal(changed.ok,true)
  assert.equal(changed.revision,2)
  assert.equal(f.k.current(f.context).agreement.sound,'雨声')
})

test('S02/S03: proof only for matched real passive evidence; title/active search/unknown are not actionable',t=>{
  const f=fixture(t),r=f.apply(accept,f.turn('original',initial))
  const good={id:r.id,revision:1,observationId:'sim-obs-wind',source:'passive-encounter',verified:true,matched:true}
  for(const change of [{verified:false},{matched:false},{source:'search'},{source:'title-only'},{observationId:''},{revision:2}]){
    assert.equal(f.k.checkOpportunity(f.context,{...good,...change}).ok,false)
  }
  assert.equal(f.k.checkOpportunity(f.context,good).mayRetain,true)
  // This receipt has no send/permission/dispatch capability.
  assert.equal('maySend' in f.k.checkOpportunity(f.context,good),false)
})

test('corrupt or invalid version fails closed; no auto reset or overwrite',t=>{
  const f=fixture(t)
  for(const raw of ['{broken','{"version":2,"scopes":{}}','{"version":1,"scopes":{"bad":{}}}']){
    writeFileSync(f.file,raw)
    assert.equal(f.k.current(f.context).reason,'agreement-storage-unavailable')
    assert.equal(f.apply(accept,f.turn('original',initial)).reason,'agreement-storage-unavailable')
    assert.equal(readFileSync(f.file,'utf8'),raw)
  }
})

test('stale scope detected immediately before atomic commit; no record created',t=>{
  const f=fixture(t)
  let checks=0
  const context={...f.context,request:initial,eventId:'one',isCurrent:()=>++checks<3}
  const {quietChange,music,...args}=accept,proposal={...args,excludeMusic:true}
  assert.equal(f.k.change(context,proposal).ok,false)
  assert.equal(existsSync(f.file),false)
})

test('R3-03: a full bounded event history still permits a terminal owner revoke',t=>{
  const f=fixture(t)
  const first=f.apply(accept,f.turn('initial',initial))
  assert.equal(first.ok,true)
  for(let revision=1;revision<256;revision++){
    const result=f.apply({action:'revise',expectedRevision:revision,sound:'雨声',evidence:'改成雨声'},f.turn('rev-'+revision,'改成雨声'))
    assert.equal(result.ok,true)
    assert.equal(result.revision,revision+1)
  }
  let stored=JSON.parse(readFileSync(f.file,'utf8')).scopes[f.context.scope]
  assert.equal(stored.events.length,256)
  assert.equal(stored.eventBaseRevision,0)
  const revoked=f.apply({action:'revoke',expectedRevision:256,evidence:'不要再留了'},f.turn('revoke','不要再留了'))
  assert.equal(revoked.ok,true)
  assert.equal(revoked.revision,257)
  stored=JSON.parse(readFileSync(f.file,'utf8')).scopes[f.context.scope]
  assert.equal(stored.events.length,256)
  assert.equal(stored.eventBaseRevision,1)
  assert.equal(stored.events[0].revision,2)
  assert.equal(stored.events.at(-1).revision,257)
  f.restart()
  assert.equal(f.k.current(f.context).agreement.status,'revoked')
  assert.equal(f.apply({action:'revoke',expectedRevision:256,evidence:'不要再留了'},f.turn('revoke','不要再留了')).duplicate,true)
  assert.equal(f.apply(accept,f.turn('initial',initial)).reason,'agreement-version-conflict')
})
