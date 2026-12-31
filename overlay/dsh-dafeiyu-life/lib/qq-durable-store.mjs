// 小满 · QQ ↔ life 共享通道的持久层（SQLite WAL，node:sqlite）。
//
// 设计目标（借鉴成熟桥接项目的交付纪律，独立实现）：
// 1. 主人私聊日志 / 各群隔离日志 / 主动分享 outbox 落同一份 SQLite（WAL），不再整份 JSON 覆写；
// 2. 回合写入按 turn_key 幂等，重复的 turn/end 不会重复写日志、重复调模型提炼；
// 3. outbox 是显式状态机：普通分享 pending → sending → 确认送达/待确认未知；
//    带依据的反思固定存放在 'held' 状态（旧版代码不认识该状态，只查 pending/sending），
//    发起 RPC 前必须先持久化 dispatched_at 标记；崩溃边界按该事实结算。
// 4. 敏感回合只存分类与哈希，不存原文；删旧日志、裁剪群日志都在事务里做。
import fs from 'node:fs'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'

export const QQ_STORE_SCHEMA_VERSION = 3
export const OUTBOX_MAX_PENDING = 20
export const OUTBOX_SEEN_LIMIT = 500
export const OUTBOX_DEFAULT_LEASE_MS = 10 * 60 * 1000
export const OUTBOX_DEFAULT_RETRY_MS = 60 * 1000
export const OUTBOX_MAX_RETRY_MS = 30 * 60 * 1000

const safeJson = (v, fallback) => { try { return JSON.stringify(v ?? fallback) } catch { return JSON.stringify(fallback) } }
const parseJson = (raw, fallback) => { try { return JSON.parse(raw) } catch { return fallback } }
const cleanStr = (v, n = 600) => String(v ?? '').replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, n)
const clampInt = (v, def, min, max) => { const n = Number(v); return Number.isFinite(n) ? Math.min(max, Math.max(min, Math.round(n))) : def }

/**
 * 打开（必要时创建）QQ 桥持久库。第一次打开会把旧版 JSON 文件导入，之后以 SQLite 为准。
 * @param {object} opts
 * @param {string} opts.dir 数据目录（通常是 <stateDir>/memory-policy）
 * @param {string} [opts.file] 数据库文件名
 * @param {{journalFile?:string, groupFile?:string, outboxFile?:string, maxTurns?:number, maxGroupTurns?:number}} [opts.legacy]
 * @param {number} [opts.leaseMs] outbox 发送租约
 * @param {number} [opts.retryMs] 失败重试基数
 * @param {() => number} [opts.now]
 * @param {(msg:string)=>void} [opts.warn]
 */
export function openQqDurableStore({ dir, file = 'qq-bridge.sqlite', legacy = {}, leaseMs = OUTBOX_DEFAULT_LEASE_MS, retryMs = OUTBOX_DEFAULT_RETRY_MS, now = () => Date.now(), warn = () => {} } = {}) {
  if (!dir) throw new TypeError('openQqDurableStore 需要 dir')
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 })
  const dbPath = path.join(dir, file)
  const db = new DatabaseSync(dbPath)
  const maxTurns = clampInt(legacy.maxTurns, 40, 1, 200)
  const maxGroupTurns = clampInt(legacy.maxGroupTurns, 20, 1, 100)
  let closed = false
  const safeLease = clampInt(leaseMs, OUTBOX_DEFAULT_LEASE_MS, 1000, 24 * 3600_000)
  const safeRetry = clampInt(retryMs, OUTBOX_DEFAULT_RETRY_MS, 1000, 3600_000)

  const tx = fn => {
    db.exec('BEGIN IMMEDIATE')
    try { const out = fn(); db.exec('COMMIT'); return out }
    catch (error) { try { db.exec('ROLLBACK') } catch { /* ignore */ } throw error }
  }

  const OUTBOX_DDL = `CREATE TABLE IF NOT EXISTS outbox (
      id TEXT PRIMARY KEY,
      text TEXT NOT NULL,
      reason TEXT NOT NULL DEFAULT '',
      created_at INTEGER NOT NULL,
      state TEXT NOT NULL DEFAULT 'pending' CHECK (state IN ('pending', 'sending', 'sent', 'failed', 'held')),
      attempts INTEGER NOT NULL DEFAULT 0,
      last_attempt_at INTEGER NOT NULL DEFAULT 0,
      next_attempt_at INTEGER NOT NULL DEFAULT 0,
      lease_until INTEGER NOT NULL DEFAULT 0,
      sent_at INTEGER NOT NULL DEFAULT 0,
      error TEXT NOT NULL DEFAULT '',
      basis TEXT NOT NULL DEFAULT '',
      dispatched_at INTEGER NOT NULL DEFAULT 0
    );`
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA synchronous = NORMAL;
    PRAGMA busy_timeout = 3000;
    PRAGMA temp_store = MEMORY;

    CREATE TABLE IF NOT EXISTS meta (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS owner_journal (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      turn_key TEXT NOT NULL UNIQUE,
      at INTEGER NOT NULL,
      message_id TEXT NOT NULL DEFAULT '',
      user_hash TEXT NOT NULL DEFAULT '',
      redacted INTEGER NOT NULL DEFAULT 0,
      categories TEXT NOT NULL DEFAULT '[]',
      user_text TEXT,
      assistant_text TEXT,
      fact_json TEXT,
      analysis_json TEXT,
      created_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS group_journal (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      group_id TEXT NOT NULL,
      at INTEGER NOT NULL,
      redacted INTEGER NOT NULL DEFAULT 0,
      categories TEXT NOT NULL DEFAULT '[]',
      user_text TEXT,
      assistant_text TEXT,
      created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_group_journal_gid ON group_journal(group_id, id DESC);
    ${OUTBOX_DDL}
    CREATE INDEX IF NOT EXISTS idx_outbox_due ON outbox(state, next_attempt_at, created_at);
    CREATE TABLE IF NOT EXISTS outbox_seen (
      id TEXT PRIMARY KEY,
      seen_at INTEGER NOT NULL,
      outcome TEXT NOT NULL DEFAULT 'legacy'
    );
  `)

  // ---- schema v3 migration (additive where possible) ----
  // v3 facts: (a) bound reflections live in state 'held', which pre-v3 code never
  // selects or recovers, so a rollback cannot send them without basis review;
  // (b) dispatched_at records the durable submission boundary before any RPC;
  // (c) outbox.schemaFloor detects a database reopened by older code.
  const outboxColumns = () => db.prepare('PRAGMA table_info(outbox)').all()
  if (!outboxColumns().some(c => c.name === 'basis')) db.exec("ALTER TABLE outbox ADD COLUMN basis TEXT NOT NULL DEFAULT ''")
  if (!outboxColumns().some(c => c.name === 'dispatched_at')) db.exec('ALTER TABLE outbox ADD COLUMN dispatched_at INTEGER NOT NULL DEFAULT 0')
  if (!db.prepare('PRAGMA table_info(outbox_seen)').all().some(c => c.name === 'outcome')) db.exec("ALTER TABLE outbox_seen ADD COLUMN outcome TEXT NOT NULL DEFAULT 'legacy'")

  const prevVersion = Number(db.prepare('PRAGMA user_version').get()?.user_version || 0)
  const prevFloorRaw = db.prepare("SELECT value FROM meta WHERE key = 'outbox.schemaFloor'").get()?.value
  const prevFloor = Number(prevFloorRaw || 0)
  const reopenedByOldCode = prevFloor >= QQ_STORE_SCHEMA_VERSION && prevVersion < QQ_STORE_SCHEMA_VERSION
  let legacyInFlightQuarantined = 0
  if (prevVersion < QQ_STORE_SCHEMA_VERSION) {
    // Pre-v3 code had no durable dispatch marker: a leftover sending row may or
    // may not have reached OneBot. Keep it pending-confirmation, never resend.
    const r = db.prepare("UPDATE outbox SET state = 'failed', text = '', lease_until = 0, error = 'outcome-unknown' WHERE state = 'sending'").run()
    legacyInFlightQuarantined = Number(r?.changes || 0)
  }
  const outboxSql = String(db.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'outbox'").get()?.sql || '')
  let outboxRebuilt = false
  if (!outboxSql.includes("'held'")) {
    tx(() => {
      db.exec('DROP TABLE IF EXISTS outbox_v3')
      db.exec(OUTBOX_DDL.replace('CREATE TABLE IF NOT EXISTS outbox', 'CREATE TABLE outbox_v3'))
      db.exec(`INSERT INTO outbox_v3
        (id, text, reason, created_at, state, attempts, last_attempt_at, next_attempt_at, lease_until, sent_at, error, basis, dispatched_at)
        SELECT id, text, reason, created_at,
          CASE WHEN state = 'pending' AND reason = 'life-reflection' AND basis <> '' THEN 'held' ELSE state END,
          attempts, last_attempt_at, next_attempt_at, lease_until, sent_at, error, basis, dispatched_at
        FROM outbox`)
      db.exec('DROP TABLE outbox')
      db.exec('ALTER TABLE outbox_v3 RENAME TO outbox')
      db.exec('CREATE INDEX IF NOT EXISTS idx_outbox_due ON outbox(state, next_attempt_at, created_at)')
    })
    outboxRebuilt = true
  }
  const schemaFloor = Math.max(prevFloor, QQ_STORE_SCHEMA_VERSION)
  db.prepare("INSERT INTO meta(key, value) VALUES('outbox.schemaFloor', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(String(schemaFloor))
  try { db.exec('PRAGMA user_version = ' + QQ_STORE_SCHEMA_VERSION) } catch { /* non-fatal */ }
  if (reopenedByOldCode) try { warn('检测到旧版代码打开过 QQ 持久库（库内版本 ' + prevVersion + '，当前要求 ' + QQ_STORE_SCHEMA_VERSION + '）；带依据反思仍处于隔离状态，已重新校验') } catch { /* ignore */ }
  if (legacyInFlightQuarantined > 0) try { warn('旧版在途消息缺少发起标记，' + legacyInFlightQuarantined + ' 条按结果未知保留，不自动重发') } catch { /* ignore */ }
  if (outboxRebuilt) try { warn('QQ 持久库已迁移到 v' + QQ_STORE_SCHEMA_VERSION + '（反思隔离状态/发起标记）') } catch { /* ignore */ }

  const getMetaStmt = db.prepare('SELECT value FROM meta WHERE key = ?')
  const setMetaStmt = db.prepare('INSERT INTO meta(key, value) VALUES(?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
  function getMeta(key, fallback = '') {
    const row = getMetaStmt.get(String(key))
    return row ? row.value : fallback
  }
  function setMeta(key, value) { setMetaStmt.run(String(key), String(value ?? '')) }
  function getMetaNumber(key, fallback = 0) { const n = Number(getMeta(key, '')); return Number.isFinite(n) && getMeta(key, '') !== '' ? n : fallback }

  // ---- legacy import (once) ----
  function importLegacy() {
    if (getMeta('legacy_imported', '') === '1') return
    const readJson = p => { try { return JSON.parse(fs.readFileSync(p, 'utf8')) } catch { return null } }
    tx(() => {
      const nowMs = now()
      if (legacy.journalFile) {
        const raw = readJson(legacy.journalFile)
        if (raw && raw.version === 1 && Array.isArray(raw.turns)) {
          const ins = db.prepare('INSERT OR IGNORE INTO owner_journal(turn_key, at, message_id, user_hash, redacted, categories, user_text, assistant_text, fact_json, analysis_json, created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)')
          raw.turns.filter(x => x && typeof x === 'object').forEach((row, idx) => {
            const redacted = row.redacted === true
            const turnKey = 'legacy-owner-' + idx + '-' + Number(row.at || 0)
            ins.run(turnKey, Number(row.at) || 0, cleanStr(row.messageId, 80), cleanStr(row.userHash, 32), redacted ? 1 : 0,
              safeJson(Array.isArray(row.categories) ? row.categories : [], []),
              redacted ? null : (row.userText == null ? null : String(row.userText).slice(0, 1600)),
              redacted ? null : (row.assistantText == null ? null : String(row.assistantText).slice(0, 1600)),
              row.fact ? safeJson(row.fact, null) : null, row.analysis ? safeJson(row.analysis, null) : null, nowMs)
          })
        }
      }
      if (legacy.groupFile) {
        const raw = readJson(legacy.groupFile)
        if (raw && raw.version === 1 && raw.groups && typeof raw.groups === 'object') {
          const ins = db.prepare('INSERT INTO group_journal(group_id, at, redacted, categories, user_text, assistant_text, created_at) VALUES(?,?,?,?,?,?,?)')
          for (const [gid, rows] of Object.entries(raw.groups)) {
            if (!/^[0-9]{4,15}$/.test(gid) || !Array.isArray(rows)) continue
            for (const row of rows.filter(x => x && typeof x === 'object')) {
              const redacted = row.redacted === true
              ins.run(gid, Number(row.at) || 0, redacted ? 1 : 0, safeJson(Array.isArray(row.categories) ? row.categories : [], []),
                redacted ? null : (row.userText == null ? null : String(row.userText).slice(0, 600)),
                redacted ? null : (row.assistantText == null ? null : String(row.assistantText).slice(0, 600)), nowMs)
            }
          }
        }
      }
      if (legacy.outboxFile) {
        const raw = readJson(legacy.outboxFile)
        if (raw && raw.version === 1 && Array.isArray(raw.pending)) {
          const ins = db.prepare('INSERT OR IGNORE INTO outbox(id, text, reason, created_at, state) VALUES(?,?,?,?,?)')
          for (const item of raw.pending.filter(x => x && typeof x.text === 'string').slice(-OUTBOX_MAX_PENDING)) {
            ins.run(cleanStr(item.id, 64) || ('legacy-' + item.at), String(item.text).slice(0, 400), cleanStr(item.reason, 40), Number(item.at) || nowMs, 'pending')
          }
          setMeta('outbox.lastSentAt', String(Number(raw.lastSentAt) || 0))
          setMeta('outbox.lastAttemptAt', String(Number(raw.lastAttemptAt) || 0))
          setMeta('outbox.day', String(raw.day || ''))
          setMeta('outbox.dayCount', String(Number(raw.dayCount) || 0))
        }
      }
      setMeta('legacy_imported', '1')
    })
  }

  // ---- owner journal ----
  const insertOwnerStmt = db.prepare(`INSERT OR IGNORE INTO owner_journal
    (turn_key, at, message_id, user_hash, redacted, categories, user_text, assistant_text, fact_json, analysis_json, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
  function appendOwnerTurn({ turnKey, at, messageId = '', userHash = '', redacted = false, categories = [], userText = null, assistantText = null, fact = null, analysis = null } = {}) {
    if (!turnKey) throw new TypeError('appendOwnerTurn 需要 turnKey')
    return tx(() => {
      const r = insertOwnerStmt.run(String(turnKey), Number(at) || 0, cleanStr(messageId, 80), cleanStr(userHash, 32), redacted ? 1 : 0,
        safeJson(Array.isArray(categories) ? categories : [], []), redacted ? null : (userText == null ? null : String(userText)), redacted ? null : (assistantText == null ? null : String(assistantText)),
        fact ? safeJson(fact, null) : null, analysis ? safeJson(analysis, null) : null, now())
      const inserted = Number(r?.changes || 0) > 0
      if (inserted) {
        db.prepare('DELETE FROM owner_journal WHERE id NOT IN (SELECT id FROM owner_journal ORDER BY id DESC LIMIT ?)').run(maxTurns)
      }
      return inserted
    })
  }
  function hasOwnerTurn(turnKey) { return Boolean(db.prepare('SELECT 1 AS x FROM owner_journal WHERE turn_key = ? LIMIT 1').get(String(turnKey))) }
  function recentOwnerTurns(limit = maxTurns) {
    const rows = db.prepare('SELECT * FROM owner_journal ORDER BY id DESC LIMIT ?').all(clampInt(limit, maxTurns, 1, 200))
    return rows.reverse().map(row => {
      const out = { at: row.at, messageId: row.message_id || '', userHash: row.user_hash || '', redacted: row.redacted === 1, categories: parseJson(row.categories, []) }
      if (!out.redacted) { if (row.user_text != null) out.userText = row.user_text; if (row.assistant_text != null) out.assistantText = row.assistant_text }
      if (row.fact_json) out.fact = parseJson(row.fact_json, null)
      if (row.analysis_json) out.analysis = parseJson(row.analysis_json, null)
      return out
    })
  }
  function ownerCount() { return Number(db.prepare('SELECT COUNT(*) AS n FROM owner_journal').get()?.n || 0) }

  // ---- group journals ----
  const insertGroupStmt = db.prepare('INSERT INTO group_journal(group_id, at, redacted, categories, user_text, assistant_text, created_at) VALUES (?,?,?,?,?,?,?)')
  function appendGroupTurn(groupId, { at, redacted = false, categories = [], userText = null, assistantText = null } = {}) {
    const gid = String(groupId)
    if (!/^[0-9]{4,15}$/.test(gid)) throw new TypeError('appendGroupTurn 需要数字群号')
    return tx(() => {
      insertGroupStmt.run(gid, Number(at) || 0, redacted ? 1 : 0, safeJson(Array.isArray(categories) ? categories : [], []),
        redacted ? null : (userText == null ? null : String(userText)), redacted ? null : (assistantText == null ? null : String(assistantText)), now())
      db.prepare(`DELETE FROM group_journal WHERE group_id = ? AND id NOT IN (SELECT id FROM group_journal WHERE group_id = ? ORDER BY id DESC LIMIT ?)`).run(gid, gid, maxGroupTurns)
      db.prepare(`DELETE FROM group_journal WHERE group_id NOT IN (SELECT group_id FROM group_journal GROUP BY group_id ORDER BY MAX(id) DESC LIMIT 50)`).run()
      return true
    })
  }
  function recentGroupTurns(groupId, limit = maxGroupTurns) {
    const gid = String(groupId)
    if (!/^[0-9]{4,15}$/.test(gid)) return []
    const rows = db.prepare('SELECT * FROM group_journal WHERE group_id = ? ORDER BY id DESC LIMIT ?').all(gid, clampInt(limit, maxGroupTurns, 1, 100))
    return rows.reverse().map(row => {
      const out = { at: row.at, redacted: row.redacted === 1, categories: parseJson(row.categories, []) }
      if (!out.redacted) { if (row.user_text != null) out.userText = row.user_text; if (row.assistant_text != null) out.assistantText = row.assistant_text }
      return out
    })
  }
  function groupCount() { return Number(db.prepare('SELECT COUNT(DISTINCT group_id) AS n FROM group_journal').get()?.n || 0) }
  function activeGroups() { return db.prepare('SELECT DISTINCT group_id FROM group_journal').all().map(r => r.group_id) }

  // ---- outbox state machine ----
  // 'held' 是带依据反思的专用等待状态：旧版代码只查 pending/sending，因此回退旧版时
  // 不会认领、回收、计数或删除这些行；只有当前版本会复核依据后再发送或退役。
  const isBoundReflection = row => row?.reason === 'life-reflection' && String(row?.basis || '') !== ''
  function outboxPendingCount() { return Number(db.prepare("SELECT COUNT(*) AS n FROM outbox WHERE state IN ('pending','sending','held')").get()?.n || 0) }
  function hasSeenOutbox(id) { return Boolean(db.prepare('SELECT 1 AS x FROM outbox_seen WHERE id = ? LIMIT 1').get(String(id))) }
  const insertOutboxStmt = db.prepare('INSERT OR IGNORE INTO outbox(id, text, reason, created_at, state, basis) VALUES (?,?,?,?,?,?)')
  function enqueueOutbox({ id, text, reason = '', at, basis = '' } = {}) {
    if (!id || typeof text !== 'string' || !text) throw new TypeError('enqueueOutbox 需要 id/text')
    return tx(() => {
      if (hasSeenOutbox(id)) return { queued: false, duplicate: true }
      const cleanReason = cleanStr(reason, 40)
      const initialState = isBoundReflection({ reason: cleanReason, basis }) ? 'held' : 'pending'
      const r = insertOutboxStmt.run(String(id), text, cleanReason, Number(at) || now(), initialState, String(basis))
      if (Number(r?.changes || 0) === 0) return { queued: false, duplicate: true }
      // 超出上限时丢弃最旧的 pending/未领取 held（不动 sending 或已领取的 held，防止打断在途发送）。
      const evictable = "state = 'pending' OR (state = 'held' AND lease_until = 0)"
      const pendingCount = Number(db.prepare('SELECT COUNT(*) AS n FROM outbox WHERE ' + evictable).get()?.n || 0)
      const excess = pendingCount - OUTBOX_MAX_PENDING
      if (excess > 0) {
        db.prepare('DELETE FROM outbox WHERE id IN (SELECT id FROM outbox WHERE ' + evictable + ' ORDER BY created_at ASC, rowid ASC LIMIT ?)').run(excess)
      }
      return { queued: true, duplicate: false }
    })
  }
  /**
   * 领用下一条待发消息：pending/held 且已到重试时间，或 lease 过期的未发起 sending。
   * held 行在领取期间保持 held，只更新 attempts/lease，旧版代码始终看不到它。
   * 已持久化 dispatched_at 的在途行绝不重新领取。
   */
  function claimNextOutbox({ at } = {}) {
    const t = Number.isFinite(at) ? at : now()
    return tx(() => {
      const row = db.prepare(`SELECT * FROM outbox
        WHERE next_attempt_at <= ? AND (
          state = 'pending' OR
          (state = 'held' AND lease_until <= ?) OR
          (state = 'sending' AND lease_until <= ? AND dispatched_at = 0)
        )
        ORDER BY created_at ASC, rowid ASC LIMIT 1`).get(t, t, t)
      if (!row) return null
      const attempts = Number(row.attempts || 0) + 1
      const leaseUntil = t + safeLease
      if (row.state === 'held') {
        db.prepare("UPDATE outbox SET attempts = ?, last_attempt_at = ?, lease_until = ?, error = '', dispatched_at = 0 WHERE id = ? AND state = 'held'").run(attempts, t, leaseUntil, row.id)
      } else {
        db.prepare("UPDATE outbox SET state = 'sending', attempts = ?, last_attempt_at = ?, lease_until = ?, error = '', dispatched_at = 0 WHERE id = ? AND state IN ('pending','sending')").run(attempts, t, leaseUntil, row.id)
      }
      setMeta('outbox.lastAttemptAt', String(t))
      return { ...row, state: row.state === 'held' ? 'held' : 'sending', attempts, last_attempt_at: t, lease_until: leaseUntil, dispatched_at: 0 }
    })
  }
  /** 实际发起外部 RPC 之前写入的持久化边界标记；返回 false 时调用方不得发起 RPC。 */
  function markOutboxDispatched(id, { at } = {}) {
    const t = Number.isFinite(at) ? at : now()
    return tx(() => {
      const r = db.prepare("UPDATE outbox SET dispatched_at = ? WHERE id = ? AND dispatched_at = 0 AND (state = 'sending' OR (state = 'held' AND lease_until > 0))").run(t, String(id))
      return Number(r?.changes || 0) === 1
    })
  }
  function completeOutbox(id, { at, outcome = 'sent' } = {}) {
    const t = Number.isFinite(at) ? at : now()
    return tx(() => {
      const row = db.prepare('SELECT * FROM outbox WHERE id = ?').get(String(id))
      if (!row) return false
      // Only an in-flight row can be settled by a receipt/verdict. Quarantined
      // 'failed' rows are never rewritten by a late or repeated callback.
      if (row.state !== 'sending' && !(row.state === 'held' && Number(row.lease_until || 0) > 0)) return false
      db.prepare('DELETE FROM outbox WHERE id = ?').run(String(id))
      db.prepare('INSERT OR IGNORE INTO outbox_seen(id, seen_at, outcome) VALUES (?, ?, ?)').run(String(id), t, outcome)
      db.prepare('DELETE FROM outbox_seen WHERE id NOT IN (SELECT id FROM outbox_seen ORDER BY seen_at DESC LIMIT ?)').run(OUTBOX_SEEN_LIMIT)
      return true
    })
  }
  /**
   * 发送失败：普通项退回 pending、带依据反思退回 held，并设置指数退避（基数 retryMs，封顶 OUTBOX_MAX_RETRY_MS）。
   * uncertain 只用于外部写入可能已经发生的未知结果：清空正文并隔离，禁止自动重发。
   */
  function failOutbox(id, { at, error = '', uncertain = false } = {}) {
    // Quarantine ambiguous receipts without retaining the private body.
    if (uncertain) return tx(() => {
      const result = db.prepare("UPDATE outbox SET state = 'failed', text = '', lease_until = 0, error = 'outcome-unknown' WHERE id = ? AND (state = 'sending' OR state = 'held')").run(String(id))
      db.prepare("DELETE FROM outbox WHERE state = 'failed' AND id NOT IN (SELECT id FROM outbox WHERE state = 'failed' ORDER BY last_attempt_at DESC, rowid DESC LIMIT ?)").run(OUTBOX_SEEN_LIMIT)
      return result.changes === 1
    })
    const t = Number.isFinite(at) ? at : now()
    return tx(() => {
      const row = db.prepare('SELECT * FROM outbox WHERE id = ?').get(String(id))
      if (!row) return false
      // 与 completeOutbox 相同的在途守卫：只有已领取的行才能由发送失败结算；
      // 已落盘发起标记的行外部写入可能已经发生，绝不能重置 dispatched_at 或退回待发（禁止盲目重发）。
      if (row.state !== 'sending' && !(row.state === 'held' && Number(row.lease_until || 0) > 0)) return false
      if (Number(row.dispatched_at || 0) > 0) return false
      const attempts = Math.max(1, Number(row.attempts || 1))
      const delay = Math.min(OUTBOX_MAX_RETRY_MS, safeRetry * Math.pow(2, Math.min(6, attempts - 1)))
      const nextState = row.state === 'held' || isBoundReflection(row) ? 'held' : 'pending'
      const r = db.prepare('UPDATE outbox SET state = ?, next_attempt_at = ?, lease_until = 0, dispatched_at = 0, error = ? WHERE id = ? AND dispatched_at = 0').run(nextState, t + delay, cleanStr(error, 120), String(id))
      return Number(r?.changes || 0) === 1
    })
  }
  /**
   * 启动恢复：租约过期的在途行按发起事实结算——
   * - dispatched_at > 0：外部写入可能已发生但回执缺失，隔离为 outcome-unknown，不自动重发；
   * - dispatched_at = 0：尚未发起外部 RPC，退回待发（held 保持 held / 普通项 pending），至少再等 retryMs。
   */
  function recoverStaleOutbox({ at } = {}) {
    const t = Number.isFinite(at) ? at : now()
    return tx(() => {
      const qSending = db.prepare("UPDATE outbox SET state = 'failed', text = '', lease_until = 0, error = 'outcome-unknown' WHERE dispatched_at > 0 AND lease_until > 0 AND lease_until <= ? AND state = 'sending'").run(t)
      const qHeld = db.prepare("UPDATE outbox SET state = 'failed', text = '', lease_until = 0, error = 'outcome-unknown' WHERE dispatched_at > 0 AND lease_until > 0 AND lease_until <= ? AND state = 'held'").run(t)
      const quarantinedUnknown = Number(qSending?.changes || 0) + Number(qHeld?.changes || 0)
      const rSending = db.prepare("UPDATE outbox SET state = 'pending', next_attempt_at = ?, lease_until = 0, error = 'recovered-stale-lease' WHERE state = 'sending' AND dispatched_at = 0 AND lease_until <= ?").run(t + safeRetry, t)
      const rHeld = db.prepare("UPDATE outbox SET next_attempt_at = ?, lease_until = 0, error = 'recovered-stale-lease' WHERE state = 'held' AND dispatched_at = 0 AND lease_until > 0 AND lease_until <= ?").run(t + safeRetry, t)
      return { recovered: Number(rSending?.changes || 0) + Number(rHeld?.changes || 0), quarantinedUnknown }
    })
  }
  /**
   * 回退交接前的在途结算（单一事务，幂等）。停写后由回退准备工具复用：
   * ① state IN (sending, held) 且 dispatched_at > 0 → 隔离 unknown（清正文、保留发起标记，任何版本都不得重发）；
   * ② 未写发起标记的 sending → 退回 pending（外部写入从未开始），至少再等 retryMs；
   * ③ 已领取但未发起（dispatched_at = 0, lease_until > 0）的 held → 释放租约、保持 held 并退避。
   * 未领取 held、普通 pending 与 failed 行不动。
   */
  function settleInflightForHandover({ at } = {}) {
    const t = Number.isFinite(at) ? at : now()
    return tx(() => {
      const dispatchedRows = db.prepare("SELECT id FROM outbox WHERE state IN ('sending','held') AND dispatched_at > 0 ORDER BY created_at ASC, rowid ASC").all()
      const quarantine = db.prepare("UPDATE outbox SET state = 'failed', text = '', lease_until = 0, error = 'outcome-unknown' WHERE id = ? AND dispatched_at > 0 AND (state = 'sending' OR state = 'held')")
      const quarantinedIds = []
      for (const row of dispatchedRows) {
        if (Number(quarantine.run(String(row.id))?.changes || 0) === 1) quarantinedIds.push(String(row.id))
      }
      if (quarantinedIds.length > 0) {
        db.prepare("DELETE FROM outbox WHERE state = 'failed' AND id NOT IN (SELECT id FROM outbox WHERE state = 'failed' ORDER BY last_attempt_at DESC, rowid DESC LIMIT ?)").run(OUTBOX_SEEN_LIMIT)
      }
      const rSending = db.prepare("UPDATE outbox SET state = 'pending', next_attempt_at = ?, lease_until = 0, error = 'handover-undispatched' WHERE state = 'sending' AND dispatched_at = 0").run(t + safeRetry)
      const rHeld = db.prepare("UPDATE outbox SET next_attempt_at = ?, lease_until = 0, error = 'handover-undispatched' WHERE state = 'held' AND dispatched_at = 0 AND lease_until > 0").run(t + safeRetry)
      return {
        quarantinedUnknown: quarantinedIds.length, returnedToPending: Number(rSending?.changes || 0), releasedHeld: Number(rHeld?.changes || 0), quarantinedIds,
      }
    })
  }
  /** 显式回退辅助（非唯一防线）：停写后由运维把尚未发起的带依据反思退役，不触碰未知结果行。 */
  function drainReflectionsForRollback({ at, error = 'rollback-retired' } = {}) {
    return tx(() => {
      const r = db.prepare("UPDATE outbox SET state = 'failed', text = '', lease_until = 0, error = ? WHERE reason = 'life-reflection' AND basis <> '' AND state IN ('pending','held') AND dispatched_at = 0").run(cleanStr(error, 120))
      return Number(r?.changes || 0)
    })
  }

  importLegacy()
  const recoveryOnOpen = recoverStaleOutbox({ at: now() })
  const recoveredOnOpen = recoveryOnOpen.recovered
  const quarantinedOnOpen = legacyInFlightQuarantined + recoveryOnOpen.quarantinedUnknown
  if (recoveredOnOpen > 0) { try { warn('outbox 回收 ' + recoveredOnOpen + ' 条中断尚未发起的发送') } catch { /* ignore */ } }
  if (recoveryOnOpen.quarantinedUnknown > 0) { try { warn('outbox 有 ' + recoveryOnOpen.quarantinedUnknown + ' 条已发起但结果未知，保留待确认，不自动重发') } catch { /* ignore */ } }

  function close() {
    if (closed) return
    closed = true
    try { db.exec('PRAGMA wal_checkpoint(TRUNCATE)') } catch { /* ignore */ }
    try { db.close() } catch { /* ignore */ }
  }
  function stats() {
    return {
      file: dbPath, mode: 'sqlite-wal', schema: QQ_STORE_SCHEMA_VERSION, schemaFloor,
      ownerTurns: ownerCount(), groups: groupCount(),
      pendingOutbox: outboxPendingCount(), recoveredOnOpen, quarantinedOnOpen,
      reopenedByOldCode: Boolean(reopenedByOldCode), legacyInFlightQuarantined,
      sending: Number(db.prepare("SELECT COUNT(*) AS n FROM outbox WHERE state = 'sending'").get()?.n || 0),
      heldReflections: Number(db.prepare("SELECT COUNT(*) AS n FROM outbox WHERE state = 'held'").get()?.n || 0),
      quarantinedUnknown: Number(db.prepare("SELECT COUNT(*) AS n FROM outbox WHERE state = 'failed' AND error = 'outcome-unknown'").get()?.n || 0),
    }
  }

  return {
    file: dbPath, isClosed: () => closed,
    getMeta, setMeta, getMetaNumber,
    appendOwnerTurn, hasOwnerTurn, recentOwnerTurns, ownerCount,
    appendGroupTurn, recentGroupTurns, groupCount, activeGroups,
    enqueueOutbox, hasSeenOutbox, outboxPendingCount, claimNextOutbox, markOutboxDispatched, completeOutbox, failOutbox, recoverStaleOutbox,
    settleInflightForHandover, drainReflectionsForRollback,
    nextOutboxRetryAt: () => Number(db.prepare("SELECT MIN(next_attempt_at) AS t FROM outbox WHERE state IN ('pending','sending','held')").get()?.t || 0),
    outboxAttempts: id => Number(db.prepare('SELECT attempts FROM outbox WHERE id = ?').get(String(id))?.attempts || 0),
    outboxError: id => String(db.prepare('SELECT error FROM outbox WHERE id = ?').get(String(id))?.error || ''),
    close, stats,
  }
}

export const __test = { OUTBOX_MAX_PENDING, OUTBOX_SEEN_LIMIT, OUTBOX_DEFAULT_LEASE_MS, OUTBOX_DEFAULT_RETRY_MS, OUTBOX_MAX_RETRY_MS }
