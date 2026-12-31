// R4-VH08-G3-R3 独立验收探针（不在开发候选提交内，位于独立验收证据分支）。
// 固定对象：候选 PR #73 = 6069ccd55caf042d623d50267e29c4d1f8ed6df4；
//          开发基线 PR #57 = b5c4040147339f973b13aafeda06c07a6130cffd；
//          批准方案 = 7a742768ba28e635a7aca99e9b0467d1d28ba043；
//          固定旧版生产桥 C08 = cc63507703268756d1e9bd59f92fba08698e53ba。
// 原则：使用真实 node:sqlite 与真实生产桥（仅替换外部消息通道 sendOwnerPrivate 与时钟）；
// 不联网、不真实外发、不写正式 Life 数据目录、不修改候选源码或全局时区。
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'
import { pathToFileURL, fileURLToPath } from 'node:url'
import {
  prepareRollback, authorizeRollback, releaseRollbackGate, reconcileRollback,
  riskScan, handoverBlockers, checkWriteStop, snapshotDatabase,
  migrateDatabase, settleInflightDatabase, armRollbackGate, RollbackError,
  ROLLBACK_GATE_TRIGGERS, ROLLBACK_GATE_KEYS,
} from '../../scripts/rollback-prepare.mjs'
import { openQqDurableStore } from '../../overlay/dsh-dafeiyu-life/lib/qq-durable-store.mjs'
import { agreementScope, createLifeAgreementKernel, AGREEMENT_FILE } from '../../overlay/dsh-dafeiyu-life/lib/life-agreement-kernel.mjs'
import { createOwnerAgreementApplication } from '../../overlay/dsh-dafeiyu-life/lib/life-agreement-application.mjs'

const here = path.dirname(fileURLToPath(import.meta.url))
const workspaceRoot = path.resolve(here, '..', '..')
const T0 = Date.parse('2026-12-30T02:00:00Z') // 2026-12-30 10:00 +08:00
const MIN = 60_000
const REFL_PREFIX = '主人，小满刚才在 life 里有了个新念头，想告诉你：'
const PROACTIVE_CFG = { masterEnabled: true, qqOwnerProactiveEnabled: true, qqOwnerProactiveCooldownMinutes: 5, qqOwnerProactiveDailyLimit: 5 }

function resolveC08Dir() {
  for (const dir of [process.env.R3_C08_DIR, path.resolve(workspaceRoot, '..', 'ref', 'c08')]) {
    if (dir && fs.existsSync(path.join(dir, 'overlay/dsh-dafeiyu-life/lib/qq-owner-bridge.mjs'))) return dir
  }
  return null
}
const c08Dir = resolveC08Dir()
const skipNoC08 = c08Dir ? false : '固定旧版 C08 参考源不可用（设置 R3_C08_DIR）'

const sha256File = file => createHash('sha256').update(fs.readFileSync(file)).digest('hex')
const immediate = () => new Promise(resolve => setImmediate(resolve))
const snapDb = (file, fn) => { const db = new DatabaseSync(file); try { return fn(db) } finally { db.close() } }
const rowsOf = file => snapDb(file, db => db.prepare('SELECT * FROM outbox ORDER BY created_at ASC, rowid ASC').all())
const seenOf = file => snapDb(file, db => db.prepare('SELECT id, seen_at, outcome FROM outbox_seen ORDER BY seen_at ASC, id ASC').all())
const metaOf = (file, key) => snapDb(file, db => db.prepare('SELECT value FROM meta WHERE key = ?').get(key)?.value)
const userVersionOf = file => snapDb(file, db => db.prepare('PRAGMA user_version').get().user_version)
const triggersOf = file => snapDb(file, db => db.prepare("SELECT name, sql FROM sqlite_master WHERE type = 'trigger' ORDER BY name").all())
const countRows = file => snapDb(file, db => db.prepare('SELECT COUNT(*) AS n FROM outbox').get().n)

function basisOf(row) {
  const digest = createHash('sha256').update(JSON.stringify([row.sourceKey || '', row.createdAt, [...new Set(row.evidenceKeys)].sort()])).digest('hex')
  return JSON.stringify([row.id, digest])
}
async function waitFor(fn, label, attempts = 400) {
  for (let i = 0; i < attempts; i++) {
    const v = fn()
    if (v) return v
    await immediate()
  }
  throw new Error('waitFor timeout: ' + label)
}

async function makeLab(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'vh08-g3-r3-vp-'))
  const clock = { t: T0 }
  const sandboxHelper = await import(pathToFileURL(path.join(workspaceRoot, 'test/helpers/qq-owner-bridge-runtime-sandbox.mjs')).href)
  const v3sandbox = await sandboxHelper.createQQOwnerBridgeSandbox()
  const { loadFacadeFactory, createFacade, importOverlayLib } = await import(pathToFileURL(path.join(workspaceRoot, 'test/fixtures/prep-t08-t11/load-facade.mjs')).href)
  const { createLongTermMemory } = await loadFacadeFactory()
  const facade = createFacade(createLongTermMemory, path.join(root, 'mem'))
  const { createConservativeMemoryGuard } = await importOverlayLib('conservative-memory-guard.mjs')
  const guard = createConservativeMemoryGuard({ dataDir: path.join(root, 'guard'), now: () => clock.t })
  const memory = guard.guardLongTermMemory(facade)
  const opened = []
  const sandboxes = [v3sandbox]
  let c08sandbox = null
  let c08tries = 0
  async function openBridge(version) {
    let mod
    if (version === 'v3') mod = v3sandbox.module
    else if (version === 'c08') {
      if (!c08sandbox) {
        if (!c08Dir) throw new Error('C08 unavailable')
        c08tries++
        const helper = await import(pathToFileURL(path.join(c08Dir, 'test/helpers/qq-owner-bridge-runtime-sandbox.mjs')).href)
        c08sandbox = await helper.createQQOwnerBridgeSandbox()
        sandboxes.push(c08sandbox)
      }
      mod = c08sandbox.module
    } else throw new Error('unknown version: ' + version)
    const w = {
      version, sent: [], warns: [],
      sender: args => { w.sent.push(args.text); return { ok: true } },
    }
    w.setSender = fn => { w.sender = fn }
    w.advance = ms => { clock.t += ms }
    Object.defineProperty(w, 't', { get: () => clock.t })
    w.db = fn => snapDb(w.file, fn)
    w.rows = () => rowsOf(w.file)
    w.seen = () => seenOf(w.file)
    w.meta = key => metaOf(w.file, key)
    w.close = () => { try { w.bridge.close() } catch { /* ignore */ } }
    w.bridge = mod.createQQOwnerBridge({
      dataDir: path.join(root, 'qq'),
      getConfig: () => ({ ...PROACTIVE_CFG }),
      getLongTermMemory: () => memory, getMemoryGuard: () => guard, getOwnerId: () => '123456',
      sendOwnerPrivate: args => w.sender(args),
      now: () => clock.t,
      logger: { warn: m => w.warns.push(String(m)) },
    })
    w.file = w.bridge.status().storeFile
    opened.push(w)
    return w
  }
  const lab = {
    root, memory, guard, clock, openBridge,
    get t() { return clock.t },
    get c08Opens() { return c08tries },
    advance(ms) { clock.t += ms },
    addMemory(body, n) {
      const r = memory.addReflectedMemories([{ text: body, candidateIds: ['c-' + String(n).padStart(18, 'a')], sourceKey: 'reflection:' + n }])
      if (r.added !== 1) throw new Error('addMemory failed: ' + JSON.stringify(r))
      return memory.activeMemories().find(m => m.id === r.rows[0].id)
    },
    withdrawDecision(memoryId, reason = '主人撤回该决定') {
      const file = path.join(memory.storeDir, 'dafeiyu.json')
      const data = JSON.parse(fs.readFileSync(file, 'utf8'))
      const row = data.memories.find(m => String(m.id) === String(memoryId))
      if (!row) throw new Error('withdrawDecision: not found ' + memoryId)
      row['已被取代'] = { by: 'owner-withdrawal', reason, at: new Date(clock.t + 1000).toISOString() }
      const tmp = file + '.tmp-' + process.pid
      fs.writeFileSync(tmp, JSON.stringify(data, null, 2))
      fs.renameSync(tmp, file)
    },
    refreshMemory() {
      // 重新打开 guarded 记忆，模拟进程重启后从磁盘读取删除/撤回结果。
      return memory
    },
  }
  t.after(() => {
    for (const b of opened) { try { b.close() } catch { /* ignore */ } }
    try { facade.stop() } catch { /* ignore */ }
    for (const s of sandboxes) { try { s.close() } catch { /* ignore */ } }
    try { fs.rmSync(root, { recursive: true, force: true }) } catch { /* ignore */ }
  })
  return lab
}

function makeStoreDb(dir, { now = T0 } = {}) {
  const store = openQqDurableStore({ dir, now: () => now })
  store.close()
  return path.join(dir, 'qq-bridge.sqlite')
}

// ─────────────────────────────────────────────────────────────────────────
// VP-01 真实 v3 + 固定 C08 生产桥全链路
// ─────────────────────────────────────────────────────────────────────────
test('VP-01 全链路：普通/反思均不盲重发；未授权闸门拒写；授权后 C08 只发合法普通；删除/撤回不复活；额度/seen/日志连续', { skip: skipNoC08 }, async t => {
  const lab = await makeLab(t)
  const M = {
    deleted: '独立验收示例记忆：雨后的小路有一串浅浅的脚印，被主人要求忘记。',
    withdrawn: '独立验收示例记忆：旧约定说周末去河边，后来被主人撤回。',
    valid: '独立验收示例记忆：今天把一件拖了很久的小事做完了，心里很轻。',
    inflight: '独立验收示例记忆：夜里的风把窗台的叶子吹得沙沙响。',
  }
  const TX = {
    sent: '主人，这是回退前已经正常送达的普通分享。',
    flight: '主人，这是一条已经发起外部写入但回执丢失的普通分享。',
    pending: '主人，这是一条留在队列里等待旧版发送的合法普通分享。',
  }
  const mDel = lab.addMemory(M.deleted, 1)
  const mWd = lab.addMemory(M.withdrawn, 2)
  const mOk = lab.addMemory(M.valid, 3)
  const mFlow = lab.addMemory(M.inflight, 4)
  for (const m of [mDel, mWd, mOk, mFlow]) {
    assert.equal(m.source, 'life-reflection')
    assert.equal(lab.memory.readReflectionShareBasis(m.id).status, 'valid')
  }

  // --- v3 生产运行期 ---
  const b1 = await lab.openBridge('v3')
  assert.equal(b1.bridge.queueProactive(TX.sent, { dedupeKey: 'vp01-sent' }).queued, true)
  const first = await b1.bridge.flushProactive()
  assert.equal(first.sent, 1)
  assert.deepEqual(b1.sent, [TX.sent])
  assert.equal(b1.meta('outbox.dayCount'), '1')
  const lastSentAt1 = b1.meta('outbox.lastSentAt')
  lab.advance(6 * MIN) // 越过 5 分钟冷却与 60 秒重试等待

  b1.setSender(args => { assert.equal(typeof args.onDispatched, 'function'); args.onDispatched(); return new Promise(() => {}) })
  assert.equal(b1.bridge.queueProactive(TX.flight, { dedupeKey: 'vp01-flight' }).queued, true)
  void b1.bridge.flushProactive()
  const rowFlight = await waitFor(() => {
    const r = b1.rows().find(x => x.text === TX.flight)
    return r && r.state === 'sending' && r.dispatched_at > 0 ? r : null
  }, 'ordinary in-flight dispatched')
  assert.deepEqual(b1.sent, [TX.sent], '挂起通道不产生可信送达')
  b1.close()
  const file = b1.file
  assert.equal(b1.meta('outbox.dayCount'), '1', '未送达的在途普通分享不占额度')
  assert.equal(b1.meta('outbox.lastSentAt'), lastSentAt1)

  // 反思 4 条（含在途一条）与 1 条合法待发普通分享
  const b2 = await lab.openBridge('v3')
  assert.equal(b2.file, file)
  for (const [m, n] of [[mFlow, 1], [mDel, 2], [mWd, 3], [mOk, 4]]) {
    const r = b2.bridge.queueProactive(REFL_PREFIX + m.text, { reason: 'life-reflection', basis: basisOf(m) })
    assert.equal(r.queued, true, '反思入队 ' + n)
  }
  assert.equal(b2.bridge.queueProactive(TX.pending, { dedupeKey: 'vp01-pending' }).queued, true)
  let rows = b2.rows()
  const idFlowRefl = rows.find(r => r.basis === basisOf(mFlow)).id
  const idDel = rows.find(r => r.basis === basisOf(mDel)).id
  const idWd = rows.find(r => r.basis === basisOf(mWd)).id
  const idOk = rows.find(r => r.basis === basisOf(mOk)).id
  const idPending = rows.find(r => r.text === TX.pending).id
  for (const id of [idFlowRefl, idDel, idWd, idOk]) {
    const r = rows.find(x => x.id === id)
    assert.equal(r.state, 'held'); assert.equal(r.reason, 'life-reflection'); assert.equal(r.dispatched_at, 0)
  }
  assert.equal(rows.find(x => x.id === idPending).state, 'pending')

  lab.advance(6 * MIN)
  b2.setSender(args => { assert.equal(typeof args.onDispatched, 'function'); args.onDispatched(); return new Promise(() => {}) })
  void b2.bridge.flushProactive()
  const rowFlowRefl = await waitFor(() => {
    const r = b2.rows().find(x => x.id === idFlowRefl)
    return r && r.state === 'held' && r.dispatched_at > 0 ? r : null
  }, 'reflection in-flight dispatched')
  assert.equal(b2.meta('outbox.dayCount'), '1', '已发起未结算反思不占额度')
  b2.close()

  // --- 回退前的删除/撤回与日志 ---
  assert.equal(lab.memory.remove(mDel.id), true)
  lab.withdrawDecision(mWd.id, '主人撤回该决定')
  assert.equal(lab.memory.readReflectionShareBasis(mDel.id).status, 'invalid')
  assert.equal(lab.memory.readReflectionShareBasis(mWd.id).status, 'invalid')
  assert.equal(lab.memory.readReflectionShareBasis(mOk.id).status, 'valid')
  snapDb(file, db => {
    db.prepare('INSERT INTO owner_journal(turn_key, at, message_id, user_hash, redacted, categories, user_text, assistant_text, created_at) VALUES(?,?,?,?,?,?,?,?,?)')
      .run('vp01-owner-1', T0, 'vm-1', 'vh-1', 0, '[]', '回退前的主人消息', '回退前的小满回应', T0)
    db.prepare('INSERT INTO group_journal(group_id, at, redacted, categories, user_text, assistant_text, created_at) VALUES(?,?,?,?,?,?,?)')
      .run('123456789', T0, 0, '[]', '回退前的群消息', '回退前的群回应', T0)
  })

  // --- 准备：真实快照/迁移/结算/风险/闸门 ---
  const preRowsCount = countRows(file)
  const preSeenCount = snapDb(file, db => db.prepare('SELECT COUNT(*) AS n FROM outbox_seen').get().n)
  const backupDir = path.join(lab.root, 'snapshots')
  const prep = prepareRollback(file, { backupDir, now: () => lab.t + MIN })
  assert.equal(prep.ok, true)
  assert.equal(prep.action, 'prepared')
  assert.equal(prep.snapshot.reused, false)
  assert.equal(prep.snapshot.userVersion, 3)
  assert.equal(prep.snapshot.integrity, 'ok')
  assert.equal(prep.snapshot.sha256, sha256File(prep.snapshot.path), '快照 SHA-256 与落盘文件一致')
  // 快照保存的是迁移前状态：在途行仍有正文与发起标记
  const snapRow = id => snapDb(prep.snapshot.path, db => db.prepare('SELECT * FROM outbox WHERE id = ?').get(id))
  assert.equal(countRows(prep.snapshot.path), preRowsCount)
  assert.equal(snapRow(rowFlight.id).text, TX.flight)
  assert.equal(snapRow(rowFlight.id).dispatched_at, rowFlight.dispatched_at)
  assert.equal(snapRow(idFlowRefl).state, 'held')
  assert.equal(snapRow(idFlowRefl).dispatched_at, rowFlowRefl.dispatched_at)
  assert.ok(snapRow(idDel).text.startsWith(REFL_PREFIX + M.deleted), '快照保留删除前已入队的反思原文')
  assert.equal(snapRow(idPending).state, 'pending')

  assert.equal(prep.settlement.quarantinedUnknown, 2)
  assert.deepEqual([...prep.settlement.quarantinedIds].sort(), [rowFlight.id, idFlowRefl].sort())
  assert.equal(prep.settlement.returnedToPending, 0)
  assert.equal(prep.settlement.releasedHeld, 0)
  assert.equal(prep.risk.userVersion, 3)
  assert.equal(prep.risk.schemaFloor, 3)
  assert.equal(prep.risk.boundReflectionsPendingOrSending, 0)
  assert.equal(prep.risk.heldReflections, 3)
  assert.equal(prep.risk.inflightDispatched, 0)
  assert.equal(prep.risk.inflightUndispatchedSending, 0)
  assert.equal(prep.risk.quarantinedUnknown, 2)
  assert.equal(prep.risk.normalPending, 1)
  assert.equal(prep.risk.gateArmed, true)
  assert.equal(prep.risk.rollbackAuthorized, false)
  assert.equal(prep.risk.gateTriggers.valid, true)
  assert.deepEqual(handoverBlockers(prep.risk, { requireGate: true }), [])
  rows = rowsOf(file)
  for (const [id, dispatched] of [[rowFlight.id, rowFlight.dispatched_at], [idFlowRefl, rowFlowRefl.dispatched_at]]) {
    const r = rows.find(x => x.id === id)
    assert.equal(r.state, 'failed'); assert.equal(r.error, 'outcome-unknown'); assert.equal(r.text, '')
    assert.equal(r.dispatched_at, dispatched, '保留发起事实')
  }
  for (const id of [idDel, idWd, idOk]) {
    const r = rows.find(x => x.id === id)
    assert.equal(r.state, 'held'); assert.equal(r.dispatched_at, 0); assert.ok(r.text.startsWith(REFL_PREFIX))
  }
  assert.equal(rows.find(x => x.id === idPending).state, 'pending')

  // 闸门已武装未授权：任何方向 SQL 写入 outbox 都被 SQLite 拒绝（旧版/绕过工具都一样）
  for (const sql of [
    "INSERT INTO outbox(id, text, reason, created_at, state, basis) VALUES('vp-gate-x', '主人，闸门后的新动作不应写入。', 'life-share', 1, 'pending', '')",
    "UPDATE outbox SET attempts = attempts + 1 WHERE id = '" + idPending + "'",
    "DELETE FROM outbox WHERE id = '" + idPending + "'",
  ]) {
    assert.throws(() => snapDb(file, db => { db.exec('BEGIN IMMEDIATE'); try { db.exec(sql); db.exec('COMMIT') } catch (e) { try { db.exec('ROLLBACK') } catch {} ; throw e } }), /rollback-gate/)
  }
  assert.equal(countRows(file), rows.length, '闸门拒绝后行集合不变')

  // --- 授权（幂等） ---
  const auth1 = authorizeRollback(file)
  assert.equal(auth1.ok, true); assert.equal(auth1.action, 'authorized')
  assert.equal(auth1.risk.rollbackAuthorized, true)
  const beforeAuth2 = JSON.stringify({ rows: rowsOf(file), seen: seenOf(file), meta: snapDb(file, db => db.prepare('SELECT key, value FROM meta ORDER BY key').all()) })
  const auth2 = authorizeRollback(file)
  assert.equal(auth2.action, 'already-authorized')
  assert.equal(JSON.stringify({ rows: rowsOf(file), seen: seenOf(file), meta: snapDb(file, db => db.prepare('SELECT key, value FROM meta ORDER BY key').all()) }), beforeAuth2)

  // --- 真实旧版 C08 生产桥运行：只发 1 条合法普通分享 ---
  lab.advance(4 * MIN)
  const old = await lab.openBridge('c08')
  assert.equal(old.file, file)
  const oldRes = await old.bridge.flushProactive()
  assert.equal(oldRes.sent, 1)
  assert.deepEqual(old.sent, [TX.pending], '旧版只发合法普通分享，不碰 held/unknown/已删除/已撤回')
  assert.equal(old.sent.some(x => x.includes('小满刚才在 life') || [M.deleted, M.withdrawn, M.valid, M.inflight, TX.flight].some(t => x.includes(t))), false)
  rows = old.rows()
  const expectedHeld = new Map([[idDel, M.deleted], [idWd, M.withdrawn], [idOk, M.valid]])
  for (const id of [idDel, idWd, idOk]) {
    const r = rows.find(x => x.id === id)
    assert.equal(r.state, 'held'); assert.ok(r.text.startsWith(REFL_PREFIX + expectedHeld.get(id)), 'held 正文保留')
    assert.equal(r.basis, basisOf(id === idDel ? mDel : id === idWd ? mWd : mOk))
    assert.equal(r.dispatched_at, 0)
  }
  assert.equal(rows.find(x => x.id === rowFlight.id).state, 'failed')
  assert.equal(rows.find(x => x.id === idFlowRefl).state, 'failed')
  assert.equal(rows.find(x => x.id === idPending), undefined, '旧版发送后删除 outbox 行')
  const seenAfterOld = old.seen()
  assert.equal(seenAfterOld.filter(s => s.outcome === 'legacy').length, 1)
  assert.equal(seenAfterOld.filter(s => s.outcome === 'sent').length, 1)
  assert.equal(seenAfterOld.find(s => s.outcome === 'legacy').id, idPending)
  assert.equal(old.meta('outbox.dayCount'), '2', '额度连续 1→2')
  assert.equal(old.meta('outbox.lastSentAt'), String(lab.t))
  assert.equal(userVersionOf(file), 1, '旧版把 user_version 写回 1')
  assert.equal(old.meta('outbox.schemaFloor'), '3', 'schemaFloor 只增不减')
  lab.advance(6 * MIN)
  const oldRes2 = await old.bridge.flushProactive()
  assert.equal(oldRes2.sent, 0, '无新动作时旧版不重复发送')
  assert.equal(old.sent.length, 1)

  // 旧版运行后重复 prepare 为 no-op，且不覆盖旧版版本痕迹
  const prepAgain = prepareRollback(file, { backupDir, now: () => lab.t })
  assert.equal(prepAgain.action, 'noop-already-authorized')
  assert.equal(prepAgain.snapshot, null)
  assert.equal(userVersionOf(file), 1)

  // 旧版迟到/重复回执（真实 C08 存储 API）：已删除的行再次 complete 返回 false，不改 seen/额度
  const c08StoreDir = path.dirname(file), c08FileName = path.basename(file)
  const legacyStore = (await import(pathToFileURL(path.join(c08Dir, 'overlay/dsh-dafeiyu-life/lib/qq-durable-store.mjs')).href)).openQqDurableStore({ dir: c08StoreDir, file: c08FileName, now: () => lab.t })
  const seenBeforeLate = JSON.stringify(seenOf(file))
  const quotaBeforeLate = JSON.stringify([metaOf(file, 'outbox.dayCount'), metaOf(file, 'outbox.lastSentAt')])
  assert.equal(legacyStore.completeOutbox(idPending, { at: lab.t + 5000 }), false)
  assert.equal(JSON.stringify(seenOf(file)), seenBeforeLate)
  assert.equal(JSON.stringify([metaOf(file, 'outbox.dayCount'), metaOf(file, 'outbox.lastSentAt')]), quotaBeforeLate)
  legacyStore.close()
  old.close()

  // --- 再升级核对 ---
  const rec = reconcileRollback(file, { now: () => lab.t, warn: () => {} })
  assert.equal(rec.ok, true, JSON.stringify(rec.issues))
  assert.equal(rec.action, 'reconciled')
  assert.equal(rec.oldCodeDetected, true)
  assert.equal(rec.gate.wasArmed, true); assert.equal(rec.gate.wasAuthorized, true)
  assert.equal(rec.gate.droppedTriggers.length, 3); assert.equal(rec.gate.removedKeys.length, 2)
  for (const k of ['gateReleased', 'schemaAtV3', 'noSendingLeft', 'heldPreserved', 'unknownPreserved', 'unknownBodyCleared', 'seenPreserved', 'quotaContinuous', 'journalsContinuous', 'noSilentOutboxLoss']) {
    assert.equal(rec.checks[k], true, 'reconcile 检查项 ' + k + ': ' + JSON.stringify(rec.issues))
  }
  assert.equal(rec.risk.userVersion, 3); assert.equal(rec.risk.schemaFloor, 3)
  assert.equal(rec.risk.gateArmed, false); assert.equal(rec.risk.rollbackAuthorized, false)
  assert.equal(rec.stats.reopenedByOldCode, true)
  assert.equal(rec.warns.some(w => w.includes('旧版代码')), true)
  assert.deepEqual(rec.after.seenByOutcome, { legacy: 1, sent: 1 })
  assert.deepEqual(rec.newUnknownIds, [])
  assert.deepEqual(rec.newSeenLegacy, [], '旧版发送的 seen(legacy) 在核对前已落库，核对本身不新增 legacy')
  assert.equal(JSON.stringify(rec.before.quota), JSON.stringify(rec.after.quota))
  assert.equal(rec.before.journals.ownerTurns, 1); assert.equal(rec.before.journals.groups, 1)
  assert.equal(rec.after.journals.ownerTurns, 1); assert.equal(rec.after.journals.groups, 1)
  assert.equal(rec.after.counts.held, 3); assert.equal(rec.after.counts.unknown, 2)
  assert.equal(triggersOf(file).length, 0)

  // --- 再升级后 v3 生产运行：删除/撤回退役、有效反思恰一次、unknown 不重发 ---
  const b3 = await lab.openBridge('v3')
  const r1 = await b3.bridge.flushProactive()
  assert.equal(r1.sent, 0); assert.equal(r1.skipped, 'basis-no-longer-valid')
  assert.equal(b3.sent.length, 0)
  assert.equal(b3.meta('outbox.dayCount'), '2', '退役不占额度')
  lab.advance(61_000)
  const r2 = await b3.bridge.flushProactive()
  assert.equal(r2.sent, 0); assert.equal(r2.skipped, 'basis-no-longer-valid')
  assert.equal(b3.sent.length, 0)
  lab.advance(61_000)
  const r3 = await b3.bridge.flushProactive()
  assert.equal(r3.sent, 1)
  assert.equal(b3.sent.length, 1)
  assert.ok(b3.sent[0].startsWith(REFL_PREFIX + M.valid), '有效反思恰好发送一次')
  assert.equal(b3.meta('outbox.dayCount'), '3', '额度跨回退/再升级连续 1→2→3')
  assert.equal(b3.meta('outbox.lastSentAt'), String(lab.t))
  const seenFinal = b3.seen()
  assert.equal(seenFinal.filter(s => s.outcome === 'sent').length, 2)
  assert.equal(seenFinal.filter(s => s.outcome === 'legacy').length, 1)
  assert.equal(seenFinal.filter(s => s.outcome === 'basis-invalid').length, 2)
  assert.equal(seenFinal.some(s => String(s.outcome).startsWith('sent-basis')), false)
  lab.advance(61_000)
  const r4 = await b3.bridge.flushProactive()
  assert.equal(r4.sent, 0)
  assert.equal(b3.sent.length, 1)
  const finalRows = b3.rows()
  assert.equal(finalRows.length, 2, '最终只剩 2 条 unknown 隔离行')
  assert.ok(finalRows.every(r => r.state === 'failed' && r.error === 'outcome-unknown' && r.text === '' && r.dispatched_at > 0))

  // 删除/撤回不会因再次通知旧对象而复活：同 id 已在 seen（basis-invalid/legacy）→ duplicate，不入队
  const reDeleted = b3.bridge.queueProactive(REFL_PREFIX + mDel.text, { reason: 'life-reflection', basis: basisOf(mDel) })
  assert.equal(reDeleted.duplicate, true)
  assert.equal(reDeleted.queued, undefined)
  const reWithdrawn = b3.bridge.queueProactive(REFL_PREFIX + mWd.text, { reason: 'life-reflection', basis: basisOf(mWd) })
  assert.equal(reWithdrawn.duplicate, true)
  assert.equal(rowsOf(file).length, 2)

  // 迟到回执（v3 存储）：unknown 不得被改写、不补记 seen/额度
  const store = openQqDurableStore({ dir: path.dirname(file), now: () => lab.t + MIN })
  for (const id of [rowFlight.id, idFlowRefl]) {
    assert.equal(store.completeOutbox(id, { at: lab.t, outcome: 'sent' }), false)
    assert.equal(store.failOutbox(id, { at: lab.t, error: 'late-failure' }), false)
    assert.equal(store.failOutbox(id, { at: lab.t, uncertain: true }), false)
    assert.equal(store.hasSeenOutbox(id), false)
    assert.equal(store.outboxError(id), 'outcome-unknown')
  }
  assert.equal(store.getMeta('outbox.dayCount'), '3')
  assert.equal(store.getMeta('outbox.lastSentAt'), String(lab.t - 61_000))
  store.close()
  assert.equal(snapDb(file, db => db.prepare('SELECT COUNT(*) AS n FROM outbox_seen').get().n), 5)
  assert.equal(preSeenCount, 1, '回退前只有已确认送达的普通分享写入 seen')
  b3.close()
})

// ─────────────────────────────────────────────────────────────────────────
// VP-02 在途结算全状态矩阵、事务幂等、迟到回执与 failOutbox 守卫
// ─────────────────────────────────────────────────────────────────────────
test('VP-02 settleInflightForHandover 全状态矩阵/幂等；迟到回执不改写；failOutbox 守卫拒绝非在途与已发起行', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vh08-g3-r3-vp02-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const file = path.join(dir, 'qq-bridge.sqlite')
  let s = openQqDurableStore({ dir, now: () => T0 })
  s.close()
  const T_LEASE = T0 + 600_000
  const T_SET = T0 + 50_000
  const X = '主人，独立验收示例：'
  snapDb(file, db => {
    const ins = db.prepare(`INSERT INTO outbox(id,text,reason,created_at,state,attempts,last_attempt_at,next_attempt_at,lease_until,sent_at,error,basis,dispatched_at)
      VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)`)
    ins.run('P', X + '普通待发', 'life-share', T0 + 1, 'pending', 0, 0, 0, 0, 0, '', '', 0)
    ins.run('SD', X + '已发起普通', 'life-share', T0 + 2, 'sending', 1, T0 + 100, 0, T_LEASE, 0, '', '', T0 + 111)
    ins.run('SU', X + '未发起普通', 'life-share', T0 + 3, 'sending', 1, T0 + 200, 0, T_LEASE, 0, '', '', 0)
    ins.run('HD', X + '已发起反思', 'life-reflection', T0 + 4, 'held', 1, T0 + 300, 0, T_LEASE, 0, '', '["m-hd","' + 'a'.repeat(64) + '"]', T0 + 222)
    ins.run('HU', X + '已领取未发起反思', 'life-reflection', T0 + 5, 'held', 1, T0 + 400, 0, T_LEASE, 0, '', '["m-hu","' + 'b'.repeat(64) + '"]', 0)
    ins.run('H0', X + '未领取反思', 'life-reflection', T0 + 6, 'held', 0, 0, 0, 0, 0, '', '["m-h0","' + 'c'.repeat(64) + '"]', 0)
    ins.run('U0', '', 'life-share', T0 + 7, 'failed', 1, T0 + 333, 0, 0, 0, 'outcome-unknown', '', T0 + 333)
    ins.run('F1', X + '确定失败待重试', 'life-share', T0 + 8, 'failed', 1, T0 + 444, T0 + 999, 0, 0, 'send-failed', '', 0)
    db.prepare('INSERT INTO outbox_seen(id, seen_at, outcome) VALUES(?,?,?)').run('S1', T0 + 10, 'sent')
    db.prepare('INSERT INTO outbox_seen(id, seen_at, outcome) VALUES(?,?,?)').run('S2', T0 + 20, 'legacy')
  })
  s = openQqDurableStore({ dir, now: () => T0 + 1000 })
  const out1 = s.settleInflightForHandover({ at: T_SET })
  assert.equal(out1.quarantinedUnknown, 2)
  assert.deepEqual([...out1.quarantinedIds].sort(), ['HD', 'SD'])
  assert.equal(out1.returnedToPending, 1)
  assert.equal(out1.releasedHeld, 1)
  const byId = id => s ? snapDb(file, db => db.prepare('SELECT * FROM outbox WHERE id = ?').get(id)) : null
  for (const [id, dispatched] of [['SD', T0 + 111], ['HD', T0 + 222]]) {
    const r = byId(id)
    assert.equal(r.state, 'failed'); assert.equal(r.error, 'outcome-unknown'); assert.equal(r.text, '')
    assert.equal(r.lease_until, 0); assert.equal(r.dispatched_at, dispatched, '保留发起事实')
  }
  let r = byId('SU')
  assert.equal(r.state, 'pending'); assert.equal(r.lease_until, 0); assert.equal(r.dispatched_at, 0)
  assert.equal(r.error, 'handover-undispatched'); assert.equal(r.next_attempt_at, T_SET + 60_000); assert.equal(r.attempts, 1)
  r = byId('HU')
  assert.equal(r.state, 'held'); assert.equal(r.lease_until, 0); assert.equal(r.dispatched_at, 0)
  assert.equal(r.error, 'handover-undispatched'); assert.equal(r.next_attempt_at, T_SET + 60_000)
  assert.ok(r.text.includes('已领取未发起反思')); assert.equal(r.basis, '["m-hu","' + 'b'.repeat(64) + '"]')
  for (const [id, state] of [['H0', 'held'], ['P', 'pending'], ['U0', 'failed'], ['F1', 'failed']]) {
    assert.equal(byId(id).state, state, id + ' 不应被结算改动')
  }
  assert.equal(byId('H0').next_attempt_at, 0); assert.equal(byId('H0').attempts, 0)
  assert.equal(byId('F1').text, X + '确定失败待重试'); assert.equal(byId('F1').next_attempt_at, T0 + 999)

  // 幂等：第二次调用不改任何一行
  const dump = () => JSON.stringify(snapDb(file, db => db.prepare('SELECT * FROM outbox ORDER BY id').all()))
  const afterFirstDump = dump()
  const out2 = s.settleInflightForHandover({ at: T_SET + 9999 })
  assert.deepEqual(out2, { quarantinedUnknown: 0, returnedToPending: 0, releasedHeld: 0, quarantinedIds: [] })
  assert.equal(dump(), afterFirstDump)

  // 迟到回执/失败：不能改写 unknown、pending、未领取 held、failedOther；不补 seen
  assert.equal(s.completeOutbox('SD', { at: T_SET + 1000, outcome: 'sent' }), false)
  assert.equal(s.completeOutbox('U0', { at: T_SET + 1000, outcome: 'sent' }), false)
  assert.equal(s.completeOutbox('P', { at: T_SET + 1000 }), false)
  assert.equal(s.completeOutbox('H0', { at: T_SET + 1000 }), false)
  assert.equal(s.failOutbox('SD', { at: T_SET + 1000, error: 'late-failure' }), false)
  assert.equal(s.failOutbox('HD', { at: T_SET + 1000, uncertain: true }), false)
  assert.equal(s.failOutbox('SU', { at: T_SET + 1000, error: 'x' }), false, '已退回待发的行不是可被失败路径结算的在途行')
  assert.equal(s.failOutbox('H0', { at: T_SET + 1000, error: 'x' }), false)
  assert.equal(s.failOutbox('P', { at: T_SET + 1000, error: 'x' }), false)
  assert.equal(s.markOutboxDispatched('P', { at: T_SET + 1000 }), false)
  assert.equal(s.markOutboxDispatched('SD', { at: T_SET + 1000 }), false)
  assert.equal(dump(), afterFirstDump, '迟到/非法回调不改 outbox')
  assert.equal(seenOf(file).length, 2, '迟到回执不补记 seen')

  // 结算后领取序列绝不包含 unknown/failed；只领取合法 pending/held（按 created_at 顺序逐条领取，不跨租约）
  const claimed = []
  let cursor = T_SET + 2 * 60_000
  for (let i = 0; i < 8; i++) {
    const item = s.claimNextOutbox({ at: cursor })
    if (!item) break
    claimed.push(item.id)
    cursor += 1 // 新租约 10 分钟内不会再次被领取
  }
  assert.deepEqual(claimed, ['P', 'SU', 'HU', 'H0'], 'unknown/失败行永不重新领取')
  const st = s.stats()
  assert.equal(st.schema, 3); assert.equal(st.schemaFloor, 3)
  assert.equal(st.quarantinedUnknown, 3); assert.equal(st.heldReflections, 2)
  s.close()
})

// ─────────────────────────────────────────────────────────────────────────
// VP-04 v1（C08 形状）库直迁：旧版无发起标记的在途 → unknown，不清除合法待发
// ─────────────────────────────────────────────────────────────────────────
test('VP-04 旧版 v1 库直迁：sending 无发起标记→unknown 清正文不重发；pending 普通保留；迁移/结算幂等', { skip: skipNoC08 }, async t => {
  const lab = await makeLab(t)
  const old = await lab.openBridge('c08')
  const file = old.file
  // 用真实 C08 桥制造：1 条已发起但在途（无回执）+ 1 条待发普通
  old.setSender(() => new Promise(() => {}))
  assert.equal(old.bridge.queueProactive('主人，独立验收示例：旧版在途发送无回执。', { dedupeKey: 'vp04-flight' }).queued, true)
  void old.bridge.flushProactive()
  const inflight = await waitFor(() => old.rows().find(r => r.state === 'sending'), 'c08 sending row')
  assert.equal(userVersionOf(file), 1)
  assert.equal(snapDb(file, db => db.prepare("SELECT COUNT(*) AS n FROM pragma_table_info('outbox') WHERE name IN ('basis','dispatched_at')").get().n), 0, 'v1 表无新列')
  old.setSender(args => { old.sent.push(args.text); return { ok: true } })
  assert.equal(old.bridge.queueProactive('主人，独立验收示例：旧版待发普通分享。', { dedupeKey: 'vp04-pending' }).queued, true)
  old.close()

  const prep = prepareRollback(file, { backupDir: path.join(lab.root, 'snap4'), now: () => lab.t + MIN })
  assert.equal(prep.ok, true)
  assert.equal(prep.action, 'prepared')
  assert.equal(prep.snapshot.userVersion, 1, '快照保留旧版版本号')
  assert.equal(prep.migration.stats.legacyInFlightQuarantined, 1)
  assert.equal(prep.migration.stats.reopenedByOldCode, false, '从未 v3 的旧库首次迁移不算 reopenedByOldCode')
  assert.equal(prep.risk.userVersion, 3)
  assert.equal(prep.risk.schemaFloor, 3)
  assert.equal(prep.risk.inflightDispatched, 0)
  assert.equal(prep.risk.inflightUndispatchedSending, 0)
  assert.equal(prep.risk.quarantinedUnknown, 1)
  assert.equal(prep.risk.normalPending, 1)
  assert.equal(prep.risk.heldReflections, 0)
  const rows = rowsOf(file)
  const q = rows.find(r => r.id === inflight.id)
  assert.equal(q.state, 'failed'); assert.equal(q.error, 'outcome-unknown'); assert.equal(q.text, '')
  assert.equal(q.dispatched_at, 0)
  assert.equal(rows.filter(r => r.state === 'pending').length, 1)
  const pendingRow = rows.find(r => r.state === 'pending')
  assert.ok(pendingRow.text.includes('旧版待发普通分享'))
  assert.deepEqual(prep.snapshot.sha256, sha256File(prep.snapshot.path))

  // 结算再跑一次为零；authorize 后 C08 只发 pending，不发 unknown
  const settleAgain = settleInflightDatabase(file, { now: () => lab.t + 2 * MIN })
  assert.equal(settleAgain.settlement.quarantinedUnknown, 0)
  assert.equal(settleAgain.settlement.returnedToPending, 0)
  assert.equal(authorizeRollback(file).action, 'authorized')
  lab.advance(2 * MIN)
  const old2 = await lab.openBridge('c08')
  const res = await old2.bridge.flushProactive()
  assert.equal(res.sent, 1)
  assert.deepEqual(old2.sent, [pendingRow.text])
  assert.equal(rowsOf(file).length, 1, '仅剩 unknown 隔离行')
  assert.equal(rowsOf(file)[0].error, 'outcome-unknown')
  old2.close()
})

// ─────────────────────────────────────────────────────────────────────────
// VP-05 闸门授权边界：未授权时真实旧版与 SQL 全部被拒；旧版提前打开会留痕并阻挡授权；恢复后可授权
// ─────────────────────────────────────────────────────────────────────────
test('VP-05 未授权闸门拒绝真实 C08 写入/发送与 SQL；旧版提前启动污染版本→授权拒绝；重跑准备恢复后可授权', { skip: skipNoC08 }, async t => {
  const lab = await makeLab(t)
  const b = await lab.openBridge('v3')
  assert.equal(b.bridge.queueProactive('主人，独立验收示例：闸门未授权期间的合法待发。', { dedupeKey: 'vp05-p' }).queued, true)
  b.close()
  const file = b.file
  const prep = prepareRollback(file, { backupDir: path.join(lab.root, 'snap5'), now: () => lab.t + MIN })
  assert.equal(prep.ok, true)
  const rowId = rowsOf(file)[0].id

  // 真实旧版 C08 在未授权时启动：打开成功（只改 user_version），但 queue/flush 均被 SQLite 闸门拒绝
  const old = await lab.openBridge('c08')
  assert.equal(userVersionOf(file), 1, '旧版打开把 user_version 改回 1（这是真实兼容行为的痕迹）')
  let threwQueue = null
  try { old.bridge.queueProactive('主人，独立验收示例：闸门未授权的新动作。', { dedupeKey: 'vp05-new' }) }
  catch (e) { threwQueue = String(e?.message || e) }
  assert.match(threwQueue || '', /rollback-gate/)
  assert.equal(old.sent.length, 0)
  let flushRejected = null
  try { const res = await old.bridge.flushProactive(); flushRejected = { resolved: res } }
  catch (e) { flushRejected = { error: String(e?.message || e) } }
  assert.match(flushRejected.error || '', /rollback-gate/, '旧版 flush 因领取 UPDATE 被拒') 
  assert.equal(old.sent.length, 0, '旧版未授权时 0 外发')
  const rowsStill = rowsOf(file)
  assert.equal(rowsStill.length, 1)
  assert.equal(rowsStill[0].id, rowId); assert.equal(rowsStill[0].state, 'pending'); assert.equal(rowsStill[0].attempts, 0)

  // 旧版提前打开留下 user_version=1 痕迹后，authorize 必须拒绝（不覆盖旧版痕迹）
  assert.throws(() => authorizeRollback(file), e => e instanceof RollbackError && e.phase === 'authorize' && /user-version-not-v3/.test(e.message))
  assert.equal(metaOf(file, ROLLBACK_GATE_KEYS.authorized), '0')
  old.close()

  // 重新准备（真实 v3 重开迁移，检测 reopenedByOldCode）把版本恢复 3 且闸门仍有效
  const prep2 = prepareRollback(file, { backupDir: path.join(lab.root, 'snap5'), now: () => lab.t + 2 * MIN })
  assert.equal(prep2.ok, true)
  assert.equal(prep2.migration.stats.reopenedByOldCode, true)
  assert.equal(prep2.risk.userVersion, 3)
  assert.equal(userVersionOf(file), 3)
  assert.equal(triggersOf(file).length, 3)
  // 恢复后授权成功
  const auth = authorizeRollback(file)
  assert.equal(auth.action, 'authorized')
  assert.equal(auth.risk.rollbackAuthorized, true)
  const old2 = await lab.openBridge('c08')
  lab.advance(2 * MIN)
  const sentRes = await old2.bridge.flushProactive()
  assert.equal(sentRes.sent, 1)
  assert.equal(old2.sent.length, 1)
  old2.close()

  // 授权前置条件矩阵（独立库）：缺少/损坏闸门、带依据反思暴露、在途未结算 → 一律拒绝
  const dir2 = fs.mkdtempSync(path.join(os.tmpdir(), 'vh08-g3-r3-vp05b-'))
  t.after(() => fs.rmSync(dir2, { recursive: true, force: true }))
  const file2 = makeStoreDb(dir2)
  // 正常 v3 库但从未武装闸门
  let err = null
  try { authorizeRollback(file2) } catch (e) { err = e }
  assert.ok(err instanceof RollbackError && err.phase === 'authorize' && /gate-not-armed/.test(err.message))
  const risk0 = riskScan(file2)
  const bl0 = handoverBlockers(risk0, { requireGate: true })
  assert.ok(bl0.includes('gate-not-armed'))
  assert.ok(bl0.includes('gate-triggers-missing-or-invalid'))
  // 构造暴露的带依据反思（pending）与两条在途 sending，再武装闸门 → authorize 列出全部阻塞项
  snapDb(file2, db => {
    db.prepare(`INSERT INTO outbox(id,text,reason,created_at,state,attempts,last_attempt_at,next_attempt_at,lease_until,basis,dispatched_at)
      VALUES(?,?,?,?,?,0,0,0,0,?,?)`).run('BR', '主人，示例暴露反思', 'life-reflection', T0 + 1, 'pending', '["m-br","' + 'd'.repeat(64) + '"]', 0)
    db.prepare(`INSERT INTO outbox(id,text,reason,created_at,state,attempts,last_attempt_at,next_attempt_at,lease_until,basis,dispatched_at)
      VALUES(?,?,?,?,?,1,?,0,?, '', 0)`).run('S0', '主人，示例未发起在途', 'life-share', T0 + 2, 'sending', T0 + 10, T0 + 600_000)
    db.prepare(`INSERT INTO outbox(id,text,reason,created_at,state,attempts,last_attempt_at,next_attempt_at,lease_until,basis,dispatched_at)
      VALUES(?,?,?,?,?,1,?,0,?, '', ?)`).run('S1', '主人，示例已发起在途', 'life-share', T0 + 3, 'sending', T0 + 20, T0 + 600_000, T0 + 30)
  })
  const armed = armRollbackGate(file2)
  assert.equal(armed.gateArmed, true); assert.equal(armed.gateTriggers.valid, true)
  let err2 = null
  try { authorizeRollback(file2) } catch (e) { err2 = e }
  assert.ok(err2 instanceof RollbackError && err2.phase === 'authorize')
  for (const bName of ['bound-reflections-exposed', 'inflight-dispatched-unknown', 'inflight-undispatched-sending']) {
    assert.ok(err2.message.includes(bName), '应包含阻塞项 ' + bName + ': ' + err2.message)
  }
  assert.equal(metaOf(file2, ROLLBACK_GATE_KEYS.authorized), '0')
  // 删掉阻塞行后，若拔掉一条闸门触发器 → 授权仍拒绝（结构校验）
  // 闸门武装期间删除 outbox 也被 SQLite 闸门拒绝；先解除闸门才能清理阻塞数据
  assert.throws(() => snapDb(file2, db => db.exec("DELETE FROM outbox WHERE id IN ('BR','S0','S1')")), /rollback-gate/)
  const relBlocked = releaseRollbackGate(file2)
  assert.equal(relBlocked.droppedTriggers.length, 3)
  snapDb(file2, db => db.exec("DELETE FROM outbox WHERE id IN ('BR','S0','S1')"))
  armRollbackGate(file2)
  snapDb(file2, db => db.exec('DROP TRIGGER ' + ROLLBACK_GATE_TRIGGERS.update))
  let err3 = null
  try { authorizeRollback(file2) } catch (e) { err3 = e }
  assert.ok(err3 instanceof RollbackError && /gate-triggers-missing-or-invalid/.test(err3.message))
  // 重新武装修复触发器后可授权
  armRollbackGate(file2)
  const authOk = authorizeRollback(file2)
  assert.equal(authOk.action, 'authorized')
  assert.equal(authOk.risk.gateTriggers.valid, true)
})

// ─────────────────────────────────────────────────────────────────────────
// VP-06 崩溃/重试/重复调用：快照复用、幂等 prepare/authorize/release/arm/reconcile、状态连续
// ─────────────────────────────────────────────────────────────────────────
test('VP-06 分阶段崩溃后重跑幂等；重复授权/重复解除闸门/重复 reconcile 状态连续', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vh08-g3-r3-vp06-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const file = makeStoreDb(dir)
  const st = openQqDurableStore({ dir, now: () => T0 })
  assert.equal(st.enqueueOutbox({ id: 'n1', text: '主人，独立验收示例：崩溃恢复普通待发。', reason: 'life-share', at: T0 }).queued, true)
  assert.equal(st.enqueueOutbox({ id: 'r1', text: '主人，独立验收示例：崩溃恢复反思待发。', reason: 'life-reflection', basis: '["m-r1","' + 'e'.repeat(64) + '"]', at: T0 + 1 }).queued, true)
  st.close()
  assert.equal(rowsOf(file).find(r => r.id === 'r1').state, 'held')

  const backupDir = path.join(dir, 'snap6')
  const snapPath = path.join(backupDir, 'qq-bridge.sqlite.rollback-snapshot.sqlite')
  // 模拟崩溃点 A：停写检查 + 快照完成后进程消失
  assert.equal(checkWriteStop(file).ok, true)
  const s1 = snapshotDatabase(file, snapPath)
  assert.equal(s1.reused, false); assert.equal(s1.userVersion, 3)
  const snapSha = s1.sha256
  // 崩溃点 B：迁移完成、结算完成、尚未武装闸门
  assert.equal(migrateDatabase(file, { now: () => T0 + 1000 }).ok, true)
  assert.equal(settleInflightDatabase(file, { now: () => T0 + 2000 }).ok, true)
  assert.equal(metaOf(file, ROLLBACK_GATE_KEYS.gate), undefined)
  assert.equal(triggersOf(file).length, 0)
  // 重跑 prepare：复用同一快照，完成武装但未授权
  const prep = prepareRollback(file, { backupDir, now: () => T0 + 3000 })
  assert.equal(prep.ok, true); assert.equal(prep.action, 'prepared')
  assert.equal(prep.snapshot.reused, true)
  assert.equal(prep.snapshot.sha256, snapSha)
  assert.equal(prep.risk.gateArmed, true); assert.equal(prep.risk.rollbackAuthorized, false)
  assert.equal(triggersOf(file).length, 3)
  // 模拟崩溃点 C：已武装但未授权后重跑 prepare（幂等）
  const prepC = prepareRollback(file, { backupDir, now: () => T0 + 4000 })
  assert.equal(prepC.ok, true); assert.equal(prepC.action, 'prepared')
  assert.equal(prepC.snapshot.reused, true); assert.equal(prepC.snapshot.sha256, snapSha)
  assert.equal(triggersOf(file).length, 3, '无重复触发器')
  // 授权 + 重复授权 + 授权后重复 prepare no-op（数据不变）
  const auth1 = authorizeRollback(file)
  assert.equal(auth1.action, 'authorized')
  const dumpAll = () => JSON.stringify({ rows: rowsOf(file), meta: snapDb(file, db => db.prepare('SELECT key,value FROM meta ORDER BY key').all()), triggers: triggersOf(file), ver: userVersionOf(file) })
  const afterAuth = dumpAll()
  const auth2 = authorizeRollback(file)
  assert.equal(auth2.action, 'already-authorized')
  const prepAuth = prepareRollback(file, { backupDir, now: () => T0 + 5000 })
  assert.equal(prepAuth.action, 'noop-already-authorized')
  assert.equal(prepAuth.snapshot, null)
  assert.equal(dumpAll(), afterAuth)
  // 重复解除闸门：第一次删 3 触发器 + 2 键，第二次为空操作且无副作用
  const rel1 = releaseRollbackGate(file)
  assert.equal(rel1.droppedTriggers.length, 3); assert.equal(rel1.removedKeys.length, 2)
  const dumpAfterRelease = dumpAll()
  const rel2 = releaseRollbackGate(file)
  assert.deepEqual(rel2, { ok: true, droppedTriggers: [], removedKeys: [] })
  assert.equal(dumpAll(), dumpAfterRelease)
  assert.equal(triggersOf(file).length, 0)
  // 重新武装（可再次进入回退）→ 重复授权 → reconcile
  const rearm = armRollbackGate(file)
  assert.equal(rearm.gateArmed, true); assert.equal(rearm.rollbackAuthorized, false); assert.equal(rearm.gateTriggers.valid, true)
  assert.equal(authorizeRollback(file).action, 'authorized')
  const rec1 = reconcileRollback(file, { now: () => T0 + 6000 })
  assert.equal(rec1.ok, true, JSON.stringify(rec1.issues)); assert.equal(rec1.action, 'reconciled')
  assert.equal(rec1.oldCodeDetected, false)
  assert.equal(rec1.checks.heldPreserved, true); assert.equal(rec1.checks.seenPreserved, true)
  assert.equal(rec1.checks.quotaContinuous, true); assert.equal(rec1.checks.noSilentOutboxLoss, true)
  const dumpReconciled = dumpAll()
  const rec2 = reconcileRollback(file, { now: () => T0 + 7000 })
  assert.equal(rec2.ok, true); assert.equal(rec2.action, 'already-reconciled')
  assert.equal(rec2.oldCodeDetected, false, 'oldCodeDetected 只在首次重开检测时报告')
  assert.equal(dumpAll(), dumpReconciled, '重复 reconcile 不改库')
  // 再次 prepare 可开启下一轮（解除后闸门已无）
  const prepNext = prepareRollback(file, { backupDir: path.join(dir, 'snap6-next'), now: () => T0 + 8000 })
  assert.equal(prepNext.ok, true); assert.equal(prepNext.action, 'prepared')
})

// ─────────────────────────────────────────────────────────────────────────
// VP-07 停写检查实际边界（不误报安全交接）
// ─────────────────────────────────────────────────────────────────────────
test('VP-07 停写边界：空闲连接/空闲旧进程不被 checkWriteStop 发现；停写后窗口内仍有写入且 prepare 可返回 ok；空闲 C08 可在准备窗口外发', { skip: skipNoC08 }, async t => {
  const lab = await makeLab(t)
  // --- 边界 A：真实 v3 进程连接空闲（无事务）时 checkWriteStop 仍返回 ok ---
  const b = await lab.openBridge('v3')
  assert.equal(b.bridge.queueProactive('主人，独立验收示例：空闲进程连接期间的待发。', { dedupeKey: 'vp07-a' }).queued, true)
  const fileA = b.file
  const stopA = checkWriteStop(fileA)
  assert.equal(stopA.ok, true); assert.equal(stopA.writeLockAcquired, true)
  b.close()
  // 对照：另一连接正持有写事务时 checkWriteStop 必须拒绝（真正可检测的部分）
  const holder = new DatabaseSync(fileA)
  holder.exec('BEGIN IMMEDIATE')
  assert.throws(() => checkWriteStop(fileA, { timeout: 50 }), e => e instanceof RollbackError && e.phase === 'stop-write')
  holder.exec('ROLLBACK'); holder.close()

  // --- 边界 B：停写检查结束后（快照之前/之后）空闲进程写入的新动作仍进入 prepare 结果 ---
  const dirB = fs.mkdtempSync(path.join(os.tmpdir(), 'vh08-g3-r3-vp07b-'))
  t.after(() => fs.rmSync(dirB, { recursive: true, force: true }))
  const fileB = makeStoreDb(dirB)
  const sb = openQqDurableStore({ dir: dirB, now: () => T0 })
  sb.enqueueOutbox({ id: 'p0', text: '主人，独立验收示例：停写前已有待发。', reason: 'life-share', at: T0 })
  sb.close()
  let nowCalls = 0
  const prepB = prepareRollback(fileB, {
    backupDir: path.join(dirB, 'snap7b'),
    now: () => {
      nowCalls++
      if (nowCalls === 2) {
        // 模拟空闲旧进程在停写检查通过、快照之后，于迁移/闸门之前插入的新动作
        snapDb(fileB, db => {
          db.exec('BEGIN IMMEDIATE')
          db.prepare("INSERT INTO outbox(id,text,reason,created_at,state,basis,dispatched_at) VALUES(?,?,?,?, 'pending', '', 0)")
            .run('after-stop', '主人，独立验收示例：停写检查之后才产生的“新动作”。', 'life-share', T0 + 5)
          db.exec('COMMIT')
        })
      }
      return T0 + MIN
    },
  })
  assert.equal(prepB.ok, true, 'prepare 仍返回 ok:true')
  assert.equal(prepB.action, 'prepared')
  assert.equal(prepB.risk.normalPending, 2, '停写窗口内新写入的动作被当作待发普通分享纳入')
  assert.equal(countRows(prepB.snapshot.path), 1, '快照里没有停写后新增的动作')
  assert.equal(countRows(fileB), 2)
  assert.equal(rowsOf(fileB).some(r => r.id === 'after-stop' && r.state === 'pending'), true)
  // 授权后旧版才能领取；领取序列排在前面的是停写前就存在的 p0，但“停写后新动作”同样可被旧版执行
  assert.equal(authorizeRollback(fileB).action, 'authorized')
  // 直接以固定 C08 store 模块打开 fileB 对应目录，模拟旧版在同一库上领取
  const c08StoreMod = await import(pathToFileURL(path.join(c08Dir, 'overlay/dsh-dafeiyu-life/lib/qq-durable-store.mjs')).href)
  const c08s = c08StoreMod.openQqDurableStore({ dir: dirB, now: () => lab.t })
  const rowAfter = c08s.claimNextOutbox({ at: lab.t })
  assert.ok(rowAfter && (rowAfter.id === 'p0' || rowAfter.id === 'after-stop'), '旧版能领取停写窗口内新写入的行')
  // 这次只领取不发送；验证 prepare 的 ok:true 不代表停写已生效
  c08s.close()

  // --- 边界 C：空闲旧版 C08 在 prepare 窗口（停写检查之后、迁移之前）真实发起外发 ---
  const dirC = fs.mkdtempSync(path.join(os.tmpdir(), 'vh08-g3-r3-vp07c-'))
  t.after(() => fs.rmSync(dirC, { recursive: true, force: true }))
  const policyDirC = path.join(dirC, 'memory-policy')
  fs.mkdirSync(policyDirC, { recursive: true })
  const fileC = makeStoreDb(policyDirC)
  const sc = openQqDurableStore({ dir: policyDirC, now: () => T0 })
  sc.enqueueOutbox({ id: 'p-window', text: '主人，独立验收示例：旧进程在 prepare 窗口发出。', reason: 'life-share', at: T0 })
  sc.close()
  // 真实 C08 生产桥提前处于空闲打开状态（无写事务）；openQqDurableStore(C08) 发生在独立临时 root 内
  const c08Sandbox = await (await import(pathToFileURL(path.join(c08Dir, 'test/helpers/qq-owner-bridge-runtime-sandbox.mjs')).href)).createQQOwnerBridgeSandbox()
  t.after(() => { try { c08Sandbox.close() } catch { /* ignore */ } })
  const c08Calls = []
  const idleC08 = c08Sandbox.module.createQQOwnerBridge({
    dataDir: dirC,
    getConfig: () => ({ ...PROACTIVE_CFG }),
    getLongTermMemory: () => lab.memory, getMemoryGuard: () => lab.guard, getOwnerId: () => '123456',
    sendOwnerPrivate: args => { c08Calls.push(args.text); return { ok: true } },
    now: () => T0, logger: { warn() {} },
  })
  t.after(() => { try { idleC08.close() } catch { /* ignore */ } })
  const stopC = checkWriteStop(fileC)
  assert.equal(stopC.ok, true, '空闲旧版进程（无事务）存在时停写检查仍通过')
  let flushPromiseC = null
  let callsC = 0
  const prepC = prepareRollback(fileC, {
    backupDir: path.join(dirC, 'snap7c'),
    now: () => {
      callsC++
      if (callsC === 2) {
        // 停写检查已通过、快照已创建；旧进程此时醒来发出待发消息
        flushPromiseC = idleC08.flushProactive().catch(e => ({ error: String(e?.message || e) }))
      }
      return T0 + MIN
    },
  })
  await immediate(); await immediate()
  const flushResultC = flushPromiseC ? await flushPromiseC : null
  assert.ok(c08Calls.length >= 1, '旧版在 prepare 窗口真实发起了外发（通道替身记录到 1 条）; flushResult=' + JSON.stringify(flushResultC) + ' callsC=' + callsC)
  assert.deepEqual(c08Calls, ['主人，独立验收示例：旧进程在 prepare 窗口发出。'])
  assert.equal(prepC.ok, true, '停写检查通过后 prepare 仍返回 ok:true，尽管窗口内发生了外发')
  assert.equal(prepC.migration.stats.legacyInFlightQuarantined, 1, '旧版 C08 打开过库（user_version=1）→ 在途行按无发起标记隔离 unknown')
  assert.equal(prepC.risk.quarantinedUnknown, 1)
  assert.equal(prepC.risk.inflightDispatched, 0); assert.equal(prepC.risk.inflightUndispatchedSending, 0)
  const rowC = rowsOf(fileC).find(r => r.id === 'p-window')
  assert.equal(rowC.state, 'failed'); assert.equal(rowC.error, 'outcome-unknown'); assert.equal(rowC.text, '')
  assert.equal(seenOf(fileC).some(s => s.id === 'p-window'), false, '窗口内外发未获得回执，不伪造 seen/额度')
  assert.notEqual(metaOf(fileC, 'outbox.dayCount'), '1', '未确认送达不占额度')
  assert.equal(metaOf(fileC, 'outbox.dayCount') ?? '0', '0')
  assert.equal(metaOf(fileC, 'outbox.lastSentAt'), undefined)
  // 授权后旧版不再重发 unknown（无盲重发）
  assert.equal(authorizeRollback(fileC).action, 'authorized')
  const afterRes = await idleC08.flushProactive()
  assert.equal(afterRes.sent, 0)
  assert.deepEqual(c08Calls.length, 1)
  assert.ok(flushResultC === null || typeof flushResultC === 'object')
  idleC08.close()
  c08Sandbox.close()
})

// ─────────────────────────────────────────────────────────────────────────
// VP-08 快照复用边界（发现：跨回退周期复用旧快照）
// ─────────────────────────────────────────────────────────────────────────
test('VP-08 快照复用边界：同一路径只校验完整性即复用；跨回退周期会静默复用旧周期快照（不包含当前库数据）', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vh08-g3-r3-vp08-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const file = makeStoreDb(dir)
  const s = openQqDurableStore({ dir, now: () => T0 })
  assert.equal(s.enqueueOutbox({ id: 'a', text: '主人，独立验收示例：周期一数据。', reason: 'life-share', at: T0 }).queued, true)
  s.close()
  const backupDir = path.join(dir, 'snapshots')
  const snapPath = path.join(backupDir, 'qq-bridge.sqlite.rollback-snapshot.sqlite')

  // 同周期内：已存在快照按完整性校验后复用（用于崩溃重试）
  const first = snapshotDatabase(file, snapPath)
  assert.equal(first.reused, false)
  const s2 = openQqDurableStore({ dir, now: () => T0 + 1 })
  assert.equal(s2.enqueueOutbox({ id: 'b', text: '主人，独立验收示例：快照之后的数据。', reason: 'life-share', at: T0 + 1 }).queued, true)
  s2.close()
  const second = snapshotDatabase(file, snapPath)
  assert.equal(second.reused, true)
  assert.equal(second.sha256, first.sha256)
  assert.equal(countRows(snapPath), 1, '复用快照不包含新行 b')
  assert.equal(countRows(file), 2)
  // 损坏的既有快照：fail closed（不跳过、不覆盖）
  const badFile = path.join(dir, 'bad.sqlite')
  fs.writeFileSync(badFile, 'not a sqlite database')
  assert.throws(() => snapshotDatabase(file, badFile), e => e instanceof RollbackError && e.phase === 'snapshot')
  assert.equal(fs.readFileSync(badFile, 'utf8'), 'not a sqlite database', '损坏快照文件不被覆盖')

  // 跨回退周期：完成一次 prepare→authorize→reconcile 后，再 prepare 同一 backupDir 的默认快照路径
  const prep1 = prepareRollback(file, { backupDir, now: () => T0 + MIN })
  assert.equal(prep1.ok, true); assert.equal(prep1.snapshot.reused, true)
  assert.equal(authorizeRollback(file).action, 'authorized')
  const rec = reconcileRollback(file, { now: () => T0 + 2 * MIN })
  assert.equal(rec.ok, true)
  // 周期二：新增数据后再次准备回退（真实运维可能隔周再次回退）
  const s3 = openQqDurableStore({ dir, now: () => T0 + 3 * MIN })
  assert.equal(s3.enqueueOutbox({ id: 'c', text: '主人，独立验收示例：第二个回退周期新增的数据。', reason: 'life-share', at: T0 + 3 * MIN }).queued, true)
  s3.close()
  const prep2 = prepareRollback(file, { backupDir, now: () => T0 + 4 * MIN })
  assert.equal(prep2.ok, true)
  assert.equal(prep2.snapshot.reused, true, '跨周期静默复用旧快照')
  assert.equal(prep2.snapshot.sha256, first.sha256, '快照 SHA 仍是第一周期第一次生成时')
  assert.equal(countRows(snapPath), 1, '旧快照只有最初的行 a，连行 b 与周期二新增的 c 都没有')
  assert.equal(countRows(file), 3, '当前库已有 a/b/c')
  const snapIds = snapDb(snapPath, db => db.prepare('SELECT id FROM outbox ORDER BY id').all().map(r => r.id))
  assert.deepEqual(snapIds, ['a'], '快照并非当前迁移前状态')
})

// ─────────────────────────────────────────────────────────────────────────
// VP-09 撤回约定不因回退/再升级复活
// ─────────────────────────────────────────────────────────────────────────
test('VP-09 撤回约定：完整回退/恢复流程不改写约定存储，已撤回约定保持 revoked 且不可重放复活', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vh08-g3-r3-vp09-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const binding = { accountTag: 'a'.repeat(16), characterId: 'xiao-test', ownerUid: '123456', ownerQQ: '789012', generation: 1, policyRevision: 1 }
  const initial = '碰到合适的空站台、只有风声无配乐素材帮我留一个，不用特意搜索，今晚别推视频了，现在做清单'
  const accept = { action: 'accept', expectedRevision: 0, subject: '空站台', sound: '风声', music: 'exclude', quietChange: 'pause-tonight', evidence: '碰到合适的空站台、只有风声无配乐素材帮我留一个，不用特意搜索，今晚别推视频了' }
  const revise = { action: 'revise', expectedRevision: 1, sound: '雨声', evidence: '改成雨声' }
  const revoke = { action: 'revoke', expectedRevision: 2, evidence: '不要再留了' }
  let clock = new Date(2026, 11, 29, 21, 0, 0).getTime()
  let lockDepth = 0
  const validateDataPath = p => p
  const makeKernel = () => createLifeAgreementKernel({
    dataDir: dir, now: () => clock, validateDataPath,
    withLock: fn => { assert.equal(lockDepth++, 0); try { return fn() } finally { lockDepth-- } },
  })
  let kernel = makeKernel()
  const scope = agreementScope(binding)
  const context = { scope, isCurrent: () => true }
  const apply = (proposal, turn) => createOwnerAgreementApplication({ kernel, getBinding: () => binding, now: () => clock })(proposal, turn)
  const turn = (id, request) => Object.assign(() => true, { mode: 'life', messageId: id, request })
  const first = apply(accept, turn('q1', initial))
  assert.equal(first.ok, true); assert.equal(first.revision, 1)
  assert.equal(apply(revise, turn('m1', '改成雨声')).revision, 2)
  assert.equal(apply(revoke, turn('removed', '不要再留了')).revision, 3)
  const agreementFile = path.join(dir, AGREEMENT_FILE)
  const beforeBytes = fs.readFileSync(agreementFile)
  const beforeHash = sha256File(agreementFile)
  const curBefore = kernel.current(context).agreement
  assert.equal(curBefore.status, 'revoked'); assert.equal(curBefore.revision, 3); assert.equal(curBefore.endedBy, 'owner-revoked')

  // 同一数据目录下的 QQ 库做完整回退再升级
  const qqDir = path.join(dir, 'qq')
  fs.mkdirSync(qqDir, { recursive: true })
  const qqFile = makeStoreDb(qqDir)
  const s = openQqDurableStore({ dir: qqDir, now: () => T0 })
  s.enqueueOutbox({ id: 'agree-n1', text: '主人，独立验收示例：回退期间合法普通分享。', reason: 'life-share', at: T0 })
  s.close()
  const prep = prepareRollback(qqFile, { backupDir: path.join(dir, 'snap9'), now: () => T0 + MIN })
  assert.equal(prep.ok, true)
  assert.equal(authorizeRollback(qqFile).action, 'authorized')
  const rec = reconcileRollback(qqFile, { now: () => T0 + 2 * MIN })
  assert.equal(rec.ok, true)
  // 文件字节与状态都不被回退流程触碰
  assert.equal(sha256File(agreementFile), beforeHash)
  assert.equal(Buffer.compare(fs.readFileSync(agreementFile), beforeBytes), 0)
  // 重启内核读回：仍是 revoked；重放旧 accept 事件不会复活
  kernel = makeKernel()
  const curAfter = kernel.current(context).agreement
  assert.equal(curAfter.status, 'revoked'); assert.equal(curAfter.revision, 3); assert.equal(curAfter.endedBy, 'owner-revoked')
  const replay = apply(accept, turn('q1', initial))
  assert.equal(replay.status, 'revoked'); assert.equal(replay.currentRevision, 3)
  const reviseAfter = apply({ ...revise, expectedRevision: 3 }, turn('later', '改成雨声'))
  assert.equal(reviseAfter.reason, 'agreement-state-conflict')
  assert.equal(fs.readFileSync(agreementFile, 'utf8').includes('雨声'), false)
})

// ─────────────────────────────────────────────────────────────────────────
// VP-10 未迁移旧库直接启动旧版边界（RED by design）
// ─────────────────────────────────────────────────────────────────────────
test('VP-10 未迁移旧库绕过工具直接启动旧版：协议无法拦截其发送；风险扫描列出全部缺口；reconcile 拒绝冒领', { skip: skipNoC08 }, async t => {
  const lab = await makeLab(t)
  const old = await lab.openBridge('c08')
  const file = old.file
  assert.equal(old.bridge.queueProactive('主人，独立验收示例：未准备旧库上的普通分享。', { dedupeKey: 'vp10-n' }).queued, true)
  assert.equal(old.bridge.queueProactive('主人，独立验收示例：未准备旧库上的反思分享。', { reason: 'life-reflection' }).queued, true)
  const res1 = await old.bridge.flushProactive()
  assert.equal(res1.sent, 1, '旧版在从未迁移的库上自由发送第 1 条')
  lab.advance(6 * MIN)
  const res2 = await old.bridge.flushProactive()
  assert.equal(res2.sent, 1, '旧版在从未迁移的库上自由发送第 2 条（含无依据反思）')
  assert.equal(old.sent.length, 2)
  const risk = riskScan(file)
  assert.equal(risk.userVersion, 1)
  assert.equal(risk.schemaFloor, 0)
  assert.equal(risk.gateArmed, false)
  assert.equal(risk.gateTriggers.present, false)
  assert.equal(risk.columns.basis, false); assert.equal(risk.columns.dispatched_at, false)
  const blockers = handoverBlockers(risk, { requireGate: true })
  for (const b of ['user-version-not-v3', 'schema-floor-below-v3', 'outbox-columns-missing', 'gate-not-armed', 'gate-triggers-missing-or-invalid']) {
    assert.ok(blockers.includes(b), 'blockers 应包含 ' + b + ': ' + blockers.join(','))
  }
  assert.throws(() => reconcileRollback(file, { now: () => lab.t }), e => e instanceof RollbackError && e.phase === 'reconcile' && /从未经过/.test(e.message))
  assert.equal(userVersionOf(file), 1, 'reconcile 拒绝后不改库')
  old.close()
  // 事后 v3 首次打开只能迁移/记录覆盖，不能追回已外发内容
  const s = openQqDurableStore({ dir: path.dirname(file), now: () => lab.t })
  const st = s.stats()
  assert.equal(st.schema, 3); assert.equal(st.schemaFloor, 3)
  assert.equal(st.reopenedByOldCode, false)
  s.close()
  assert.equal(seenOf(file).length, 2, '旧版 v1 也有 outbox_seen（无 outcome 列），迁移后按 legacy 保留；但无法还原正文与发起事实')
  assert.ok(seenOf(file).every(r => r.outcome === 'legacy'))
  assert.equal(rowsOf(file).length, 0, '旧版发送后直接删除 outbox 行，已外发内容无法从库内还原')
})

// ─────────────────────────────────────────────────────────────────────────
// VP-12 失败路径：快照/结算失败/闸门冲突原子回滚与修复后重跑
// ─────────────────────────────────────────────────────────────────────────
test('VP-12 失败路径：快照/结算/闸门失败不交接且事务回滚；修复后重跑成功', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vh08-g3-r3-vp12-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const file = makeStoreDb(dir)
  const s = openQqDurableStore({ dir, now: () => T0 })
  s.enqueueOutbox({ id: 'p1', text: '主人，独立验收示例：失败路径普通行。', reason: 'life-share', at: T0 })
  s.close()
  const backupDir = path.join(dir, 'snap12')
  // 1) 快照路径与源库相同 → 拒绝
  let err = null
  try { prepareRollback(file, { backupFile: file, now: () => T0 + 1000 }) } catch (e) { err = e }
  assert.ok(err instanceof RollbackError && err.phase === 'snapshot')
  assert.equal(metaOf(file, ROLLBACK_GATE_KEYS.gate), undefined)
  assert.equal(triggersOf(file).length, 0)

  // 2) 结算失败：触发器使 handover-undispatched 更新失败，整个结算事务回滚
  const dir2 = fs.mkdtempSync(path.join(os.tmpdir(), 'vh08-g3-r3-vp12b-'))
  t.after(() => fs.rmSync(dir2, { recursive: true, force: true }))
  const file2 = makeStoreDb(dir2)
  snapDb(file2, db => {
    db.prepare(`INSERT INTO outbox(id,text,reason,created_at,state,attempts,last_attempt_at,next_attempt_at,lease_until,error,basis,dispatched_at)
      VALUES('SD','主人，示例已发起','life-share',?, 'sending',1,?,0,?, '', '', ?)`).run(T0 + 1, T0 + 10, T0 + 600_000, T0 + 11)
    db.prepare(`INSERT INTO outbox(id,text,reason,created_at,state,attempts,last_attempt_at,next_attempt_at,lease_until,error,basis,dispatched_at)
      VALUES('SU','主人，示例未发起','life-share',?, 'sending',1,?,0,?, '', '', 0)`).run(T0 + 2, T0 + 20, T0 + 600_000)
    db.exec(`CREATE TRIGGER vp_block_handover BEFORE UPDATE ON outbox WHEN NEW.error = 'handover-undispatched'
      BEGIN SELECT RAISE(ABORT, 'vp-simulated-handover-failure'); END`)
  })
  err = null
  try { prepareRollback(file2, { backupDir: path.join(dir2, 'snap'), now: () => T0 + 30_000 }) } catch (e) { err = e }
  assert.ok(err instanceof RollbackError && err.phase === 'settlement', String(err))
  let r2 = rowsOf(file2)
  assert.equal(r2.find(r => r.id === 'SD').state, 'sending')
  assert.equal(r2.find(r => r.id === 'SD').text, '主人，示例已发起')
  assert.equal(r2.find(r => r.id === 'SU').state, 'sending')
  assert.equal(r2.find(r => r.id === 'SU').lease_until, T0 + 600_000, '结算回滚保留租约')
  assert.equal(r2.find(r => r.id === 'SU').error, '', '结算回滚不留下部分更新')
  const trig2 = triggersOf(file2)
  assert.equal(trig2.length, 1); assert.equal(trig2[0].name, 'vp_block_handover', '只留测试触发器，无半套回退闸门')
  assert.equal(metaOf(file2, ROLLBACK_GATE_KEYS.gate), undefined)
  assert.equal(metaOf(file2, ROLLBACK_GATE_KEYS.authorized), undefined)
  // 修复后重跑成功（快照已建可复用）
  snapDb(file2, db => db.exec('DROP TRIGGER vp_block_handover'))
  const prep2 = prepareRollback(file2, { backupDir: path.join(dir2, 'snap'), now: () => T0 + 40_000 })
  assert.equal(prep2.ok, true)
  assert.equal(prep2.snapshot.reused, true)
  assert.equal(prep2.settlement.quarantinedUnknown, 1)
  assert.equal(prep2.settlement.returnedToPending, 1)
  r2 = rowsOf(file2)
  assert.equal(r2.find(r => r.id === 'SD').state, 'failed')
  assert.equal(r2.find(r => r.id === 'SD').error, 'outcome-unknown')
  assert.equal(r2.find(r => r.id === 'SU').state, 'pending')
  assert.equal(triggersOf(file2).length, 3)

  // 3) 闸门建立失败（同名冲突触发器）→ 事务整体回滚；移除冲突后重跑成功
  const dir3 = fs.mkdtempSync(path.join(os.tmpdir(), 'vh08-g3-r3-vp12c-'))
  t.after(() => fs.rmSync(dir3, { recursive: true, force: true }))
  const file3 = makeStoreDb(dir3)
  const s3 = openQqDurableStore({ dir: dir3, now: () => T0 })
  s3.enqueueOutbox({ id: 'p3', text: '主人，独立验收示例：闸门冲突行。', reason: 'life-share', at: T0 })
  s3.close()
  snapDb(file3, db => db.exec(`CREATE TRIGGER ${ROLLBACK_GATE_TRIGGERS.insert} BEFORE INSERT ON outbox
    BEGIN SELECT RAISE(ABORT, 'vp-conflict-trigger'); END`))
  err = null
  try { prepareRollback(file3, { backupDir: path.join(dir3, 'snap'), now: () => T0 + 5000 }) } catch (e) { err = e }
  assert.ok(err instanceof RollbackError && err.phase === 'gate', String(err))
  const trig3 = triggersOf(file3)
  assert.equal(trig3.length, 1); assert.equal(trig3[0].name, ROLLBACK_GATE_TRIGGERS.insert, '无半套回退闸门触发器')
  assert.equal(metaOf(file3, ROLLBACK_GATE_KEYS.gate), undefined, '闸门标志未写入')
  assert.equal(metaOf(file3, ROLLBACK_GATE_KEYS.authorized), undefined)
  assert.equal(rowsOf(file3).length, 1)
  assert.equal(rowsOf(file3)[0].id, 'p3')
  snapDb(file3, db => db.exec('DROP TRIGGER ' + ROLLBACK_GATE_TRIGGERS.insert))
  const prep3 = prepareRollback(file3, { backupDir: path.join(dir3, 'snap'), now: () => T0 + 6000 })
  assert.equal(prep3.ok, true)
  assert.equal(prep3.risk.gateTriggers.valid, true)
  assert.equal(triggersOf(file3).length, 3)
})
