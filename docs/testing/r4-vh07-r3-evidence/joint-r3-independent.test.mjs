import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,mkdirSync,readFileSync,writeFileSync,rmSync,existsSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {exportQqForegroundLedger} from '../candidate/scripts/t02-qq-foreground-export.mjs'
import {parseDocument,compareMeasurements} from '../candidate/scripts/t02-metering-compare.mjs'
import {createQQChannel} from '../candidate/shared/qq-bridge-channel.mjs'
import {agreementScope,createLifeAgreementKernel} from '../candidate/overlay/dsh-dafeiyu-life/lib/life-agreement-kernel.mjs'
import {createPassiveObservationLedger,PASSIVE_OBSERVATION_FILE} from '../candidate/overlay/dsh-dafeiyu-life/lib/life-passive-observation-ledger.mjs'
import {createPassiveAgreementRuntime} from '../candidate/overlay/dsh-dafeiyu-life/lib/life-passive-agreement-runtime.mjs'
import {createLivePassiveObservationPort} from '../candidate/overlay/dsh-dafeiyu-life/lib/life-passive-observation-source.mjs'
import {loadChatBridge,createHarness,waitFor,settle} from '../candidate/test/helpers/ab-acceptance-harness.mjs'
import {classified,legacyCycles} from '../candidate/scripts/architecture-boundaries.mjs'
import {loadArchitectureManifests,enforceReleaseArchitecture} from '../candidate/scripts/architecture-gates.mjs'

const ChatBridge=await loadChatBridge()
const tag='a'.repeat(16), other='b'.repeat(16), secret='SYNTHETIC_R3_PRIVATE_MARKER'
const cleanRow={accountTag:tag,at:'2026-12-31T00:00:00.000Z',generation:1,writer:'aaaa1111',sample:1,coverage:'qq-foreground-projection-delta',status:'observed-delta',outcome:'completed',durationMs:2,usage:{uncachedInputTokens:5,outputTokens:2,cacheReadTokens:3,cacheWriteTokens:1,totalTokens:11},cost:null,costStatus:'price-and-route-unverified'}

test('joint: full valid meter row with forged task/evidence metadata cannot bypass isolation after A-B-A transport and admin revoke',async t=>{
  const dir=mkdtempSync(join(tmpdir(),'vh07-r3-independent-'))
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  const channel=createQQChannel()
  const bind=ownerId=>channel.bindOwnerTransport({ownerId,sendOwnerPrivate:async()=>{throw Error('unexpected send')}})
  bind('100001')
  const binding={accountTag:tag,characterId:'independent-char',ownerUid:'10001',ownerQQ:'100001',generation:1,policyRevision:1,channel}
  let now=Date.UTC(2026,11,31)
  const opts={dataDir:dir,withLock:fn=>fn(),validateDataPath:()=>dir,now:()=>now,mode:'live'}
  const kernel=createLifeAgreementKernel(opts), ledger=createPassiveObservationLedger(opts)
  const runtime=createPassiveAgreementRuntime({kernel,ledger})
  const context={scope:agreementScope(binding),isCurrent:()=>true}
  const req='以后碰到空站台只有风声无配乐的素材帮我留一个'
  const accept=kernel.change({...context,eventId:'ind-accept',request:req},{action:'accept',expectedRevision:0,evidence:req,subject:'空站台',sound:'风声',excludeMusic:true})
  assert.equal(accept.ok,true)
  const port=createLivePassiveObservationPort({getBinding:()=>binding,runtime,now:()=>now})
  const finish=port.begin(tag,()=>true), seal=finish.beginEvidence()
  const h=createHarness(ChatBridge,{stateFile:join(dir,'tasks.json')})
  try {
    await h.runner.start()
    const started=await h.command('/task synthetic receipt')
    assert.equal(started.ok,true)
    const task=h.task(started.taskId)
    await waitFor(()=>h.records.length===1&&h.records[0].started,{label:'start'})
    const rec=h.records[0];h.emitTaskEvent(rec,{seq:1,type:'turn/start',data:{turn:1}})
    const session=h.runner.active.get(task.id)?.handle?.agent?.session
    assert.ok(session)
    const fake={...cleanRow,displayPath:secret,privateTask:{id:task.id},observation:{acoustic:'wind',owner:secret}}
    const dirQ=join(dir,'qq-foreground-usage');mkdirSync(dirQ)
    const file=join(dirQ,tag+'.jsonl')
    const raw=JSON.stringify(fake)+'\n';writeFileSync(file,raw)
    const exported=exportQqForegroundLedger({dataDir:dir,tag,generation:1})
    assert.equal(exported.rows.length,1)
    assert.ok(!JSON.stringify(exported).includes(secret))
    assert.equal(readFileSync(file,'utf8'),raw)
    assert.equal(h.runner.recordFsObservation(exported.rows[0],{kind:'present',version:'meter-v1'},{name:'apply_patch',callId:'meter-only',agent:{session}}),false)
    const cmp=compareMeasurements(parseDocument(JSON.stringify(exported)),parseDocument(JSON.stringify(exported)))
    assert.equal(cmp.left.groups['qq-foreground'].targetTotal.completeCoverage,false)
    bind('100002');bind('100001')
    now+=1000
    const bvid='BV1xx411c7mD'
    const evidence={visual:{subjects:['空站台']},acoustic:{basis:'verified-acoustic',bvid,evidenceId:'ind-acoustic',analyzer:'local-acoustic-v1',sounds:['风声'],musicPresent:false,observedAt:now}}
    assert.equal(seal(evidence),false)
    const result={ok:true,bvid,observationReceipt:{kind:'fresh',phase:'global',accountTag:tag,bvid}}
    const proof={ok:true,bvid,depth:'standard',source:'decoded-public-video',cid:'d'.repeat(64),frameCount:3,firstAtMs:0,lastAtMs:2000}
    assert.equal(finish(result,proof,evidence),false)
    assert.equal(existsSync(join(dir,PASSIVE_OBSERVATION_FILE)),false)
    assert.equal(h.runner.recordFsObservation({displayPath:'synthetic-real.txt'},{kind:'present',version:'real-v1'},{name:'apply_patch',callId:'actual',agent:{session}}),true)
    h.deps.policy.adminUsers=[]
    await h.runner.stop();await settle(task._done)
    const denied=await h.command('/task status '+task.id)
    assert.equal(denied.ok,false)
    assert.equal(task.effectStatus,'unknown')
    assert.equal(task.effectReceiptCount,1)
    assert.equal(task.attempts,1)
    // Even filtered-out foreign account row is rejected, cannot be silently merged.
    const contaminated=raw+JSON.stringify({...cleanRow,accountTag:other,generation:2,displayPath:secret})+'\n'
    writeFileSync(file,contaminated)
    assert.throws(()=>exportQqForegroundLedger({dataDir:dir,tag,generation:1}),e=>!e.message.includes(secret))
    assert.equal(readFileSync(file,'utf8'),contaminated)
    assert.ok(h.sent.every(x=>!x.text.includes(secret)))
  } finally {await h.stop()}
})

test('joint architecture: synchronized manifest cannot authorize new meter-to-behavior cycle; actual forbidden edge fails',()=>{
  const manifests=loadArchitectureManifests()
  const edges=manifests.cycles.cycles.flatMap(x=>x.currentEdges)
  const graph={nodes:Object.keys(classified),edges,cycles:legacyCycles,dynamic:manifests.legacy.dynamicLoads,unresolved:[]}
  assert.doesNotThrow(()=>enforceReleaseArchitecture(graph,{classifiedMap:classified,manifests}))
  const pair=['dsh-onebot-qq/lib/foreground-usage.js','dsh-dafeiyu-life/lib/life-passive-observation-source.mjs']
  const forged=structuredClone(manifests)
  forged.cycles.cycles.push({...structuredClone(forged.cycles.cycles[0]),id:'forged-meter-cycle',members:pair,currentEdges:[{from:pair[0],to:pair[1],symbols:['fake']},{from:pair[1],to:pair[0],symbols:['fake']}]})
  assert.throws(()=>enforceReleaseArchitecture({...graph,cycles:[...legacyCycles,pair],edges:[...edges,...forged.cycles.cycles.at(-1).currentEdges]},{classifiedMap:classified,manifests:forged}),/regression/)
  const from=Object.keys(classified).find(k=>classified[k]==='memory-kernel')
  const to=Object.keys(classified).find(k=>classified[k]==='channel')
  assert.throws(()=>enforceReleaseArchitecture({...graph,edges:[...edges,{from,to}]},{classifiedMap:classified,manifests}),/regression/)
})
