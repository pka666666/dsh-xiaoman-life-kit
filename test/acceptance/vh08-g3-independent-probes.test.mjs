// R4-VH08-G3 independent acceptance probes (acceptance-side only; not part of the candidate).
// L0: real guarded identity memory, real SQLite, production QQ owner bridge and
// production OneBot outbound pipeline; only host RPC and channel I/O are replaced.
// Every scenario here is a negative/boundary case the implementer's
// test/g3-reflection-basis.test.mjs did not cover.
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

const minute = 60_000
const text = '雨后的散步让我想起小巷里的暖色灯光，这次联想值得留给主人。'
const immediate = () => new Promise(resolve => setImmediate(resolve))
const meta = (h, key) => h.db(d => d.prepare('SELECT value FROM meta WHERE key = ?').get(key)?.value)

async function harness(t, { memoryOverride } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'vh08-g3-'))
  const sandbox = await createQQOwnerBridgeSandbox()
  const { createLongTermMemory } = await loadFacadeFactory()
  const facade = createFacade(createLongTermMemory, path.join(root, 'mem'))
  const { createConservativeMemoryGuard } = await importOverlayLib('conservative-memory-guard.mjs')
  let clock = Date.parse('2026-12-30T02:00:00Z'), sender, ltm
  const guard = createConservativeMemoryGuard({ dataDir: path.join(root, 'guard'), now: () => clock })
  const memory = guard.guardLongTermMemory(facade)
  const sent = []
  let bridge
  const open = () => sandbox.module.createQQOwnerBridge({
    dataDir: path.join(root, 'qq'),
    getConfig: () => ({ masterEnabled: true, qqOwnerProactiveEnabled: true, qqOwnerProactiveCooldownMinutes: 5, qqOwnerProactiveDailyLimit: 3 }),
    getLongTermMemory: () => ltm === undefined ? memory : ltm,
    getMemoryGuard: () => guard, getOwnerId: () => '123456',
    sendOwnerPrivate: args => sender ? sender(args) : (sent.push(args.text), { ok: true }),
    now: () => clock, logger: { warn() {} },
  })
  bridge = open()
  t.after(() => { bridge.close(); facade.stop(); sandbox.close(); cleanupDir(root) })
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
    get bridge() { return bridge }, memory, facade, file, db, sent, add, queue,
    advance: ms => { clock += ms }, setSender: fn => { sender = fn }, setMemory: v => { ltm = v },
    restart() { bridge.close(); bridge = open() },
    row: id => db(d => d.prepare('SELECT * FROM outbox WHERE id = ?').get(id)),
  }
}

async function wireTransport() {
  const { OutboundPipeline } = await loadOutboundSandbox()
  const code = fs.readFileSync(new URL('../../overlay/dsh-onebot-qq/lib/index.js', import.meta.url), 'utf8')
  const start = code.indexOf('const qqSendOwnerPrivate = async'), end = code.indexOf('// 小满 life 自主分享出口', start)
  assert.ok(start >= 0 && end > start)
  const connection = { selfId: '987654' }, policy = { lifeOwnerQQ: '123456', adminUsers: ['123456'] }
  let call = async () => ({ message_id: '1' })
  const wire = []
  const pipeline = new OutboundPipeline({ config: { sensitivePatterns: [], textImageThreshold: 0 }, connected: () => true, selfId: () => connection.selfId, log() {}, call: async (...args) => { wire.push(args); return call(...args) } })
  const bridge = { stopping: false, sendToChat: pipeline.sendToChat.bind(pipeline) }
  const fn = new Function('connection', 'policy', 'bridge', 'resolveLifeOwnerId', 'lifeOwnerQQ', 'transportGeneration', code.slice(start, end) + '\nreturn qqSendOwnerPrivate;')(connection, policy, bridge, (id, admins) => admins.includes(id) ? id : '', '123456', 0)
  const channel = createQQChannel(); channel.bindOwnerTransport({ ownerId: '123456', sendOwnerPrivate: fn })
  return { pipeline, wire, bridge, send: channel.sendOwnerPrivate.bind(channel), setCall: fn => { call = fn } }
}

const outbox = h => h.db(d => d.prepare('SELECT id, state, reason, basis, text, error FROM outbox ORDER BY created_at').all())
const seen = h => h.db(d => d.prepare('SELECT id, outcome FROM outbox_seen ORDER BY seen_at').all())

test('VH08-G3-01 basis 列绑定原行 id+指纹而非展示文字；仅篡改 basis 而文字完好也退役，不占额度', async t => {
  const h = await harness(t), row = h.add()
  await h.queue(row)
  const item = outbox(h).find(r => r.reason === 'life-reflection')
  const parsed = JSON.parse(item.basis)
  assert.equal(parsed[0], row.id, 'basis carries the original memory row id')
  assert.match(parsed[1], /^[a-f0-9]{64}$/)
  assert.ok(!item.basis.includes('散步') && !item.basis.includes(row.text), 'basis is not display text')
  // Tamper only the fingerprint; the queued display text stays intact and the memory row is alive.
  h.db(d => d.prepare("UPDATE outbox SET basis = ? WHERE id = ?").run(JSON.stringify([parsed[0], 'f'.repeat(64)]), item.id))
  h.advance(5 * minute)
  const r = await h.bridge.flushProactive()
  t.diagnostic('flush=' + JSON.stringify(r))
  assert.equal(r.skipped, 'basis-no-longer-valid'); assert.equal(r.sent, 0)
  assert.equal(h.sent.length, 1, 'nothing new delivered')
  assert.equal(meta(h, 'outbox.dayCount'), '1', 'retirement does not consume the daily quota')
  assert.deepEqual(seen(h).map(s => s.outcome), ['sent', 'basis-invalid'])
})

test('VH08-G3-02 同文主人手工记忆不能顶替已删除的反思身份', async t => {
  const h = await harness(t), row = h.add()
  await h.queue(row)
  assert.equal(h.memory.remove(row.id), true)
  assert.equal(h.memory.addManual(row.text).ok, true)
  assert.equal(h.memory.activeMemories().some(m => m.text === row.text && m.source === 'owner-manual'), true)
  h.advance(5 * minute)
  assert.equal((await h.bridge.flushProactive()).skipped, 'basis-no-longer-valid')
  assert.equal(h.sent.length, 1); assert.equal(meta(h, 'outbox.dayCount'), '1')
})

test('VH08-G3-03 依据行被合成改写来源证据/创建时间 → 判失效退役；仅证据顺序变化 → 仍有效并发出', async t => {
  const h = await harness(t), a = h.add(text, 1)
  await h.queue(a)
  const raw = JSON.parse(fs.readFileSync(h.file, 'utf8'))
  const row = raw.memories.find(m => m.id === a.id)
  row.evidenceKeys = [...row.evidenceKeys].reverse()
  fs.writeFileSync(h.file, JSON.stringify(raw))
  h.advance(5 * minute)
  const r1 = await h.bridge.flushProactive()
  t.diagnostic('reorder flush=' + JSON.stringify(r1) + ' meta=' + JSON.stringify(h.db(d => d.prepare('SELECT key, value FROM meta').all())))
  assert.equal(r1.sent, 1, 'set semantics: evidence order is not identity')
  const b = h.add('周末整理旧照片时翻到了那年的车票，忽然很想再去一次海边看日出。', 2)
  await h.queue(b) // the immediate flush is held by cooldown; mutate before the next due flush
  const raw2 = JSON.parse(fs.readFileSync(h.file, 'utf8'))
  raw2.memories.find(m => m.id === b.id).evidenceKeys.push('c-new-evidence')
  fs.writeFileSync(h.file, JSON.stringify(raw2))
  h.advance(5 * minute)
  const r2 = await h.bridge.flushProactive()
  t.diagnostic('changed-source flush=' + JSON.stringify(r2))
  assert.equal(r2.skipped, 'basis-no-longer-valid')
  assert.equal(h.sent.length, 2); assert.equal(meta(h, 'outbox.dayCount'), '2')
})

test('VH08-G3-04 记忆接口未装配时保持 pending、不写 seen、不占额度；装回后同一项发出', async t => {
  const h = await harness(t), row = h.add()
  await h.queue(row); h.advance(5 * minute)
  h.setMemory(null)
  const r = await h.bridge.flushProactive()
  assert.equal(r.reason, 'basis-unavailable'); assert.equal(h.bridge.status().pendingProactive, 1)
  assert.equal(seen(h).length, 1)
  h.advance(61_000); h.setMemory(undefined)
  const r2 = await h.bridge.flushProactive()
  assert.equal(r2.sent, 1); assert.equal(h.sent.length, 2); assert.equal(meta(h, 'outbox.dayCount'), '2')
  assert.deepEqual(seen(h).map(s => s.outcome), ['sent', 'sent'], 'single seen receipt with ordinary sent outcome')
})

test('VH08-G3-05 畸形 basis（非JSON / 长度错 / 三元 / 指向手工行）不发送、不占额度；记录退役与暂时不可用的归类', async t => {
  const h = await harness(t)
  const manual = h.memory.addManual('主人手工记下的一条事实，不是反思。')
  const bad = ['not-json', JSON.stringify(['x', 'abc']), JSON.stringify(['x', 'a'.repeat(64), 1]), JSON.stringify([manual.id, 'a'.repeat(64)])]
  for (const [i, basis] of bad.entries())
    h.db(d => d.prepare("INSERT INTO outbox(id,text,reason,created_at,basis) VALUES(?,?,?,?,?)").run('bad' + i, '主人，小满刚才在 life 里有了个新念头，想告诉你：' + text, 'life-reflection', Date.parse('2026-12-30T02:01:00Z') + i, basis))
  h.advance(5 * minute)
  const outcome = {}
  for (let i = 0; i < 12 && outbox(h).length > 0; i++) {
    const r = await h.bridge.flushProactive()
    assert.equal(r.sent || 0, 0, 'nothing delivered')
    const rows = outbox(h)
    for (let j = 0; j < bad.length; j++) {
      if (outcome[j] !== undefined) continue
      if (!rows.some(x => x.id === 'bad' + j)) outcome[j] = 'retired'
    }
    h.advance(61_000)
  }
  for (const x of outbox(h)) outcome[x.id.replace('bad', '')] = 'deferred'
  t.diagnostic('malformed basis classification=' + JSON.stringify(outcome) + ' seen=' + JSON.stringify(seen(h)) + ' final=' + JSON.stringify(outbox(h).map(x => [x.id, x.state, x.attempts])))
  assert.equal(h.sent.length, 1); assert.equal(meta(h, 'outbox.dayCount'), '1')
  // Never sent, quota untouched. Observation: a syntactically broken basis is treated as
  // "temporarily unavailable" (JSON.parse throws) and stays pending with backoff instead of retiring.
  assert.deepEqual(outcome, { '1': 'retired', '2': 'retired', '3': 'retired', '0': 'deferred' })
})

test('VH08-G3-06 队首暂不可用项退避后，后续普通分享仅延迟一个 retry-wait，不被退役或丢失', async t => {
  const h = await harness(t), row = h.add()
  await h.queue(row); h.advance(5 * minute)
  const qn = h.bridge.queueProactive('主人，这是一条排在后面的普通分享。')
  t.diagnostic('queue normal=' + JSON.stringify(qn))
  assert.equal(qn.queued, true)
  h.setMemory(null)
  assert.equal((await h.bridge.flushProactive()).reason, 'basis-unavailable')
  const r2 = await h.bridge.flushProactive()
  assert.equal(r2.reason, 'retry-wait', 'claim of the deferred head starts the 60s retry-wait')
  h.advance(61_000); h.setMemory(undefined)
  const delivered = []
  for (let i = 0; i < 8 && h.bridge.status().pendingProactive > 0; i++) {
    const r = await h.bridge.flushProactive()
    if (r.sent === 1) delivered.push(h.sent.at(-1))
    else { assert.equal(r.reason, 'retry-wait', 'only the retry-wait gate may hold the queue'); h.advance(61_000) }
    h.advance(5 * minute)
  }
  t.diagnostic('delivered=' + JSON.stringify(delivered.map(x => x.slice(0, 12))) + ' pending=' + h.bridge.status().pendingProactive)
  assert.equal(h.bridge.status().pendingProactive, 0, 'both items eventually delivered')
  assert.equal(delivered.some(x => x.includes('排在后面的普通分享')), true, 'ordinary share behind a deferred head is not lost')
  assert.equal(delivered.filter(x => x.includes('有了个新念头')).length, 1, 'reflection sent exactly once after memory is back')
})

test('VH08-G3-07 OneBot 入口：checkBasis 抛错或返回未知值均不提交 RPC 且保持 pending；无 checkBasis 的普通分享照常发出', async t => {
  const h = await harness(t), row = h.add(), w = await wireTransport()
  h.setSender(w.send); await h.queue(row); h.advance(5 * minute)
  let mode = 'throw'
  // Feed the production closure with checkBasis variants; the owner channel is the real one.
  const channel = createQQChannel()
  channel.bindOwnerTransport({ ownerId: '123456', sendOwnerPrivate: args => w.send({ ...args, checkBasis: mode === 'none' ? undefined : () => { if (mode === 'throw') throw Error('boom'); return mode } }) })
  h.setSender(channel.sendOwnerPrivate.bind(channel))
  for (const m of ['throw', 'definitely-valid', 'invalid']) {
    mode = m
    const r = await h.bridge.flushProactive()
    assert.equal(w.wire.length, 0, 'no RPC for mode ' + m)
    if (m === 'invalid') { assert.equal(r.skipped, 'basis-no-longer-valid') } else { assert.equal(r.reason, 'basis-unavailable'); assert.equal(h.bridge.status().pendingProactive, 1); h.advance(10 * minute) }
  }
  assert.equal(h.sent.length, 1)
  mode = 'none'
  assert.equal(h.bridge.queueProactive('主人，普通分享不带依据回调。').queued, true)
  h.advance(61_000)
  assert.equal((await h.bridge.flushProactive()).sent, 1); assert.equal(w.wire.length, 1)
})

test('VH08-G3-08 串行等待期间宿主停止（非依据原因）：未提交 RPC，但被记为 outcome-unknown 隔离（残留观察项）', async t => {
  const h = await harness(t), row = h.add(), w = await wireTransport()
  h.setSender(w.send); await h.queue(row); h.advance(5 * minute)
  let release; const hold = new Promise(r => { release = r })
  const barrier = w.pipeline.enqueue('private:123456', () => hold)
  const pending = h.bridge.flushProactive()
  await immediate(); w.bridge.stopping = true
  release(); await barrier
  const r = await pending
  assert.equal(w.wire.length, 0, 'RPC never submitted')
  const rowAfter = outbox(h)[0]
  assert.equal(r.reason, 'outcome-unknown')
  assert.equal(rowAfter.state, 'failed'); assert.equal(rowAfter.text, '')
})

test('VH08-G3-09 RPC 在途时租约到期并重启：恢复为 pending 后再次提交（既有 crash-lease 残留）；旧桥迟到回执触及已关闭存储', async t => {
  const h = await harness(t), row = h.add(), w1 = await wireTransport()
  h.setSender(w1.send); await h.queue(row); h.advance(5 * minute)
  let release; w1.setCall(() => new Promise(r => { release = r }))
  const first = h.bridge.flushProactive()
  const firstOutcome = first.then(() => 'resolved', e => 'rejected:' + e?.message)
  await immediate(); assert.equal(w1.wire.length, 1)
  // Crash-style restart: the old process (and its outbound queue) is gone; only the SQLite row survives.
  h.advance(11 * minute); h.restart()
  assert.equal(outbox(h)[0].state, 'pending', 'expired lease recovered on reopen')
  h.advance(61_000)
  const w2 = await wireTransport(); h.setSender(w2.send)
  const r2 = await h.bridge.flushProactive()
  assert.equal(r2.sent, 1); assert.equal(w2.wire.length, 1)
  assert.equal(w2.wire[0][1].message[0].data.text, w1.wire[0][1].message[0].data.text, 'identical content submitted twice')
  release({ message_id: '1' }) // late receipt of the pre-restart RPC
  const late = await Promise.race([firstOutcome, new Promise(r => setTimeout(() => r('no-settle'), 500))])
  t.diagnostic('late first flush result: ' + late + '; dayCount=' + meta(h, 'outbox.dayCount') + '; seen=' + JSON.stringify(seen(h).map(s => s.outcome)))
  // Pre-existing close-during-send behaviour (not introduced by G3): the old bridge's late
  // completion touches a closed store and rejects; quota/seen were already settled by the retry.
  assert.equal(h.db(d => d.prepare('SELECT count(*) AS n FROM outbox').get().n), 0)
  assert.equal(meta(h, 'outbox.dayCount'), '2')
})

test('VH08-G3-10 真实 v1 库由基线模块创建 → v2 增量迁移；回退基线模块仍可读写（但不执行 G3 校验）', async t => {
  const base = process.env.G3_BASELINE_DIR
  if (!base) { t.skip('G3_BASELINE_DIR not set'); return }
  const baseline = await import(pathToFileURL(path.join(base, 'overlay/dsh-dafeiyu-life/lib/qq-durable-store.mjs')).href)
  const candidate = await import('../../overlay/dsh-dafeiyu-life/lib/qq-durable-store.mjs')
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vh08-g3-v1-'))
  t.after(() => cleanupDir(dir))
  const v1 = baseline.openQqDurableStore({ dir })
  assert.equal(v1.enqueueOutbox({ id: 'v1-reflection', text: 'legacy reflection', reason: 'life-reflection' }).queued, true)
  assert.equal(v1.enqueueOutbox({ id: 'v1-normal', text: 'legacy normal', reason: 'life-share' }).queued, true)
  v1.completeOutbox('v1-normal', { at: 1 })
  const db1 = new DatabaseSync(path.join(dir, 'qq-bridge.sqlite'))
  assert.equal(db1.prepare('PRAGMA user_version').get().user_version, 1)
  assert.equal(db1.prepare('PRAGMA table_info(outbox)').all().some(c => c.name === 'basis'), false)
  db1.close(); v1.close()
  const v2 = candidate.openQqDurableStore({ dir })
  const db2 = new DatabaseSync(path.join(dir, 'qq-bridge.sqlite'))
  assert.equal(db2.prepare('PRAGMA user_version').get().user_version, 2)
  const cols = db2.prepare('PRAGMA table_info(outbox)').all().map(c => c.name)
  assert.ok(cols.includes('basis') && db2.prepare('PRAGMA table_info(outbox_seen)').all().some(c => c.name === 'outcome'))
  assert.deepEqual(db2.prepare('SELECT id, basis FROM outbox ORDER BY id').all().map(r => [r.id, r.basis]), [['v1-reflection', '']])
  assert.equal(db2.prepare('SELECT outcome FROM outbox_seen').get().outcome, 'legacy')
  db2.close()
  assert.equal(v2.enqueueOutbox({ id: 'v2-bound', text: 'bound reflection', reason: 'life-reflection', basis: '["m","a"]' }).queued, true)
  const claimedByV2 = [v2.claimNextOutbox({ at: Date.now() })?.id, v2.claimNextOutbox({ at: Date.now() })?.id]
  assert.deepEqual(claimedByV2.sort(), ['v1-reflection', 'v2-bound'], 'both pre- and post-migration rows remain claimable')
  v2.close()
  const back = baseline.openQqDurableStore({ dir })
  const claimed = back.claimNextOutbox({ at: Date.now() + 3600_000 })
  assert.ok(claimed && claimed.id, 'old code can still claim rows written by v2 (lease expired by clock)')
  if (claimed.id === 'v2-bound') assert.equal(claimed.basis, '["m","a"]', 'old code reads the row but ignores basis')
  assert.equal(back.completeOutbox(claimed.id, { at: Date.now() }), true)
  assert.equal(back.enqueueOutbox({ id: 'rollback-new', text: 'written by old code' }).queued, true)
  const db3 = new DatabaseSync(path.join(dir, 'qq-bridge.sqlite'))
  assert.equal(db3.prepare('PRAGMA user_version').get().user_version, 1, 'old code stamps its own version back')
  assert.equal(db3.prepare('SELECT outcome FROM outbox_seen WHERE id=?').get(claimed.id).outcome, 'legacy')
  db3.close(); back.close()
  const again = candidate.openQqDurableStore({ dir })
  const db4 = new DatabaseSync(path.join(dir, 'qq-bridge.sqlite'))
  assert.equal(db4.prepare('PRAGMA user_version').get().user_version, 2, 're-upgrade after rollback is idempotent')
  assert.equal(db4.prepare("SELECT basis FROM outbox WHERE id='v2-bound'").get().basis, '["m","a"]', 'bound basis survives a rollback round-trip')
  db4.close(); again.close()
})

test('VH08-G3-11 正常主动分享与小满自主性不受误伤：普通分享连续发出、有效反思重启后发出、不可绑定的行不排队', async t => {
  const h = await harness(t)
  const row = h.add('雨后走过的小路很安静，树叶还挂着水滴。'.repeat(20))
  assert.ok(row.text.length > 240)
  await h.queue(row); h.restart(); h.advance(5 * minute)
  assert.equal((await h.bridge.flushProactive()).sent, 1)
  assert.ok(h.sent.at(-1).startsWith('主人，小满刚才在 life 里有了个新念头'))
  h.advance(5 * minute)
  assert.equal(h.bridge.queueProactive('主人，普通主动分享一条。').queued, true)
  assert.equal((await h.bridge.flushProactive()).sent, 1)
  h.advance(5 * minute)
  const manual = h.memory.addManual('主人手工记录，不是反思，不应被当作主动反思分享。')
  h.bridge.notifyLifeReflection([{ ...manual }])
  await immediate()
  assert.equal(h.bridge.status().pendingProactive, 0, 'non-reflection row is never queued as a reflection share')
  h.bridge.notifyLifeReflection([{ id: 'x', source: 'life-reflection', createdAt: new Date().toISOString(), evidenceKeys: [], text }])
  await immediate()
  assert.equal(h.bridge.status().pendingProactive, 0, 'row without evidence cannot establish identity')
  assert.equal(h.sent.length, 3); assert.equal(meta(h, 'outbox.dayCount'), '3')
})
