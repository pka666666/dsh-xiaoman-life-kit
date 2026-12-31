// R4-H08-G3-R2 fixed-candidate probes (L0).
// Real guarded identity memory, real SQLite outbox, production QQ owner bridge,
// production OneBot owner-send closure + OutboundPipeline; only wire RPC and
// host/channel I/O are replaced. No network, no real outbound.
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

const minute = 60_000
const text = '雨后的散步让我想起小巷里的暖色灯光，这次联想值得留给主人。'
const immediate = () => new Promise(resolve => setImmediate(resolve))
const meta = (h, key) => h.db(d => d.prepare('SELECT value FROM meta WHERE key = ?').get(key)?.value)
const reflectionRow = (h, id) => id
  ? h.db(d => d.prepare('SELECT * FROM outbox WHERE id = ?').get(id))
  : h.db(d => d.prepare("SELECT * FROM outbox WHERE reason = 'life-reflection' ORDER BY created_at DESC, rowid DESC LIMIT 1").get())
const outboxRows = h => h.db(d => d.prepare('SELECT id, state, reason, basis, text, error, attempts, dispatched_at FROM outbox ORDER BY created_at, rowid').all())
const seenRows = h => h.db(d => d.prepare('SELECT id, outcome FROM outbox_seen ORDER BY seen_at, rowid').all())

async function harness(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'g3-r2-fix-'))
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
  const options = () => ({
    dataDir: path.join(root, 'qq'),
    getConfig: () => ({ masterEnabled: true, qqOwnerProactiveEnabled: true, qqOwnerProactiveCooldownMinutes: 5, qqOwnerProactiveDailyLimit: 5 }),
    getLongTermMemory: () => memory, getMemoryGuard: () => guard, getOwnerId: () => '123456',
    sendOwnerPrivate: args => sender ? sender(args) : (sent.push(args.text), { ok: true }),
    now: () => clock, logger: { warn: m => warns.push(String(m)) },
  })
  const open = () => sandbox.module.createQQOwnerBridge(options())
  bridge = open()
  const extra = []
  t.after(() => { try { bridge.close() } catch {} for (const b of extra) try { b.close() } catch {} facade.stop(); sandbox.close(); cleanupDir(root) })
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
    options, openSecond() { const b = sandbox.module.createQQOwnerBridge(options()); extra.push(b); return b },
    advance: ms => { clock += ms }, get clock() { return clock }, setSender: fn => { sender = fn },
    restart() { bridge.close(); bridge = open() },
    row: id => reflectionRow({ db }, id),
    rows: () => outboxRows({ db }), seen: () => seenRows({ db }),
  }
}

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
  const pipeline = new OutboundPipeline({
    config: { sensitivePatterns: [], textImageThreshold: 0 },
    connected: () => host.connected,
    selfId: () => connection.selfId,
    log() {},
    call: async (...args) => { wire.push(args); return call(...args) },
  })
  const bridge = { stopping: false, sendToChat: pipeline.sendToChat.bind(pipeline) }
  const fn = new Function('connection', 'policy', 'bridge', 'resolveLifeOwnerId', 'lifeOwnerQQ', 'transportGeneration', code.slice(start, end) + '\nreturn qqSendOwnerPrivate;')(connection, policy, bridge, (id, admins) => admins.includes(id) ? id : '', '123456', 0)
  const channel = createQQChannel(); channel.bindOwnerTransport({ ownerId: '123456', sendOwnerPrivate: fn })
  return { pipeline, wire, host, bridge, send: channel.sendOwnerPrivate.bind(channel), setCall: fn => { call = fn } }
}

// ---------------------------------------------------------------- A. basis failure classes
test('G3-R2-A1 畸形 basis 确定性退役：非 JSON/截断/错形/指纹不符/已删除记忆均不发送、不占额度、不再周期性阻塞队列', async t => {
  const h = await harness(t)
  const deleted = h.add('这条反思对应的记忆稍后会被主人删除。', 2)
  await h.queue(deleted)
  assert.equal(h.memory.remove(deleted.id), true)
  const base = Date.parse('2026-12-30T02:01:00Z')
  const inject = (id, basis, at) => h.db(d => d.prepare("INSERT INTO outbox(id,text,reason,created_at,basis) VALUES(?,?,?,?,?)").run(id, '主人，小满刚才在 life 里有了个新念头，想告诉你：' + text, 'life-reflection', at, basis))
  inject('mal-notjson', 'not-json', base)
  inject('mal-trunc', '["m-ref",', base + 1)
  inject('mal-shape', '["x","abc"]', base + 2)
  inject('bad-fingerprint', JSON.stringify(['m-other', 'f'.repeat(64)]), base + 3)
  h.advance(5 * minute)
  let stalls = 0
  for (let i = 0; i < 90; i++) {
    const r = await h.bridge.flushProactive()
    if (r.reason === 'basis-unavailable') stalls++
    h.advance(minute)
  }
  assert.equal(stalls, 0, 'deterministic invalid rows never stall the queue')
  assert.equal(h.bridge.status().pendingProactive, 0)
  assert.equal(h.rows().length, 0)
  assert.equal(h.sent.length, 1, 'only the prime ordinary share was delivered')
  assert.equal(meta(h, 'outbox.dayCount'), '1', 'retirement consumes no quota')
  const outcomes = h.seen().map(s => s.outcome).sort()
  assert.deepEqual(outcomes, ['basis-invalid', 'basis-invalid', 'basis-invalid', 'basis-malformed', 'basis-malformed', 'sent'])
})

test('G3-R2-A2 暂时读取失败与确定性失效区分：记忆库不可读保持 held 正文、不写 seen、恢复后同一项发送一次', async t => {
  const h = await harness(t), row = h.add()
  await h.queue(row); h.advance(5 * minute)
  const original = fs.readFileSync(h.file)
  fs.renameSync(h.file, h.file + '.offline')
  try {
    assert.equal((await h.bridge.flushProactive()).reason, 'basis-unavailable')
    const held = reflectionRow(h)
    assert.equal(held.state, 'held')
    assert.notEqual(held.text, '')
    assert.equal(h.bridge.status().pendingProactive, 1)
  } finally { fs.renameSync(h.file + '.offline', h.file) }
  assert.equal(h.seen().some(s => String(s.outcome).startsWith('basis-')), false)
  h.advance(61_000)
  assert.equal((await h.bridge.flushProactive()).sent, 1)
  assert.equal(h.sent.length, 2)
  assert.equal(meta(h, 'outbox.dayCount'), '2')
})

// ---------------------------------------------------------------- B. durable dispatch marker & crash boundaries
test('G3-R2-B1 RPC 发起前已落盘 dispatched_at；接受后崩溃重启隔离为结果待确认，不重发、不重计额度、重复启动稳定', async t => {
  const h = await harness(t), row = h.add(), w1 = await wireTransport()
  h.setSender(w1.send); await h.queue(row); h.advance(5 * minute)
  const ledger = []
  let markerAtWire = null
  w1.setCall((action, params) => {
    const current = reflectionRow(h)
    markerAtWire = { state: current.state, dispatched_at: current.dispatched_at }
    ledger.push(params.message[0].data.text)
    return new Promise(() => {})
  })
  const first = h.bridge.flushProactive()
  await immediate(); await immediate()
  assert.equal(w1.wire.length, 1)
  assert.equal(ledger.length, 1)
  assert.equal(markerAtWire.state, 'held')
  assert.ok(markerAtWire.dispatched_at > 0, 'durable marker existed before the wire call')
  h.bridge.close() // crash with receipt missing
  h.advance(11 * minute); h.restart()
  const afterRestart = reflectionRow(h)
  assert.equal(afterRestart.state, 'failed')
  assert.equal(afterRestart.text, '', 'private body is erased once result is unknown')
  assert.equal(afterRestart.error, 'outcome-unknown')
  assert.ok(afterRestart.dispatched_at > 0)
  assert.equal(h.bridge.status().durable.quarantinedUnknown, 1)
  assert.ok(h.warns.some(x => x.includes('结果未知')))
  h.advance(61_000)
  const w2 = await wireTransport(); h.setSender(w2.send)
  const r2 = await h.bridge.flushProactive()
  assert.equal(r2.sent ?? 0, 0)
  assert.equal(w2.wire.length, 0, 'never resent after crash')
  assert.equal(ledger.length, 1)
  assert.equal(meta(h, 'outbox.dayCount'), '1', 'only the one real delivery is counted')
  // Repeated starts stay stable.
  h.restart(); h.advance(10 * minute)
  assert.equal((await h.bridge.flushProactive()).sent ?? 0, 0)
  assert.equal(w2.wire.length, 0)
  assert.equal(h.bridge.status().durable.quarantinedUnknown, 1)
  assert.equal(h.bridge.status().pendingProactive, 0)
  assert.equal(reflectionRow(h).state, 'failed')
  void first
})

test('G3-R2-B2 未发起即崩溃：dispatched_at=0 的过期 held 恢复后等待退避并安全补发恰好一次', async t => {
  const h = await harness(t), row = h.add(), w1 = await wireTransport()
  h.setSender(w1.send); await h.queue(row); h.advance(5 * minute)
  let release
  w1.pipeline.enqueue('private:123456', () => new Promise(r => { release = r }))
  const first = h.bridge.flushProactive()
  await immediate(); await immediate()
  assert.equal(w1.wire.length, 0)
  assert.equal(reflectionRow(h).dispatched_at, 0)
  h.bridge.close()
  h.advance(11 * minute); h.restart()
  const afterRestart = reflectionRow(h)
  assert.equal(afterRestart.state, 'held')
  assert.equal(afterRestart.dispatched_at, 0)
  assert.equal(afterRestart.error, 'recovered-stale-lease')
  assert.equal(h.bridge.status().durable.quarantinedUnknown, 0)
  assert.equal(reflectionRow(h).text.length > 0, true)
  h.advance(61_000)
  const w2 = await wireTransport(); h.setSender(w2.send)
  const r2 = await h.bridge.flushProactive()
  assert.equal(r2.sent, 1)
  assert.equal(w2.wire.length, 1, 'retried once after crash before dispatch')
  assert.equal(meta(h, 'outbox.dayCount'), '2')
  void release; void first
})

test('G3-R2-B3 崩溃发生在标记写入后、RPC 前（保守未知）：不重发，不伪造成功/失败', () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'g3-r2-marker-'))
  try {
    let t = 1000
    const id = 'mark-then-crash'
    const basis = '["m-1","' + 'b'.repeat(64) + '"]'
    let s = openQqDurableStore({ dir: d, now: () => t, leaseMs: 1000, retryMs: 2000 })
    assert.equal(s.enqueueOutbox({ id, text: '主人，小满刚才在 life 里有了个新念头，想告诉你：标记后崩溃。', reason: 'life-reflection', basis, at: t }).queued, true)
    assert.equal(s.claimNextOutbox({ at: t }).id, id)
    assert.equal(s.markOutboxDispatched(id, { at: t + 1 }), true)
    s.close() // crash before wire call
    t += 5000
    s = openQqDurableStore({ dir: d, now: () => t, leaseMs: 1000, retryMs: 2000 })
    assert.equal(s.stats().quarantinedOnOpen, 1)
    assert.equal(s.stats().quarantinedUnknown, 1)
    assert.equal(s.outboxError(id), 'outcome-unknown')
    assert.equal(s.claimNextOutbox({ at: t + 100_000 }), null)
    s.close()
  } finally { cleanupDir(d) }
})

// ---------------------------------------------------------------- C. not-dispatched / delivered / unknown
async function queuedWithBarrier(t) {
  const h = await harness(t), row = h.add(), w = await wireTransport()
  h.setSender(w.send); await h.queue(row); h.advance(5 * minute)
  let release; const hold = new Promise(r => { release = r })
  const barrier = w.pipeline.enqueue('private:123456', () => hold)
  const pending = h.bridge.flushProactive()
  await immediate()
  const mutateAndRelease = async fn => { fn?.(w); release(); await barrier; return pending }
  return { h, row, w, pending, mutateAndRelease }
}

test('G3-R2-C1 串行等待中账号切换：RPC 未发起，判为 not-dispatched 保留正文；恢复后发送一次并计额度', async t => {
  const { h, w, pending, mutateAndRelease } = await queuedWithBarrier(t)
  const r = await mutateAndRelease(x => { x.host.selfId = '111111' })
  assert.equal(w.wire.length, 0, 'no RPC before account change')
  assert.equal(r.reason, 'not-dispatched')
  assert.match(r.error, /not-dispatched:/)
  const after = reflectionRow(h)
  assert.equal(after.state, 'held'); assert.notEqual(after.text, ''); assert.equal(after.dispatched_at, 0)
  w.host.selfId = '987654'; h.advance(61_000)
  assert.equal((await h.bridge.flushProactive()).sent, 1)
  assert.equal(w.wire.length, 1)
  assert.equal(meta(h, 'outbox.dayCount'), '2')
  assert.deepEqual(h.seen().map(s => s.outcome), ['sent', 'sent'])
})

test('G3-R2-C2 未连接/宿主停止：确定未提交 not-dispatched，保留正文可重试', async t => {
  const { h, w, pending, mutateAndRelease } = await queuedWithBarrier(t)
  const r = await mutateAndRelease(x => { x.bridge.stopping = true })
  assert.equal(w.wire.length, 0)
  assert.equal(r.reason, 'not-dispatched')
  assert.match(r.error, /not-dispatched:/)
  assert.equal(reflectionRow(h).state, 'held')
  assert.notEqual(reflectionRow(h).text, '')
  w.bridge.stopping = false; h.advance(61_000)
  assert.equal((await h.bridge.flushProactive()).sent, 1)
  assert.equal(w.wire.length, 1)

  // Not connected case (fresh row).
  const row2 = h.add('第二条反思在断线期间不应被隔离丢失。', 2)
  await h.queue(row2); h.advance(6 * minute)
  w.host.connected = false
  const r2 = await h.bridge.flushProactive()
  assert.equal(w.wire.length, 1)
  assert.equal(r2.reason, 'not-dispatched')
  assert.match(r2.error, /OneBotNotConnectedError/)
  assert.equal(h.bridge.status().pendingProactive, 1)
  w.host.connected = true; h.advance(61_000)
  assert.equal((await h.bridge.flushProactive()).sent, 1)
  assert.equal(w.wire.length, 2)
})

test('G3-R2-C3 回执确认送达后账号切换：按已送达结算并计额度，不降级为未知', async t => {
  const h = await harness(t), row = h.add(), w = await wireTransport()
  h.setSender(w.send); await h.queue(row); h.advance(5 * minute)
  const ledger = []
  w.setCall(async (action, params) => { ledger.push(params.message[0].data.text); w.host.selfId = '111111'; return { message_id: 'ok-1' } })
  const r = await h.bridge.flushProactive()
  assert.equal(ledger.length, 1)
  assert.equal(r.sent, 1)
  assert.equal(meta(h, 'outbox.dayCount'), '2')
  assert.deepEqual(h.seen().map(s => s.outcome), ['sent', 'sent'])
  assert.equal(reflectionRow(h), undefined)
})

test('G3-R2-C4 回执缺少 message_id 或空/无 RPC：结果未知隔离或确定未提交，不伪造成功', async t => {
  const h = await harness(t), row = h.add(), w = await wireTransport()
  h.setSender(w.send); await h.queue(row); h.advance(5 * minute)
  let calls = 0
  w.setCall(async () => { calls++; return {} })
  const r = await h.bridge.flushProactive()
  assert.equal(calls, 1)
  assert.equal(r.reason, 'outcome-unknown')
  const after = reflectionRow(h)
  assert.equal(after.state, 'failed'); assert.equal(after.text, ''); assert.equal(after.error, 'outcome-unknown')
  assert.equal(meta(h, 'outbox.dayCount'), '1')
  h.advance(31 * minute)
  assert.equal((await h.bridge.flushProactive()).sent ?? 0, 0)
  assert.equal(calls, 1)
  // Direct transport precheck and no-RPC path are deterministically not-dispatched.
  const empty = await w.send({ text: '   ' })
  assert.equal(empty.notDispatched, true); assert.match(empty.error, /not-dispatched:empty-message/)
  const noRpc = await w.send({ text: '[[reply:mid]]' })
  assert.equal(w.wire.length, 1, 'no wire call for reply-only/empty normalized body')
  assert.equal(noRpc.notDispatched, true); assert.match(noRpc.error, /not-dispatched:no-rpc/)
})

// ---------------------------------------------------------------- D. storage failures, late receipts, duplicate starts
test('G3-R2-D1 发起前标记写入失败：绝不发起 RPC，保留 held 正文；故障恢复后恰好发送一次', async t => {
  const h = await harness(t), row = h.add(), w = await wireTransport()
  h.setSender(w.send); await h.queue(row); h.advance(5 * minute)
  h.db(d => d.exec("CREATE TRIGGER fail_dispatch_marker BEFORE UPDATE OF dispatched_at ON outbox WHEN NEW.dispatched_at > 0 BEGIN SELECT RAISE(ABORT, 'simulated-marker-write-failure'); END"))
  const r = await h.bridge.flushProactive()
  assert.equal(r.reason, 'not-dispatched')
  assert.match(r.error, /simulated-marker-write-failure/)
  assert.equal(w.wire.length, 0, 'no RPC may be started when the durable marker cannot be written')
  const after = reflectionRow(h)
  assert.equal(after.state, 'held'); assert.notEqual(after.text, ''); assert.equal(after.dispatched_at, 0)
  assert.equal(meta(h, 'outbox.dayCount'), '1')
  h.db(d => d.exec('DROP TRIGGER fail_dispatch_marker'))
  h.advance(61_000)
  assert.equal((await h.bridge.flushProactive()).sent, 1)
  assert.equal(w.wire.length, 1)
  assert.equal(meta(h, 'outbox.dayCount'), '2')
})

test('G3-R2-D2 已确认送达但本地结算落库失败：保守保留 outcome-unknown，不重发、不虚增额度', async t => {
  const h = await harness(t), row = h.add(), w = await wireTransport()
  h.setSender(w.send); await h.queue(row); h.advance(5 * minute)
  const ledger = []
  w.setCall(async (action, params) => { ledger.push(params.message[0].data.text); return { message_id: 'confirmed-storage-fail' } })
  h.db(d => d.exec("CREATE TRIGGER fail_complete_delete BEFORE DELETE ON outbox WHEN OLD.reason = 'life-reflection' BEGIN SELECT RAISE(ABORT, 'simulated-settle-delete-failure'); END"))
  const r = await h.bridge.flushProactive()
  assert.equal(w.wire.length, 1); assert.equal(ledger.length, 1)
  assert.equal(r.reason, 'outcome-unknown')
  const after = reflectionRow(h)
  assert.equal(after.state, 'failed'); assert.equal(after.text, ''); assert.equal(after.error, 'outcome-unknown')
  assert.equal(meta(h, 'outbox.dayCount'), '1')
  assert.deepEqual(h.seen().map(s => s.outcome), ['sent'])
  h.db(d => d.exec('DROP TRIGGER fail_complete_delete'))
  h.advance(31 * minute)
  assert.equal((await h.bridge.flushProactive()).sent ?? 0, 0)
  assert.equal(w.wire.length, 1)
})

test('G3-R2-D3 迟到回执不能改写已隔离未知行或重复计额度', async t => {
  const h = await harness(t), row = h.add(), w = await wireTransport()
  h.setSender(w.send); await h.queue(row); h.advance(5 * minute)
  const ledger = []
  let release
  w.setCall((action, params) => { ledger.push(params.message[0].data.text); return new Promise(r => { release = r }) })
  const pending = h.bridge.flushProactive()
  await immediate(); assert.equal(w.wire.length, 1)
  // Second bridge opens after lease expiry and quarantines the in-flight row.
  h.advance(11 * minute)
  const b2 = h.openSecond()
  assert.equal(b2.status().durable.quarantinedUnknown, 1)
  assert.equal(b2.status().pendingProactive, 0)
  // Late receipt arrives at the original sender after recovery already settled it.
  release({ message_id: 'late-ok' })
  const r = await pending
  assert.equal(r.sent ?? 0, 0, 'late receipt must not report a new success')
  assert.equal(r.reason, 'outcome-unknown')
  const after = reflectionRow(h)
  assert.equal(after.state, 'failed'); assert.equal(after.text, ''); assert.equal(after.error, 'outcome-unknown')
  assert.equal(meta(h, 'outbox.dayCount'), '1', 'quota counted only the prime share')
  assert.deepEqual(h.seen().map(s => s.outcome), ['sent'], 'no late seen written')
  assert.equal(ledger.length, 1)
  b2.close()
})

test('G3-R2-D4 并发/重复启动同一数据目录：只领取一次、只发起一次 RPC、只计一次额度', async t => {
  const h = await harness(t), row = h.add(), w = await wireTransport()
  h.setSender(w.send); await h.queue(row); h.advance(5 * minute)
  const b2 = h.openSecond()
  const [r1, r2] = await Promise.all([h.bridge.flushProactive(), b2.flushProactive()])
  assert.equal(w.wire.length, 1, 'claim transaction prevents duplicate submit')
  assert.equal((r1.sent || 0) + (r2.sent || 0), 1)
  assert.equal(meta(h, 'outbox.dayCount'), '2')
  assert.equal(h.rows().length, 0)
  b2.close()
})

// ---------------------------------------------------------------- E. rollback protection (real C08 code tree)
async function baselineBridge(dataDir, clockRef, delivered, warns) {
  const base = process.env.R2P_BASELINE_DIR
  const mod = await import(pathToFileURL(path.join(base, 'test/helpers/qq-owner-bridge-runtime-sandbox.mjs')).href)
  const sb = await mod.createQQOwnerBridgeSandbox()
  const bridge = sb.module.createQQOwnerBridge({
    dataDir,
    getConfig: () => ({ masterEnabled: true, qqOwnerProactiveEnabled: true, qqOwnerProactiveCooldownMinutes: 5, qqOwnerProactiveDailyLimit: 5 }),
    getOwnerId: () => '123456',
    sendOwnerPrivate: async ({ text: body }) => { delivered.push(body); return { ok: true } },
    now: () => clockRef.t,
    logger: { warn: m => warns.push(String(m)) },
  })
  return { bridge, close: () => { try { bridge.close() } catch {} sb.close() } }
}

test('G3-R2-E1 真实 C08 全链路回退：held 反思对旧版自动不可见；重开告警并按删除决定复核，不重发已删除内容', async t => {
  const base = process.env.R2P_BASELINE_DIR
  if (!base) { t.skip('R2P_BASELINE_DIR not set'); return }
  const h = await harness(t)
  const r1 = h.add('雨后走过的小路很安静，树叶还挂着水滴。', 1), r2 = h.add('傍晚的风把窗帘吹起来，想起小时候的夏天。', 2)
  await h.queue(r1); await h.queue(r2)
  const original = fs.readFileSync(h.file); fs.renameSync(h.file, h.file + '.offline')
  try { h.advance(5 * minute); assert.equal((await h.bridge.flushProactive()).reason, 'basis-unavailable') } finally { fs.renameSync(h.file + '.offline', h.file) }
  assert.equal(h.bridge.queueProactive('主人，这是回退前排队的一条普通分享。', { dedupeKey: 'rollback-normal' }).queued, true)
  assert.equal(h.memory.remove(r1.id), true)
  assert.equal(h.bridge.status().pendingProactive, 3)
  assert.equal(h.rows().filter(x => x.reason === 'life-reflection').every(x => x.state === 'held'), true)
  const dataDir = path.join(h.root, 'qq'), storeFile = h.bridge.status().storeFile
  h.bridge.close(); h.advance(6 * minute)

  const delivered = [], oldWarns = []
  const old = await baselineBridge(dataDir, { t: h.clock + 10 * minute }, delivered, oldWarns)
  t.after(() => old.close())
  for (let i = 0; i < 5 && old.bridge.status().pendingProactive > 0; i++) { await old.bridge.flushProactive(); h.advance(6 * minute) }
  assert.equal(delivered.length, 1)
  assert.ok(delivered[0].includes('普通分享'))
  assert.equal(delivered.some(x => x.includes(r1.text.slice(0, 10)) || x.includes(r2.text.slice(0, 10))), false, 'old code cannot replay held reflections')
  const oldPending = old.bridge.status().pendingProactive
  old.close()
  assert.equal(oldPending, 0, 'old code sees no pending reflection rows')
  const rawAfterOld = new DatabaseSync(storeFile)
  assert.equal(rawAfterOld.prepare('PRAGMA user_version').get().user_version, 1)
  const heldRows = rawAfterOld.prepare("SELECT state,text FROM outbox WHERE reason='life-reflection' ORDER BY created_at").all()
  rawAfterOld.close()
  assert.equal(heldRows.length, 2)
  assert.ok(heldRows.every(x => x.state === 'held' && x.text !== ''))

  h.restart()
  assert.ok(h.warns.some(w => w.includes('旧版代码')))
  assert.equal(h.db(d => d.prepare('PRAGMA user_version').get().user_version), QQ_STORE_SCHEMA_VERSION)
  h.advance(20 * minute)
  const retire = await h.bridge.flushProactive()
  assert.equal(retire.skipped, 'basis-no-longer-valid'); assert.equal(retire.sent, 0)
  h.advance(61_000)
  const send = await h.bridge.flushProactive()
  assert.equal(send.sent, 1)
  assert.equal(h.sent.some(x => x.includes(r1.text.slice(0, 10))), false, 'deleted memory reflection never sent by fixed path either')
  assert.equal(h.sent.filter(x => x.includes(r2.text.slice(0, 10))).length, 1)
  const seen = h.seen()
  assert.equal(seen.some(s => s.outcome === 'basis-invalid'), true)
  assert.equal(seen.filter(s => s.outcome === 'sent').length, 2)
  assert.equal(seen.filter(s => s.outcome === 'legacy').length, 1)
})

test('G3-R2-E2 残余边界说明：未经 v3 迁移的 v2 库直接回退 C08 仍会发出待发反思（正式回退协议待裁定）', async t => {
  const base = process.env.R2P_BASELINE_DIR
  if (!base) { t.skip('R2P_BASELINE_DIR not set'); return }
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'g3-r2-v2rollback-'))
  t.after(() => cleanupDir(root))
  const dir = path.join(root, 'qq', 'memory-policy'); fs.mkdirSync(dir, { recursive: true })
  const db = new DatabaseSync(path.join(dir, 'qq-bridge.sqlite'))
  db.exec(`
    PRAGMA user_version = 2;
    CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE owner_journal (id INTEGER PRIMARY KEY AUTOINCREMENT, turn_key TEXT NOT NULL UNIQUE, at INTEGER NOT NULL, message_id TEXT NOT NULL DEFAULT '', user_hash TEXT NOT NULL DEFAULT '', redacted INTEGER NOT NULL DEFAULT 0, categories TEXT NOT NULL DEFAULT '[]', user_text TEXT, assistant_text TEXT, fact_json TEXT, analysis_json TEXT, created_at INTEGER NOT NULL);
    CREATE TABLE group_journal (id INTEGER PRIMARY KEY AUTOINCREMENT, group_id TEXT NOT NULL, at INTEGER NOT NULL, redacted INTEGER NOT NULL DEFAULT 0, categories TEXT NOT NULL DEFAULT '[]', user_text TEXT, assistant_text TEXT, created_at INTEGER NOT NULL);
    CREATE TABLE outbox (id TEXT PRIMARY KEY, text TEXT NOT NULL, reason TEXT NOT NULL DEFAULT '', created_at INTEGER NOT NULL, state TEXT NOT NULL DEFAULT 'pending' CHECK (state IN ('pending','sending','sent','failed')), attempts INTEGER NOT NULL DEFAULT 0, last_attempt_at INTEGER NOT NULL DEFAULT 0, next_attempt_at INTEGER NOT NULL DEFAULT 0, lease_until INTEGER NOT NULL DEFAULT 0, sent_at INTEGER NOT NULL DEFAULT 0, error TEXT NOT NULL DEFAULT '', basis TEXT NOT NULL DEFAULT '');
    CREATE TABLE outbox_seen (id TEXT PRIMARY KEY, seen_at INTEGER NOT NULL, outcome TEXT NOT NULL DEFAULT 'legacy');
  `)
  db.prepare("INSERT INTO outbox(id,text,reason,created_at,state,basis) VALUES(?,?,?,?,?,?)").run('v2-pending', '主人，小满刚才在 life 里有了个新念头，想告诉你：v2 待发反思。', 'life-reflection', 1000, 'pending', '["m-del","' + 'c'.repeat(64) + '"]')
  db.prepare("INSERT INTO meta(key,value) VALUES('outbox.lastAttemptAt','0')").run()
  db.close()
  const delivered = [], warns = []
  const clockRef = { t: 2_000_000 }
  const old = await baselineBridge(path.join(root, 'qq'), clockRef, delivered, warns)
  t.after(() => old.close())
  await old.bridge.flushProactive()
  old.close()
  // Characterization only: no code change can retroactively protect a database
  // that never ran v3. The formal rollback protocol must require pausing writes,
  // opening/draining via v3 before handing control back to C08.
  t.diagnostic('v2 direct rollback delivered=' + JSON.stringify(delivered.map(x => x.slice(0, 20))))
  assert.equal(delivered.length, 1)
  assert.ok(delivered[0].includes('v2 待发反思'))
})
