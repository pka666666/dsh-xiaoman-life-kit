import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,rmSync,readdirSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {agreementScope,createLifeAgreementKernel} from '../overlay/dsh-dafeiyu-life/lib/life-agreement-kernel.mjs'
import {createPassiveAgreementEvidence} from '../overlay/dsh-dafeiyu-life/lib/life-passive-agreement-evidence.mjs'

const scope=agreementScope({accountTag:'a'.repeat(16),characterId:'test-role',ownerUid:'123456',ownerQQ:'789012'})
const baseTime=new Date(2026,11,29,21).getTime(),midnight=new Date(2026,11,30).getTime()
const observed=(id,sound='风声',musicPresent=false)=>({id,origin:'isolated-simulation',simulationOnly:true,source:'passive-encounter',
  visual:{basis:'simulated-frame',evidenceId:id+'-frame',subjects:['空站台']},
  audio:{basis:'simulated-acoustic',evidenceId:id+'-audio',sounds:[sound],musicPresent}})
function setup(t){
  const dir=mkdtempSync(join(tmpdir(),'xiaoman-t05-isolated-'))
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  let now=baseTime,live=true,reads=0
  const kernel=createLifeAgreementKernel({dataDir:dir,withLock:fn=>fn(),validateDataPath:()=>dir,now:()=>now})
  const context={scope,isCurrent:()=>live}
  const accept=kernel.change({...context,eventId:'sim-accept',request:'空站台只有风声无配乐，今晚别推'},
    {action:'accept',expectedRevision:0,subject:'空站台',sound:'风声',excludeMusic:true,quietUntil:midnight,evidence:'空站台只有风声无配乐，今晚别推'})
  assert.equal(accept.ok,true)
  const observations=new Map()
  const readObservation=id=>{reads++;return observations.get(id)}
  const assess=createPassiveAgreementEvidence({kernel,readObservation,mode:'isolated-simulation'})
  const input=id=>({agreementId:accept.id,revision:1,observationId:id})
  return {dir,kernel,context,observations,assess,input,readObservation,reads:()=>reads,clock:n=>now=n,invalidate:()=>live=false}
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
  assert.deepEqual(readdirSync(f.dir),['owner-agreements.json'])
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
  const live=createPassiveAgreementEvidence({kernel:f.kernel,readObservation:f.readObservation})
  assert.equal(live(f.context,f.input('wind')).reason,'observation-not-eligible')
  f.observations.set('wind',{...observed('wind'),origin:'live'})
  assert.equal(live(f.context,f.input('wind')).reason,'observation-scope-mismatch')
  f.observations.set('search',{...observed('search'),source:'search'})
  assert.equal(f.assess(f.context,f.input('search')).reason,'observation-not-eligible')
  const noAdapter=createPassiveAgreementEvidence({kernel:f.kernel})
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
