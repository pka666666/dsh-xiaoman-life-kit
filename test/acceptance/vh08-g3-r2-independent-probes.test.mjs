// R4-VH08-G3-R2 独立验收探针（验收者自行编写，非实施者探针复制）。
// 固定候选 b5c4040147339f973b13aafeda06c07a6130cffd（PR #57）。
// L0：真实 node:sqlite、真实 guarded identity memory、生产 QQ owner bridge、
// 生产 OneBot qqSendOwnerPrivate 闭包与 OutboundPipeline；只替换 wire RPC 与通道 I/O。
// D 组全链路需要 R2P_BASELINE_DIR 指向 C08 cc635077 检出（本验收实际设置并执行，不跳过）。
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
const T0 = Date.parse('2026-12-30T02:00:00Z')
const immediate = () => new Promise(resolve => setImmediate(resolve))
const meta = (h, key) => h.db(d => d.prepare('SELECT value FROM meta WHERE key = ?').get(key)?.value)
const reflectionRows = h => h.db(d => d.prepare("SELECT * FROM outbox WHERE reason = 'life-reflection' ORDER BY created_at, rowid").all())

async function harness(t, { invokeModel } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'vh08-g3-r2-ind-'))
  const sandbox = await createQQOwnerBridgeSandbox()
  const { createLongTermMemory } = await loadFacadeFactory()
  const facade = createFacade(createLongTermMemory, path.join(root, 'mem'))
  const { createConservativeMemoryGuard } = await importOverlayLib('conservative-memory-guard.mjs')
  let clock = T0, sender
  const warns = [], modelCalls = []
  const guard = createConservativeMemoryGuard({ dataDir: path.join(root, 'guard'), now: () => clock })
  const memory = guard.guardLongTermMemory(facade)
  const sent = []
  let bridge
  const open = () => sandbox.module.createQQOwnerBridge({
    dataDir: path.join(root, 'qq'),
    getConfig: () => ({ masterEnabled: true, qqOwnerProactiveEnabled: true, qqOwnerProactiveCooldownMinutes: 5, qqOwnerProactiveDailyLimit: 5 }),
    getLongTermMemory: () => memory, getMemoryGuard: () => guard, getOwnerId: () => '123456',
    sendOwnerPrivate: args => sender ? sender(args) : (sent.push(args.text), { ok: true }),
    invokeModel: invokeModel ? (async (...a) => { modelCalls.push(a); return invokeModel(...a) }) : undefined,
    now: () => clock, logger: { warn: m => warns.push(String(m)) },
  })
  bridge = open()
  t.after(() => { try { bridge.close() } catch {} facade.stop(); sandbox.close(); cleanupDir(root) })
  const db = fn => { const d = new DatabaseSync(bridge.status().storeFile); try { return fn(d) } finally { d.close() } }
  const file = path.join(facade.storeDir, 'dafeiyu.json')
  const add = (body, n) => {
    const r = memory.addReflectedMemories([{ text: body, candidateIds: ['c-' + String(n).padStart(18, 'a')], sourceKey: 'reflection:' + n }])
    assert.equal(r.added, 1)
    return memory.activeMemories().find(m => m.id === r.rows[0].id)
  }
  assert.equal(bridge.queueProactive('主人，这是开场的一条普通分享。').queued, true)
  assert.equal((await bridge.flushProactive()).sent, 1)
  const queue = async row => { bridge.notifyLifeReflection([row]); await immediate() }
  return {
    root, get bridge() { return bridge }, memory, facade, file, db, sent, warns, modelCalls, add, queue,
    advance: ms => { clock += ms }, setSender: fn => { sender = fn },
    restart() { bridge.close(); bridge = open() },
    row: id => db(d => d.prepare('SELECT * FROM outbox WHERE id = ?').get(id)),
    seen: () => db(d => d.prepare('SELECT id, outcome FROM outbox_seen ORDER BY seen_at').all()),
  }
}

// 生产 OneBot owner-send 闭包原样执行（与实施者相同的宿主绑定方式），仅 RPC 被替换。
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

// 用 #50 基线的生产 v2 存储代码手工造一个真实 v2 库（不是 v3 代码自迁自）。
async function makeV2Store(dir) {
  const base50 = process.env.V2_BASELINE_DIR
  assert.ok(base50, 'V2_BASELINE_DIR 必须指向 #50 aed4a98 检出')
  const mod = await import(pathToFileURL(path.join(base50, 'overlay/dsh-dafeiyu-life/lib/qq-durable-store.mjs')).href)
  assert.equal(mod.QQ_STORE_SCHEMA_VERSION, 2)
  const store = mod.openQqDurableStore({ dir })
  return store
}

// ---------------------------------------------------------------- IND-01 A：三态依据区分 + 零模型调用 + 退役不占额
test('IND-01 malformed/invalid/unavailable 三分：退役零额度零模型调用，暂时失败保留正文可恢复，且不阻塞后续分享', async t => {
  const h = await harness(t, { invokeModel: async () => '{}' })
  const good = h.add('清晨的菜市场有刚出炉的烧饼香气，这个念头值得分享给主人。', 1)
  await h.queue(good)
  h.db(d => d.prepare("INSERT INTO outbox(id,text,reason,created_at,basis,state) VALUES(?,?,?,?,?,'held')").run('ind-malformed', '主人，小满刚才在 life 里有了个新念头，想告诉你：畸形依据反思正文。', 'life-reflection', T0 + minute, '{broken-json'))
  h.db(d => d.prepare("INSERT INTO outbox(id,text,reason,created_at,basis,state) VALUES(?,?,?,?,?,'held')").run('ind-invalid', '主人，小满刚才在 life 里有了个新念头，想告诉你：错形依据反思正文。', 'life-reflection', T0 + minute + 1, '["not-a-row","zz"]'))
  // 让有效反思的依据暂时读不到（记忆文件离线）
  const original = fs.readFileSync(h.file)
  fs.renameSync(h.file, h.file + '.offline')
  h.advance(6 * minute)
  const r1 = await h.bridge.flushProactive()
  assert.equal(r1.reason, 'basis-unavailable', '暂时读取失败必须保留退避，不得退役')
  const heldGood = reflectionRows(h).find(x => x.text.includes('烧饼'))
  assert.equal(heldGood.state, 'held'); assert.notEqual(heldGood.text, '')
  assert.ok(heldGood.next_attempt_at > T0 + 6 * minute, '退避时间必须向后推迟')
  assert.equal(h.modelCalls.length, 0, '退避结算不得触发任何模型调用')
  assert.equal(meta(h, 'outbox.dayCount'), '1', '暂时失败不消耗日额（仅开场普通分享计 1）')
  fs.renameSync(h.file + '.offline', h.file)
  h.bridge.queueProactive('主人，这是排在畸形项之后的普通分享。', { dedupeKey: 'ind-after' })
  h.advance(31 * minute)
  let sentReflection = 0, sentNormal = 0
  for (let i = 0; i < 8; i++) {
    const r = await h.bridge.flushProactive()
    if (r.sent === 1) { if (h.sent.at(-1)?.includes('烧饼')) sentReflection++; else sentNormal++ }
    h.advance(6 * minute)
  }
  assert.equal(h.row('ind-malformed'), undefined, 'malformed 确定退役')
  assert.equal(h.row('ind-invalid'), undefined, 'invalid 确定退役')
  assert.equal(sentReflection, 1, '恢复后有效反思恰好发出一次')
  assert.equal(sentNormal, 1, '后续普通分享不被畸形项阻塞')
  assert.equal(h.modelCalls.length, 0, '退役/结算全程零模型调用')
  assert.equal(meta(h, 'outbox.dayCount'), '3', '退役不占额度，仅两次真实送达计额')
  assert.equal(h.seen().filter(s => s.outcome === 'basis-malformed').length, 1)
  assert.equal(h.seen().filter(s => s.outcome === 'basis-invalid').length, 1)
})

// ---------------------------------------------------------------- IND-02 B：发起标记先于 RPC 的顺序证明
test('IND-02 RPC stub 内部读库证明 dispatched_at 已在 send_msg 之前落盘', async t => {
  const h = await harness(t), row = h.add('窗台上的薄荷长出了新叶子，想把这个小变化告诉主人。', 2), w = await wireTransport()
  h.setSender(w.send); await h.queue(row); h.advance(6 * minute)
  const observed = []
  w.setCall(async (action, params) => {
    const d = new DatabaseSync(h.bridge.status().storeFile)
    try { observed.push(d.prepare("SELECT dispatched_at FROM outbox WHERE reason='life-reflection'").get()?.dispatched_at) } finally { d.close() }
    return { message_id: 'ind-02-receipt' }
  })
  const r = await h.bridge.flushProactive()
  assert.equal(r.sent, 1)
  assert.equal(observed.length, 1)
  assert.ok(observed[0] > 0, 'RPC 执行时持久化发起标记必须已经存在')
  assert.equal(w.wire.length, 1)
  assert.equal(meta(h, 'outbox.dayCount'), '2')
})

// ---------------------------------------------------------------- IND-03 B：标记写失败绝不发起 RPC
test('IND-03 发起标记持久化失败 -> 零 RPC、保留 held 正文；故障解除后恰好补发一次', async t => {
  const h = await harness(t), row = h.add('巷口的旧书店今天开门了，想起主人说过想找的那本画册。', 3), w = await wireTransport()
  h.setSender(w.send); await h.queue(row); h.advance(6 * minute)
  h.db(d => d.exec("CREATE TRIGGER ind_fail_marker BEFORE UPDATE OF dispatched_at ON outbox WHEN NEW.dispatched_at > 0 BEGIN SELECT RAISE(ABORT, 'ind-marker-write-failure'); END"))
  const r = await h.bridge.flushProactive()
  assert.equal(r.reason, 'not-dispatched')
  assert.match(r.error, /ind-marker-write-failure/)
  assert.equal(w.wire.length, 0, '标记写失败时不得发起任何 RPC')
  const after = reflectionRows(h)[0]
  assert.equal(after.state, 'held'); assert.notEqual(after.text, ''); assert.equal(after.dispatched_at, 0)
  assert.equal(meta(h, 'outbox.dayCount'), '1')
  h.db(d => d.exec('DROP TRIGGER ind_fail_marker'))
  h.advance(31 * minute)
  const retry = await h.bridge.flushProactive()
  assert.equal(retry.sent, 1)
  assert.equal(w.wire.length, 1)
  assert.equal(meta(h, 'outbox.dayCount'), '2')
})

// ---------------------------------------------------------------- IND-04 B/C：已发起崩溃隔离 + 迟到/重复回执拒改写
test('IND-04 RPC 已发起后崩溃 -> outcome-unknown 隔离；迟到与重复回执均被生产存储拒绝，重启不复活', async t => {
  const h = await harness(t), row = h.add('晚风里有桂花的味道，这个季节的联想想分享给主人。', 4), w1 = await wireTransport()
  h.setSender(w1.send); await h.queue(row); h.advance(6 * minute)
  const ledger = []
  w1.setCall((action, params) => { ledger.push(params.message[0].data.text); return new Promise(() => {}) })
  void h.bridge.flushProactive()
  await immediate()
  assert.equal(ledger.length, 1, 'RPC 确已发起一次')
  h.bridge.close()
  h.advance(11 * minute); h.restart()
  const q = reflectionRows(h)[0]
  assert.equal(q.state, 'failed'); assert.equal(q.text, ''); assert.equal(q.error, 'outcome-unknown'); assert.ok(q.dispatched_at > 0)
  assert.equal(h.bridge.status().durable.quarantinedUnknown, 1)
  // 迟到回执：通过生产存储 API 的 completeOutbox 试图结算已隔离行
  const storeDir = path.dirname(h.bridge.status().storeFile)
  const late = openQqDurableStore({ dir: storeDir })
  assert.equal(late.completeOutbox(q.id, { outcome: 'sent' }), false, '迟到回执不得改写已隔离行')
  assert.equal(late.completeOutbox(q.id, { outcome: 'sent' }), false, '重复回执同样拒绝')
  late.close()
  assert.equal(h.seen().some(s => s.id === q.id), false, '不得为隔离行写 seen')
  assert.equal(meta(h, 'outbox.dayCount'), '1', '未知结果不计额度')
  const w2 = await wireTransport(); h.setSender(w2.send)
  h.advance(31 * minute)
  assert.equal((await h.bridge.flushProactive()).sent ?? 0, 0)
  h.restart(); h.advance(11 * minute)
  assert.equal((await h.bridge.flushProactive()).sent ?? 0, 0)
  assert.equal(w2.wire.length, 0); assert.equal(ledger.length, 1)
  assert.equal(reflectionRows(h)[0].state, 'failed')
  assert.equal(h.bridge.status().durable.quarantinedUnknown, 1)
})

// ---------------------------------------------------------------- IND-05 B：未发起崩溃安全补发
test('IND-05 RPC 尚未发起即崩溃 -> held 保留正文，退避后恰好补发一次、额度正确', async t => {
  const h = await harness(t), row = h.add('雨停之后路面反光像碎银子，想把这一刻告诉主人。', 5), w1 = await wireTransport()
  h.setSender(w1.send); await h.queue(row); h.advance(6 * minute)
  let release
  w1.pipeline.enqueue('private:123456', () => new Promise(r => { release = r }))
  void h.bridge.flushProactive()
  await immediate(); await immediate()
  assert.equal(w1.wire.length, 0, '串行等待中尚未发起 RPC')
  h.bridge.close()
  h.advance(11 * minute); h.restart()
  const after = reflectionRows(h)[0]
  assert.equal(after.state, 'held'); assert.equal(after.dispatched_at, 0); assert.equal(after.error, 'recovered-stale-lease')
  assert.notEqual(after.text, '')
  assert.equal(h.bridge.status().durable.quarantinedUnknown, 0)
  void release
  const w2 = await wireTransport(); h.setSender(w2.send)
  h.advance(61_000)
  const r = await h.bridge.flushProactive()
  assert.equal(r.sent, 1)
  assert.equal(w2.wire.length, 1)
  assert.equal(meta(h, 'outbox.dayCount'), '2')
  h.advance(31 * minute)
  assert.equal((await h.bridge.flushProactive()).sent ?? 0, 0, '不得重复补发')
  assert.equal(w2.wire.length, 1)
})

// ---------------------------------------------------------------- IND-06 C：停止/账号切换三态
test('IND-06 停止与账号切换发生在 RPC 前 -> not-dispatched 保留正文；恢复后只发一次；确认回执后切号不降级', async t => {
  const h = await harness(t), row = h.add('楼下的猫今天主动蹭了蹭裤脚，这件小事想讲给主人听。', 6), w = await wireTransport()
  h.setSender(w.send); await h.queue(row); h.advance(6 * minute)
  w.bridge.stopping = true
  const r1 = await h.bridge.flushProactive()
  assert.equal(r1.reason, 'not-dispatched'); assert.match(r1.error, /owner-binding-unavailable/)
  assert.equal(w.wire.length, 0)
  assert.equal(reflectionRows(h)[0].state, 'held'); assert.notEqual(reflectionRows(h)[0].text, '')
  w.bridge.stopping = false
  h.advance(31 * minute)
  // 确认回执之后账号才切换：送达事实不被降级
  w.setCall(async () => { w.host.selfId = '111111'; return { message_id: 'ind-06-ok' } })
  const r2 = await h.bridge.flushProactive()
  assert.equal(r2.sent, 1)
  assert.equal(meta(h, 'outbox.dayCount'), '2')
  assert.deepEqual(h.seen().map(s => s.outcome), ['sent', 'sent'])
  // 另一条：串行等待中账号切换 -> 未提交保留，恢复后恰好一次
  const row2 = h.add('傍晚的云像被撕开的棉絮，这个联想值得留给主人。', 7)
  w.host.selfId = '987654'
  await h.queue(row2); h.advance(6 * minute)
  let release
  const barrier = w.pipeline.enqueue('private:123456', () => new Promise(r => { release = r }))
  const pending = h.bridge.flushProactive()
  await immediate(); w.host.selfId = '222222'
  release(); await barrier
  const r3 = await pending
  assert.equal(r3.reason, 'not-dispatched')
  assert.equal(reflectionRows(h).filter(x => x.state === 'held').length, 1)
  w.host.selfId = '987654'
  h.advance(31 * minute)
  const r4 = await h.bridge.flushProactive()
  assert.equal(r4.sent, 1)
  assert.equal(meta(h, 'outbox.dayCount'), '3')
})

// ---------------------------------------------------------------- IND-07 v2→v3 真实迁移
test('IND-07 手工 v2 库经生产 v3 迁移：字段保留、在途无标记隔离、seen/meta 保留、重复打开幂等', async t => {
  if (!process.env.V2_BASELINE_DIR) { t.skip('V2_BASELINE_DIR not set'); return }
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'vh08-g3-r2-mig-'))
  t.after(() => cleanupDir(root))
  const dir = path.join(root, 'memory-policy')
  const v2 = await makeV2Store(dir)
  const at = T0
  v2.enqueueOutbox({ id: 'v2-normal', text: '主人，这是一条 v2 普通分享。', reason: 'life-share', at })
  v2.enqueueOutbox({ id: 'v2-inflight', text: '主人，这是一条 v2 在途普通分享。', reason: 'life-share', at: at + 1 })
  v2.enqueueOutbox({ id: 'v2-reflection', text: '主人，小满刚才在 life 里有了个新念头，想告诉你：v2 带依据反思。', reason: 'life-reflection', at: at + 2, basis: JSON.stringify(['row-1', 'a'.repeat(64)]) })
  const claimed = v2.claimNextOutbox({ at: at + 3 })
  assert.equal(claimed.id, 'v2-normal')
  v2.completeOutbox('v2-normal', { at: at + 4, outcome: 'sent' })
  const claimed2 = v2.claimNextOutbox({ at: at + 5 })
  assert.equal(claimed2.id, 'v2-inflight', 'v2 在途行处于 sending 且无发起标记')
  v2.setMeta('outbox.day', '2026-12-30'); v2.setMeta('outbox.dayCount', '1')
  v2.appendOwnerTurn({ turnKey: 'v2-turn-1', at, userText: '主人说过的一句话', assistantText: '小满的回应' })
  const file = v2.file
  v2.close()
  const warns = []
  const v3 = openQqDurableStore({ dir, warn: m => warns.push(String(m)) })
  const snap = id => { const d = new DatabaseSync(file); try { return d.prepare('SELECT * FROM outbox WHERE id = ?').get(id) } finally { d.close() } }
  assert.equal(v3.stats().schema, 3)
  const refl = snap('v2-reflection')
  assert.equal(refl.state, 'held'); assert.ok(refl.text.includes('v2 带依据反思')); assert.equal(refl.dispatched_at, 0)
  assert.equal(refl.created_at, at + 2, '迁移保留原始排序字段')
  const inflight = snap('v2-inflight')
  assert.equal(inflight.state, 'failed'); assert.equal(inflight.text, ''); assert.equal(inflight.error, 'outcome-unknown')
  assert.equal(v3.getMeta('outbox.dayCount'), '1', '迁移保留额度 meta')
  assert.equal(v3.hasSeenOutbox('v2-normal'), true, '迁移保留 seen')
  assert.equal(v3.ownerCount(), 1, '迁移保留私聊日志')
  assert.ok(warns.some(w => w.includes('旧版在途消息缺少发起标记')))
  assert.ok(warns.some(w => w.includes('迁移到 v3')))
  const floor1 = v3.stats().schemaFloor
  v3.close()
  const v3again = openQqDurableStore({ dir, warn: m => warns.push(String(m)) })
  assert.equal(v3again.stats().schemaFloor, floor1)
  assert.equal(v3again.stats().quarantinedUnknown, 1, '重复打开不得二次隔离或复活')
  assert.equal(snap('v2-reflection').state, 'held')
  assert.equal(snap('v2-inflight').state, 'failed')
  v3again.close()
})

// ---------------------------------------------------------------- IND-08 D1 全链路 + 再升级状态保留
test('IND-08 真实 C08 全链路回退：只发普通分享、held 不可见不可淘汰；再升级日志/额度/seen 不丢失', async t => {
  const base = process.env.R2P_BASELINE_DIR
  if (!base) { t.skip('R2P_BASELINE_DIR not set'); return }
  const h = await harness(t)
  const r1 = h.add('雨后走过的小路很安静，树叶还挂着水滴。', 1)
  const r2 = h.add('傍晚的风把窗帘吹起来，想起小时候的夏天。', 2)
  await h.queue(r1); await h.queue(r2)
  const original = fs.readFileSync(h.file); fs.renameSync(h.file, h.file + '.offline')
  try { h.advance(6 * minute); assert.equal((await h.bridge.flushProactive()).reason, 'basis-unavailable') } finally { fs.renameSync(h.file + '.offline', h.file) }
  assert.equal(h.bridge.queueProactive('主人，这是回退前排队的一条普通分享。', { dedupeKey: 'ind-rollback-normal' }).queued, true)
  assert.equal(h.memory.remove(r1.id), true, '主人删除了 r1 对应记忆')
  h.db(d => d.prepare('INSERT INTO owner_journal(turn_key, at, message_id, user_hash, redacted, categories, user_text, assistant_text, created_at) VALUES(?,?,?,?,?,?,?,?,?)').run('ind-journal-1', T0, 'm-1', 'h-1', 0, '[]', '回退前的主人私聊', '回退前的小满回应', T0))
  const dbFile = h.bridge.status().storeFile
  h.bridge.close()
  // ---- 真实 C08 生产桥打开同一个 v3 库 ----
  const old = await (async () => { const mod = await import(pathToFileURL(path.join(base, 'test/helpers/qq-owner-bridge-runtime-sandbox.mjs')).href); return mod.createQQOwnerBridgeSandbox() })()
  t.after(() => old.close())
  const delivered = []
  let oldClock = T0 + 20 * minute
  const oldBridge = old.module.createQQOwnerBridge({
    dataDir: path.join(h.root, 'qq'),
    getConfig: () => ({ masterEnabled: true, qqOwnerProactiveEnabled: true, qqOwnerProactiveCooldownMinutes: 5, qqOwnerProactiveDailyLimit: 5 }),
    getOwnerId: () => '123456', sendOwnerPrivate: async ({ text: body }) => { delivered.push(body); return { ok: true } },
    now: () => oldClock, logger: { warn() {} },
  })
  for (let i = 0; i < 5 && oldBridge.status().pendingProactive > 0; i++) { await oldBridge.flushProactive(); oldClock += 6 * minute }
  // C08 溢出压力：灌入 25 条普通分享，held 反思不得被旧版淘汰
  for (let i = 0; i < 25; i++) oldBridge.queueProactive('主人，C08 普通分享编号' + i, { dedupeKey: 'ind-c08-overflow-' + i })
  const heldDuringOld = (() => { const d = new DatabaseSync(dbFile); try { return d.prepare("SELECT id,state,text FROM outbox WHERE reason='life-reflection' ORDER BY created_at").all() } finally { d.close() } })()
  assert.equal(heldDuringOld.length, 2)
  assert.ok(heldDuringOld.every(x => x.state === 'held' && x.text !== ''), 'C08 溢出不得淘汰或改写 held')
  assert.equal(oldBridge.status().pendingProactive <= 20, true)
  const storeFile = oldBridge.status().storeFile
  oldBridge.close()
  const dayCountAfterOld = (() => { const d = new DatabaseSync(storeFile); try { return d.prepare("SELECT value FROM meta WHERE key='outbox.dayCount'").get()?.value } finally { d.close() } })()
  const versionAfterOld = (() => { const d = new DatabaseSync(storeFile); try { return d.prepare('PRAGMA user_version').get().user_version } finally { d.close() } })()
  assert.equal(versionAfterOld, 1, 'C08 把 user_version 盖回 1')
  assert.equal(delivered.length, 1)
  assert.ok(delivered[0].includes('普通分享'))
  assert.equal(delivered.some(x => x.includes(r1.text.slice(0, 10)) || x.includes(r2.text.slice(0, 10))), false, '已删除与有效反思都不得被 C08 发出')
  // ---- 再升级 v3：状态保留 + 依据复核 ----
  h.restart()
  assert.ok(h.warns.some(w => w.includes('旧版代码')), '重开必须告警旧版打开过')
  assert.equal(h.db(d => d.prepare('PRAGMA user_version').get().user_version), QQ_STORE_SCHEMA_VERSION)
  assert.equal(meta(h, 'outbox.dayCount'), dayCountAfterOld, '再升级不得丢失 C08 已结算的额度计数')
  assert.equal(h.db(d => d.prepare('SELECT COUNT(*) AS n FROM owner_journal WHERE turn_key = ?').get('ind-journal-1').n), 1, '再升级不得丢失私聊日志')
  assert.equal(h.seen().filter(s => s.outcome === 'legacy').length, 1, 'C08 发送的普通分享 seen 保留')
  h.advance(20 * minute)
  const rRetire = await h.bridge.flushProactive()
  assert.equal(rRetire.skipped, 'basis-no-longer-valid'); assert.equal(rRetire.sent, 0)
  h.advance(61_000)
  const rSend = await h.bridge.flushProactive()
  assert.equal(rSend.sent, 1)
  assert.ok(h.sent.at(-1).includes(r2.text.slice(0, 10)), '有效反思 r2 正常发出')
  assert.equal(h.seen().some(s => s.outcome === 'basis-invalid'), true, '已删除记忆反思以 basis-invalid 退役')
  assert.equal(h.sent.some(x => x.includes(r1.text.slice(0, 10))), false)
})

// ---------------------------------------------------------------- IND-09 已知缺口：v2 未迁移直退 C08
test('IND-09 已知未闭合缺口（RED 记录）：从未被 v3 打开的 v2 库直退 C08，已删除记忆反思仍会被发出', async t => {
  const base = process.env.R2P_BASELINE_DIR
  if (!base) { t.skip('R2P_BASELINE_DIR not set'); return }
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'vh08-g3-r2-gap-'))
  t.after(() => cleanupDir(root))
  const dir = path.join(root, 'memory-policy')
  const v2 = await makeV2Store(dir)
  v2.enqueueOutbox({ id: 'gap-reflection', text: '主人，小满刚才在 life 里有了个新念头，想告诉你：这条反思的依据记忆已被主人删除。', reason: 'life-reflection', at: T0, basis: JSON.stringify(['deleted-row', 'b'.repeat(64)]) })
  v2.close()
  const old = await (async () => { const mod = await import(pathToFileURL(path.join(base, 'test/helpers/qq-owner-bridge-runtime-sandbox.mjs')).href); return mod.createQQOwnerBridgeSandbox() })()
  t.after(() => old.close())
  const delivered = []
  let oldClock = T0 + 20 * minute
  const oldBridge = old.module.createQQOwnerBridge({
    dataDir: root, getConfig: () => ({ masterEnabled: true, qqOwnerProactiveEnabled: true, qqOwnerProactiveCooldownMinutes: 5, qqOwnerProactiveDailyLimit: 5 }),
    getOwnerId: () => '123456', sendOwnerPrivate: async ({ text: body }) => { delivered.push(body); return { ok: true } },
    now: () => oldClock, logger: { warn() {} },
  })
  for (let i = 0; i < 3 && oldBridge.status().pendingProactive > 0; i++) { await oldBridge.flushProactive(); oldClock += 6 * minute }
  oldBridge.close()
  // 本探针断言的是“缺口仍然存在”这一事实，不是保护通过：正式回退协议待所有者裁定。
  assert.equal(delivered.length, 1, '已知缺口：v2 未迁移库直退 C08 会发出带依据反思（无自动 held 保护）')
  assert.ok(delivered[0].includes('依据记忆已被主人删除'))
})

// ---------------------------------------------------------------- IND-10 drain 与溢出边界
test('IND-10 drain 只退役未发起带依据反思；已发起/未知结果行不受影响；溢出保护在途与已领取 held', async t => {
  const h = await harness(t)
  const r1 = h.add('阳台的多肉冒出了侧芽，这个变化想分享给主人。', 8)
  await h.queue(r1)
  const storeDir = path.dirname(h.bridge.status().storeFile)
  const storeFile = h.bridge.status().storeFile
  // 手工构造一条已发起的未知结果行（模拟崩溃隔离后的事实）
  h.db(d => d.prepare("INSERT INTO outbox(id,text,reason,created_at,basis,state,dispatched_at,lease_until,error) VALUES(?,?,?,?,?,'failed',?,0,'outcome-unknown')").run('ind-unknown', '', 'life-reflection', T0 + minute, JSON.stringify(['row-x', 'c'.repeat(64)]), T0 + minute))
  h.bridge.close()
  const store = openQqDurableStore({ dir: storeDir })
  assert.equal(store.drainReflectionsForRollback({ at: T0 + 30 * minute }), 1, '只退役未发起的带依据 held')
  store.close()
  const unknownAfter = (() => { const d = new DatabaseSync(storeFile); try { return d.prepare('SELECT * FROM outbox WHERE id = ?').get('ind-unknown') } finally { d.close() } })()
  assert.equal(unknownAfter.state, 'failed'); assert.equal(unknownAfter.error, 'outcome-unknown', 'drain 不得覆盖已发起事实')
  const retired = (() => { const d = new DatabaseSync(storeFile); try { return d.prepare("SELECT state,text,error FROM outbox WHERE reason='life-reflection' AND id <> 'ind-unknown'").get() } finally { d.close() } })()
  assert.equal(retired.state, 'failed'); assert.equal(retired.text, ''); assert.equal(retired.error, 'rollback-retired')
  h.restart()
  // 溢出：在途 sending 与已领取 held 受保护
  const row2 = h.add('深夜的便利店灯光很暖，这个画面想留给主人。', 9)
  await h.queue(row2)
  h.advance(6 * minute)
  const claimed = h.db(d => {
    const item = d.prepare("SELECT * FROM outbox WHERE reason='life-reflection' AND state='held'").get()
    d.prepare("UPDATE outbox SET lease_until = ? WHERE id = ?").run(T0 + 99 * minute, item.id)
    return item
  })
  for (let i = 0; i < 25; i++) h.bridge.queueProactive('主人，溢出压力普通分享' + i, { dedupeKey: 'ind-overflow-' + i })
  assert.ok(h.row(claimed.id), '已领取 held 不得被溢出淘汰')
  assert.equal(h.row(claimed.id).state, 'held')
})