// R4-H08-G3-R2-P residual-risk probes (investigation evidence only; NOT part of the candidate).
// L0: real guarded identity memory, real SQLite outbox, production QQ owner bridge and the
// production OneBot owner-send closure + OutboundPipeline; only the wire RPC and channel I/O
// are replaced. Each probe characterises PR #50 (aed4a98) as-is and, when the tree carries the
// proposed minimal fix (schema >= 3), asserts the fixed behaviour instead. Diagnostics carry the
// measured facts quoted in docs/testing/R4_H08_G3_R2P_RESIDUAL_RISK_20261231.md.
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { pathToFileURL } from 'node:url'
import { createQQOwnerBridgeSandbox } from '../helpers/qq-owner-bridge-runtime-sandbox.mjs'
import { loadFacadeFactory, createFacade, cleanupDir, importOverlayLib } from '../fixtures/prep-t08-t11/load-facade.mjs'
import { loadOutboundSandbox } from '../helpers/onebot-outbound-sandbox.mjs'
import { createQQChannel } from '../../shared/qq-bridge-channel.mjs'
import { QQ_STORE_SCHEMA_VERSION, openQqDurableStore } from '../../overlay/dsh-dafeiyu-life/lib/qq-durable-store.mjs'

const PATCHED = QQ_STORE_SCHEMA_VERSION >= 3
const minute = 60_000
const text = '雨后的散步让我想起小巷里的暖色灯光，这次联想值得留给主人。'
const immediate = () => new Promise(resolve => setImmediate(resolve))
const meta = (h, key) => h.db(d => d.prepare('SELECT value FROM meta WHERE key = ?').get(key)?.value)

async function harness(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'r2p-g3-'))
  const sandbox = await createQQOwnerBridgeSandbox()
  const { createLongTermMemory } = await loadFacadeFactory()
  const facade = createFacade(createLongTermMemory, path.join(root, 'mem'))
  const { createConservativeMemoryGuard } = await importOverlayLib('conservative-memory-guard.mjs')
  let clock = Date.parse('2026-12-30T02:00:00Z'), sender
  const warns = []
  const guard = createConservativeMemoryGuard({ dataDir: path.join(root, 'guard'), now: () => clock })
  const memory = guard.guardLongTermMemory(facade)
  const sent = []
  let bridge
  const open = () => sandbox.module.createQQOwnerBridge({
    dataDir: path.join(root, 'qq'), getConfig: () => ({ masterEnabled: true, qqOwnerProactiveEnabled: true, qqOwnerProactiveCooldownMinutes: 5, qqOwnerProactiveDailyLimit: 5 }),
    getLongTermMemory: () => memory, getMemoryGuard: () => guard, getOwnerId: () => '123456',
    sendOwnerPrivate: args => sender ? sender(args) : (sent.push(args.text), { ok: true }),
    now: () => clock, logger: { warn: m => warns.push(String(m)) },
  })
  bridge = open()
  t.after(() => { try { bridge.close() } catch {} facade.stop(); sandbox.close(); cleanupDir(root) })
  const db = fn => { const d = new DatabaseSync(bridge.status().storeFile); try { return fn(d) } finally { d.close() } }
  const file = path.join(facade.storeDir, 'dafeiyu.json')
  const add = (body = text, n = 1) => {
    const r = memory.addReflectedMemories([{ text: body, candidateIds: ['c-' + String(n).padStart(18, 'a')], sourceKey: 'reflection:' + n }])
    assert.equal(r.added, 1)
    return memory.activeMemories().find(m => m.id === r.rows[0].id)
  }
  assert.equal(bridge.queueProactive('主人，这是先前的一条普通分享。').queued, true)
  assert.equal((await bridge.flushProactive()).sent, 1)
  clock += minute
  const queue = async row => { bridge.notifyLifeReflection([row]); await immediate() }
  return {
    root, get bridge() { return bridge }, memory, facade, file, db, sent, warns, add, queue,
    advance: ms => { clock += ms }, setSender: fn => { sender = fn },
    restart() { bridge.close(); bridge = open() },
    row: id => db(d => d.prepare('SELECT * FROM outbox WHERE id = ?').get(id)),
    rows: () => { const cols = ['id', 'state', 'reason', 'basis', 'text', 'error', 'attempts']; if (PATCHED) cols.push('dispatched_at'); return db(d => d.prepare('SELECT ' + cols.join(', ') + ' FROM outbox ORDER BY created_at').all()) },
    seen: () => db(d => d.prepare('SELECT id, outcome FROM outbox_seen ORDER BY seen_at').all()),
  }
}

// Production closure from overlay/dsh-onebot-qq/lib/index.js, executed unchanged with explicit
// host bindings; the real OutboundPipeline serial queue + sendMsg run, only the RPC is replaced.
async function wireTransport() {
  const { OutboundPipeline } = await loadOutboundSandbox()
  const code = fs.readFileSync(new URL('../../overlay/dsh-onebot-qq/lib/index.js', import.meta.url), 'utf8')
  const start = code.indexOf('const qqSendOwnerPrivate = async'), end = code.indexOf('// 小满 life 自主分享出口', start)
  assert.ok(start >= 0 && end > start)
  const host = { selfId: '987654', connected: true }
  const connection = { get selfId() { return host.selfId } }
  const policy = { lifeOwnerQQ: '123456', adminUsers: ['123456'] }
  let call = async () => ({ message_id: '1' })
  const wire = []
  const pipeline = new OutboundPipeline({ config: { sensitivePatterns: [], textImageThreshold: 0 }, connected: () => host.connected, selfId: () => connection.selfId, log() {}, call: async (...args) => { wire.push(args); return call(...args) } })
  const bridge = { stopping: false, sendToChat: pipeline.sendToChat.bind(pipeline) }
  const fn = new Function('connection', 'policy', 'bridge', 'resolveLifeOwnerId', 'lifeOwnerQQ', 'transportGeneration', code.slice(start, end) + '\nreturn qqSendOwnerPrivate;')(connection, policy, bridge, (id, admins) => admins.includes(id) ? id : '', '123456', 0)
  const channel = createQQChannel(); channel.bindOwnerTransport({ ownerId: '123456', sendOwnerPrivate: fn })
  const body = () => wire.map(w => w[1].message[0].data.text)
  return { pipeline, wire, body, host, bridge, send: channel.sendOwnerPrivate.bind(channel), setCall: fn => { call = fn } }
}

// ---------------------------------------------------------------- A. malformed basis
test('R2P-A1 畸形(非JSON) basis 在 24h 内持续 pending：不退役、不占额度，但周期性占用一次领取并触发 60s retry-wait', async t => {
  const h = await harness(t)
  h.db(d => d.prepare("INSERT INTO outbox(id,text,reason,created_at,basis) VALUES(?,?,?,?,?)").run('malformed', '主人，小满刚才在 life 里有了个新念头，想告诉你：' + text, 'life-reflection', Date.parse('2026-12-30T02:01:00Z'), 'not-json'))
  h.db(d => d.prepare("INSERT INTO outbox(id,text,reason,created_at,basis) VALUES(?,?,?,?,?)").run('wrong-shape', '主人，小满刚才在 life 里有了个新念头，想告诉你：' + text, 'life-reflection', Date.parse('2026-12-30T02:01:01Z'), '["x","abc"]'))
  h.advance(5 * minute)
  let stalls = 0, normalSentAt = null
  h.bridge.queueProactive('主人，这是一条排在后面的普通分享。', { dedupeKey: 'after-malformed' })
  for (let i = 0; i < 1440; i++) { // one flush per simulated minute for 24h
    h.advance(minute)
    const r = await h.bridge.flushProactive()
    if (r.reason === 'basis-unavailable') stalls++
    if (r.sent === 1 && normalSentAt === null) normalSentAt = i + 1
  }
  const m = h.row('malformed'), w = h.row('wrong-shape')
  t.diagnostic(`PATCHED=${PATCHED} malformed=${m ? m.state + '/attempts=' + m.attempts + '/error=' + m.error : 'retired'} wrongShape=${w ? w.state : 'retired'} stalls=${stalls} normalSentAtMinute=${normalSentAt} seen=${JSON.stringify(h.seen().map(s => s.outcome))} dayCount=${meta(h, 'outbox.dayCount')}`)
  assert.equal(h.sent.length, 2, 'only prime + the normal share were delivered; nothing malformed was sent')
  assert.equal(h.seen().filter(s => s.outcome === 'sent').length, 2, 'quota: exactly the two real deliveries were counted')
  assert.equal(w, undefined, 'JSON-parseable but wrong-shape envelope retires as basis-invalid')
  assert.ok(h.seen().some(s => s.outcome === 'basis-invalid'))
  if (PATCHED) {
    assert.equal(m, undefined, 'proposal: syntactically broken envelope retires')
    assert.ok(h.seen().some(s => s.outcome === 'basis-malformed'))
    assert.equal(stalls, 0)
  } else {
    assert.equal(m.state, 'pending'); assert.equal(m.error, 'basis-unavailable')
    assert.ok(m.attempts >= 50, 'claimed every backoff cycle for 24h (attempts=' + m.attempts + ')')
    assert.ok(stalls >= 50, 'each claim of the malformed head costs one flush + a 60s retry-wait (stalls=' + stalls + ')')
    assert.equal(h.seen().some(s => s.id === 'malformed'), false, 'never retired, never recorded in seen')
    assert.equal(h.seen().filter(s => s.outcome !== 'sent').length, 1, 'only the wrong-shape envelope retired; quota unaffected by the malformed row')
  }
})

test('R2P-A2 畸形项只在队列溢出时被当作“最旧 pending”静默删除（无 seen 记录）', async t => {
  const h = await harness(t)
  if (PATCHED) { t.diagnostic('proposal retires malformed basis on first flush; overflow path not applicable'); }
  h.db(d => d.prepare("INSERT INTO outbox(id,text,reason,created_at,basis) VALUES(?,?,?,?,?)").run('malformed', '主人，小满刚才在 life 里有了个新念头，想告诉你：' + text, 'life-reflection', Date.parse('2026-12-30T02:01:00Z'), 'not-json'))
  for (let i = 0; i < 20; i++) assert.equal(h.bridge.queueProactive('主人，普通分享编号' + i, { dedupeKey: 'overflow-' + i }).queued, true)
  const m = h.row('malformed')
  t.diagnostic(`PATCHED=${PATCHED} malformedAfterOverflow=${m ? m.state : 'dropped'} pending=${h.bridge.status().pendingProactive} seen=${JSON.stringify(h.seen().map(s => s.outcome))}`)
  if (PATCHED) assert.equal(m, undefined)
  else { assert.equal(m, undefined, 'OUTBOX_MAX_PENDING=20 evicts the oldest pending row: the malformed head'); assert.equal(h.seen().some(s => s.id === 'malformed'), false) }
})

// ---------------------------------------------------------------- B. crash after RPC submitted
async function crashDuringRpc(t, { dispatched }) {
  const h = await harness(t), row = h.add(), w1 = await wireTransport()
  h.setSender(w1.send); await h.queue(row); h.advance(5 * minute)
  const ledger = [] // stands for the OneBot client's own record of accepted messages
  let release
  if (dispatched) w1.setCall((action, params) => { ledger.push(params.message[0].data.text); return new Promise(() => {}) }) // accepted, receipt never arrives
  else w1.pipeline.enqueue('private:123456', () => new Promise(r => { release = r })) // stuck in the serial queue, RPC never started
  const first = h.bridge.flushProactive()
  await immediate()
  if (!dispatched) { await immediate(); assert.equal(w1.wire.length, 0) }
  // Crash: the process (bridge, pipeline, pending promise) disappears; only SQLite survives.
  h.bridge.close()
  h.advance(11 * minute); h.restart()
  const afterRestart = h.rows()[0]
  h.advance(61_000)
  const w2 = await wireTransport(); h.setSender(w2.send)
  const r2 = await h.bridge.flushProactive()
  // The held queue item is deliberately never released: a crashed process never resumes.
  void release
  return { h, row, ledger, w1, w2, r2, afterRestart }
}

test('R2P-B1 RPC 已被客户端接受后进程崩溃：租约到期重启后同一内容被再次提交，额度双计（候选与 C08 相同）', async t => {
  const { h, ledger, w2, r2, afterRestart } = await crashDuringRpc(t, { dispatched: true })
  const unknown = h.bridge.status().durable.quarantinedUnknown ?? 'n/a'
  t.diagnostic(`PATCHED=${PATCHED} afterRestart=${afterRestart.state}/error=${afterRestart.error}/dispatched_at=${afterRestart.dispatched_at ?? 'n/a'} secondWireCalls=${w2.wire.length} ledger=${ledger.length} dayCount=${meta(h, 'outbox.dayCount')} quarantinedUnknown=${unknown} warns=${JSON.stringify(h.warns)}`)
  assert.equal(ledger.length, 1, 'first submission was accepted before the crash')
  if (PATCHED) {
    assert.equal(afterRestart.state, 'failed'); assert.equal(afterRestart.text, ''); assert.equal(afterRestart.error, 'outcome-unknown')
    assert.equal(w2.wire.length, 0, 'proposal: never re-submitted')
    assert.equal(ledger.length, 1, 'owner receives the reflection exactly once')
    assert.equal(r2.sent ?? 0, 0); assert.ok(['retry-wait', undefined].includes(r2.reason))
    assert.equal(meta(h, 'outbox.dayCount'), '1', 'quota counted the one real delivery only')
    assert.equal(unknown, 1); assert.ok(h.warns.some(w => w.includes('结果未知')))
  } else {
    assert.equal(afterRestart.state, 'pending'); assert.equal(afterRestart.error, 'recovered-stale-lease')
    assert.equal(w2.wire.length, 1, 'candidate: identical content submitted a second time')
    assert.equal(w2.body()[0], ledger[0], 'byte-identical body')
    assert.equal(ledger.length, 1); assert.equal(r2.sent, 1)
    assert.equal(meta(h, 'outbox.dayCount'), '2', 'two deliveries are counted against the daily limit')
    assert.deepEqual(h.seen().map(s => s.outcome), ['sent', 'sent'])
  }
})

test('R2P-B2 对照：RPC 尚未发起即崩溃，重启后安全补发一次（候选与方案一致，不应被方案误伤）', async t => {
  const { h, ledger, w2, r2, afterRestart } = await crashDuringRpc(t, { dispatched: false })
  t.diagnostic(`PATCHED=${PATCHED} afterRestart=${afterRestart.state}/dispatched_at=${afterRestart.dispatched_at ?? 'n/a'} secondWireCalls=${w2.wire.length} dayCount=${meta(h, 'outbox.dayCount')}`)
  assert.equal(afterRestart.state, 'pending')
  assert.equal(w2.wire.length, 1); assert.equal(r2.sent, 1); assert.equal(ledger.length, 0)
  assert.equal(meta(h, 'outbox.dayCount'), '2')
})

// ---------------------------------------------------------------- C. not dispatched but settled as unknown
async function cancelledBeforeRpc(t, mutate, restore) {
  const h = await harness(t), row = h.add(), w = await wireTransport()
  h.setSender(w.send); await h.queue(row); h.advance(5 * minute)
  let release; const hold = new Promise(r => { release = r })
  const barrier = w.pipeline.enqueue('private:123456', () => hold)
  const pending = h.bridge.flushProactive()
  await immediate(); mutate(w)
  release(); await barrier
  const r = await pending
  const after = h.rows()[0]
  const wireBeforeRetry = w.wire.length
  restore?.(w)
  h.advance(31 * minute) // past any backoff
  const retry = await h.bridge.flushProactive()
  return { h, row, w, r, after, retry, wireBeforeRetry }
}

test('R2P-C1 串行等待中账号切换：RPC 未发起，候选却记为 outcome-unknown 并清空正文（分享永久丢失）', async t => {
  const { h, w, r, after, retry, wireBeforeRetry } = await cancelledBeforeRpc(t, x => { x.host.selfId = '111111' }, x => { x.host.selfId = '987654' })
  t.diagnostic(`PATCHED=${PATCHED} first=${r.reason}/${r.error ?? ''} row=${after.state}/textKept=${after.text !== ''}/error=${after.error} wireBeforeRetry=${wireBeforeRetry} retry=${retry.sent ?? retry.reason} dayCount=${meta(h, 'outbox.dayCount')} seen=${JSON.stringify(h.seen().map(s => s.outcome))}`)
  if (PATCHED) {
    assert.equal(r.reason, 'not-dispatched'); assert.match(r.error, /not-dispatched:/)
    assert.equal(after.state, 'pending'); assert.notEqual(after.text, '')
    assert.equal(wireBeforeRetry, 0)
    assert.equal(retry.sent, 1, 'sent exactly once after the account is restored')
    assert.deepEqual(h.seen().map(s => s.outcome), ['sent', 'sent'])
  } else {
    assert.equal(w.wire.length, 0, 'RPC never submitted')
    assert.equal(r.reason, 'outcome-unknown'); assert.equal(after.state, 'failed'); assert.equal(after.text, '')
    assert.equal(retry.sent ?? 0, 0, 'quarantined: never retried, the reflection share is lost')
    assert.equal(h.sent.length, 1)
  }
})

test('R2P-C2 QQ 未连接时 flush：OneBotNotConnectedError 属确定未提交，候选仍记为 outcome-unknown 隔离', async t => {
  const h = await harness(t), row = h.add(), w = await wireTransport()
  h.setSender(w.send); await h.queue(row); h.advance(5 * minute)
  w.host.connected = false
  const r = await h.bridge.flushProactive()
  const after = h.rows()[0]
  const wireBeforeRetry = w.wire.length
  w.host.connected = true; h.advance(31 * minute)
  const retry = await h.bridge.flushProactive()
  t.diagnostic(`PATCHED=${PATCHED} first=${r.reason}/${r.error ?? ''} row=${after.state}/error=${after.error} retry=${retry.sent ?? retry.reason} wireBeforeRetry=${wireBeforeRetry} wireAfterRetry=${w.wire.length}`)
  assert.equal(wireBeforeRetry, 0)
  if (PATCHED) { assert.equal(r.reason, 'not-dispatched'); assert.equal(after.state, 'pending'); assert.equal(retry.sent, 1); assert.equal(w.wire.length, 1) }
  else { assert.equal(r.reason, 'outcome-unknown'); assert.equal(after.state, 'failed'); assert.equal(retry.sent ?? 0, 0) }
})

test('R2P-C3 反向误分类：RPC 已确认送达后账号才切换，候选把已送达记为 outcome-unknown（不占额度）', async t => {
  const h = await harness(t), row = h.add(), w = await wireTransport()
  h.setSender(w.send); await h.queue(row); h.advance(5 * minute)
  const ledger = []
  w.setCall(async (action, params) => { ledger.push(params.message[0].data.text); w.host.selfId = '111111'; return { message_id: 'ok-1' } })
  const r = await h.bridge.flushProactive()
  t.diagnostic(`PATCHED=${PATCHED} result=${r.reason ?? 'sent'}/${r.error ?? ''} ledger=${ledger.length} dayCount=${meta(h, 'outbox.dayCount')} seen=${JSON.stringify(h.seen().map(s => s.outcome))}`)
  assert.equal(ledger.length, 1, 'receipt confirmed delivery before the account changed')
  if (PATCHED) { assert.equal(r.sent, 1); assert.equal(meta(h, 'outbox.dayCount'), '2'); assert.deepEqual(h.seen().map(s => s.outcome), ['sent', 'sent']) }
  else { assert.equal(r.reason, 'outcome-unknown'); assert.equal(meta(h, 'outbox.dayCount'), '1', 'delivered but not counted') }
})

// ---------------------------------------------------------------- D. rollback to C08 with a v2 database
async function rollbackScene(t) {
  const h = await harness(t)
  const r1 = h.add('雨后走过的小路很安静，树叶还挂着水滴。', 1), r2 = h.add('傍晚的风把窗帘吹起来，想起小时候的夏天。', 2)
  await h.queue(r1); await h.queue(r2)
  // r2 is deferred: memory store temporarily unreadable at flush time (kept pending, not retired)
  const original = fs.readFileSync(h.file); fs.renameSync(h.file, h.file + '.offline')
  try { h.advance(5 * minute); assert.equal((await h.bridge.flushProactive()).reason, 'basis-unavailable') } finally { fs.renameSync(h.file + '.offline', h.file) }
  assert.equal(h.bridge.queueProactive('主人，这是回退前排队的一条普通分享。', { dedupeKey: 'rollback-normal' }).queued, true)
  // The owner forgets r1 while v2 is still running; v2 has not flushed since (new actions stopped).
  assert.equal(h.memory.remove(r1.id), true)
  return { h, r1, r2 }
}

test('R2P-D1 全链路回退：C08 生产桥读取 v2 库，不执行依据复核，把已遗忘/暂缓的反思直接发出', async t => {
  const base = process.env.R2P_BASELINE_DIR
  if (!base) { t.skip('R2P_BASELINE_DIR not set'); return }
  const { h, r1, r2 } = await rollbackScene(t)
  const { createQQOwnerBridgeSandbox } = await import(pathToFileURL(path.join(base, 'test/helpers/qq-owner-bridge-runtime-sandbox.mjs')).href)
  h.bridge.close(); h.advance(6 * minute) // stop v2, then downgrade the code on the same data directory
  const old = await createQQOwnerBridgeSandbox()
  t.after(() => old.close())
  const delivered = []
  let oldClock = Date.parse('2026-12-30T02:20:00Z')
  const oldBridge = old.module.createQQOwnerBridge({ dataDir: path.join(h.root, 'qq'), getConfig: () => ({ masterEnabled: true, qqOwnerProactiveEnabled: true, qqOwnerProactiveCooldownMinutes: 5, qqOwnerProactiveDailyLimit: 5 }), getOwnerId: () => '123456', sendOwnerPrivate: async ({ text }) => { delivered.push(text); return { ok: true } }, now: () => oldClock, logger: { warn() {} } })
  for (let i = 0; i < 5 && oldBridge.status().pendingProactive > 0; i++) { await oldBridge.flushProactive(); oldClock += 6 * minute }
  const versionAfterOld = (() => { const d = new DatabaseSync(oldBridge.status().storeFile); try { return d.prepare('PRAGMA user_version').get().user_version } finally { d.close() } })()
  oldBridge.close()
  h.restart() // re-upgrade on the same database
  const versionAfterNew = h.db(d => d.prepare('PRAGMA user_version').get().user_version)
  t.diagnostic(`PATCHED=${PATCHED} oldCodeDelivered=${JSON.stringify(delivered.map(x => x.slice(0, 24)))} user_version(old)=${versionAfterOld} user_version(new)=${versionAfterNew} seen=${JSON.stringify(h.seen().map(s => s.outcome))} warns=${JSON.stringify(h.warns)}`)
  assert.ok(delivered.some(x => x.includes(r1.text.slice(0, 10))), 'C08 sends the reflection whose memory row was deleted (forget decision not honoured across rollback)')
  assert.ok(delivered.some(x => x.includes(r2.text.slice(0, 10))), 'C08 sends the reflection v2 had deferred (basis unavailable at the time)')
  assert.equal(versionAfterOld, 1); assert.equal(versionAfterNew, QQ_STORE_SCHEMA_VERSION)
  if (PATCHED) assert.ok(h.warns.some(w => w.includes('旧版代码')), 'proposal: re-upgrade reports that older code opened the database')
})

test('R2P-D2 方案：回退前执行 drainReflectionsForRollback 后，C08 只发出普通分享，不再触碰任何带依据的反思', async t => {
  if (!PATCHED) { t.skip('proposal not applied in this tree'); return }
  const base = process.env.R2P_BASELINE_DIR
  if (!base) { t.skip('R2P_BASELINE_DIR not set'); return }
  const { h, r1, r2 } = await rollbackScene(t)
  const storeDir = path.dirname(h.bridge.status().storeFile)
  h.bridge.close()
  // Runbook step between "stop v2" and "start C08": stop new actions, retire bound reflections, hand over.
  const store = openQqDurableStore({ dir: storeDir, warn: m => h.warns.push(String(m)) })
  const drained = store.drainReflectionsForRollback({ at: Date.parse('2026-12-30T02:20:00Z') })
  store.close()
  const { createQQOwnerBridgeSandbox } = await import(pathToFileURL(path.join(base, 'test/helpers/qq-owner-bridge-runtime-sandbox.mjs')).href)
  const old = await createQQOwnerBridgeSandbox()
  t.after(() => old.close())
  const delivered = []
  let oldClock = Date.parse('2026-12-30T02:20:00Z')
  const oldBridge = old.module.createQQOwnerBridge({ dataDir: path.join(h.root, 'qq'), getConfig: () => ({ masterEnabled: true, qqOwnerProactiveEnabled: true, qqOwnerProactiveCooldownMinutes: 5, qqOwnerProactiveDailyLimit: 5 }), getOwnerId: () => '123456', sendOwnerPrivate: async ({ text }) => { delivered.push(text); return { ok: true } }, now: () => oldClock, logger: { warn() {} } })
  for (let i = 0; i < 5 && oldBridge.status().pendingProactive > 0; i++) { await oldBridge.flushProactive(); oldClock += 6 * minute }
  oldBridge.close(); h.restart()
  t.diagnostic(`drained=${drained} oldCodeDelivered=${JSON.stringify(delivered.map(x => x.slice(0, 24)))} warns=${JSON.stringify(h.warns)}`)
  assert.equal(drained, 2)
  assert.equal(delivered.length, 1); assert.ok(delivered[0].includes('普通分享'))
  assert.equal(delivered.some(x => x.includes(r1.text.slice(0, 10)) || x.includes(r2.text.slice(0, 10))), false)
  const retired = h.rows().filter(x => x.reason === 'life-reflection')
  assert.equal(retired.length, 2); assert.ok(retired.every(x => x.state === 'failed' && x.text === '' && x.error === 'rollback-retired'))
})
