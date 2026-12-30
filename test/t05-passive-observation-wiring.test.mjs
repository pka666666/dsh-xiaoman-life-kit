import test from 'node:test'
import {createQQChannel} from '../shared/qq-bridge-channel.mjs'
import assert from 'node:assert/strict'
import {mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {agreementScope, createLifeAgreementKernel} from '../overlay/dsh-dafeiyu-life/lib/life-agreement-kernel.mjs'
import {PASSIVE_OBSERVATION_FILE, PASSIVE_OBSERVATION_SIMULATION_FILE, createPassiveObservationLedger}
  from '../overlay/dsh-dafeiyu-life/lib/life-passive-observation-ledger.mjs'
import {bindPassiveObservationContext, createPassiveAgreementRuntime} from '../overlay/dsh-dafeiyu-life/lib/life-passive-agreement-runtime.mjs'
import {buildLivePassiveObservation, createLivePassiveObservationPort} from '../overlay/dsh-dafeiyu-life/lib/life-passive-observation-source.mjs'

const scope = agreementScope({accountTag:'a'.repeat(16), characterId:'t05-loop', ownerUid:'123456', ownerQQ:'789012'})
const BV = 'BV1xx411c7mD'
const proof = {ok:true, bvid:BV, depth:'standard', frameCount:3, source:'decoded-public-video',
  firstAtMs:0, lastAtMs:2000, cid:'c'.repeat(64)}
const result = {ok:true, bvid:BV, title:'空站台 风声 无配乐', subtitle:'风声', asr_transcript:'风声'}
const evidence = (acoustic={}) => ({
  visual:{subjects:['空站台']},
  acoustic:{basis:'verified-acoustic', evidenceId:'acoustic-1', bvid:BV,
    analyzer:'local-acoustic-v1', sounds:['风声'], musicPresent:false, observedAt:new Date(2026, 11, 30, 1).getTime(), ...acoustic},
})
const request = '以后碰到空站台只有风声无配乐的素材帮我留一个'

function setup(t, {mode='live'}={}) {
  const dir = mkdtempSync(join(tmpdir(), 'xiaoman-t05-port-'))
  t.after(() => rmSync(dir, {recursive:true, force:true}))
  let now = new Date(2026, 11, 30, 1).getTime(), current = true
  const common = {dataDir:dir, withLock:fn => fn(), validateDataPath:() => dir, now:() => now, mode}
  const kernel = createLifeAgreementKernel(common)
  const ledger = createPassiveObservationLedger(common)
  const runtime = createPassiveAgreementRuntime({kernel, ledger, mode})
  const context = {scope, isCurrent:() => current}
  const accept = kernel.change({...context, eventId:'accept-1', request},
    {action:'accept', expectedRevision:0, subject:'空站台', sound:'风声', excludeMusic:true, evidence:request})
  assert.equal(accept.ok, true)
  return {dir, kernel, ledger, runtime, context, accept, now:() => now,
    clock:value => now = value, invalidate:() => current = false, restore:() => current = true}
}

function liveObservation(f, fields={}) {
  return buildLivePassiveObservation({scope, result, proof, evidence:evidence({observedAt:f.now(),...fields.acoustic}), now:f.now})
}

test('T05 live port: only a verified visual+acoustic match is retained; title/subtitle/ASR and unmatched write nothing', t => {
  const f = setup(t)
  // Title, subtitle, ASR and model prose on the result cannot replace evidence.
  for (const derived of [
    {result:{ok:true, bvid:BV, title:'空站台 风声 无配乐'}, proof, evidence:undefined},
    {result:{ok:true, bvid:BV, subtitle:'空站台风声无配乐'}, proof, evidence:{visual:{subjects:['空站台']}}},
  ]) {
    const noEvidence = buildLivePassiveObservation({scope, ...derived})
    assert.equal(noEvidence.ok, false)
    assert.ok(['passive-evidence-unavailable', 'acoustic-evidence-unavailable'].includes(noEvidence.reason))
  }
  assert.equal(buildLivePassiveObservation({scope, result, proof,
    evidence:evidence({basis:'asr'})}).reason, 'acoustic-evidence-invalid')
  assert.equal(buildLivePassiveObservation({scope, result, proof,
    evidence:{...evidence(), extra:'title'}}).reason, 'passive-evidence-invalid')
  assert.equal(buildLivePassiveObservation({scope, result, proof:{...proof, bvid:'BV1other000000'},
    evidence:evidence()}).reason, 'visual-evidence-unavailable')
  // Valid verified artifacts + matching labels produce one candidate reference.
  const built = liveObservation(f)
  assert.equal(built.ok, true)
  const retained = f.runtime.observe(f.context, built.observation)
  assert.equal(retained.ok, true)
  assert.equal(retained.retained, true)
  assert.equal(retained.quiet, false)
  assert.equal('maySend' in retained, false)
  assert.equal('send' in retained, false)
  const ref = {agreementId:f.accept.id, revision:1}
  const candidates = f.kernel.currentCandidates(f.context, ref).candidates
  assert.equal(candidates.length, 1)
  assert.equal(candidates[0].origin, 'live')
  assert.equal(candidates[0].simulationOnly, false)
  assert.equal(candidates[0].visualEvidenceId, 'frame-' + 'c'.repeat(64))
  assert.equal(candidates[0].audioEvidenceId, 'acoustic-1')
  // Stored projection is bounded, scope-bound, current-only and reopenable.
  const stored = JSON.parse(readFileSync(join(f.dir, PASSIVE_OBSERVATION_FILE), 'utf8'))
  assert.equal(stored.observations.length, 1)
  assert.equal(JSON.stringify(stored).includes('空站台 风声'), false, 'no title/transcript text stored')
  assert.deepEqual(f.ledger.read(built.observation.id, {scope, isCurrent:() => true}), built.observation)
  assert.equal(f.ledger.read(built.observation.id, {scope:'b'.repeat(64), isCurrent:() => true}), null)
  assert.equal(f.ledger.read(built.observation.id, {scope, isCurrent:() => false}), null)
  const reopened = createPassiveObservationLedger({dataDir:f.dir, withLock:fn => fn(),
    validateDataPath:() => f.dir, now:() => new Date(2026, 11, 30, 2).getTime()})
  assert.equal(reopened.read(built.observation.id, {scope, isCurrent:() => true}).id, built.observation.id)
  // Unmatched sound (rain vs wind) is not retained and not stored.
  const rain = liveObservation(f, {acoustic:{evidenceId:'acoustic-2', sounds:['雨声']}})
  assert.equal(f.runtime.observe(f.context, rain.observation).reason, 'observation-no-match')
  // Music present or unknown cannot satisfy excludeMusic.
  for (const musicPresent of [true, null]) {
    const ambiguous = liveObservation(f, {acoustic:{evidenceId:'acoustic-music-' + musicPresent, musicPresent}})
    assert.equal(f.runtime.observe(f.context, ambiguous.observation).reason, 'observation-no-match')
  }
  assert.equal(JSON.parse(readFileSync(join(f.dir, PASSIVE_OBSERVATION_FILE), 'utf8')).observations.length, 1)
})

test('T05 no active agreement is a silent no-op and creates no observation file', t => {
  const dir = mkdtempSync(join(tmpdir(), 'xiaoman-t05-noop-'))
  t.after(() => rmSync(dir, {recursive:true, force:true}))
  const now = new Date(2026, 11, 30, 1).getTime()
  const common = {dataDir:dir, withLock:fn => fn(), validateDataPath:() => dir, now:() => now}
  const kernel = createLifeAgreementKernel(common)
  const ledger = createPassiveObservationLedger(common)
  const runtime = createPassiveAgreementRuntime({kernel, ledger})
  const built = buildLivePassiveObservation({scope, result, proof, evidence:evidence(), now:() => now})
  const out = runtime.observe({scope, isCurrent:() => true}, built.observation)
  assert.deepEqual(out, {ok:true, retained:false, reason:'no-active-agreement'})
  assert.deepEqual(readdirSync(dir), [])
})

test('T05 revise/revoke invalidate old candidate references and older evidence cannot revive them', t => {
  const f = setup(t)
  const first = liveObservation(f)
  assert.equal(f.runtime.observe(f.context, first.observation).retained, true)
  const firstRef = {agreementId:f.accept.id, revision:1}
  const revise = f.kernel.change({...f.context, eventId:'revise-1', request:'改成雨声'},
    {action:'revise', expectedRevision:1, sound:'雨声', evidence:'改成雨声'})
  assert.equal(revise.ok, true)
  assert.equal(f.kernel.currentCandidates(f.context, firstRef).ok, false)
  assert.deepEqual(f.kernel.currentCandidates(f.context, {agreementId:f.accept.id, revision:2}).candidates, [])
  // Re-observing the same frames with the old acoustic label no longer matches.
  assert.equal(f.runtime.observe(f.context, first.observation).reason, 'observation-no-match')
  const rain = liveObservation(f, {acoustic:{evidenceId:'acoustic-rain', sounds:['雨声']}})
  assert.equal(f.runtime.observe(f.context, rain.observation).retained, true)
  const secondRef = {agreementId:f.accept.id, revision:2}
  assert.equal(f.kernel.currentCandidates(f.context, secondRef).candidates.length, 1)
  assert.notEqual(rain.observation.id, first.observation.id)
  const revoke = f.kernel.change({...f.context, eventId:'revoke-1', request:'不用留了'},
    {action:'revoke', expectedRevision:2, evidence:'不用留了'})
  assert.equal(revoke.ok, true)
  assert.equal(f.kernel.currentCandidates(f.context, secondRef).ok, false)
  assert.deepEqual(f.runtime.observe(f.context, rain.observation),
    {ok:true, retained:false, reason:'no-active-agreement'})
  assert.equal(f.kernel.current(f.context).agreement.status, 'revoked')
})

test('T05 live and isolated simulation storage/authority stay disjoint and mismatched modes fail closed', t => {
  const sim = setup(t, {mode:'isolated-simulation'})
  const now = new Date(2026, 11, 30, 1).getTime()
  const simulated = {id:'sim-obs-1', scope, origin:'isolated-simulation', simulationOnly:true,
    source:'passive-encounter', observedAt:now,
    visual:{basis:'simulated-frame', evidenceId:'sim-frame-1', subjects:['空站台']},
    audio:{basis:'simulated-acoustic', evidenceId:'sim-audio-1', sounds:['风声'], musicPresent:false}}
  assert.equal(sim.runtime.observe(sim.context, simulated).retained, true)
  assert.deepEqual(readdirSync(sim.dir).sort(), [PASSIVE_OBSERVATION_SIMULATION_FILE, 'owner-agreements.simulation.json'].sort())
  // Live builders/kernels never accept a simulated record or simulated basis.
  const liveDir = mkdtempSync(join(tmpdir(), 'xiaoman-t05-liveonly-'))
  t.after(() => rmSync(liveDir, {recursive:true, force:true}))
  const liveCommon = {dataDir:liveDir, withLock:fn => fn(), validateDataPath:() => liveDir, now:() => now}
  const liveKernel = createLifeAgreementKernel(liveCommon)
  const liveLedger = createPassiveObservationLedger(liveCommon)
  const liveRuntime = createPassiveAgreementRuntime({kernel:liveKernel, ledger:liveLedger})
  assert.equal(liveLedger.record(simulated).reason, 'observation-evidence-invalid')
  assert.equal(liveRuntime.observe({scope, isCurrent:() => true}, simulated).reason, 'observation-scope-mismatch')
  assert.equal(sim.ledger.record(buildLivePassiveObservation({scope, result, proof, evidence:evidence(), now}).observation).reason,
    'observation-evidence-invalid')
  assert.throws(() => createPassiveAgreementRuntime({kernel:liveKernel, ledger:liveLedger, mode:'isolated-simulation'}),
    /passive agreement runtime dependencies missing/)
  assert.deepEqual(readdirSync(sim.dir).includes(PASSIVE_OBSERVATION_FILE), false)
  assert.deepEqual(readdirSync(liveDir), [])
})

test('T05 observation ledger fences identity, bounds, corruption and expiry without overwriting damage', t => {
  const f = setup(t)
  const built = liveObservation(f)
  const obs = built.observation
  assert.equal(f.ledger.record({...obs, id:'bad id'}).reason, 'observation-evidence-invalid')
  assert.equal(f.ledger.record({...obs, scope:'b'.repeat(64)}).ok, true)
  assert.equal(f.ledger.record(obs).ok, true)
  assert.equal(f.ledger.record(obs).duplicate, true)
  const conflict = {...obs, audio:{...obs.audio, evidenceId:'other-audio'}}
  assert.equal(f.ledger.record(conflict).reason, 'observation-id-conflict')
  // Scope/currentness fencing on runtime.
  assert.equal(f.runtime.observe({scope:'b'.repeat(64), isCurrent:() => true}, obs).reason, 'observation-scope-mismatch')
  assert.equal(f.runtime.observe({scope, isCurrent:() => false}, obs).reason, 'owner-context-unavailable')
  // Expiry: observations older than the bounded window read as missing.
  const future = new Date(2026, 12, 10, 1).getTime()
  const expiredLedger = createPassiveObservationLedger({dataDir:f.dir, withLock:fn => fn(),
    validateDataPath:() => f.dir, now:() => future})
  assert.equal(expiredLedger.read(obs.id, {scope, isCurrent:() => true}), null)
  // Corruption is fail-closed and never silently overwritten.
  const file = join(f.dir, PASSIVE_OBSERVATION_FILE)
  writeFileSync(file, '{"version":1,"observations":[{"id":"broken"}]}\n', 'utf8')
  const before = readFileSync(file, 'utf8')
  assert.equal(f.ledger.record(liveObservation(f, {acoustic:{evidenceId:'acoustic-x'}}).observation).reason,
    'observation-storage-unavailable')
  assert.equal(f.ledger.read(obs.id, {scope, isCurrent:() => true}), null)
  assert.equal(readFileSync(file, 'utf8'), before)
})

test('T05 A02: same revision idempotency; old receipt cannot be claimed after same-condition revision/revoke/reaccept or reload', t => {
  const f = setup(t)
  const first = liveObservation(f).observation
  assert.equal(f.runtime.observe(f.context, first).retained, true)
  assert.equal(f.runtime.observe(f.context, first).duplicate, true)
  const id = f.accept.id
  f.clock(f.now()+1000)
  const revise = f.kernel.change({...f.context,eventId:'quiet-only',request:'今晚静默'},
    {action:'revise',expectedRevision:1,quietUntil:f.now()+3600000,evidence:'今晚静默'})
  assert.equal(revise.ok,true)
  assert.equal(f.runtime.observe(f.context,first).reason,'observation-agreement-stale')
  assert.deepEqual(f.kernel.currentCandidates(f.context,{agreementId:id,revision:2}).candidates,[])
  f.clock(f.now()+1000)
  assert.equal(f.kernel.change({...f.context,eventId:'revoke-new',request:'不用留了'},
    {action:'revoke',expectedRevision:2,evidence:'不用留了'}).ok,true)
  f.clock(f.now()+1000)
  assert.equal(f.kernel.change({...f.context,eventId:'accept-new',request},
    {action:'accept',expectedRevision:3,subject:'空站台',sound:'风声',excludeMusic:true,evidence:request}).ok,true)
  const reopenedLedger = createPassiveObservationLedger({dataDir:f.dir,withLock:fn=>fn(),validateDataPath:()=>f.dir,now:f.now})
  const reopenedRuntime = createPassiveAgreementRuntime({kernel:f.kernel,ledger:reopenedLedger})
  assert.equal(reopenedRuntime.observe(f.context,first).reason,'observation-agreement-stale')
  assert.equal(reopenedRuntime.observe(f.context,{...first,observedAt:f.now()}).reason,'observation-id-conflict')
  assert.deepEqual(f.kernel.currentCandidates(f.context,{agreementId:id,revision:4}).candidates,[])
  const fresh = liveObservation(f,{acoustic:{evidenceId:'fresh-receipt'}}).observation
  assert.equal(reopenedRuntime.observe(f.context,fresh).retained,true)
  assert.equal(reopenedRuntime.observe(f.context,fresh).duplicate,true)
  assert.equal(f.kernel.currentCandidates(f.context,{agreementId:id,revision:4}).candidates.length,1)
})

test('T05 A02: previously unbound v1 rows remain readable without allowing new claims; old verifier timestamps never refresh', t => {
  const f=setup(t)
  const obs=liveObservation(f).observation
  assert.equal(f.ledger.record(obs).ok,true)
  assert.deepEqual(f.ledger.read(obs.id,{scope,isCurrent:()=>true}),obs)
  assert.equal(f.runtime.observe(f.context,obs).reason,'observation-agreement-stale')
  const oldEvidence=evidence({observedAt:f.now()})
  f.clock(f.now()+8*24*3600000)
  const rebuilt=buildLivePassiveObservation({scope,result,proof,evidence:oldEvidence,now:f.now})
  assert.equal(rebuilt.ok,true)
  assert.equal(rebuilt.observation.observedAt,obs.observedAt)
  assert.equal(f.runtime.observe(f.context,rebuilt.observation).reason,'observation-time-invalid')
  assert.equal(buildLivePassiveObservation({scope,result,proof,
    evidence:evidence({observedAt:undefined}),now:f.now}).reason,'observation-time-invalid')
  assert.equal(buildLivePassiveObservation({scope,result,proof,
    evidence:evidence({observedAt:f.now()+1}),now:f.now}).reason,'observation-time-invalid')
})

test('T05 production port binding: planner account tag maps to composite agreement scope, current identity and generations remain mandatory', () => {
  const accountTag='a'.repeat(16)
  const original={accountTag,characterId:'t05-loop',ownerUid:'123456',ownerQQ:'789012',generation:3,policyRevision:4}
  let binding={...original}, current=true
  const deps={accountTag,isCurrent:()=>current,getBinding:()=>binding,scopeOf:agreementScope}
  const context=bindPassiveObservationContext(deps)
  assert.equal(context.scope,scope)
  assert.equal(context.isCurrent(),true)
  assert.equal(bindPassiveObservationContext({...deps,accountTag:scope}),null)
  assert.equal(bindPassiveObservationContext({...deps,accountTag:'b'.repeat(16)}),null)
  for (const change of [{generation:4},{policyRevision:5},{ownerQQ:'789013'},{characterId:'different'},{accountTag:'b'.repeat(16)}]){
    binding={...original,...change}
    assert.equal(context.isCurrent(),false)
  }
  binding={...original}
  current=false
  assert.equal(context.isCurrent(),false)
  assert.equal(bindPassiveObservationContext(deps),null)
})

test('T05 A02: committed receipt can recover the same revision after an interrupted retain, but stale identity cannot write', t => {
  const f=setup(t)
  const obs=liveObservation(f).observation
  const agreementRef={agreementId:f.accept.id,revision:1}
  let checks=0
  assert.equal(f.ledger.record(obs,{agreementRef,isCurrent:()=>++checks<3}).reason,'owner-context-changed')
  assert.equal(f.ledger.read(obs.id,{scope,isCurrent:()=>true}),null)
  assert.ok(!readdirSync(f.dir).includes(PASSIVE_OBSERVATION_FILE))
  assert.equal(f.ledger.record(obs,{agreementRef,isCurrent:f.context.isCurrent}).ok,true)
  assert.deepEqual(f.kernel.currentCandidates(f.context,agreementRef).candidates,[])
  const reopened=createPassiveObservationLedger({dataDir:f.dir,withLock:fn=>fn(),validateDataPath:()=>f.dir,now:f.now})
  assert.equal(createPassiveAgreementRuntime({kernel:f.kernel,ledger:reopened}).observe(f.context,obs).retained,true)
  assert.equal(f.kernel.currentCandidates(f.context,agreementRef).candidates.length,1)
})

// Synthetic reader artifacts, temp-directory kernel. This exercises the real
// production adapter at the account-tag -> agreement-scope boundary, not B站
// playback or an actual acoustic analyzer.
const bindingForTest = () => {
  const channel=createQQChannel()
  channel.bindOwnerTransport({ownerId:'789012',sendOwnerPrivate:async()=>({ok:true})})
  return {accountTag:'a'.repeat(16), characterId:'t05-loop',
    ownerUid:'123456', ownerQQ:'789012', generation:1, policyRevision:1,channel}
}
const freshResult = () => ({...result,observationReceipt:{
  kind:'fresh',phase:'global',accountTag:'a'.repeat(16),bvid:BV}})
function portFixture(t) {
  const f = setup(t)
  let binding = bindingForTest(), readCurrent = true
  const port = createLivePassiveObservationPort({getBinding:()=>binding,runtime:f.runtime,now:f.now})
  return {...f,port,tag:binding.accountTag,
    begin:()=>port.begin(binding.accountTag,()=>readCurrent),
    channel:binding.channel,change:fields=>{binding={...binding,...fields}}, stopRead:()=>{readCurrent=false}}
}
function seal(f,finish,actual,build) {
  const ticket = finish?.beginEvidence()
  if (!ticket) return false
  f.clock(f.now()+1)
  const artifact = build()
  if (!ticket(artifact)) return false
  return finish(actual,proof,artifact)
}
test('T05 production port translates the platform account tag into the captured agreement scope', t=>{
  const f = portFixture(t), actual = freshResult()
  assert.equal(f.tag.length,16)
  assert.equal(scope.length,64)
  const finish = f.begin()
  assert.equal(seal(f,finish,actual,()=>evidence({observedAt:f.now()})),true)
  // The real planner supplies the platform tag, not a caller-defined owner scope.
  assert.equal(f.port.record(actual,{...proof,observationId:'read-1'},f.tag,()=>true).retained,true)
  assert.equal(f.kernel.currentCandidates(f.context,{agreementId:f.accept.id,revision:1}).candidates.length,1)
  assert.equal(f.port.record(actual,proof,f.tag,()=>true).reason,'passive-read-receipt-unavailable')
})
test('T05 exact-result and exact-proof fences reject reconstructed and cross-account results', t=>{
  const f=portFixture(t), actual=freshResult(), finish=f.begin()
  assert.equal(seal(f,finish,actual,()=>evidence({observedAt:f.now()})),true)
  assert.equal(f.port.record({...actual},proof,f.tag,()=>true).reason,'passive-read-receipt-unavailable')
  assert.equal(f.port.record(actual,{...proof,cid:'different'},f.tag,()=>true).reason,'passive-read-receipt-mismatch')
  assert.equal(f.port.record(actual,proof,'b'.repeat(16),()=>true).reason,'passive-read-receipt-mismatch')
  assert.equal(f.port.record(actual,proof,scope,()=>true).reason,'passive-read-receipt-mismatch')
  assert.equal(f.port.record(actual,proof,f.tag,()=>true).retained,true)
})
test('T05 rebind during read, account-generation and policy changes at settlement cannot retain', t=>{
  for(const fields of [{ownerQQ:'789013'},{ownerUid:'123457'},{characterId:'other'},
    {generation:2},{policyRevision:2},{channel:{}},{channel:null},{accountTag:'b'.repeat(16)}]){
    const f=portFixture(t), actual=freshResult(), finish=f.begin()
    f.change(fields)
    assert.equal(seal(f,finish,actual,()=>evidence({observedAt:f.now()})),false)
    assert.equal(f.port.record(actual,proof,f.tag,()=>true).reason,'passive-read-receipt-unavailable')
    assert.equal(readdirSync(f.dir).includes(PASSIVE_OBSERVATION_FILE),false)
  }
  for(const fields of [{ownerQQ:'789013'},{generation:2},{policyRevision:2},{channel:{}}]){
    const f=portFixture(t), actual=freshResult(), finish=f.begin()
    assert.equal(seal(f,finish,actual,()=>evidence({observedAt:f.now()})),true)
    f.change(fields)
    assert.equal(f.port.record(actual,proof,f.tag,()=>true).reason,'life-read-scope-changed')
    assert.equal(readdirSync(f.dir).includes(PASSIVE_OBSERVATION_FILE),false)
  }
})
test('T05 revoked read, serialized metadata, cached/global mismatch and missing acoustic remain unavailable',t=>{
  const f=portFixture(t)
  for(const [receipt,artifact] of [
    [{kind:'cached'},evidence()], [{phase:'focus'},evidence()],
    [{accountTag:'b'.repeat(16)},evidence()], [{},undefined],
  ]){
    const actual=freshResult()
    Object.assign(actual.observationReceipt,receipt)
    assert.equal(seal(f,f.begin(),actual,()=>artifact),false)
    assert.equal(f.port.record(actual,proof,f.tag,()=>true).reason,'passive-read-receipt-unavailable')
  }
  const actual=freshResult()
  assert.equal(seal(f,f.begin(),actual,()=>evidence({observedAt:f.now()})),true)
  f.stopRead()
  assert.equal(f.port.record(actual,proof,f.tag,()=>false).reason,'life-read-scope-changed')
  assert.equal(readdirSync(f.dir).includes(PASSIVE_OBSERVATION_FILE),false)
})

test('T05 completed visual receipt may close the original read gate without revoking settlement',t=>{
  const f=portFixture(t),actual=freshResult(),finish=f.begin()
  assert.equal(seal(f,finish,actual,()=>evidence({observedAt:f.now()})),true)
  // Episode menu no longer offers observe_video after its verified receipt.
  f.stopRead()
  assert.equal(f.port.record(actual,proof,f.tag,()=>true).retained,true)
})
test('T05 cancelled read before completion cannot seal a receipt',t=>{
  const f=portFixture(t),actual=freshResult(),finish=f.begin()
  f.stopRead()
  assert.equal(seal(f,finish,actual,()=>evidence({observedAt:f.now()})),false)
  assert.equal(f.port.record(actual,proof,f.tag,()=>true).reason,'passive-read-receipt-unavailable')
})

test('H07: only new generation of evidence after mid-read revise enters new revision',t=>{
  const f=portFixture(t),actual=freshResult(),finish=f.begin()
  assert.equal(f.kernel.change({...f.context,eventId:'rain',request:'改成雨声'},
    {action:'revise',expectedRevision:1,sound:'雨声',evidence:'改成雨声'}).ok,true)
  f.clock(f.now()+10)
  const ticket=finish.beginEvidence()
  f.clock(f.now()+10)
  const artifact=evidence({evidenceId:'new-rain',observedAt:f.now(),sounds:['雨声']})
  assert.equal(ticket(artifact),true)
  assert.equal(finish(actual,proof,artifact),true)
  const out=f.port.record(actual,proof,f.tag,()=>true)
  assert.equal(out.retained,true)
  assert.equal(out.revision,2)
})
test('H07: evidence issued before revision changes cannot bind or settle in new revision',t=>{
  const f=portFixture(t),actual=freshResult(),finish=f.begin()
  const ticket=finish.beginEvidence()
  f.clock(f.now()+1)
  const artifact=evidence({observedAt:f.now(),sounds:['雨声']})
  assert.equal(ticket(artifact),true)
  assert.equal(f.kernel.change({...f.context,eventId:'rain',request:'改成雨声'},
    {action:'revise',expectedRevision:1,sound:'雨声',evidence:'改成雨声'}).ok,true)
  assert.equal(finish(actual,proof,artifact),false)
  assert.equal(f.port.record(actual,proof,f.tag,()=>true).reason,'passive-read-receipt-unavailable')
  assert.equal(readdirSync(f.dir).includes(PASSIVE_OBSERVATION_FILE),false)
})
test('H07: seal before same-condition revoke and rebuild cannot re-enter new revision',t=>{
  const f=portFixture(t),actual=freshResult(),finish=f.begin()
  assert.equal(seal(f,finish,actual,()=>evidence({observedAt:f.now()})),true)
  assert.equal(f.kernel.change({...f.context,eventId:'revoke',request:'不用留了'},
    {action:'revoke',expectedRevision:1,evidence:'不用留了'}).ok,true)
  assert.equal(f.kernel.change({...f.context,eventId:'reaccept',request},
    {action:'accept',expectedRevision:2,subject:'空站台',sound:'风声',excludeMusic:true,evidence:request}).ok,true)
  assert.equal(f.port.record(actual,proof,f.tag,()=>true).reason,'observation-agreement-stale')
  assert.equal(readdirSync(f.dir).includes(PASSIVE_OBSERVATION_FILE),false)
})
test('H07: old acoustic time and un-ticketed evidence cannot seal a fresh result',t=>{
  const f=portFixture(t),old=evidence({observedAt:f.now()}),finish=f.begin()
  f.clock(f.now()+10)
  const ticket=finish.beginEvidence()
  assert.equal(ticket(old),false)
  assert.equal(finish(freshResult(),proof,old),false)
  const other=f.begin()
  assert.equal(other(freshResult(),proof,evidence({observedAt:f.now()})),false)
})

test('H07: same channel A -> B -> A is detected from actual transport generation',t=>{
  const f=portFixture(t),actual=freshResult(),finish=f.begin()
  assert.equal(seal(f,finish,actual,()=>evidence({observedAt:f.now()})),true)
  f.channel.bindOwnerTransport({ownerId:'789013',sendOwnerPrivate:async()=>({ok:true})})
  f.channel.bindOwnerTransport({ownerId:'789012',sendOwnerPrivate:async()=>({ok:true})})
  assert.equal(f.channel.getOwnerId(),'789012')
  assert.equal(f.port.record(actual,proof,f.tag,()=>true).reason,'life-read-scope-changed')
  assert.equal(readdirSync(f.dir).includes(PASSIVE_OBSERVATION_FILE),false)
})
