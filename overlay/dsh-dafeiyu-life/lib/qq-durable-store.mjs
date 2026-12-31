// 小满 · QQ ↔ life 共享通道的持久层（SQLite WAL，node:sqlite）。
//
// 设计目标（借鉴成熟桥接项目的交付纪律，独立实现）：
// 1. 主人私聊日志 / 各群隔离日志 / 主动分享 outbox 落同一份 SQLite（WAL），不再整份 JSON 覆写；
// 2. 回合写入按 turn_key 幂等，重复的 turn/end 不会重复写日志、重复调模型提炼；
// 3. outbox 显式状态机：普通分享 pending → sending → 确认送达 / 结果待确认；
//    带依据的反思存放在 held 状态（旧版只认 pending/sending，因此回退看不到它们）；
//    发起外部 RPC 前先同步落盘 dispatched_at，崩溃恢复按该事实分流。
// 4. 敏感回合只存分类与哈希，不存原文；删旧日志、裁剪群日志都在事务里做。
import fs from 'node:fs'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'

// v3: held reflection isolation + durable dispatched_at marker (additive/safe rebuild).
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

  const OUTBOX_COLUMNS = 'id, text, reason, created_at, state, attempts, last_attempt_at, next_attempt_at, lease_until, sent_at, error, basis, dispatched_at'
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

  // ---- schema v3 migration ----
  // v3 adds two facts that older code must not be able to misunderstand:
  //  - bound reflections live in state 'held', a state pre-v3 code never selects,
  //    recovers, counts or evicts, so rolling back cannot replay forgotten memories;
  //  - dispatched_at records that an external RPC was started before the wire call,
  //    so crash recovery can separate "not submitted" from "result unknown".
  const outboxColumns = () => db.prepare('PRAGMA table_info(outbox)').all()
  if (!outboxColumns().some(c => c.name === 'basis')) db.exec("ALTER TABLE outbox ADD COLUMN basis TEXT NOT NULL DEFAULT ''")
  if (!outboxColumns().some(c => c.name === 'dispatched_at')) db.exec('ALTER TABLE outbox ADD COLUMN dispatched_at INTEGER NOT NULL DEFAULT 0')
  if (!db.prepare('PRAGMA table_info(outbox_seen)').all().some(c => c.name === 'outcome')) db.exec("ALTER TABLE outbox_seen ADD COLUMN outcome TEXT NOT NULL DEFAULT 'legacy'")

  const prevVersion = Number(db.prepare('PRAGMA user_version').get()?.user_version || 0)
  const prevFloor = Number(db.prepare("SELECT value FROM meta WHERE key = 'outbox.schemaFloor'").get()?.value || 0)
  const reopenedByOldCode = prevFloor >= QQ_STORE_SCHEMA_VERSION && prevVersion < QQ_STORE_SCHEMA_VERSION
  let legacyInFlightQuarantined = 0
  if (prevVersion < QQ_STORE_SCHEMA_VERSION) {
    // v2 had no durable dispatch marker: an interrupted sending row may or may
    // not have reached OneBot. Preserve it as result-pending, never resend.
    const r = db.prepare("UPDATE outbox SET state = 'failed', text = '', lease_until = 0, error = 'outcome-unknown' WHERE state = 'sending'").run()
    legacyInFlightQuarantined = Number(r?.changes || 0)
  }
  const outboxSql = String(db.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'outbox'").get()?.sql || '')
  let outboxRebuilt = false
  if (!outboxSql.includes("'held'")) {
    tx(() => {
      db.exec('DROP TABLE IF EXISTS outbox_v3_migrate')
      db.exec(OUTBOX_DDL.replace('CREATE TABLE IF NOT EXISTS outbox', 'CREATE TABLE outbox_v3_migrate'))
      db.exec(`INSERT INTO outbox_v3_migrate
        (${OUTBOX_COLUMNS})
        SELECT id, text, reason, created_at,
          CASE WHEN state = 'pending' AND reason = 'life-reflection' AND basis <> '' THEN 'held' ELSE state END,
          attempts, last_attempt_at, next_attempt_at, lease_until, sent_at, error, basis, dispatched_at
        FROM outbox`)
      db.exec('DROP TABLE outbox')
      db.exec('ALTER TABLE outbox_v3_migrate RENAME TO outbox')
      db.exec('CREATE INDEX IF NOT EXISTS idx_outbox_due ON outbox(state, next_attempt_at, created_at)')
    })
    outboxRebuilt = true
  }
  const schemaFloor = Math.max(prevFloor, QQ_STORE_SCHEMA_VERSION)
  db.prepare("INSERT INTO meta(key, value) VALUES('outbox.schemaFloor', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(String(schemaFloor))
  try { db.exec('PRAGMA user_version = ' + QQ_STORE_SCHEMA_VERSION) } catch { /* non-fatal */ }
  if (reopenedByOldCode) { try { warn('检测到旧版代码打开过 QQ 持久库（库内版本 ' + prevVersion + '，当前要求 ' + QQ_STORE_SCHEMA_VERSION + '）：旧版不执行反思依据复核，带依据反思保持隔离，请核对 outbox_seen(outcome=legacy)') } catch { /* ignore */ } }
  if (legacyInFlightQuarantined > 0) { try { warn('旧版在途消息缺少发起标记，' + legacyInFlightQuarantined + ' 条结果未知已保留待确认，不自动重发') } catch { /* ignore */ } }
  if (outboxRebuilt) { try { warn('QQ 持久库已迁移到 v' + QQ_STORE_SCHEMA_VERSION + '（反思隔离状态与发起标记）') } catch { /* ignore */ } }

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
  // A bound reflection (reason + non-empty basis) is kept in 'held'. Pre-v3 code
  // only selects pending/sending, so it cannot claim, recover, count or evict these
  // rows during a rollback. Current code reviews the basis before every send.
  const isBoundReflection = row => row?.reason === 'life-reflection' && String(row?.basis || '') !== ''
  const EVICTABLE = "state = 'pending' OR (state = 'held' AND lease_until = 0)"
  function outboxPendingCount() { return Number(db.prepare("SELECT COUNT(*) AS n FROM outbox WHERE state IN ('pending','sending','held')").get()?.n || 0) }
  function hasSeenOutbox(id) { return Boolean(db.prepare('SELECT 1 AS x FROM outbox_seen WHERE id = ? LIMIT 1').get(String(id))) }
  const insertOutboxStmt = db.prepare('INSERT OR IGNORE INTO outbox(id, text, reason, created_at, state, basis) VALUES (?,?,?,?,?,?)')
  function enqueueOutbox({ id, text, reason = '', at, basis = '' } = {}) {
    if (!id || typeof text !== 'string' || !text) throw new TypeError('enqueueOutbox 需要 id/text')
    return tx(() => {
      if (hasSeenOutbox(id)) return { queued: false, duplicate: true }
      const cleanReason = cleanStr(reason, 40)
      const state = isBoundReflection({ reason: cleanReason, basis }) ? 'held' : 'pending'
      const r = insertOutboxStmt.run(String(id), text, cleanReason, Number(at) || now(), state, String(basis))
      if (Number(r?.changes || 0) === 0) return { queued: false, duplicate: true }
      // 超出上限时丢弃最旧的未领取 pending/held（不动 sending 或已领取 held，防止打断在途发送）。
      const pendingCount = Number(db.prepare('SELECT COUNT(*) AS n FROM outbox WHERE ' + EVICTABLE).get()?.n || 0)
      const excess = pendingCount - OUTBOX_MAX_PENDING
      if (excess > 0) {
        db.prepare('DELETE FROM outbox WHERE id IN (SELECT id FROM outbox WHERE ' + EVICTABLE + ' ORDER BY created_at ASC, rowid ASC LIMIT ?)').run(excess)
      }
      return { queued: true, duplicate: false }
    })
  }
  /**
   * 领用下一条待发消息：pending/held 已到重试时间，或租约过期的未发起 sending。
   * held 领取期间保持 held（仅写租约），因此旧版始终看不到在途反思。
   * 已写入 dispatched_at 的行绝不重新领取。
   */
  function claimNextOutbox({ at } = {}) {
    const t = Number.isFinite(at) ? at : now()
    return tx(() => {
      const row = db.prepare(`SELECT * FROM outbox
        WHERE next_attempt_at <= ? AND dispatched_at = 0 AND (
          state = 'pending' OR
          (state = 'held' AND lease_until <= ?) OR
          (state = 'sending' AND lease_until <= ?)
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
  /**
   * 外部 RPC 发起前同步落盘的“已发起”标记。只有仍处于在途持有状态的行能写；
   * 返回 false（或抛错）时调用方不得发起任何外部写入。
   */
  function markOutboxDispatched(id, { at } = {}) {
    const t = Number.isFinite(at) ? at : now()
    return tx(() => {
      const r = db.prepare("UPDATE outbox SET dispatched_at = ? WHERE id = ? AND dispatched_at = 0 AND (state = 'sending' OR (state = 'held' AND lease_until > 0))").run(t, String(id))
      return Number(r?.changes || 0) === 1
    })
  }
  const isSettleable = row => row && (row.state === 'sending' || (row.state === 'held' && (Number(row.lease_until || 0) > 0 || Number(row.dispatched_at || 0) > 0)))
  function completeOutbox(id, { at, outcome = 'sent' } = {}) {
    const t = Number.isFinite(at) ? at : now()
    return tx(() => {
      const row = db.prepare('SELECT * FROM outbox WHERE id = ?').get(String(id))
      // Only an in-flight row can be settled by a receipt/verdict. Quarantined
      // failed rows and never-claimed rows are never rewritten by late callbacks.
      if (!isSettleable(row)) return false
      db.prepare('DELETE FROM outbox WHERE id = ?').run(String(id))
      db.prepare('INSERT OR IGNORE INTO outbox_seen(id, seen_at, outcome) VALUES (?, ?, ?)').run(String(id), t, outcome)
      db.prepare('DELETE FROM outbox_seen WHERE id NOT IN (SELECT id FROM outbox_seen ORDER BY seen_at DESC LIMIT ?)').run(OUTBOX_SEEN_LIMIT)
      return true
    })
  }
  /**
   * 发送失败：普通项退回 pending、带依据反思退回 held，并设置指数退避。
   * uncertain 只用于外部写入可能已经发生的未知结果：清空正文并隔离，禁止自动重发。
   */
  function failOutbox(id, { at, error = '', uncertain = false } = {}) {
    // Quarantine ambiguous receipts without retaining the private body.
    if (uncertain) return tx(() => {
      const result = db.prepare("UPDATE outbox SET state = 'failed', text = '', lease_until = 0, error = 'outcome-unknown' WHERE id = ? AND (state = 'sending' OR (state = 'held' AND (lease_until > 0 OR dispatched_at > 0)))").run(String(id))
      db.prepare("DELETE FROM outbox WHERE state = 'failed' AND id NOT IN (SELECT id FROM outbox WHERE state = 'failed' ORDER BY last_attempt_at DESC, rowid DESC LIMIT ?)").run(OUTBOX_SEEN_LIMIT)
      return result.changes === 1
    })
    const t = Number.isFinite(at) ? at : now()
    return tx(() => {
      const row = db.prepare('SELECT * FROM outbox WHERE id = ?').get(String(id))
      // A late failure must not resurrect a row already quarantined/retired, nor
      // touch a never-claimed row.
      if (!isSettleable(row)) return false
      const attempts = Math.max(1, Number(row.attempts || 1))
      const delay = Math.min(OUTBOX_MAX_RETRY_MS, safeRetry * Math.pow(2, Math.min(6, attempts - 1)))
      const nextState = row.state === 'held' || isBoundReflection(row) ? 'held' : 'pending'
      db.prepare('UPDATE outbox SET state = ?, next_attempt_at = ?, lease_until = 0, dispatched_at = 0, error = ? WHERE id = ?').run(nextState, t + delay, cleanStr(error, 120), String(id))
      return true
    })
  }
  /**
   * 启动恢复：租约过期的在途行按发起事实结算——
   * dispatched_at > 0 表示外部 RPC 已发起但回执缺失：隔离为 outcome-unknown，绝不自动重发；
   * dispatched_at = 0 表示尚未发起：退回待发（held 仍为 held），至少再等 retryMs。
   */
  function recoverStaleOutbox({ at } = {}) {
    const t = Number.isFinite(at) ? at : now()
    return tx(() => {
      const qSending = db.prepare("UPDATE outbox SET state = 'failed', text = '', lease_until = 0, error = 'outcome-unknown' WHERE dispatched_at > 0 AND lease_until > 0 AND lease_until <= ? AND state = 'sending'").run(t)
      const qHeld = db.prepare("UPDATE outbox SET state = 'failed', text = '', lease_until = 0, error = 'outcome-unknown' WHERE dispatched_at > 0 AND lease_until > 0 AND lease_until <= ? AND state = 'held'").run(t)
      const quarantinedUnknown = Number(qSending?.changes || 0) + Number(qHeld?.changes || 0)
      const rSending = db.prepare("UPDATE outbox SET state = 'pending', next_attempt_at = ?, lease_until = 0, dispatched_at = 0, error = 'recovered-stale-lease' WHERE state = 'sending' AND dispatched_at = 0 AND lease_until <= ?").run(t + safeRetry, t)
      const rHeld = db.prepare("UPDATE outbox SET next_attempt_at = ?, lease_until = 0, dispatched_at = 0, error = 'recovered-stale-lease' WHERE state = 'held' AND dispatched_at = 0 AND lease_until > 0 AND lease_until <= ?").run(t + safeRetry, t)
      return { recovered: Number(rSending?.changes || 0) + Number(rHeld?.changes || 0), quarantinedUnknown }
    })
  }
  /**
   * 显式回退辅助（附加防线，不替代 held 自动隔离）：停写后把未发起的带依据
   * 反思退役；已写入发起标记的在途行按未知事实保留，不覆盖。
   */
  function drainReflectionsForRollback({ at, error = 'rollback-retired' } = {}) {
    return tx(() => {
      const r = db.prepare("UPDATE outbox SET state = 'failed', text = '', lease_until = 0, error = ? WHERE reason = 'life-reflection' AND basis <> '' AND state IN ('pending','held','sending') AND dispatched_at = 0").run(cleanStr(error, 120))
      return Number(r?.changes || 0)
    })
  }

  importLegacy()
  const recoveryOnOpen = recoverStaleOutbox({ at: now() })
  const recoveredOnOpen = recoveryOnOpen.recovered
  const quarantinedOnOpen = legacyInFlightQuarantined + recoveryOnOpen.quarantinedUnknown
  if (recoveredOnOpen > 0) { try { warn('outbox 回收 ' + recoveredOnOpen + ' 条尚未发起的中断发送') } catch { /* ignore */ } }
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
    drainReflectionsForRollback,
    nextOutboxRetryAt: () => Number(db.prepare("SELECT MIN(next_attempt_at) AS t FROM outbox WHERE state IN ('pending','sending','held')").get()?.t || 0),
    outboxAttempts: id => Number(db.prepare('SELECT attempts FROM outbox WHERE id = ?').get(String(id))?.attempts || 0),
    outboxError: id => String(db.prepare('SELECT error FROM outbox WHERE id = ?').get(String(id))?.error || ''),
    close, stats,
  }
}

export const __test = { OUTBOX_MAX_PENDING, OUTBOX_SEEN_LIMIT, OUTBOX_DEFAULT_LEASE_MS, OUTBOX_DEFAULT_RETRY_MS, OUTBOX_MAX_RETRY_MS }
