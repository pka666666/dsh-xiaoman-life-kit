import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,rmSync,readdirSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {agreementScope,createLifeAgreementKernel} from '../overlay/dsh-dafeiyu-life/lib/life-agreement-kernel.mjs'
import {createPassiveAgreementEvidence,createPassiveAgreementRetention} from '../overlay/dsh-dafeiyu-life/lib/life-passive-agreement-evidence.mjs'

const scope=agreementScope({accountTag:'a'.repeat(16),characterId:'test-role',ownerUid:'123456',ownerQQ:'789012'})
const baseTime=new Date(2026,11,29,21).getTime(),midnight=new Date(2026,11,30).getTime()
const observed=(id,sound='风声',musicPresent=false)=>({id,origin:'isolated-simulation',simulationOnly:true,source:'passive-encounter',
  visual:{basis:'simulated-frame',evidenceId:id+'-frame',subjects:['空站台']},
  audio:{basis:'simulated-acoustic',evidenceId:id+'-audio',sounds:[sound],musicPresent}})
function setup(t){
  const dir=mkdtempSync(join(tmpdir(),'xiaoman-t05-isolated-'))
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  let now=baseTime,live=true,reads=0
  const makeKernel=(mode='isolated-simulation')=>createLifeAgreementKernel({dataDir:dir,withLock:fn=>fn(),validateDataPath:()=>dir,now:()=>now,mode})
  const kernel=makeKernel()
  const context={scope,isCurrent:()=>live}
  const accept=kernel.change({...context,eventId:'sim-accept',request:'空站台只有风声无配乐，今晚别推'},
    {action:'accept',expectedRevision:0,subject:'空站台',sound:'风声',excludeMusic:true,quietUntil:midnight,evidence:'空站台只有风声无配乐，今晚别推'})
  assert.equal(accept.ok,true)
  const observations=new Map()
  const readObservation=id=>{reads++;return observations.get(id)}
  const assess=createPassiveAgreementEvidence({kernel,readObservation,mode:'isolated-simulation'})
  const input=id=>({agreementId:accept.id,revision:1,observationId:id})
  const retain=createPassiveAgreementRetention({kernel,readObservation,mode:'isolated-simulation'})
  return {dir,kernel,makeKernel,context,observations,assess,retain,input,readObservation,reads:()=>reads,clock:n=>now=n,invalidate:()=>live=false}
}

test('S03 isolated simulation: title-only, ASR-only and an entire unmatched batch retain nothing',t=>{
  const f=setup(t)
  f.observations.set('title',{id:'title',origin:'isolated-simulation',simulationOnly:true,source:'passive-encounter',title:'空站台风声无配乐'})
  f.observations.set('asr',{...observed('asr'),audio:{basis:'asr',evidenceId:'asr',sounds:['风声'],musicPresent:false}})
  f.observations.set('rain',observed('rain','雨声'))
  f.observations.set('music',observed('music','风声',true))
  f.observations.set('unknown-music',observed('unknown-music','风声',null))
  const outcomes=['title','asr','rain','music','unknown-music','none'].map(id=>f.assess(f.context,f.input(id)))
  assert.equal(outcomes.every(r=>r.ok===false),true)
  assert.equal(outcomes[0].reason,'observation-evidence-incomplete')
  assert.equal(outcomes[1].reason,'observation-evidence-incomplete')
  assert.equal(outcomes[2].reason,'observation-no-match')
  assert.equal(outcomes[4].reason,'observation-no-match')
  assert.equal(f.kernel.current(f.context).agreement.status,'active')
  // Only current agreement exists in temp home; no memory, queue or task.
  assert.deepEqual(readdirSync(f.dir),['owner-agreements.simulation.json'])
})

test('S03/S04 isolated simulation: qualified candidate may be retained, quiet never grants sending, stale condition rejected',t=>{
  const f=setup(t)
  f.observations.set('wind',observed('wind'))
  const candidate=f.assess(f.context,f.input('wind'))
  assert.equal(candidate.ok,true)
  assert.equal(candidate.simulationOnly,true);assert.equal(candidate.quiet,true)
  assert.equal(candidate.mayRetain,true)
  assert.equal('maySend' in candidate,false)
  // Fixture-only retention, not a production outbox or durable candidate ledger.
  const simulatedRetained=[candidate]
  assert.equal(simulatedRetained.length,1)
  f.clock(midnight+60_000)
  const nextDay=f.assess(f.context,f.input('wind'))
  assert.equal(nextDay.quiet,false)
  assert.equal('maySend' in nextDay,false)
  const changed=f.kernel.change({...f.context,eventId:'sim-correct',request:'改成雨声'},
    {action:'revise',expectedRevision:1,sound:'雨声',evidence:'改成雨声'})
  assert.equal(changed.revision,2)
  const before=f.reads()
  assert.equal(f.assess(f.context,f.input('wind')).reason,'agreement-not-current')
  assert.equal(f.reads(),before)
  f.observations.set('rain',observed('rain','雨声'))
  assert.equal(f.assess(f.context,{...f.input('rain'),revision:2}).ok,true)
})

test('T05 evidence provenance: simulated records cannot be read as live; revoked authority and wrong source fail closed',t=>{
  const f=setup(t)
  f.observations.set('wind',observed('wind'))
  const liveKernel=f.makeKernel('live')
  const liveAccept=liveKernel.change({...f.context,eventId:'live-accept',request:'空站台只有风声无配乐'},
    {action:'accept',expectedRevision:0,subject:'空站台',sound:'风声',excludeMusic:true,evidence:'空站台只有风声无配乐'})
  assert.equal(liveAccept.ok,true)
  const live=createPassiveAgreementEvidence({kernel:liveKernel,readObservation:f.readObservation})
  const liveInput={agreementId:liveAccept.id,revision:1,observationId:'wind'}
  assert.equal(live(f.context,liveInput).reason,'observation-not-eligible')
  f.observations.set('wind',{...observed('wind'),origin:'live'})
  assert.equal(live(f.context,liveInput).reason,'observation-scope-mismatch')
  assert.throws(()=>createPassiveAgreementEvidence({kernel:f.kernel,readObservation:f.readObservation,mode:'live'}),/mode mismatch/)
  f.observations.set('search',{...observed('search'),source:'search'})
  assert.equal(f.assess(f.context,f.input('search')).reason,'observation-not-eligible')
  const noAdapter=createPassiveAgreementEvidence({kernel:f.kernel,mode:'isolated-simulation'})
  assert.equal(noAdapter(f.context,f.input('wind')).reason,'observation-adapter-unavailable')
  f.invalidate()
  const before=f.reads()
  assert.equal(f.assess(f.context,f.input('wind')).reason,'agreement-not-current')
  assert.equal(f.reads(),before)
})

test('T05 evidence provider invalidation between read and version check cannot yield candidate',t=>{
  const f=setup(t)
  const assess=createPassiveAgreementEvidence({kernel:f.kernel,mode:'isolated-simulation',readObservation:id=>{
    f.invalidate();return observed(id)
  }})
  assert.equal(assess(f.context,f.input('wind')).ok,false)
})

test('S03/S04 retained candidate survives reopen without becoming a delivery or production record',t=>{
  const f=setup(t)
  f.observations.set('wind',observed('wind'))
  const retained=f.retain(f.context,f.input('wind'))
  assert.equal(retained.ok,true)
  assert.equal(retained.retained,true)
  assert.equal(retained.quiet,true)
  assert.equal('maySend' in retained,false)
  const ref={agreementId:retained.agreementId,revision:retained.revision}
  const reopened=f.makeKernel()
  assert.deepEqual(reopened.currentCandidates(f.context,ref).candidates,[retained.candidate])
  const duplicate=f.retain(f.context,f.input('wind'))
  assert.equal(duplicate.duplicate,true)
  assert.equal(reopened.currentCandidates(f.context,ref).candidates.length,1)
  f.clock(midnight+60_000)
  assert.equal(reopened.currentCandidates(f.context,ref).quiet,false)
  assert.equal(reopened.currentCandidates(f.context,ref).candidates.length,1)
  const production=f.makeKernel('live')
  assert.equal(production.current(f.context).agreement,null)
  assert.equal(production.retainOpportunity(f.context,f.assess(f.context,f.input('wind'))).ok,false)
  assert.deepEqual(readdirSync(f.dir),['owner-agreements.simulation.json'])
  const other={...f.context,scope:'b'.repeat(64)}
  assert.equal(reopened.currentCandidates(other,ref).ok,false)
})
test('candidate mutation is fenced by current conditions, conflicting evidence and identity',t=>{
  const f=setup(t)
  f.observations.set('wind',observed('wind'))
  const retained=f.retain(f.context,f.input('wind'))
  const old=f.assess(f.context,f.input('wind'))
  const ref={agreementId:old.agreementId,revision:old.revision}
  f.observations.set('wind',{...observed('wind'),audio:{...observed('wind').audio,evidenceId:'changed-audio'}})
  assert.equal(f.retain(f.context,f.input('wind')).reason,'candidate-evidence-conflict')
  assert.deepEqual(f.kernel.currentCandidates(f.context,ref).candidates,[retained.candidate])
  const change=f.kernel.change({...f.context,eventId:'sim-correct',request:'改成雨声'},{action:'revise',expectedRevision:1,sound:'雨声',evidence:'改成雨声'})
  assert.equal(change.ok,true)
  assert.equal(f.kernel.retainOpportunity(f.context,old).reason,'agreement-not-current')
  assert.equal(f.kernel.currentCandidates(f.context,ref).ok,false)
  assert.deepEqual(f.makeKernel().currentCandidates(f.context,{...ref,revision:2}).candidates,[])
  f.observations.set('rain',observed('rain','雨声'))
  const next=f.assess(f.context,{...f.input('rain'),revision:2})
  f.invalidate()
  assert.equal(f.kernel.retainOpportunity(f.context,next).ok,false)
})
test('a rejected observation writes no candidate and revocation removes retained references',t=>{
  const f=setup(t)
  f.observations.set('rain',observed('rain','雨声'))
  assert.equal(f.retain(f.context,f.input('rain')).ok,false)
  const ref={agreementId:f.input('rain').agreementId,revision:1}
  assert.deepEqual(f.kernel.currentCandidates(f.context,ref).candidates,[])
  f.observations.set('wind',observed('wind'))
  assert.equal(f.retain(f.context,f.input('wind')).ok,true)
  assert.equal(f.kernel.change({...f.context,eventId:'sim-revoke',request:'不用留了'},{action:'revoke',expectedRevision:1,evidence:'不用留了'}).ok,true)
  assert.equal(f.makeKernel().currentCandidates(f.context,ref).ok,false)
  assert.equal(f.kernel.current(f.context).agreement.quietUntil,midnight)
})

test('R3-04/R3-10: kernel mode is bound and copied or forged admissions cannot retain candidates',t=>{
  const f=setup(t)
  f.observations.set('wind',observed('wind'))
  const genuine=f.assess(f.context,f.input('wind'))
  assert.equal(genuine.ok,true)
  const forged={...genuine}
  assert.equal(f.kernel.retainOpportunity(f.context,forged).reason,'candidate-admission-invalid')
  const rawCheck=f.kernel.checkOpportunity(f.context,{id:genuine.agreementId,revision:genuine.revision,
    observationId:genuine.observationId,source:'passive-encounter',verified:true,matched:true})
  assert.equal(f.kernel.retainOpportunity(f.context,rawCheck).reason,'candidate-admission-invalid')
  assert.deepEqual(f.kernel.currentCandidates(f.context,{agreementId:genuine.agreementId,revision:1}).candidates,[])
  assert.equal(f.retain(f.context,f.input('wind')).ok,true)
})
