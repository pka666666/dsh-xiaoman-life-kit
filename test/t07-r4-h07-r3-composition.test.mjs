// R4-H07-R3: L0/L1 isolated real module regression. No real account, model or external writes.
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, existsSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { aggregateRows, parseDocument, compareMeasurements } from '../scripts/t02-metering-compare.mjs'
import { exportLifeJournal } from '../scripts/t02-life-journal-export.mjs'
import { classified, legacyCycles } from '../scripts/architecture-boundaries.mjs'
import { loadArchitectureManifests, enforceReleaseArchitecture } from '../scripts/architecture-gates.mjs'
import { agreementScope, createLifeAgreementKernel } from '../overlay/dsh-dafeiyu-life/lib/life-agreement-kernel.mjs'
import { createPassiveObservationLedger, PASSIVE_OBSERVATION_FILE } from '../overlay/dsh-dafeiyu-life/lib/life-passive-observation-ledger.mjs'
import { createPassiveAgreementRuntime } from '../overlay/dsh-dafeiyu-life/lib/life-passive-agreement-runtime.mjs'
import { createLivePassiveObservationPort } from '../overlay/dsh-dafeiyu-life/lib/life-passive-observation-source.mjs'
import { loadChatBridge, createHarness, waitFor, settle } from './helpers/ab-acceptance-harness.mjs'

const ChatBridge = await loadChatBridge()
test('R3 meter failure cannot authorize a task, masquerade as a receipt or refresh an agreement revision', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'r3-composition-'))
  t.after(() => rmSync(dir,{recursive:true,force:true}))
  const tag = 'a'.repeat(16), secret = 'CANARY_SYNTHETIC_RECEIPT'
  const binding = {accountTag:tag,characterId:'r3-char',ownerUid:'10001',ownerQQ:'100001',generation:1,policyRevision:1,channel:{getOwnerTransportGeneration:()=>1}}
  const scope = agreementScope(binding)
  let now = Date.UTC(2026,11,30)
  const opts = {dataDir:dir,withLock:fn=>fn(),validateDataPath:()=>dir,now:()=>now,mode:'live'}
  const kernel = createLifeAgreementKernel(opts), ledger = createPassiveObservationLedger(opts)
  const runtime = createPassiveAgreementRuntime({kernel,ledger})
  const context = {scope,isCurrent:()=>true}
  const request = '以后碰到空站台只有风声无配乐的素材帮我留一个'
  const accepted = kernel.change({...context,eventId:'accept-r3',request},{action:'accept',expectedRevision:0,evidence:request,subject:'空站台',sound:'风声',excludeMusic:true})
  assert.equal(accepted.ok,true)
  const port = createLivePassiveObservationPort({getBinding:()=>binding,runtime,now:()=>now})
  const finish = port.begin(tag,()=>true), seal = finish.beginEvidence()
  const h = createHarness(ChatBridge,{stateFile:join(dir,'tasks.json')})
  try {
    await h.runner.start()
    await h.command('/task '+secret,{userId:'99999',chatId:'private:99999'})
    assert.equal(h.records.length,0)
    const started = await h.command('/task 合成素材清单')
    const task = h.task(started.taskId)
    await waitFor(()=>h.records.length===1 && h.records[0].started,{label:'task agent started'})
    const rec = h.records[0]
    h.emitTaskEvent(rec,{seq:1,type:'turn/start',data:{turn:1}})
    // Fake metering document must fail closed without leaking an identifier-shaped private value.
    assert.throws(()=>parseDocument(JSON.stringify({kind:secret,schema:1,rows:[]})),e=>!/CANARY_SYNTHETIC_RECEIPT/.test(e.message))
    const sample = {coverage:'qq-foreground-projection-delta',status:'observed-delta',outcome:'completed',generation:1,sample:1,usage:{uncachedInputTokens:2,outputTokens:1,cacheReadTokens:0,cacheWriteTokens:0,totalTokens:3},cost:null}
    const parsed = parseDocument(JSON.stringify({kind:'qq-foreground-usage',schema:1,evidence:'local-retained-ledger',rows:[sample]}))
    const g = compareMeasurements(parsed,parsed).left.groups['qq-foreground']
    assert.equal(g.targetTotal.completeCoverage,false)
    assert.equal(g.targetTotal.value.totalTokens,null)
    const session = h.runner.active.get(task.id)?.handle?.agent?.session
    assert.ok(session)
    assert.equal(h.runner.recordFsObservation(sample,{kind:'present',version:'fake-meter'}, {name:'apply_patch',callId:'fake-meter',agent:{session}}),false)
    assert.equal(h.runner.recordFsObservation({displayPath:'synthetic-a.txt'},{kind:'present',version:'synth-v1'}, {name:'apply_patch',callId:'real-synthetic-call',agent:{session}}),true)
    // A metering sample cannot be a verifier artifact; failed seal cannot be replayed.
    assert.equal(seal(sample),false)
    now += 1000
    const revise = kernel.change({...context,eventId:'revise-r3',request:'改成雨声'},{action:'revise',expectedRevision:1,evidence:'改成雨声',sound:'雨声'})
    assert.equal(revise.revision,2)
    const bvid='BV1xx411c7mD'
    const result={ok:true,bvid,observationReceipt:{kind:'fresh',phase:'global',accountTag:tag,bvid}}
    const proof={ok:true,bvid,depth:'standard',source:'decoded-public-video',cid:'d'.repeat(64),frameCount:3,firstAtMs:0,lastAtMs:2000}
    const e={visual:{subjects:['空站台']},acoustic:{basis:'verified-acoustic',bvid,evidenceId:'synth-acoustic',analyzer:'local-acoustic-v1',sounds:['雨声'],musicPresent:false,observedAt:now}}
    assert.equal(finish(result,proof,e),false)
    assert.equal(port.record(result,proof,tag,()=>true).reason,'passive-read-receipt-unavailable')
    assert.equal(existsSync(join(dir,PASSIVE_OBSERVATION_FILE)),false)
    assert.deepEqual(kernel.currentCandidates(context,{agreementId:accepted.id,revision:2}).candidates,[])
    const freshFinish=port.begin(tag,()=>true), freshSeal=freshFinish.beginEvidence()
    now += 1
    const freshEvidence={...e,acoustic:{...e.acoustic,evidenceId:'synth-acoustic-new',observedAt:now}}
    const freshResult={...result}
    assert.equal(freshSeal(freshEvidence),true)
    assert.equal(freshFinish(freshResult,proof,freshEvidence),true)
    assert.equal(port.record(freshResult,proof,tag,()=>true).retained,true)
    assert.equal(kernel.currentCandidates(context,{agreementId:accepted.id,revision:2}).candidates.length,1)
    assert.equal(JSON.parse(readFileSync(join(dir,PASSIVE_OBSERVATION_FILE),'utf8')).observations[0].agreementRef.revision,2)
    // Revocation must still dominate a partially observed task; metrics cannot clear it.
    h.deps.policy.adminUsers=[]
    await h.runner.stop()
    await settle(task._done)
    assert.equal(task.effectStatus,'unknown')
    assert.equal(task.effectReceiptCount,1)
    assert.equal(task.attempts,1)
    assert.ok(h.sent.every(x=>!x.text.includes(secret)))
  } finally { await h.stop() }
})

test('R3 metering exporter cannot read a task/observation-shaped record as usage or write source data', t => {
  const dir=mkdtempSync(join(tmpdir(),'r3-meter-source-'))
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  const tag='b'.repeat(16), file=join(dir,tag+'.jsonl')
  const row=JSON.stringify({id:'private-task',effectStatus:'unknown',observations:[{audioEvidenceId:'private-observation'}]})+'\n'
  writeFileSync(file,row)
  assert.throws(()=>exportLifeJournal({journalDir:dir,tag}),e=>!/(private-task|private-observation)/.test(e.message))
  assert.equal(readFileSync(file,'utf8'),row)
  assert.equal(aggregateRows([JSON.parse(row)]).invalidRecords,1)
})

test('R3 new T05 nodes remain classified; historical prompt cycle and injected meter-to-kernel cycle rejected by release gate',()=>{
  for(const name of ['life-passive-observation-ledger','life-passive-observation-source','life-passive-agreement-runtime'])
    assert.equal(classified['dsh-dafeiyu-life/lib/'+name+'.mjs'],'behavior-application')
  const manifests=loadArchitectureManifests()
  const graph={nodes:Object.keys(classified),edges:manifests.cycles.cycles.flatMap(x=>x.currentEdges),cycles:legacyCycles,dynamic:manifests.legacy.dynamicLoads,unresolved:[]}
  assert.doesNotThrow(()=>enforceReleaseArchitecture(graph,{classifiedMap:classified,manifests}))
  for(const pair of [
    ['dsh-onebot-qq/lib/prompt.js','dsh-onebot-qq/lib/prompt-setup.js'],
    ['dsh-onebot-qq/lib/foreground-usage.js','dsh-dafeiyu-life/lib/life-passive-agreement-runtime.mjs']
  ]) assert.throws(()=>enforceReleaseArchitecture({...graph,cycles:[...legacyCycles,pair]},{classifiedMap:classified,manifests}),/AST release dependency regression/)
})
