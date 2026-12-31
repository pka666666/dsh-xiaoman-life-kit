// R4-H08-G3-R2 固定候选复验探针（原 R2P 九项 + 崩溃边界/存储失败/重复启动反例）。
// L0：真实 guarded identity memory、真实 SQLite outbox、生产 QQ owner bridge、
// 生产 OneBot owner-send 闭包与 OutboundPipeline；只替换 wire RPC 与通道 I/O。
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
const reflectionRow = h => h.db(d => d.prepare("SELECT * FROM outbox WHERE reason = 'life-reflection' ORDER BY created_at DESC, rowid DESC LIMIT 1").get())

async function harness(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'r2-fix-g3-'))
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
  return { pipeline, wire, host, bridge, send: channel.sendOwnerPrivate.bind(channel), setCall: fn => { call = fn } }
}

// ---------------------------------------------------------------- A. malformed basis
test('R2P-A1 复验：非 JSON/错形 basis 首次 flush 即确定退役，不占额度、不再阻塞后续普通分享', async t => {
  const h = await harness(t)
  h.db(d => d.prepare("INSERT INTO outbox(id,text,reason,created_at,basis) VALUES(?,?,?,?,?)").run('malformed', '主人，小满刚才在 life 里有了个新念头，想告诉你：' + text, 'life-reflection', Date.parse('2026-12-30T02:01:00Z'), 'not-json'))
  h.db(d => d.prepare("INSERT INTO outbox(id,text,reason,created_at,basis) VALUES(?,?,?,?,?)").run('wrong-shape', '主人，小满刚才在 life 里有了个新念头，想告诉你：' + text, 'life-reflection', Date.parse('2026-12-30T02:01:00Z') + 1, '["x","abc"]'))
  h.advance(5 * minute)
  let stalls = 0, normalSentAt = null
  h.bridge.queueProactive('主人，这是一条排在后面的普通分享。', { dedupeKey: 'after-malformed' })
  for (let i = 0; i < 1440; i++) {
    h.advance(minute)
    const r = await h.bridge.flushProactive()
    if (r.reason === 'basis-unavailable') stalls++
    if (r.sent === 1 && normalSentAt === null) normalSentAt = i + 1
  }
  assert.equal(h.row('malformed'), undefined)
  assert.equal(h.row('wrong-shape'), undefined)
  assert.equal(stalls, 0)
  assert.ok(normalSentAt !== null && normalSentAt <= 3)
  assert.equal(h.sent.length, 2, '只发出 prime + 普通分享，畸形项绝不外发')
  const seen = h.seen()
  assert.deepEqual(seen.map(s => s.outcome).sort(), ['basis-invalid', 'basis-malformed', 'sent', 'sent'].sort())
  assert.equal(meta(h, 'outbox.dayCount'), '2', '两次真实送达才占额度')
})

test('R2P-A2 复验：未 flush 前队列溢出仍只会静默淘汰最旧 pending（不发送、无 seen，既有溢出语义）', async t => {
  const h = await harness(t)
  h.db(d => d.prepare("INSERT INTO outbox(id,text,reason,created_at,basis) VALUES(?,?,?,?,?)").run('malformed', '主人，小满刚才在 life 里有了个新念头，想告诉你：' + text, 'life-reflection', Date.parse('2026-12-30T02:01:00Z'), 'not-json'))
  for (let i = 0; i < 20; i++) assert.equal(h.bridge.queueProactive('主人，普通分享编号' + i, { dedupeKey: 'overflow-' + i }).queued, true)
  assert.equal(h.row('malformed'), undefined)
  assert.equal(h.bridge.status().pendingProactive, 20)
  assert.equal(h.seen().some(s => s.id === 'malformed'), false)
  assert.equal(h.sent.length, 1, '溢出淘汰不会外发')
})

test('R2P-A3 复验：暂时读取失败保持 held 可重试、不写 seen；恢复后同一项发出', async t => {
  const h = await harness(t), row = h.add()
  await h.queue(row); h.advance(5 * minute)
  const original = fs.readFileSync(h.file)
  fs.renameSync(h.file, h.file + '.offline')
  try {
    assert.equal((await h.bridge.flushProactive()).reason, 'basis-unavailable')
    const pending = h.row(h.db(d => d.prepare("SELECT id FROM outbox WHERE reason='life-reflection'").get().id))
    assert.equal(pending.state, 'held')
    assert.notEqual(pending.text, '')
    assert.equal(h.bridge.status().pendingProactive, 1)
  } finally { fs.renameSync(h.file + '.offline', h.file) }
  assert.equal(h.seen().some(s => s.outcome.startsWith('basis-')), false)
  h.advance(61_000)
  assert.equal((await h.bridge.flushProactive()).sent, 1)
  assert.equal(h.sent.length, 2)
})

// ---------------------------------------------------------------- B. crash after RPC submitted
async function crashDuringRpc(t, { dispatched }) {
  const h = await harness(t), row = h.add(), w1 = await wireTransport()
  h.setSender(w1.send); await h.queue(row); h.advance(5 * minute)
  const ledger = []
  let release
  if (dispatched) w1.setCall((action, params) => { ledger.push(params.message[0].data.text); return new Promise(() => {}) })
  else w1.pipeline.enqueue('private:123456', () => new Promise(r => { release = r }))
  const first = h.bridge.flushProactive()
  await immediate()
  if (!dispatched) { await immediate(); assert.equal(w1.wire.length, 0) }
  h.bridge.close()
  h.advance(11 * minute); h.restart()
  const afterRestart = reflectionRow(h)
  h.advance(61_000)
  const w2 = await wireTransport(); h.setSender(w2.send)
  const r2 = await h.bridge.flushProactive()
  void release
  return { h, row, ledger, w1, w2, r2, afterRestart }
}

test('R2P-B1 修复复验：RPC 已提交后崩溃 -> 保留结果待确认（failed/outcome-unknown，清空正文），不自动重发、额度只计实际送达、重复启动保持', async t => {
  const { h, row, ledger, w2, r2, afterRestart } = await crashDuringRpc(t, { dispatched: true })
  assert.equal(ledger.length, 1)
  assert.equal(afterRestart.state, 'failed')
  assert.equal(afterRestart.text, '')
  assert.equal(afterRestart.error, 'outcome-unknown')
  assert.ok(afterRestart.dispatched_at > 0)
  assert.equal(w2.wire.length, 0)
  assert.equal(r2.sent ?? 0, 0)
  assert.equal(meta(h, 'outbox.dayCount'), '1')
  assert.equal(h.bridge.status().durable.quarantinedUnknown, 1)
  assert.ok(h.warns.some(w => w.includes('结果未知')))
  // 重复启动反例：再次重启仍不得复活/重发
  h.restart(); h.advance(10 * minute)
  const r3 = await h.bridge.flushProactive()
  assert.equal(r3.sent ?? 0, 0)
  assert.equal(w2.wire.length, 0)
  assert.equal(h.bridge.status().durable.quarantinedUnknown, 1)
  assert.equal(h.bridge.status().pendingProactive, 0)
  assert.equal(ledger.length, 1)
  assert.equal(reflectionRow(h).state, 'failed')
  assert.equal(reflectionRow(h).text, '')
  assert.equal(reflectionRow(h).error, 'outcome-unknown')
})

test('R2P-B2 复验：RPC 尚未发起即崩溃 -> 重启后 held 保持可重试，等退避后安全补发一次', async t => {
  const { h, ledger, w1, w2, r2, afterRestart } = await crashDuringRpc(t, { dispatched: false })
  assert.equal(w1.wire.length, 0)
  assert.equal(afterRestart.state, 'held')
  assert.equal(afterRestart.dispatched_at, 0)
  assert.equal(afterRestart.error, 'recovered-stale-lease')
  assert.equal(h.bridge.status().durable.quarantinedUnknown, 0)
  assert.equal(r2.sent, 1)
  assert.equal(ledger.length, 0)
  assert.equal(w2.wire.length, 1)
  assert.equal(meta(h, 'outbox.dayCount'), '2')
})

// ---------------------------------------------------------------- C. not dispatched / confirmed / unknown
async function cancelledBeforeRpc(t, mutate, restore) {
  const h = await harness(t), row = h.add(), w = await wireTransport()
  h.setSender(w.send); await h.queue(row); h.advance(5 * minute)
  let release; const hold = new Promise(r => { release = r })
  const barrier = w.pipeline.enqueue('private:123456', () => hold)
  const pending = h.bridge.flushProactive()
  await immediate(); mutate(w)
  release(); await barrier
  const r = await pending
  const after = reflectionRow(h)
  const wireBeforeRetry = w.wire.length
  restore?.(w)
  h.advance(31 * minute)
  const retry = await h.bridge.flushProactive()
  return { h, row, w, r, after, retry, wireBeforeRetry }
}

test('R2P-C1 修复复验：串行等待中账号切换 -> not-dispatched，保留正文为 held，恢复账号后只发一次', async t => {
  const { h, w, r, after, retry, wireBeforeRetry } = await cancelledBeforeRpc(t, x => { x.host.selfId = '111111' }, x => { x.host.selfId = '987654' })
  assert.equal(r.reason, 'not-dispatched')
  assert.match(r.error, /not-dispatched:/)
  assert.equal(after.state, 'held')
  assert.notEqual(after.text, '')
  assert.equal(wireBeforeRetry, 0)
  assert.equal(retry.sent, 1)
  assert.deepEqual(h.seen().map(s => s.outcome), ['sent', 'sent'])
  assert.equal(meta(h, 'outbox.dayCount'), '2')
})

test('R2P-C2 修复复验：QQ 未连接 OneBotNotConnectedError 属确定未提交 -> not-dispatched，重连后发出一次', async t => {
  const h = await harness(t), row = h.add(), w = await wireTransport()
  h.setSender(w.send); await h.queue(row); h.advance(5 * minute)
  w.host.connected = false
  const r = await h.bridge.flushProactive()
  const after = reflectionRow(h)
  assert.equal(w.wire.length, 0)
  assert.equal(r.reason, 'not-dispatched')
  assert.match(r.error, /OneBotNotConnectedError/)
  assert.equal(after.state, 'held')
  assert.notEqual(after.text, '')
  w.host.connected = true; h.advance(31 * minute)
  const retry = await h.bridge.flushProactive()
  assert.equal(retry.sent, 1)
  assert.equal(w.wire.length, 1)
  assert.equal(h.sent.length, 1, 'harness 默认 sender 未收到该反思；只有 wire 收到一次')
})

test('R2P-C3 修复复验：真实回执确认送达后账号才切换 -> 按已送达结算并计入额度', async t => {
  const h = await harness(t), row = h.add(), w = await wireTransport()
  h.setSender(w.send); await h.queue(row); h.advance(5 * minute)
  const ledger = []
  w.setCall(async (action, params) => { ledger.push(params.message[0].data.text); w.host.selfId = '111111'; return { message_id: 'ok-1' } })
  const r = await h.bridge.flushProactive()
  assert.equal(ledger.length, 1)
  assert.equal(r.sent, 1)
  assert.equal(meta(h, 'outbox.dayCount'), '2')
  assert.deepEqual(h.seen().map(s => s.outcome), ['sent', 'sent'])
})

test('G3-R2 新反例：RPC 返回缺少 message_id -> 结果未知隔离，不伪造成功、不重发、不占额度', async t => {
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
})

// ---------------------------------------------------------------- D. rollback to C08
async function rollbackScene(t) {
  const h = await harness(t)
  const r1 = h.add('雨后走过的小路很安静，树叶还挂着水滴。', 1), r2 = h.add('傍晚的风把窗帘吹起来，想起小时候的夏天。', 2)
  await h.queue(r1); await h.queue(r2)
  const original = fs.readFileSync(h.file); fs.renameSync(h.file, h.file + '.offline')
  try { h.advance(5 * minute); assert.equal((await h.bridge.flushProactive()).reason, 'basis-unavailable') } finally { fs.renameSync(h.file + '.offline', h.file) }
  assert.equal(h.bridge.queueProactive('主人，这是回退前排队的一条普通分享。', { dedupeKey: 'rollback-normal' }).queued, true)
  assert.equal(h.memory.remove(r1.id), true)
  return { h, r1, r2 }
}

test('R2P-D1 修复复验：回退 C08 读取 v3 库（无需人工 drain）-> 旧版只发普通分享，不触碰任何带依据反思；重开提示旧版并继续复核', async t => {
  const base = process.env.R2P_BASELINE_DIR
  if (!base) { t.skip('R2P_BASELINE_DIR not set'); return }
  const { h, r1, r2 } = await rollbackScene(t)
  const dbFile = h.bridge.status().storeFile
  assert.equal(h.bridge.status().pendingProactive, 3)
  h.bridge.close(); h.advance(6 * minute)
  const old = await (async () => { const mod = await import(pathToFileURL(path.join(base, 'test/helpers/qq-owner-bridge-runtime-sandbox.mjs')).href); return mod.createQQOwnerBridgeSandbox() })()
  t.after(() => old.close())
  const delivered = []
  let oldClock = Date.parse('2026-12-30T02:20:00Z')
  const oldBridge = old.module.createQQOwnerBridge({ dataDir: path.join(h.root, 'qq'), getConfig: () => ({ masterEnabled: true, qqOwnerProactiveEnabled: true, qqOwnerProactiveCooldownMinutes: 5, qqOwnerProactiveDailyLimit: 5 }), getOwnerId: () => '123456', sendOwnerPrivate: async ({ text: body }) => { delivered.push(body); return { ok: true } }, now: () => oldClock, logger: { warn() {} } })
  for (let i = 0; i < 5 && oldBridge.status().pendingProactive > 0; i++) { await oldBridge.flushProactive(); oldClock += 6 * minute }
  const storeFile = oldBridge.status().storeFile
  const pendingSeenByOld = oldBridge.status().pendingProactive
  oldBridge.close()
  const versionAfterOld = (() => { const d = new DatabaseSync(storeFile); try { return d.prepare('PRAGMA user_version').get().user_version } finally { d.close() } })()
  const heldAfterOld = (() => { const d = new DatabaseSync(dbFile); try { return d.prepare("SELECT id,state,text FROM outbox WHERE reason = 'life-reflection' ORDER BY created_at").all() } finally { d.close() } })()
  assert.equal(versionAfterOld, 1)
  assert.equal(pendingSeenByOld, 0, '旧版看不到 held 反思')
  assert.equal(delivered.length, 1)
  assert.ok(delivered[0].includes('普通分享'))
  assert.equal(delivered.some(x => x.includes(r1.text.slice(0, 10)) || x.includes(r2.text.slice(0, 10))), false)
  assert.equal(heldAfterOld.length, 2)
  assert.ok(heldAfterOld.every(x => x.state === 'held' && x.text !== ''))

  h.restart()
  assert.ok(h.warns.some(w => w.includes('旧版代码')))
  assert.equal(h.db(d => d.prepare('PRAGMA user_version').get().user_version), QQ_STORE_SCHEMA_VERSION)
  assert.equal(h.bridge.status().pendingProactive, 2)
  h.advance(20 * minute)
  const rRetire = await h.bridge.flushProactive()
  assert.equal(rRetire.skipped, 'basis-no-longer-valid')
  assert.equal(rRetire.sent, 0)
  h.advance(61_000)
  const rSend = await h.bridge.flushProactive()
  assert.equal(rSend.sent, 1)
  const seen = h.seen()
  assert.equal(seen.some(s => s.outcome === 'basis-invalid'), true)
  assert.equal(seen.filter(s => s.outcome === 'sent').length, 2, 'prime 与有效 r2 各一次')
  assert.equal(seen.filter(s => s.outcome === 'legacy').length, 1, '旧版普通分享仍写共享 seen（default legacy）')
  assert.equal(delivered.some(x => x.includes(r1.text.slice(0, 10)) || x.includes(r2.text.slice(0, 10))), false)
})

test('R2P-D2 修复复验：旧版 SQL 口径直接验证 held 不可见；显式 drain 仍作为附加运维辅助有效', async t => {
  const h = await harness(t), r1 = h.add('雨后走过的小路很安静，树叶还挂着水滴。', 1)
  await h.queue(r1)
  assert.equal(h.bridge.queueProactive('主人，这是一条普通分享。', { dedupeKey: 'normal-for-drain' }).queued, true)
  const legacyIds = h.db(d => d.prepare(`SELECT id FROM outbox WHERE state IN ('pending','sending') AND next_attempt_at <= ? AND (state = 'pending' OR lease_until <= ?) ORDER BY created_at, rowid`).all(Date.parse('2026-12-30T02:30:00Z'), Date.parse('2026-12-30T02:30:00Z')).map(x => x.id))
  const reflectionId = h.db(d => d.prepare("SELECT id FROM outbox WHERE reason='life-reflection'").get().id)
  assert.equal(legacyIds.length, 1)
  assert.equal(legacyIds.some(id => id === reflectionId), false)
  const storeFile = h.bridge.status().storeFile
  const storeDir = path.dirname(storeFile)
  h.bridge.close()
  const store = openQqDurableStore({ dir: storeDir })
  assert.equal(store.drainReflectionsForRollback({ at: Date.parse('2026-12-30T02:30:00Z') }), 1)
  store.close()
  const retired = (() => { const d = new DatabaseSync(storeFile); try { return d.prepare("SELECT state,text,error FROM outbox WHERE reason='life-reflection'").get() } finally { d.close() } })()
  assert.equal(retired.state, 'failed'); assert.equal(retired.text, ''); assert.equal(retired.error, 'rollback-retired')
  h.restart(); h.advance(10 * minute)
  assert.equal((await h.bridge.flushProactive()).sent, 1, '只发普通分享')
  assert.equal(h.sent.some(x => x.includes(r1.text.slice(0, 10))), false)
})

// ---------------------------------------------------------------- E. storage failure
test('G3-R2 新反例：发起前 dispatched_at 持久化写入失败 -> 不发起任何 RPC，保留 held 待重试，故障恢复后只发一次', async t => {
  const h = await harness(t), row = h.add(), w = await wireTransport()
  h.setSender(w.send); await h.queue(row); h.advance(5 * minute)
  h.db(d => d.exec("CREATE TRIGGER fail_dispatch_marker BEFORE UPDATE OF dispatched_at ON outbox WHEN NEW.dispatched_at > 0 BEGIN SELECT RAISE(ABORT, 'simulated-marker-write-failure'); END"))
  const r = await h.bridge.flushProactive()
  assert.equal(r.reason, 'not-dispatched')
  assert.match(r.error, /simulated-marker-write-failure/)
  assert.equal(w.wire.length, 0, '标记写失败绝不能发起 RPC')
  const after = reflectionRow(h)
  assert.equal(after.state, 'held')
  assert.notEqual(after.text, '')
  assert.equal(after.dispatched_at, 0)
  assert.match(after.error, /not-dispatched/)
  assert.equal(meta(h, 'outbox.dayCount'), '1')
  h.db(d => d.exec('DROP TRIGGER fail_dispatch_marker'))
  h.advance(61_000)
  const retry = await h.bridge.flushProactive()
  assert.equal(retry.sent, 1)
  assert.equal(w.wire.length, 1)
  assert.equal(meta(h, 'outbox.dayCount'), '2')
})

test('G3-R2 新反例：RPC 已确认送达但结算落库失败 -> 保留 outcome-unknown，不伪造成功额度、不重发', async t => {
  const h = await harness(t), row = h.add(), w = await wireTransport()
  h.setSender(w.send); await h.queue(row); h.advance(5 * minute)
  const ledger = []
  w.setCall(async (action, params) => { ledger.push(params.message[0].data.text); return { message_id: 'confirmed-then-storage-fail' } })
  h.db(d => d.exec("CREATE TRIGGER fail_complete_delete BEFORE DELETE ON outbox WHEN OLD.reason = 'life-reflection' BEGIN SELECT RAISE(ABORT, 'simulated-settle-delete-failure'); END"))
  const r = await h.bridge.flushProactive()
  assert.equal(ledger.length, 1)
  assert.equal(w.wire.length, 1)
  assert.equal(r.reason, 'outcome-unknown')
  const after = reflectionRow(h)
  assert.equal(after.state, 'failed')
  assert.equal(after.text, '')
  assert.equal(after.error, 'outcome-unknown')
  assert.equal(meta(h, 'outbox.dayCount'), '1')
  assert.equal(h.seen().filter(s => s.outcome === 'sent').length, 1, '未结算成功不写 sent seen')
  h.db(d => d.exec('DROP TRIGGER fail_complete_delete'))
  h.advance(31 * minute)
  assert.equal((await h.bridge.flushProactive()).sent ?? 0, 0)
  assert.equal(w.wire.length, 1)
  assert.equal(ledger.length, 1)
})
