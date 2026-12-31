// R4-VH07-R2 combination negatives: T05 passive observation × T06 task runner on the same
// process/disk. Candidate d2ac3fcc1e0787f17e69f515a6130497c3826332 (parent #45 f1362d7 + H06 delta).
// Offline / synthetic only. Real candidate modules + real pinned upstream dsh-dafeiyu-life@2.8.7
// helpers (sha256 c7d3a617...357b87). No QQ transport, model, B站 or acoustic producer: T05
// evidence is a synthetic stand-in produced through the REAL ticket/seal chain.
// Lives on the acceptance evidence branch only; never modifies the candidate's tracked files.
//
//   VH07R2_CAND_ROOT – checkout root of the candidate
//   VH07_UPSTREAM    – extracted <dir>/package/lib of dsh-dafeiyu-life@2.8.7
import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync, readdirSync, readFileSync, rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {pathToFileURL} from 'node:url'

const CAND = process.env.VH07R2_CAND_ROOT
const UP_LIB = process.env.VH07_UPSTREAM
if (!CAND || !UP_LIB) throw new Error('set VH07R2_CAND_ROOT and VH07_UPSTREAM')
const mod = p => import(pathToFileURL(join(CAND, p)).href)
const up = p => import(pathToFileURL(join(UP_LIB, p)).href)

const harnessMod = await mod('test/helpers/ab-acceptance-harness.mjs')
const {loadChatBridge, createHarness, waitFor, settle} = harnessMod
const {AsyncTaskRunner} = await mod('overlay/dsh-onebot-qq/lib/async-task-runner.js')
const ChatBridge = await loadChatBridge()
const {agreementScope, createLifeAgreementKernel} = await mod('overlay/dsh-dafeiyu-life/lib/life-agreement-kernel.mjs')
const {PASSIVE_OBSERVATION_FILE, createPassiveObservationLedger} = await mod('overlay/dsh-dafeiyu-life/lib/life-passive-observation-ledger.mjs')
const {createPassiveAgreementRuntime} = await mod('overlay/dsh-dafeiyu-life/lib/life-passive-agreement-runtime.mjs')
const {createLivePassiveObservationPort} = await mod('overlay/dsh-dafeiyu-life/lib/life-passive-observation-source.mjs')
const {createQQChannel} = await mod('shared/qq-bridge-channel.mjs')
const {attachVideoObservationReceipt, verifyEpisodeVideoVisual} = await up('life-episode-video-visual.mjs')
const {completedVideoTodoVisual, settleVideoTodoRead} = await up('life-video-episode-evidence.mjs')

const OWNER = '10001', OTHER = '20002'                       // QQ admins for the T06 runner
const TAG = 'a'.repeat(16), BV = 'BV1xx411c7mD', GALLERY = 'b'.repeat(32), OBS_ID = 'c'.repeat(32)
const SUBJECT = '空站台', REQUEST = '以后碰到空站台只有风声无配乐的素材帮我留一个'
const T05_EVIDENCE_ID = 'ac-wind'

// ---------------------------------------------------------------------------
// T06 side: real ChatBridge.start() (binds fs/observed) + real AsyncTaskRunner.
function makeBus() {
  const map = new Map()
  return {
    on(name, fn) { if (!map.has(name)) map.set(name, new Set()); map.get(name).add(fn); return () => map.get(name)?.delete(fn) },
    emit(name, ...args) { for (const fn of [...(map.get(name) ?? [])]) fn(...args) },
    count(name) { return map.get(name)?.size ?? 0 },
  }
}
async function startedHarness(opts = {}) {
  const dir = await mkdtempSync(join(tmpdir(), 'vh07r2-'))
  const stateFile = opts.stateFile ?? join(dir, 'state.json')
  const h = createHarness(ChatBridge, {timeoutMs: 60_000, stateFile, ...opts})
  const bus = makeBus()
  h.bus = bus
  const origGet = h.deps.ctx.get?.bind(h.deps.ctx)
  h.deps.ctx.get = n => n === 'jobs' ? h.jobs : origGet?.(n)
  h.deps.ctx.on = (name, fn) => bus.on(name, fn)
  h.deps.config.botQQ = 'bot-01'
  Object.assign(h.bridge.registry, {
    chats: new Map(),
    async loadRetired() {}, async loadSwitchable() {}, async loadMapping() {}, silenceWindows: () => [],
  })
  h.bridge.deferred.loadPersisted = async () => {}
  await h.bridge.start()
  await h.bridge.registry.mappingLoaded
  return {h, dir, stateFile, bus}
}
async function beginTask(h, prompt = '修改文件', who = {chatId: 'private:' + OWNER, userId: OWNER}) {
  const acc = await h.command('/task ' + prompt, who)
  assert.equal(acc.ok, true, 'task accepted: ' + JSON.stringify(acc))
  const task = h.task(acc.taskId)
  await waitFor(() => h.records.length >= 1 && h.records[h.records.length - 1].started, {label: 'task agent started'})
  const rec = h.records[h.records.length - 1]
  h.emitTaskEvent(rec, {seq: 1, type: 'turn/start', data: {turn: 1}})
  return {task, rec, session: h.runner.active.get(task.id)?.handle?.agent?.session}
}
function observe(h, session, path, callId, kind = 'present') {
  return h.runner.recordFsObservation(
    {displayPath: path}, {kind, version: 'v-' + path}, {name: 'apply_patch', callId, agent: {session}})
}
async function completeTask(h, rec, task, {toolError = false, text = '已完成。'} = {}) {
  h.emitTaskEvent(rec, {seq: 90, type: 'tool/result', data: {message: {source: {kind: 'tool'}, isError: toolError}}})
  h.emitTaskEvent(rec, {seq: 91, type: 'assistant/message', data: {message: {content: [{type: 'text', text}]}}})
  h.emitTaskEvent(rec, {seq: 92, type: 'turn/end', data: {reason: {kind: 'completed'}}})
  rec.idle.resolve({kind: 'completed'})
  await settle(task._done)
}
async function cancelTaskInFlight(h, rec, task, session, firstReceipt) {
  h.emitTaskEvent(rec, {seq: 2, type: 'tool/call', data: {callId: 'c-part', name: 'apply_patch'}})
  const cancelled = await h.command('/task cancel ' + task.id)
  assert.equal(cancelled.status, 'cancelling')
  if (firstReceipt) assert.equal(observe(h, session, firstReceipt, 'c-part'), true, 'in-flight commit after cancel still leaves a positive receipt')
  h.emitTaskEvent(rec, {seq: 3, type: 'tool/result', data: {message: {source: {kind: 'tool'}, isError: true}}})
  h.emitTaskEvent(rec, {seq: 4, type: 'turn/end', data: {reason: {kind: 'aborted'}}})
  rec.idle.resolve({kind: 'cancelled'})
  await settle(task._done)
}

// ---------------------------------------------------------------------------
// T05 side: real kernel + ledger + runtime + live port + real QQ channel (VH07 shape),
// sharing the SAME data directory as the T06 runner state file.
function realChannel(ownerId = '789012') {
  const channel = createQQChannel()
  channel.bindOwnerTransport({ownerId, sendOwnerPrivate: async () => ({ok: true})})
  return channel
}
const bindingBase = (channel) => ({accountTag: TAG, characterId: 'xiaoman-persona', ownerUid: '123456', ownerQQ: '789012',
  generation: 1, policyRevision: 3, channel})
function t05Fixture(t, dir) {
  let now = new Date(2026, 11, 31, 12).getTime()
  const common = {dataDir: dir, withLock: fn => fn(), validateDataPath: () => dir, now: () => now}
  const kernel = createLifeAgreementKernel(common), ledger = createPassiveObservationLedger(common)
  const runtime = createPassiveAgreementRuntime({kernel, ledger})
  let binding = bindingBase(realChannel())
  const port = createLivePassiveObservationPort({getBinding: () => binding, runtime, now: () => now})
  const ctx = {scope: agreementScope(binding), isCurrent: () => true}
  const accept = kernel.change({...ctx, eventId: 'ev-accept', request: REQUEST},
    {action: 'accept', expectedRevision: 0, subject: SUBJECT, sound: '风声', excludeMusic: true, evidence: REQUEST})
  assert.equal(accept.ok, true, accept.reason)
  return {dir, kernel, ledger, runtime, port, ctx, accept,
    now: () => now, tick: ms => {now += ms},
    rebind: fields => {binding = {...binding, ...fields}},
    channel: () => binding.channel,
    binding: () => binding,
    written: () => readdirSync(dir).includes(PASSIVE_OBSERVATION_FILE),
    ledgerRaw: () => readFileSync(join(dir, PASSIVE_OBSERVATION_FILE), 'utf8'),
    candidates: rev => kernel.currentCandidates(ctx, {agreementId: accept.id, revision: rev}).candidates,
    revise: (rev, sound) => kernel.change({...ctx, eventId: 'ev-revise-' + rev, request: '改用' + sound},
      {action: 'revise', expectedRevision: rev, sound, evidence: '改用' + sound}),
  }
}
function lifePayload() {
  return {ok: true, action: 'watch', bvid: BV, viewDepth: 'standard',
    info: {bvid: BV, title: '空站台 风声', duration: 120},
    visual: {ok: true, status: 'analyzed', bvid: BV},
    videoEvidence: {verifiedContent: true, sources: [{kind: 'decoded_visual_analysis', status: 'analyzed',
      timePointsMs: [0, 1000, 2000], cid: 'd'.repeat(64)}]},
    perceptionHandoff: {video: {bvid: BV, source: 'decoded-public-video', frameCount: 3, frameTimesMs: [0, 1000, 2000], modelDescription: 'an empty platform'}},
    memoryWrite: {status: 'recorded', detailStatus: 'recorded', memoryId: 'e-' + 'e'.repeat(18)}}
}
const evidenceFor = (sound = '风声', extra = {}) => ({visual: {subjects: [SUBJECT]},
  acoustic: {basis: 'verified-acoustic', evidenceId: T05_EVIDENCE_ID, bvid: BV, analyzer: 'local-acoustic-v1',
    sounds: [sound], musicPresent: false, ...extra}})
function startRead(f) {
  const finish = f.port.begin(TAG, () => true)
  assert.equal(typeof finish, 'function', 'begin() must return a sealer on the legitimate path')
  const payload = lifePayload()
  const proof = verifyEpisodeVideoVisual({result: payload, bvid: BV, depth: 'standard'})
  assert.ok(proof, 'real upstream proof must verify')
  attachVideoObservationReceipt(payload, {observationId: OBS_ID, bvid: BV, accountTag: TAG, visual: {status: 'analyzed'},
    proof, frameTimesMs: [0, 1000, 2000], visualGalleryId: GALLERY, memoryWrite: {status: 'recorded'}, phase: 'global'})
  return {finish, payload, proof}
}
function generate(f, finish, {sound = '风声', extra = {}} = {}) {
  const ticket = finish.beginEvidence()
  if (!ticket) return {ticket: null, closed: false, artifact: null}
  f.tick(5)
  const artifact = evidenceFor(sound, {observedAt: f.now(), ...extra})
  return {ticket, artifact, closed: ticket(artifact)}
}
function sealedRead(f, opts = {}) {
  const read = startRead(f)
  const gen = generate(f, read.finish, opts)
  assert.equal(gen.closed, true, 'legitimate evidence must close the ticket')
  assert.equal(read.finish(read.payload, read.proof, gen.artifact), true, 'legitimate read must seal')
  return {...read, ...gen}
}
const task05 = {id: 'todo-1', type: 'watch_video', bvid: BV}
function settleT05(f, read) {
  const completed = {ok: true, status: 'done', item: {id: 'todo-1', type: 'watch_video', bvid: BV, status: 'done', completedAt: 1767067200000},
    result: settleVideoTodoRead(read.payload, BV, 'standard')}
  return f.port.record(completed.result.data, completedVideoTodoVisual(task05, completed, TAG), TAG, () => true)
}
const diskTask = (stateFile, id) => JSON.parse(readFileSync(stateFile, 'utf8')).tasks.find(t => t.id === id)
const notes = (h, id) => h.sent.filter(x => x.text.includes('[' + id + ']')).map(x => x.text)

// ---------------------------------------------------------------------------
// C01  Parallel independence: a running T06 task with receipts while a complete T05 read
//     seals and retains. Neither side's facts appear in the other's store or output.
test('C01 parallel T06 receipts and T05 retention stay in separate stores and outputs', async t => {
  const {h, dir, stateFile, bus} = await startedHarness()
  t.after(() => rmSync(dir, {recursive: true, force: true}))
  const f = t05Fixture(t, dir)
  let rec
  try {
    assert.equal(bus.count('fs/observed'), 1, 'production start() must bind the fs/observed listener')
    const started = await beginTask(h, '并行任务')
    const task = started.task; rec = started.rec
    h.emitTaskEvent(rec, {seq: 2, type: 'tool/call', data: {callId: 'c-par', name: 'apply_patch'}})
    assert.equal(observe(h, started.session, 'dir/a.txt', 'c-par'), true)
    // T05 full read while the T06 task is running
    const read = sealedRead(f)
    const out = settleT05(f, read)
    assert.equal(out.retained, true, out.reason)
    assert.equal(out.revision, 1)
    assert.equal(f.candidates(1).length, 1)
    // T06 task untouched by the T05 read
    assert.equal(task.status, 'running')
    assert.deepEqual(task.effectReceipts.map(r => r.path), ['dir/a.txt'])
    assert.equal(task.effectReceiptCount, 1)
    // Separate stores: the runner state file carries no T05 evidence; the ledger carries no task facts.
    await h.runner.flush()
    const dt = diskTask(stateFile, task.id)
    assert.deepEqual(dt.effectReceipts.map(r => r.path), ['dir/a.txt'])
    for (const k of ['evidenceId', 'acoustic', 'agreementRef', 'observationId', 'bvid']) assert.equal(k in dt, false, 'task record must not carry ' + k)
    const ledger = f.ledgerRaw()
    assert.equal(ledger.includes(task.id), false, 'ledger must not reference the T06 task id')
    assert.equal(ledger.includes('a.txt'), false, 'ledger must not reference T06 receipt paths')
    assert.equal(ledger.includes('effectReceipts'), false, 'ledger must not carry T06 receipts')
    assert.equal(ledger.includes('verified-acoustic'), true, 'ledger holds the T05 observation')
    // T06 completes normally afterwards; its notification carries no T05 content
    await completeTask(h, rec, task, {text: '清单已完成。'})
    assert.equal(task.status, 'completed')
    assert.equal(f.candidates(1).length, 1, 'T05 candidates unchanged by task completion')
    const note = notes(h, task.id).at(-1)
    assert.match(note, /^✅ 后台任务/)
    assert.doesNotMatch(note, /ac-wind|BV1xx|空站台|evidenceId|verified-acoustic|passive-observations/)
    // A T06 notification path is never a T05 ledger entry
    assert.equal(f.ledgerRaw().includes('后台任务'), false)
  } finally { rec?.idle.resolve({kind: 'cancelled'}); await h.runner.stop().catch(() => {}) }
})

// ---------------------------------------------------------------------------
// C02  Partial cancel (T06) at the same time as a T05 retention: the task settles as
//     cancelled/unknown with its positive receipt only; the retention is independent.
test('C02 partial T06 cancel and T05 retention settle independently and honestly', async t => {
  const {h, dir, stateFile} = await startedHarness()
  t.after(() => rmSync(dir, {recursive: true, force: true}))
  const f = t05Fixture(t, dir)
  let rec
  try {
    const started = await beginTask(h, '部分执行后取消')
    const task = started.task; rec = started.rec
    h.conn.connected = false                               // notification offline
    h.emitTaskEvent(rec, {seq: 2, type: 'tool/call', data: {callId: 'c-part', name: 'apply_patch'}})
    assert.equal(observe(h, started.session, 'partial/first.txt', 'c-part'), true)
    // T05 retention happens between the first write and the cancel
    const read = sealedRead(f)
    const out = settleT05(f, read)
    assert.equal(out.retained, true, out.reason)
    assert.equal(task.status, 'running', 'T05 retention does not touch the task')
    // Now cancel; a late in-flight commit still leaves a positive receipt
    await cancelTaskInFlight(h, rec, task, started.session, 'partial/second.txt')
    assert.equal(task.status, 'cancelled')
    assert.equal(task.effectStatus, 'unknown')
    assert.deepEqual(task.effectReceipts.map(r => r.path).sort(), ['partial/first.txt', 'partial/second.txt'])
    assert.equal(notes(h, task.id).length, 0, 'offline: no notification yet')
    assert.equal(f.candidates(1).length, 1, 'T05 candidates unchanged by task cancellation')
    // Restore online and deliver once: receipt paths present, no success/rollback claim, no T05 content
    await h.runner.stop(); h.bridge.unbindTaskFsObservationEvents()
    h.conn.connected = true
    const r2 = new AsyncTaskRunner({adminUsers: [OWNER], stateFile, sendToChat: async (c, txt) => {h.sent.push({chatId: c, text: txt}); return ['m']},
      launchAgent: async () => {throw new Error('must not relaunch')}})
    await r2.start(); await r2.notifyPending(); await r2.notifyPending()
    const delivered = h.sent.filter(x => x.text.includes('[' + task.id + ']'))
    assert.equal(delivered.length, 1)
    assert.match(delivered[0].text, /已取消/)
    assert.match(delivered[0].text, /实际操作结果待核对/)
    assert.match(delivered[0].text, /partial[\/\\]first\.txt/)
    assert.match(delivered[0].text, /partial[\/\\]second\.txt/)
    assert.doesNotMatch(delivered[0].text, /✅|(?<!不能视为)已回滚|尚未开始执行|重新派发|自动重试/)
    assert.doesNotMatch(delivered[0].text, /ac-wind|BV1xx|空站台|verified-acoustic/)
    const dt = diskTask(stateFile, task.id)
    assert.equal(dt.status, 'cancelled')
    assert.equal(dt.effectReceipts.length, 2)
    assert.equal('evidenceId' in dt, false)
  } finally { rec?.idle.resolve({kind: 'cancelled'}); await h.runner.stop().catch(() => {}) }
})

// ---------------------------------------------------------------------------
// C03  Reload: from the same disk a NEW runner and a NEW T05 port instance come up. The task
//     is not re-executed or re-notified; a sealed T05 result cannot settle on the new port.
test('C03 reload: runner does not replay/resend, receipts persist, sealed T05 result is port-bound', async t => {
  const {h, dir, stateFile} = await startedHarness()
  t.after(() => rmSync(dir, {recursive: true, force: true}))
  const f = t05Fixture(t, dir)
  let rec
  try {
    const started = await beginTask(h, '完整执行后重载')
    const task = started.task; rec = started.rec
    h.emitTaskEvent(rec, {seq: 2, type: 'tool/call', data: {callId: 'c-full', name: 'apply_patch'}})
    assert.equal(observe(h, started.session, 'dir/a.txt', 'c-full'), true)
    assert.equal(observe(h, started.session, 'dir/b.txt', 'c-full'), true)
    await completeTask(h, rec, task)
    assert.equal(task.status, 'completed')
    assert.equal(notes(h, task.id).length, 1)
    const read = sealedRead(f)
    assert.equal(settleT05(f, read).retained, true)
    // Reload
    await h.runner.stop(); h.bridge.unbindTaskFsObservationEvents()
    const sent2 = []; let launches = 0
    const r2 = new AsyncTaskRunner({adminUsers: [OWNER], stateFile, sendToChat: async (c, txt) => {sent2.push(txt); return ['m']},
      launchAgent: async () => {launches += 1; throw new Error('must not relaunch')}})
    await r2.start(); await r2.notifyPending(); await r2.notifyPending()
    assert.equal(launches, 0)
    const restored = r2.tasks.get(task.id)
    assert.equal(restored.status, 'completed')
    assert.deepEqual(restored.effectReceipts.map(r => r.path), ['dir/a.txt', 'dir/b.txt'])
    assert.equal(sent2.length, 0, 'already sent-confirmed notification must not repeat')
    // New T05 port instance: the sealed result is bound to the old port's WeakMap
    const port2 = createLivePassiveObservationPort({getBinding: () => bindingBase(realChannel()), runtime: f.runtime, now: f.now})
    const completed = {ok: true, status: 'done', item: {id: 'todo-1', type: 'watch_video', bvid: BV, status: 'done', completedAt: 1767067200000},
      result: settleVideoTodoRead(read.payload, BV, 'standard')}
    assert.equal(port2.record(completed.result.data, completedVideoTodoVisual(task05, completed, TAG), TAG, () => true).reason,
      'passive-read-receipt-unavailable')
    assert.equal(f.candidates(1).length, 1, 'no second candidate after reload')
    // Reload did not merge the two stores
    assert.equal(diskTask(stateFile, task.id).effectReceipts.length, 2)
    assert.equal(f.ledgerRaw().includes(task.id), false)
  } finally { rec?.idle.resolve({kind: 'cancelled'}); await h.runner.stop().catch(() => {}) }
})

// ---------------------------------------------------------------------------
// C04  Identity / account / generation / revision joint fences while a T06 task runs.
test('C04 account transport rebinding fences the T05 read but not the running T06 task; admin revocation cancels the task', async t => {
  const {h, dir, stateFile} = await startedHarness()
  t.after(() => rmSync(dir, {recursive: true, force: true}))
  const f = t05Fixture(t, dir)
  let rec
  try {
    const started = await beginTask(h, '撤权与换号')
    const task = started.task; rec = started.rec
    h.emitTaskEvent(rec, {seq: 2, type: 'tool/call', data: {callId: 'c-rev', name: 'apply_patch'}})
    assert.equal(observe(h, started.session, 'secret-path/private.txt', 'c-rev'), true)
    // (a) QQ owner transport A -> B (account change on the Life side)
    const read = startRead(f)
    f.channel().bindOwnerTransport({ownerId: '789013', sendOwnerPrivate: async () => ({ok: true})})
    assert.equal(f.binding().channel.getOwnerId(), '789013')
    assert.equal(read.finish.beginEvidence(), null, 'transport generation moved: no ticket')
    f.tick(5)
    assert.equal(read.finish(read.payload, read.proof, evidenceFor('风声', {observedAt: f.now()})), false)
    // T06 is unaffected by the Life owner transport: same session still attributes a receipt
    assert.equal(task.status, 'running')
    assert.equal(observe(h, started.session, 'secret-path/second.txt', 'c-rev'), true)
    assert.deepEqual(task.effectReceipts.map(r => r.path), ['secret-path/private.txt', 'secret-path/second.txt'])
    // (b) admin revocation: the running task is cancelled/unknown, notification suppressed
    h.deps.policy.adminUsers = [OTHER]
    await waitFor(() => task.status === 'cancelled' || task.status === 'failed', {timeout: 4000, label: 'revocation cancel'})
    rec.idle.resolve({kind: 'cancelled'})
    await settle(task._done)
    assert.equal(task.status, 'cancelled')
    assert.equal(task.effectStatus, 'unknown')
    assert.equal(task.authorityLost, true)
    assert.equal(notes(h, task.id).length, 0, 'revoked owner must not receive a notification')
    assert.equal(diskTask(stateFile, task.id).delivery, 'blocked')
    // (c) the T05 read that started before the rebind cannot settle: scope changed
    const late = sealedRead(f)                               // a NEW read under account B
    f.rebind({channel: realChannel('789013'), ownerQQ: '789013'})  // ...but the binding now moves back to A
    f.rebind({channel: realChannel('789012'), ownerQQ: '789012'})
    assert.equal(settleT05(f, late).reason, 'life-read-scope-changed')
    assert.equal(f.written(), false)
    // (d) removed owner can no longer query the task or read receipt paths
    const before = h.sent.length
    const q = await h.command('/task status ' + task.id, {chatId: 'private:' + OWNER, userId: OWNER})
    assert.equal(q.ok, false)
    for (const m of h.sent.slice(before)) assert.doesNotMatch(m.text, /secret-path|private\.txt/)
    // (e) other admin can use the runner but cannot read this task's receipts
    const q2 = await h.command('/task status ' + task.id, {chatId: 'private:' + OTHER, userId: OTHER})
    assert.equal(q2.ok, false)
    for (const m of h.sent.slice(before)) assert.doesNotMatch(m.text, /secret-path|private\.txt/)
  } finally { rec?.idle.resolve({kind: 'cancelled'}); await h.runner.stop().catch(() => {}) }
})

// ---------------------------------------------------------------------------
// C05  Agreement revision vs task: revising the T05 agreement never touches the T06 task; a T06
//     receipt object can never be sealed as T05 evidence (cross-domain laundering).
test('C05 agreement revision fences only T05; a T06 effect receipt cannot become T05 evidence', async t => {
  const {h, dir} = await startedHarness()
  t.after(() => rmSync(dir, {recursive: true, force: true}))
  const f = t05Fixture(t, dir)
  let rec
  try {
    const started = await beginTask(h, '约定变更并行')
    const task = started.task; rec = started.rec
    h.emitTaskEvent(rec, {seq: 2, type: 'tool/call', data: {callId: 'c-x', name: 'apply_patch'}})
    assert.equal(observe(h, started.session, 'dir/x.txt', 'c-x'), true)
    const sealed = sealedRead(f)
    // revise the agreement (same id, revision 1 -> 2) while the task runs
    assert.equal(f.revise(1, '雨声').ok, true)
    assert.equal(settleT05(f, sealed).reason, 'observation-agreement-stale')
    assert.equal(f.candidates(2).length, 0)
    assert.equal(f.written(), false)
    assert.equal(task.status, 'running', 'agreement revision does not touch the task')
    assert.deepEqual(task.effectReceipts.map(r => r.path), ['dir/x.txt'])
    // Cross-domain laundering: the T06 receipt is not T05 evidence
    const read2 = startRead(f)
    const ticket = read2.finish.beginEvidence()
    assert.equal(typeof ticket, 'function', 'ticket issued under the new revision')
    f.tick(5)
    const receipt = task.effectReceipts[0]
    const laundered = {...receipt, acoustic: {observedAt: f.now()}}
    // Observation only: the in-process closer is time/revision gated (it may say true); the strict
    // shape gate is the seal. Nothing below may be sealed or retained either way.
    ticket(laundered)
    assert.equal(read2.finish(read2.payload, read2.proof, laundered), false, 'a receipt-shaped object must never seal')
    assert.equal(settleT05(f, read2).reason, 'passive-read-receipt-unavailable')
    // Same with the raw receipt, and with the receipt wrapped as "visual"
    assert.equal(read2.finish(read2.payload, read2.proof, receipt), false)
    assert.equal(read2.finish(read2.payload, read2.proof, {visual: receipt, acoustic: evidenceFor().acoustic}), false)
    assert.equal(f.written(), false)
    assert.equal(f.candidates(2).length, 0)
    // And the T06 task completes normally, still carrying only its own receipt
    await completeTask(h, rec, task)
    assert.equal(task.status, 'completed')
    assert.deepEqual(task.effectReceipts.map(r => r.path), ['dir/x.txt'])
    assert.equal('evidenceId' in task.effectReceipts[0], false)
    assert.equal('acoustic' in task.effectReceipts[0], false)
  } finally { rec?.idle.resolve({kind: 'cancelled'}); await h.runner.stop().catch(() => {}) }
})

// ---------------------------------------------------------------------------
// C06  Two admins, two tasks: B's session observations never reach A's task or A's T05 agreement,
//     and a non-admin cannot start a task while a T05 read is in flight.
test('C06 two-admin task ownership and non-admin rejection are independent of the T05 read', async t => {
  const {h, dir} = await startedHarness()
  t.after(() => rmSync(dir, {recursive: true, force: true}))
  const f = t05Fixture(t, dir)
  let recA, recB
  try {
    const a = await beginTask(h, '管理员A任务', {chatId: 'private:' + OWNER, userId: OWNER})
    const b = await beginTask(h, '管理员B任务', {chatId: 'private:' + OTHER, userId: OTHER})
    recA = a.rec; recB = b.rec
    assert.notEqual(a.session, b.session)
    assert.equal(observe(h, b.session, 'only-b.txt', 'cb'), true)
    assert.equal(observe(h, a.session, 'only-a.txt', 'ca'), true)
    assert.deepEqual(a.task.effectReceipts.map(r => r.path), ['only-a.txt'])
    assert.deepEqual(b.task.effectReceipts.map(r => r.path), ['only-b.txt'])
    assert.equal(a.task.ownerId, OWNER); assert.equal(b.task.ownerId, OTHER)
    // Non-admin private and group admin cannot start a task; nothing launches; the T05 read is unaffected
    const read = startRead(f)
    const n = h.records.length
    for (const [chatId, userId] of [['private:30003', '30003'], ['group:555', OWNER], ['group:555', '30003']]) {
      const r = await h.command('/task 越权', {chatId, userId})
      assert.equal(r.ok, false)
      assert.match(r.error, /仅管理员本人私聊可用/)
    }
    h.bridge.tryHandleCommand('group:555', '/task 群聊越权', OWNER, 'admin')
    await new Promise(r => setTimeout(r, 30))
    assert.equal(h.records.length, n, 'rejected commands must not launch agents')
    // A T05-shaped object is not a filesystem observation target
    assert.equal(h.runner.recordFsObservation(evidenceFor(), {kind: 'present'}, {name: 'apply_patch', callId: 'cz', agent: {session: a.session}}), false)
    assert.equal(h.runner.recordFsObservation({displayPath: 'x'}, {kind: 'present'}, {name: 'apply_patch', callId: 'cz', agent: {session: a.session, accountTag: TAG}}), true)
    // B cannot read A's task or receipts; A cannot read B's
    const before = h.sent.length
    assert.equal((await h.command('/task status ' + a.task.id, {chatId: 'private:' + OTHER, userId: OTHER})).ok, false)
    assert.equal((await h.command('/task status ' + b.task.id, {chatId: 'private:' + OWNER, userId: OWNER})).ok, false)
    for (const m of h.sent.slice(before)) assert.doesNotMatch(m.text, /only-a\.txt|only-b\.txt/)
    // The T05 read still seals and retains under revision 1 (unrelated to either task)
    const gen = generate(f, read.finish)
    assert.equal(read.finish(read.payload, read.proof, gen.artifact), true)
    assert.equal(settleT05(f, read).retained, true)
    for (const tsk of [a.task, b.task]) {
      for (const k of ['evidenceId', 'acoustic', 'agreementRef']) assert.equal(k in tsk, false)
    }
    assert.equal(f.ledgerRaw().includes(OWNER), false); assert.equal(f.ledgerRaw().includes(OTHER), false)
  } finally { recA?.idle.resolve({kind: 'cancelled'}); recB?.idle.resolve({kind: 'cancelled'}); await h.runner.stop().catch(() => {}) }
})

// ---------------------------------------------------------------------------
// C07  Timeout: a T06 task that times out with a receipt settles failed/unknown with the receipt,
//     no success claim; T05 retention in the same window is unaffected.
test('C07 T06 timeout with a receipt settles as failed/unknown; concurrent T05 retention unaffected', async t => {
  const {h, dir} = await startedHarness({timeoutMs: 150})
  t.after(() => rmSync(dir, {recursive: true, force: true}))
  const f = t05Fixture(t, dir)
  let rec
  try {
    const started = await beginTask(h, '超时任务')
    const task = started.task; rec = started.rec
    h.emitTaskEvent(rec, {seq: 2, type: 'tool/call', data: {callId: 'c-to', name: 'apply_patch'}})
    assert.equal(observe(h, started.session, 'timeout/a.txt', 'c-to'), true)
    const read = sealedRead(f)
    assert.equal(settleT05(f, read).retained, true)
    await settle(task._done)
    assert.equal(task.status, 'failed')
    assert.equal(task.effectStatus, 'unknown')
    assert.deepEqual(task.effectReceipts.map(r => r.path), ['timeout/a.txt'])
    const note = notes(h, task.id).at(-1)
    assert.match(note, /执行失败/)
    assert.match(note, /实际操作结果待核对/)
    assert.match(note, /timeout[\/\\]a\.txt/)
    assert.doesNotMatch(note, /✅|(?<!不能视为)已回滚|尚未开始执行/)
    assert.doesNotMatch(note, /ac-wind|BV1xx|verified-acoustic/)
    assert.equal(f.candidates(1).length, 1)
    // Reload: failed/unknown with receipts, reported once, never relaunched
    await h.runner.stop(); h.bridge.unbindTaskFsObservationEvents()
    const sent2 = []; let launches = 0
    const r2 = new AsyncTaskRunner({adminUsers: [OWNER], stateFile: join(dir, 'state.json'), sendToChat: async (c, txt) => {sent2.push(txt); return ['m']},
      launchAgent: async () => {launches += 1; throw new Error('must not relaunch')}})
    await r2.start(); await r2.notifyPending()
    assert.equal(launches, 0)
    assert.equal(r2.tasks.get(task.id).effectReceipts.length, 1)
    assert.equal(sent2.filter(x => x.includes('[' + task.id + ']')).length, 0, 'already sent: no repeat')
  } finally { rec?.idle.resolve({kind: 'cancelled'}); await h.runner.stop().catch(() => {}) }
})

// ---------------------------------------------------------------------------
// C08  Reload into a revoked world: the owner is no longer an admin when the runner restores a
//     terminal task whose notification is still pending. Nothing is delivered; nothing leaks.
test('C08 restore with the owner removed from adminUsers blocks the pending notification', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'vh07r2-revoke-'))
  t.after(() => rmSync(dir, {recursive: true, force: true}))
  const stateFile = join(dir, 'state.json')
  const sent = []
  let hs
  const idle = Promise.withResolvers()
  const runner = new AsyncTaskRunner({adminUsers: [OWNER, OTHER], stateFile,
    sendToChat: async (c, txt) => {sent.push(txt); return ['m']},
    canNotify: () => false,                               // offline while running
    launchAgent: async () => {hs = {id: 's-revoke'}; return {sessionId: 's-revoke', agent: {session: hs}, prepare: async () => {}, start: () => {}, whenIdle: () => idle.promise, cancel: () => {}, dispose: async () => {}}}})
  await runner.start()
  const acc = await runner.handleCommand({chatId: 'private:' + OWNER, userId: OWNER, text: '/task 撤权前任务'})
  const task = runner.tasks.get(acc.taskId)
  await waitFor(() => runner.active.has(task.id), {label: 'active'})
  runner.recordFsObservation({displayPath: 'revoked/secret.txt'}, {kind: 'present', version: 'v1'}, {name: 'apply_patch', callId: 'c-rv', agent: {session: hs}})
  // Same call/path/kind/version twice: deduplicated, never double-counted
  assert.equal(runner.recordFsObservation({displayPath: 'revoked/secret.txt'}, {kind: 'present', version: 'v1'}, {name: 'apply_patch', callId: 'c-rv', agent: {session: hs}}), true)
  assert.equal(task.effectReceipts.length, 1)
  assert.equal(task.effectReceiptCount, 1)
  await runner.handleCommand({chatId: 'private:' + OWNER, userId: OWNER, text: '/task cancel ' + task.id})
  idle.resolve({kind: 'cancelled'})
  await settle(task._done)
  assert.equal(task.status, 'cancelled')
  // Only the acceptance receipt went out; the completion notification is still pending (offline)
  assert.equal(sent.length, 1)
  assert.match(sent[0], /^已接单 T1/)
  assert.doesNotMatch(sent[0], /revoked[\/\\]secret\.txt/)
  await runner.flush()
  await runner.stop()
  assert.equal(diskTask(stateFile, task.id).delivery, 'none', 'pending delivery persisted as not yet attempted')
  // Reload with the owner removed from adminUsers and transport online
  const sent2 = []
  const r2 = new AsyncTaskRunner({adminUsers: [OTHER], stateFile, sendToChat: async (c, txt) => {sent2.push(txt); return ['m']}, launchAgent: async () => {throw new Error('no relaunch')}})
  await r2.start(); await r2.notifyPending(); await r2.notifyPending()
  const restored = r2.tasks.get(task.id)
  assert.equal(restored.status, 'cancelled')
  // Observation: authorityLost is only set for queued tasks at restore; a terminal task is fenced at
  // delivery time by the admin check in _deliverNotification. The fence is what must hold:
  assert.equal(sent2.length, 0, 'pending notification to a non-admin owner must be blocked')
  assert.equal(['blocked', 'suppressed-policy'].includes(restored.delivery), true, 'delivery=' + restored.delivery)
  await r2.flush()
  assert.equal(diskTask(stateFile, task.id).delivery, 'blocked')
  assert.deepEqual(restored.effectReceipts.map(r => r.path), ['revoked/secret.txt'], 'receipts are kept as facts')
  const q = await r2.handleCommand({chatId: 'private:' + OWNER, userId: OWNER, text: '/task status ' + task.id})
  assert.equal(q.ok, false)
  for (const m of sent2) assert.doesNotMatch(m, /revoked[\/\\]secret\.txt/)
})

//// C09  Owner ruling "读中改约": revising the agreement mid-read is allowed, but evidence must be
//     generated AFTER the new revision takes effect, under a ticket obtained after it (a new read,
//     since a ticket is single-shot per read), and must bind to the new revision. Artifacts from the
//     old ticket are refused; a sealed old-revision result is never reused for the new revision.
test('C09 mid-read agreement revision: only post-revision evidence binds to the new revision', async t => {
  const dir = await mkdtempSync(join(tmpdir(), 'vh07r2-rev-'))
  t.after(() => rmSync(dir, {recursive: true, force: true}))
  const f = t05Fixture(t, dir)
  // Read starts under revision 1 and obtains its (single-shot) ticket
  const read1 = startRead(f)
  const oldTicket = read1.finish.beginEvidence()
  assert.equal(typeof oldTicket, 'function')
  assert.equal(read1.finish.beginEvidence(), null, 'a ticket is single-shot per read (VH07-02)')
  f.tick(5)
  const oldArtifact = evidenceFor('风声', {observedAt: f.now()})
  // Agreement is revised mid-read (revision 1 -> 2, same id)
  const revisedAt = f.now()
  assert.equal(f.revise(1, '雨声').ok, true)
  // (negative) the OLD ticket cannot close an artifact after the revision, and the old read can no
  // longer get a fresh ticket
  f.tick(5)
  assert.equal(oldTicket(evidenceFor('风声', {observedAt: f.now()})), false)
  assert.equal(read1.finish.beginEvidence(), null)
  // (positive) a NEW read started after the revision gets a fresh ticket; its evidence is generated
  // after the revision took effect and binds to revision 2
  const read2 = startRead(f)
  const newTicket = read2.finish.beginEvidence()
  assert.equal(typeof newTicket, 'function', 'a fresh ticket after the revision is issued')
  f.tick(5)
  const newArtifact = evidenceFor('雨声', {observedAt: f.now()})
  assert.ok(newArtifact.acoustic.observedAt > revisedAt, 'evidence is observed after the revision')
  assert.equal(newTicket(newArtifact), true)
  // (negative) the OLD artifact (pre-revision time) is not a ticketed artifact of a post-revision
  // read: finish() is single-shot, so this is checked on its own read
  const read3 = startRead(f)
  assert.equal(typeof read3.finish.beginEvidence(), 'function')
  f.tick(5)
  assert.equal(read3.finish(read3.payload, read3.proof, oldArtifact), false)
  // (positive) the new evidence seals and binds to revision 2
  assert.equal(read2.finish(read2.payload, read2.proof, newArtifact), true)
  const out = settleT05(f, read2)
  assert.equal(out.retained, true, out.reason)
  assert.equal(out.revision, 2, 'the observation is bound to the NEW revision')
  assert.equal(f.candidates(2).length, 1)
  assert.equal(f.candidates(2)[0].audioEvidenceId, T05_EVIDENCE_ID)
  // The retained observation itself carries the post-revision sound, and the ledger holds it once
  const ledgerRows = JSON.parse(f.ledgerRaw())
  const observations = Array.isArray(ledgerRows) ? ledgerRows : (ledgerRows.observations ?? Object.values(ledgerRows))
  assert.equal(observations.length, 1)
  assert.deepEqual(observations[0].audio.sounds, ['雨声'])
  assert.equal(observations[0].audio.basis, 'verified-acoustic')
  // (negative) a sealed rev-1 result is stale for rev 2: nothing is reused from the old revision
  const f1 = t05Fixture(t, await mkdtempSync(join(tmpdir(), 'vh07r2-rev1-')))
  const r1 = sealedRead(f1)
  assert.equal(f1.revise(1, '雨声').ok, true)
  assert.equal(settleT05(f1, r1).reason, 'observation-agreement-stale')
  assert.equal(f1.candidates(2).length, 0)
  assert.equal(f1.written(), false)
})