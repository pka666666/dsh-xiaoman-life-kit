// R4-VH07 independent acceptance negatives — candidate f1362d746851f9726c258e7598504b3d868f2cfb
// baseline 10500d91d68b29c2de23053006ed30a5e01c387a. Offline / synthetic only.
// Real pinned upstream dsh-dafeiyu-life@2.8.7 helpers (sha256 c7d3a617...357b87) are chained with the
// candidate port so the actual TODO wrapping and visual proof are exercised, not just the port helper.
// No B站, QQ transport, model or acoustic producer is involved: evidence is a synthetic stand-in.
// Lives on the acceptance evidence branch only; it never modifies the candidate's tracked files.
import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync, readdirSync, rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {pathToFileURL} from 'node:url'

// Location-independent resolution. Defaults assume this file lives at
// docs/testing/r4-vh07-evidence/ inside a checkout of the candidate; override with env vars.
//   VH07_CAND_ROOT  – checkout root of candidate f1362d746851f9726c258e7598504b3d868f2cfb
//   VH07_UPSTREAM   – directory containing the extracted pinned lib/ of dsh-dafeiyu-life@2.8.7
//                     (npm pack dsh-dafeiyu-life@2.8.7 && tar -xzf it; use <dir>/package/lib)
import {fileURLToPath} from 'node:url'
import {dirname, resolve} from 'node:path'
const HERE = dirname(fileURLToPath(import.meta.url))
const CAND_ROOT = resolve(process.env.VH07_CAND_ROOT || resolve(HERE, '../../..'))
const UP_LIB = resolve(process.env.VH07_UPSTREAM || resolve(HERE, '../.vh07-upstream/package/lib'))
const CAND = CAND_ROOT + '/overlay/dsh-dafeiyu-life/lib/'
const SHARED = CAND_ROOT + '/shared/'
const UP = UP_LIB + '/'
const load = (root, file) => import(pathToFileURL(root + file).href)

const {agreementScope, createLifeAgreementKernel} = await load(CAND, 'life-agreement-kernel.mjs')
const {PASSIVE_OBSERVATION_FILE, createPassiveObservationLedger} = await load(CAND, 'life-passive-observation-ledger.mjs')
const {createPassiveAgreementRuntime} = await load(CAND, 'life-passive-agreement-runtime.mjs')
const {createLivePassiveObservationPort} = await load(CAND, 'life-passive-observation-source.mjs')
const {createQQChannel} = await load(SHARED, 'qq-bridge-channel.mjs')
const {attachVideoObservationReceipt, carryVideoObservationReceipt, verifyEpisodeVideoVisual} = await load(UP, 'life-episode-video-visual.mjs')
const {completedVideoTodoVisual, settleVideoTodoRead} = await load(UP, 'life-video-episode-evidence.mjs')

const TAG = 'a'.repeat(16), BV = 'BV1xx411c7mD', GALLERY = 'b'.repeat(32), OBS_ID = 'c'.repeat(32)
const SUBJECT = '空站台', REQUEST = '以后碰到空站台只有风声无配乐的素材帮我留一个'
const bindingBase = (channel) => ({accountTag:TAG, characterId:'xiaoman-persona', ownerUid:'123456', ownerQQ:'789012',
  generation:1, policyRevision:3, channel})

function realChannel(ownerId = '789012') {
  const channel = createQQChannel()
  channel.bindOwnerTransport({ownerId, sendOwnerPrivate:async () => ({ok:true})})
  return channel
}

function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), 'r4vh07-'))
  t.after(() => rmSync(dir, {recursive:true, force:true}))
  let now = new Date(2026, 11, 30, 12).getTime()
  const common = {dataDir:dir, withLock:fn => fn(), validateDataPath:() => dir, now:() => now}
  const kernel = createLifeAgreementKernel(common), ledger = createPassiveObservationLedger(common)
  const runtime = createPassiveAgreementRuntime({kernel, ledger})
  let channel = realChannel(), binding = bindingBase(channel)
  const port = createLivePassiveObservationPort({getBinding:() => binding, runtime, now:() => now})
  const ctx = {scope:agreementScope(bindingBase(channel)), isCurrent:() => true}
  const accept = kernel.change({...ctx, eventId:'ev-accept', request:REQUEST},
    {action:'accept', expectedRevision:0, subject:SUBJECT, sound:'风声', excludeMusic:true, evidence:REQUEST})
  assert.equal(accept.ok, true, accept.reason)
  const f = {dir, kernel, ledger, runtime, port, ctx, accept,
    now:() => now, tick:ms => {now += ms},
    rebind:fields => {binding = {...binding, ...fields}},
    swapChannel:ch => {channel = ch; binding = {...binding, channel:ch}},
    channel:() => channel,
    binding:() => binding,
    written:() => readdirSync(dir).includes(PASSIVE_OBSERVATION_FILE),
    candidates:rev => f.kernel.currentCandidates(f.ctx, {agreementId:f.accept.id, revision:rev}).candidates,
    revise:(rev, sound) => f.kernel.change({...f.ctx, eventId:'ev-revise-' + rev, request:'改用' + sound},
      {action:'revise', expectedRevision:rev, sound, evidence:'改用' + sound}),
    revoke:rev => f.kernel.change({...f.ctx, eventId:'ev-revoke-' + rev, request:'不用留了'},
      {action:'revoke', expectedRevision:rev, evidence:'不用留了'}),
    reaccept:rev => f.kernel.change({...f.ctx, eventId:'ev-accept-' + rev, request:REQUEST},
      {action:'accept', expectedRevision:rev, subject:SUBJECT, sound:'风声', excludeMusic:true, evidence:REQUEST})}
  return f
}

// Mirrors executeWatchVideo's real order: begin() before any await, then the receipt is attached
// in-process, then finishPassiveRead seals the exact object with the ticketed evidence.
function lifePayload() {
  return {ok:true, action:'watch', bvid:BV, viewDepth:'standard',
    info:{bvid:BV, title:'空站台 风声', duration:120},
    visual:{ok:true, status:'analyzed', bvid:BV},
    videoEvidence:{verifiedContent:true, sources:[{kind:'decoded_visual_analysis', status:'analyzed',
      timePointsMs:[0, 1000, 2000], cid:'d'.repeat(64)}]},
    perceptionHandoff:{video:{bvid:BV, source:'decoded-public-video', frameCount:3, frameTimesMs:[0, 1000, 2000], modelDescription:'an empty platform'}},
    memoryWrite:{status:'recorded', detailStatus:'recorded', memoryId:'e-' + 'e'.repeat(18)}}
}
const evidenceFor = (sound = '风声', extra = {}) => ({visual:{subjects:[SUBJECT]},
  acoustic:{basis:'verified-acoustic', evidenceId:'ac-' + (sound === '风声' ? 'wind' : 'rain'), bvid:BV, analyzer:'local-acoustic-v1',
    sounds:[sound], musicPresent:false, ...extra}})

function startRead(f, {isReadCurrent = () => true} = {}) {
  const finish = f.port.begin(TAG, isReadCurrent)
  assert.equal(typeof finish, 'function', 'begin() must return a sealer on the legitimate path')
  const payload = lifePayload()
  const proof = verifyEpisodeVideoVisual({result:payload, bvid:BV, depth:'standard'})
  assert.ok(proof, 'real upstream proof must verify')
  attachVideoObservationReceipt(payload, {observationId:OBS_ID, bvid:BV, accountTag:TAG, visual:{status:'analyzed'},
    proof, frameTimesMs:[0, 1000, 2000], visualGalleryId:GALLERY, memoryWrite:{status:'recorded'}, phase:'global'})
  return {finish, payload, proof}
}
// Producer contract: ticket BEFORE generation, clock advances, observedAt = now, close with the exact object.
function generate(f, finish, {sound = '风声', extra = {}, advanceMs = 5, observedAt} = {}) {
  const ticket = finish.beginEvidence()
  if (!ticket) return {ticket:null, closed:false, artifact:null}
  f.tick(advanceMs)
  const artifact = evidenceFor(sound, {observedAt:observedAt ?? f.now(), ...extra})
  return {ticket, artifact, closed:ticket(artifact)}
}
function completedTodo(payload) {
  const settled = settleVideoTodoRead(payload, BV, 'standard')
  return {ok:true, status:'done', item:{id:'todo-1', type:'watch_video', bvid:BV, status:'done', completedAt:1767067200000}, result:settled}
}
const task = {id:'todo-1', type:'watch_video', bvid:BV}
const settle = (f, read) => f.port.record(completedTodo(read.payload).result.data,
  completedVideoTodoVisual(task, completedTodo(read.payload), TAG), TAG, () => true)
// A complete legitimate read+generate+seal.
function sealedRead(f, opts = {}) {
  const read = startRead(f)
  const gen = generate(f, read.finish, opts)
  assert.equal(gen.closed, true, 'legitimate evidence must close the ticket')
  assert.equal(read.finish(read.payload, read.proof, gen.artifact), true, 'legitimate read must seal')
  return {...read, ...gen}
}

// ---------------------------------------------------------------------------
test('VH07-01 legitimate path through the REAL upstream TODO chain + ticket retains once under revision 1', t => {
  const f = fixture(t), read = sealedRead(f)
  const out = settle(f, read)
  assert.equal(out.retained, true, out.reason)
  assert.equal(out.revision, 1)
  assert.equal(f.candidates(1).length, 1)
  assert.equal(settle(f, read).reason, 'passive-read-receipt-unavailable', 'receipt is one-shot')
})

test('VH07-02 beginEvidence is single-shot per read: a second request yields no ticket', t => {
  const f = fixture(t), read = startRead(f)
  const first = read.finish.beginEvidence()
  assert.equal(typeof first, 'function')
  assert.equal(read.finish.beginEvidence(), null, 'second beginEvidence must be refused')
  f.tick(5)
  assert.equal(first(evidenceFor('风声', {observedAt:f.now()})), true)
  assert.equal(read.finish.beginEvidence(), null, 'still refused after the first ticket was consumed')
})

test('VH07-03 the ticket closer is single-shot: a second artifact, or the same one again, is refused', t => {
  const f = fixture(t), read = startRead(f)
  const ticket = read.finish.beginEvidence()
  f.tick(5)
  const a = evidenceFor('风声', {observedAt:f.now()})
  assert.equal(ticket(a), true)
  assert.equal(ticket(a), false, 'same object twice must be refused')
  f.tick(5)
  assert.equal(ticket(evidenceFor('风声', {observedAt:f.now()})), false, 'a fresh artifact must also be refused')
  assert.equal(read.finish(read.payload, read.proof, a), true, 'the first ticket remains valid for its object')
})

test('VH07-04 evidence mutated AFTER closing the ticket cannot seal (artifact snapshot mismatch)', t => {
  const f = fixture(t), read = startRead(f)
  const ticket = read.finish.beginEvidence()
  f.tick(5)
  const art = evidenceFor('风声', {observedAt:f.now()})
  assert.equal(ticket(art), true)
  art.acoustic.sounds = ['雨声']               // tamper after the ticket was bound
  assert.equal(read.finish(read.payload, read.proof, art), false)
  assert.equal(settle(f, read).reason, 'passive-read-receipt-unavailable')
  assert.equal(f.written(), false)
})

test('VH07-05 a COPY of ticketed evidence (spread / structuredClone / JSON) cannot seal', t => {
  const f = fixture(t)
  for (const copy of [a => ({...a}), a => structuredClone(a), a => JSON.parse(JSON.stringify(a))]) {
    const read = startRead(f), ticket = read.finish.beginEvidence()
    f.tick(5)
    const art = evidenceFor('风声', {observedAt:f.now()})
    assert.equal(ticket(art), true)
    assert.equal(read.finish(read.payload, read.proof, copy(art)), false, 'copied evidence has no WeakMap identity')
    assert.equal(f.written(), false)
  }
})

test('VH07-06 a ticket issued to one read cannot seal another read of the same port', t => {
  const f = fixture(t), r1 = startRead(f), r2 = startRead(f)
  const g1 = generate(f, r1.finish)
  assert.equal(g1.closed, true)
  assert.equal(r2.finish(r2.payload, r2.proof, g1.artifact), false, 'cross-read ticket must be refused')
  assert.equal(settle(f, r2).reason, 'passive-read-receipt-unavailable')
  assert.equal(r1.finish(r1.payload, r1.proof, g1.artifact), true, 'the owning read is unaffected')
})

test('VH07-07 agreement REVISED after sealing (same id, revision bump) cannot settle: observation-agreement-stale', t => {
  const f = fixture(t), read = sealedRead(f)
  assert.equal(f.revise(1, '雨声').ok, true)
  assert.equal(settle(f, read).reason, 'observation-agreement-stale')
  assert.equal(f.candidates(2).length, 0)
  assert.equal(f.written(), false)
})

test('VH07-08 agreement REVOKED after sealing (no rebuild) cannot settle and writes nothing', t => {
  const f = fixture(t), read = sealedRead(f)
  assert.equal(f.revoke(1).ok, true)
  const out = settle(f, read)
  assert.equal(out.retained, false)
  assert.equal(out.ok, true)
  assert.equal(out.reason, 'no-active-agreement')
  assert.equal(f.written(), false)
})

test('VH07-09 ticket requested during the revoked window kills the read; a retry after rebuild gets nothing', t => {
  const f = fixture(t), read = startRead(f)
  assert.equal(f.revoke(1).ok, true)
  assert.equal(read.finish.beginEvidence(), null, 'no active agreement -> no ticket')
  assert.equal(f.reaccept(2).ok, true)
  assert.equal(read.finish.beginEvidence(), null, 'beginEvidence is one-shot even after a failed attempt')
  f.tick(5)
  assert.equal(read.finish(read.payload, read.proof, evidenceFor('风声', {observedAt:f.now()})), false)
  assert.equal(f.written(), false)
})

test('VH07-10 [OBSERVATION] same-condition revoke+rebuild mid-read, then a FRESH ticket: actual behaviour', t => {
  // Not covered by the implementer (who only tested seal-before-rebuild). Records what the candidate does
  // when the ticket is requested AFTER a same-condition rebuild, per the owner's mid-read ruling.
  const f = fixture(t), read = startRead(f)
  assert.equal(f.revoke(1).ok, true)
  assert.equal(f.reaccept(2).ok, true)              // same subject/sound/excludeMusic -> revision 3
  f.tick(10)
  const gen = generate(f, read.finish)
  assert.equal(gen.closed, true, 'agreement id is unchanged by rebuild, so a ticket IS issued')
  assert.equal(read.finish(read.payload, read.proof, gen.artifact), true)
  const out = settle(f, read)
  // Observed: retained under the rebuilt revision 3 because the evidence was generated after it took effect.
  assert.equal(out.retained, true, out.reason)
  assert.equal(out.revision, 3)
  assert.equal(f.candidates(3).length, 1)
})

test('VH07-11 revision changes BETWEEN ticket issue and close: the closer refuses (not only at finish)', t => {
  const f = fixture(t), read = startRead(f)
  const ticket = read.finish.beginEvidence()
  assert.equal(f.revise(1, '雨声').ok, true)
  f.tick(5)
  assert.equal(ticket(evidenceFor('雨声', {observedAt:f.now()})), false, 'ticket was bound to revision 1')
  assert.equal(read.finish(read.payload, read.proof, evidenceFor('雨声', {observedAt:f.now()})), false)
  assert.equal(f.written(), false)
})

test('VH07-12 time boundary: observedAt must be a safe integer in (startedAt, now()]', t => {
  const f = fixture(t)
  // Each case: [label, advanceMs after ticket, observedAt relative to (startedAt, now), expected]
  const cases = [
    ['== startedAt',           0, (s, n) => n,          false],
    ['== startedAt (clock advanced)', 5, (s, n) => s,   false],
    ['startedAt+1 < now',      5, (s, n) => s + 1,      true],
    ['== now()',               5, (s, n) => n,          true],
    ['now()+1 (future)',       5, (s, n) => n + 1,      false],
    ['float',                  5, (s, n) => n - 0.5,    false],
    ['string',                 5, (s, n) => String(n),  false],
    ['zero',                   5, (s, n) => 0,          false],
    ['undefined',              5, () => undefined,      false],
  ]
  for (const [label, advance, pick, expected] of cases) {
    const read = startRead(f)
    const ticket = read.finish.beginEvidence()
    const startedAt = f.now()
    f.tick(advance)
    const observedAt = pick(startedAt, f.now())
    const out = ticket(evidenceFor('风声', {observedAt}))
    assert.equal(out, expected, `${label}: observedAt=${String(observedAt)} startedAt=${startedAt} now=${f.now()}`)
  }
})

test('VH07-13 [LIVENESS] a clock that does not advance between ticket and close rejects (strict >)', t => {
  const f = fixture(t), read = startRead(f)
  const ticket = read.finish.beginEvidence()
  assert.equal(ticket(evidenceFor('风声', {observedAt:f.now()})), false, 'observedAt == startedAt is refused')
  assert.equal(f.written(), false)
})

test('VH07-14 begin() with no active agreement yields no sealer; a later begin() after accept works', t => {
  const dir = mkdtempSync(join(tmpdir(), 'r4vh07-noagree-'))
  t.after(() => rmSync(dir, {recursive:true, force:true}))
  const now = () => new Date(2026, 11, 30, 12).getTime()
  const common = {dataDir:dir, withLock:fn => fn(), validateDataPath:() => dir, now}
  const kernel = createLifeAgreementKernel(common), ledger = createPassiveObservationLedger(common)
  const runtime = createPassiveAgreementRuntime({kernel, ledger})
  const channel = realChannel(), binding = bindingBase(channel)
  const port = createLivePassiveObservationPort({getBinding:() => binding, runtime, now})
  assert.equal(port.begin(TAG, () => true), null, 'no agreement -> no sealer')
  const ctx = {scope:agreementScope(binding), isCurrent:() => true}
  assert.equal(kernel.change({...ctx, eventId:'ev', request:REQUEST},
    {action:'accept', expectedRevision:0, subject:SUBJECT, sound:'风声', excludeMusic:true, evidence:REQUEST}).ok, true)
  assert.equal(typeof port.begin(TAG, () => true), 'function', 'a new read after accept gets a sealer')
})

test('VH07-15 beginEvidence after finish is refused; finish is single-shot', t => {
  const f = fixture(t), read = startRead(f)
  const gen = generate(f, read.finish)
  assert.equal(read.finish(read.payload, read.proof, gen.artifact), true)
  assert.equal(read.finish.beginEvidence(), null)
  assert.equal(read.finish(read.payload, read.proof, gen.artifact), false, 'second finish refused')
})

test('VH07-16 channel without transport generation, or never bound (generation 0), yields no sealer', t => {
  const f = fixture(t)
  const dir = mkdtempSync(join(tmpdir(), 'r4vh07-chan-'))
  t.after(() => rmSync(dir, {recursive:true, force:true}))
  for (const channel of [{getOwnerId:() => '789012'}, createQQChannel()]) {
    const binding = {...bindingBase(channel), ownerQQ:'789012'}
    const port = createLivePassiveObservationPort({getBinding:() => binding, runtime:f.runtime, now:f.now})
    assert.equal(port.begin(TAG, () => true), null, channel.getOwnerTransportGeneration ? 'never bound -> generation 0' : 'no method')
  }
})

test('VH07-17 real channel rebind A->B after sealing: late result is life-read-scope-changed', t => {
  const f = fixture(t), read = sealedRead(f)
  f.rebind({channel:realChannel('789013'), ownerQQ:'789013'})
  assert.equal(settle(f, read).reason, 'life-read-scope-changed')
  assert.equal(f.written(), false)
})

test('VH07-18 real channel driven A->B->A on the SAME object BEFORE the ticket: no ticket can be issued', t => {
  const f = fixture(t), read = startRead(f)
  const ch = f.channel()
  ch.bindOwnerTransport({ownerId:'789013', sendOwnerPrivate:async () => ({ok:true})})
  ch.bindOwnerTransport({ownerId:'789012', sendOwnerPrivate:async () => ({ok:true})})
  assert.equal(ch.getOwnerId(), '789012', 'channel is back to A with identical owner fields')
  assert.equal(read.finish.beginEvidence(), null, 'transport generation moved, so the read is no longer current')
  assert.equal(f.written(), false)
})

test('VH07-18b real channel A->B->A between ticket and close, and between close and finish, both refuse', t => {
  const f = fixture(t)
  // Between ticket and close
  let read = startRead(f), ticket = read.finish.beginEvidence()
  const ch = f.channel()
  ch.bindOwnerTransport({ownerId:'789013', sendOwnerPrivate:async () => ({ok:true})})
  ch.bindOwnerTransport({ownerId:'789012', sendOwnerPrivate:async () => ({ok:true})})
  f.tick(5)
  assert.equal(ticket(evidenceFor('风声', {observedAt:f.now()})), false)
  // Between close and finish
  read = startRead(f)
  const gen = generate(f, read.finish)
  assert.equal(gen.closed, true)
  const ch2 = f.channel()
  ch2.bindOwnerTransport({ownerId:'789013', sendOwnerPrivate:async () => ({ok:true})})
  ch2.bindOwnerTransport({ownerId:'789012', sendOwnerPrivate:async () => ({ok:true})})
  assert.equal(read.finish(read.payload, read.proof, gen.artifact), false)
  assert.equal(f.written(), false)
})

test('VH07-19 reload: a sealed result cannot settle on a NEW port instance', t => {
  const f = fixture(t), read = sealedRead(f)
  const port2 = createLivePassiveObservationPort({getBinding:() => bindingBase(realChannel()), runtime:f.runtime, now:f.now})
  const completed = completedTodo(read.payload)
  assert.equal(port2.record(completed.result.data, completedVideoTodoVisual(task, completed, TAG), TAG, () => true).reason,
    'passive-read-receipt-unavailable')
})

test('VH07-20 two interleaved reads on one port seal and settle independently', t => {
  const f = fixture(t), r1 = startRead(f), r2 = startRead(f)
  const g1 = generate(f, r1.finish), g2 = generate(f, r2.finish)
  assert.equal(r1.finish(r1.payload, r1.proof, g1.artifact), true)
  assert.equal(r2.finish(r2.payload, r2.proof, g2.artifact), true)
  assert.equal(settle(f, r1).retained, true)
  assert.equal(settle(f, r2).reason, 'observation-id-conflict', 'same evidenceId with a new observedAt -> A02 id-conflict, not a second candidate')
  assert.equal(f.candidates(1).length, 1)
})

test('VH07-21 no ticket at all: finish refuses even with well-formed evidence (real chain)', t => {
  const f = fixture(t), read = startRead(f)
  f.tick(5)
  assert.equal(read.finish(read.payload, read.proof, evidenceFor('风声', {observedAt:f.now()})), false)
  assert.equal(settle(f, read).reason, 'passive-read-receipt-unavailable')
  assert.equal(f.written(), false)
})

test('VH07-22 A02 retained: re-using an evidenceId with a NEW observedAt in a later read is observation-id-conflict', t => {
  const f = fixture(t), r1 = sealedRead(f)
  assert.equal(settle(f, r1).retained, true)
  f.tick(1000)
  const r2 = sealedRead(f, {extra:{evidenceId:'ac-wind'}})   // same evidenceId, observedAt is now+1005
  assert.equal(settle(f, r2).reason, 'observation-id-conflict', 'old evidence cannot be refreshed with a new time')
  assert.equal(f.candidates(1).length, 1)
})

test('VH07-23 host wrapper that copies the RESULT (carryVideoObservationReceipt) cannot settle even with a valid ticket', t => {
  const f = fixture(t), read = sealedRead(f)
  const copy = carryVideoObservationReceipt(read.payload, {...read.payload, lifeAction:'act', lifeViewDepth:'standard'})
  const completed = completedTodo(copy)
  assert.equal(f.port.record(completed.result.data, completedVideoTodoVisual(task, completed, TAG), TAG, () => true).reason,
    'passive-read-receipt-unavailable')
  assert.equal(f.written(), false)
})
