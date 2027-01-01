// 小满 · QQ ↔ life 共享通道的持久层（SQLite WAL，node:sqlite）。
//
// 设计目标（借鉴成熟桥接项目的交付纪律，独立实现）：
// 1. 主人私聊日志 / 各群隔离日志 / 主动分享 outbox 落同一份 SQLite（WAL），不再整份 JSON 覆写；
// 2. 回合写入按 turn_key 幂等，重复的 turn/end 不会重复写日志、重复调模型提炼；
// 3. outbox 是显式状态机 pending → sending → sent / pending(退避重试)，崩溃留下的 sending 在启动时按租约回收；
// 4. 敏感回合只存分类与哈希，不存原文；删旧日志、裁剪群日志都在事务里做。
import fs from 'node:fs'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'

export const QQ_STORE_SCHEMA_VERSION = 1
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
      source TEXT NOT NULL DEFAULT '',
      message_id TEXT NOT NULL DEFAULT '',
      turn_key TEXT NOT NULL DEFAULT '',
      round_key TEXT NOT NULL DEFAULT '',
      redacted INTEGER NOT NULL DEFAULT 0,
      categories TEXT NOT NULL DEFAULT '[]',
      user_text TEXT,
      assistant_text TEXT,
      created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_group_journal_gid ON group_journal(group_id, id DESC);
    CREATE TABLE IF NOT EXISTS outbox (
      id TEXT PRIMARY KEY,
      text TEXT NOT NULL,
      reason TEXT NOT NULL DEFAULT '',
      created_at INTEGER NOT NULL,
      state TEXT NOT NULL DEFAULT 'pending' CHECK (state IN ('pending', 'sending', 'sent', 'failed')),
      attempts INTEGER NOT NULL DEFAULT 0,
      last_attempt_at INTEGER NOT NULL DEFAULT 0,
      next_attempt_at INTEGER NOT NULL DEFAULT 0,
      lease_until INTEGER NOT NULL DEFAULT 0,
      sent_at INTEGER NOT NULL DEFAULT 0,
      error TEXT NOT NULL DEFAULT ''
    );
    CREATE INDEX IF NOT EXISTS idx_outbox_due ON outbox(state, next_attempt_at, created_at);
    CREATE TABLE IF NOT EXISTS outbox_seen (
      id TEXT PRIMARY KEY,
      seen_at INTEGER NOT NULL
    );
  `)
  try { db.exec('PRAGMA user_version = ' + QQ_STORE_SCHEMA_VERSION) } catch { /* non-fatal */ }
  // 旧库增量迁移：保留旧行（source='' 等），新行可带稳定来源/消息身份/回合键。
  try {
    const columns = new Set(db.prepare('PRAGMA table_info(group_journal)').all().map(row => String(row.name)))
    for (const [name, ddl] of [
      ['source', "TEXT NOT NULL DEFAULT ''"],
      ['message_id', "TEXT NOT NULL DEFAULT ''"],
      ['turn_key', "TEXT NOT NULL DEFAULT ''"],
      ['round_key', "TEXT NOT NULL DEFAULT ''"],
    ]) {
      if (!columns.has(name)) db.exec(`ALTER TABLE group_journal ADD COLUMN ${name} ${ddl}`)
    }
    db.exec("CREATE UNIQUE INDEX IF NOT EXISTS idx_group_journal_turn ON group_journal(group_id, turn_key) WHERE turn_key <> ''")
  } catch { /* 旧库/只读场景下由后续查询路径保守过滤 */ }

  const tx = fn => {
    db.exec('BEGIN IMMEDIATE')
    try { const out = fn(); db.exec('COMMIT'); return out }
    catch (error) { try { db.exec('ROLLBACK') } catch { /* ignore */ } throw error }
  }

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
  const insertGroupStmt = db.prepare(`INSERT OR IGNORE INTO group_journal
    (group_id, at, source, message_id, turn_key, round_key, redacted, categories, user_text, assistant_text, created_at)
    VALUES (?,?,?,?,?,?,?,?,?,?,?)`)
  function appendGroupTurn(groupId, { at, source = '', messageId = '', turnKey = '', roundKey = '', redacted = false, categories = [], userText = null, assistantText = null } = {}) {
    const gid = String(groupId)
    if (!/^[0-9]{4,15}$/.test(gid)) throw new TypeError('appendGroupTurn 需要数字群号')
    return tx(() => {
      const result = insertGroupStmt.run(gid, Number(at) || 0, cleanStr(source, 40), cleanStr(messageId, 80), cleanStr(turnKey, 80), cleanStr(roundKey, 120),
        redacted ? 1 : 0, safeJson(Array.isArray(categories) ? categories : [], []),
        redacted ? null : (userText == null ? null : String(userText)), redacted ? null : (assistantText == null ? null : String(assistantText)), now())
      const inserted = Number(result?.changes || 0) > 0
      if (inserted) {
        // 保留按真实时间最新的行（乱序/迟到写入不按到达 id 误删真正最新轮次）；
        // 同一时间戳用 id 稳定 tie-break。
        db.prepare(`DELETE FROM group_journal WHERE group_id = ? AND id NOT IN (SELECT id FROM group_journal WHERE group_id = ? ORDER BY at DESC, id DESC LIMIT ?)`).run(gid, gid, maxGroupTurns)
        db.prepare(`DELETE FROM group_journal WHERE group_id NOT IN (SELECT group_id FROM group_journal GROUP BY group_id ORDER BY MAX(id) DESC LIMIT 50)`).run()
      }
      return inserted
    })
  }
  function recentGroupTurns(groupId, limit = maxGroupTurns) {
    const gid = String(groupId)
    if (!/^[0-9]{4,15}$/.test(gid)) return []
    const rows = db.prepare('SELECT * FROM group_journal WHERE group_id = ? ORDER BY at DESC, id DESC LIMIT ?').all(gid, clampInt(limit, maxGroupTurns, 1, 100))
    return rows.reverse().map(row => {
      const out = { at: row.at, source: row.source || '', messageId: row.message_id || '', turnKey: row.turn_key || '', roundKey: row.round_key || '', redacted: row.redacted === 1, categories: parseJson(row.categories, []) }
      if (!out.redacted) { if (row.user_text != null) out.userText = row.user_text; if (row.assistant_text != null) out.assistantText = row.assistant_text }
      return out
    })
  }
  function groupCount() { return Number(db.prepare('SELECT COUNT(DISTINCT group_id) AS n FROM group_journal').get()?.n || 0) }
  function activeGroups() { return db.prepare('SELECT DISTINCT group_id FROM group_journal').all().map(r => r.group_id) }

  // ---- outbox state machine ----
  function outboxPendingCount() { return Number(db.prepare("SELECT COUNT(*) AS n FROM outbox WHERE state IN ('pending','sending')").get()?.n || 0) }
  function hasSeenOutbox(id) { return Boolean(db.prepare('SELECT 1 AS x FROM outbox_seen WHERE id = ? LIMIT 1').get(String(id))) }
  const insertOutboxStmt = db.prepare('INSERT OR IGNORE INTO outbox(id, text, reason, created_at, state) VALUES (?,?,?,?,?)')
  function enqueueOutbox({ id, text, reason = '', at } = {}) {
    if (!id || typeof text !== 'string' || !text) throw new TypeError('enqueueOutbox 需要 id/text')
    return tx(() => {
      if (hasSeenOutbox(id)) return { queued: false, duplicate: true }
      const r = insertOutboxStmt.run(String(id), text, cleanStr(reason, 40), Number(at) || now(), 'pending')
      if (Number(r?.changes || 0) === 0) return { queued: false, duplicate: true }
      // 超出上限时丢弃最旧的 pending（不动 sending，防止打断在途发送）。
      const pendingCount = Number(db.prepare("SELECT COUNT(*) AS n FROM outbox WHERE state = 'pending'").get()?.n || 0)
      const excess = pendingCount - OUTBOX_MAX_PENDING
      if (excess > 0) {
        db.prepare("DELETE FROM outbox WHERE id IN (SELECT id FROM outbox WHERE state = 'pending' ORDER BY created_at ASC, rowid ASC LIMIT ?)").run(excess)
      }
      return { queued: true, duplicate: false }
    })
  }
  /**
   * 领用下一条待发消息：pending 且已到重试时间，或 sending 但租约已过期（崩溃恢复）。
   * 返回带 attempts（本次已计入）的行；没有可发的返回 null。
   */
  function claimNextOutbox({ at } = {}) {
    const t = Number.isFinite(at) ? at : now()
    return tx(() => {
      const row = db.prepare(`SELECT * FROM outbox WHERE state IN ('pending','sending') AND next_attempt_at <= ? AND (state = 'pending' OR lease_until <= ?) ORDER BY created_at ASC, rowid ASC LIMIT 1`).get(t, t)
      if (!row) return null
      const attempts = Number(row.attempts || 0) + 1
      db.prepare("UPDATE outbox SET state = 'sending', attempts = ?, last_attempt_at = ?, lease_until = ?, error = '' WHERE id = ?").run(attempts, t, t + safeLease, row.id)
      setMeta('outbox.lastAttemptAt', String(t))
      return { ...row, attempts, last_attempt_at: t, lease_until: t + safeLease }
    })
  }
  function completeOutbox(id, { at } = {}) {
    const t = Number.isFinite(at) ? at : now()
    return tx(() => {
      const row = db.prepare('SELECT * FROM outbox WHERE id = ?').get(String(id))
      if (!row) return false
      db.prepare('DELETE FROM outbox WHERE id = ?').run(String(id))
      db.prepare('INSERT OR IGNORE INTO outbox_seen(id, seen_at) VALUES (?, ?)').run(String(id), t)
      db.prepare('DELETE FROM outbox_seen WHERE id NOT IN (SELECT id FROM outbox_seen ORDER BY seen_at DESC LIMIT ?)').run(OUTBOX_SEEN_LIMIT)
      return true
    })
  }
  /** 发送失败：退回 pending 并设置指数退避（基数 retryMs，封顶 OUTBOX_MAX_RETRY_MS）。 */
  function failOutbox(id, { at, error = '', uncertain = false } = {}) {
    // Quarantine ambiguous receipts without retaining the private body.
    if (uncertain) return tx(() => {
      const result = db.prepare("UPDATE outbox SET state = 'failed', text = '', lease_until = 0, error = 'outcome-unknown' WHERE id = ? AND state = 'sending'").run(String(id))
      db.prepare("DELETE FROM outbox WHERE state = 'failed' AND id NOT IN (SELECT id FROM outbox WHERE state = 'failed' ORDER BY last_attempt_at DESC, rowid DESC LIMIT ?)").run(OUTBOX_SEEN_LIMIT)
      return result.changes === 1
    })
    const t = Number.isFinite(at) ? at : now()
    return tx(() => {
      const row = db.prepare('SELECT * FROM outbox WHERE id = ?').get(String(id))
      if (!row) return false
      const attempts = Math.max(1, Number(row.attempts || 1))
      const delay = Math.min(OUTBOX_MAX_RETRY_MS, safeRetry * Math.pow(2, Math.min(6, attempts - 1)))
      db.prepare("UPDATE outbox SET state = 'pending', next_attempt_at = ?, lease_until = 0, error = ? WHERE id = ?").run(t + delay, cleanStr(error, 120), String(id))
      return true
    })
  }
  /** 启动恢复：把租约过期的 sending 退回 pending（至少再等 retryMs，避免重启瞬间重发）。 */
  function recoverStaleOutbox({ at } = {}) {
    const t = Number.isFinite(at) ? at : now()
    return tx(() => {
      const r = db.prepare("UPDATE outbox SET state = 'pending', next_attempt_at = ?, lease_until = 0, error = 'recovered-stale-lease' WHERE state = 'sending' AND lease_until <= ?").run(t + safeRetry, t)
      return Number(r?.changes || 0)
    })
  }

  importLegacy()
  const recoveredOnOpen = recoverStaleOutbox({ at: now() })
  if (recoveredOnOpen > 0) { try { warn('outbox 回收 ' + recoveredOnOpen + ' 条中断发送') } catch { /* ignore */ } }

  function close() {
    if (closed) return
    closed = true
    try { db.exec('PRAGMA wal_checkpoint(TRUNCATE)') } catch { /* ignore */ }
    try { db.close() } catch { /* ignore */ }
  }
  function stats() {
    return {
      file: dbPath, mode: 'sqlite-wal', schema: QQ_STORE_SCHEMA_VERSION,
      ownerTurns: ownerCount(), groups: groupCount(),
      pendingOutbox: outboxPendingCount(), recoveredOnOpen,
      sending: Number(db.prepare("SELECT COUNT(*) AS n FROM outbox WHERE state = 'sending'").get()?.n || 0),
    }
  }

  return {
    file: dbPath, isClosed: () => closed,
    getMeta, setMeta, getMetaNumber,
    appendOwnerTurn, hasOwnerTurn, recentOwnerTurns, ownerCount,
    appendGroupTurn, recentGroupTurns, groupCount, activeGroups,
    enqueueOutbox, hasSeenOutbox, outboxPendingCount, claimNextOutbox, completeOutbox, failOutbox, recoverStaleOutbox,
    nextOutboxRetryAt: () => Number(db.prepare("SELECT MIN(next_attempt_at) AS t FROM outbox WHERE state IN ('pending','sending')").get()?.t || 0),
    outboxAttempts: id => Number(db.prepare('SELECT attempts FROM outbox WHERE id = ?').get(String(id))?.attempts || 0),
    outboxError: id => String(db.prepare('SELECT error FROM outbox WHERE id = ?').get(String(id))?.error || ''),
    close, stats,
  }
}

export const __test = { OUTBOX_MAX_PENDING, OUTBOX_SEEN_LIMIT, OUTBOX_DEFAULT_LEASE_MS, OUTBOX_DEFAULT_RETRY_MS, OUTBOX_MAX_RETRY_MS }
