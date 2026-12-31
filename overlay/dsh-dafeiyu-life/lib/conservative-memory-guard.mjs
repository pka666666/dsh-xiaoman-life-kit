// 小满 · life 保守记忆守门（借鉴如故：来源分层 / 原文可证 / 敏感不上桌 / 遗忘留痕）
// 设计目标：
//   1) 不重写 life 原有记忆存储与衰减；只在既有写入、读取入口加一层可回滚的过滤与标注；
//   2) 敏感内容不进入普通长期记忆 / 可衰减经历 / 反思原文，只留不含原文的审计元数据；
//   3) 小满自己的推断、反思类长期记忆，在普通召回时加“未独立核实”标注；
//   4) 旧库若已有命中高风险规则的条目，普通召回阶段也不会交给模型；
//   5) 审计日志绝不写原文，只写哈希、分类、时间、来源方法与结果。
import fs from 'node:fs'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { sensitiveSelfText } from './life-private-policy.mjs'

const VERSION = 'xiaoman-conservative-memory-guard/1'
const AUDIT_MAX_BYTES = 512 * 1024
const PROVENANCE_MAX = 5000
const CASCADE_MAX_NODES = 4096
const CAUTION = '（这是小满自己的推断或说法，未经独立核实，不能当作客观事实）'

// 高风险个人内容：宁可保守地不进普通记忆，也不把原文洒进长期档案。
const PATTERNS = Object.freeze([
  ['self_harm_safety', /(?:自杀|自伤|轻生|不想活|活不下去|想死|去死|结束(?:自己的)?生命|了结自己|割腕|跳楼|服毒|吞药|烧炭|遗书|伤害自己|杀了我|弄死我)/],
  ['violence_abuse', /(?:家暴|性侵|强奸|猥亵|虐待|被殴打|遭殴打|威胁.{0,6}(?:杀|弄死)|报复社会)/],
  ['credential_secret', /(?:密码|验证码|口令|密钥|私钥|助记词|access[\s_-]?token|refresh[\s_-]?token|api[\s_-]?key|cookie|authorization|bearer\s+[a-z0-9._-]+|sk-[a-z0-9_-]{12,})/i],
  ['identity_contact', /(?:身份证(?:号)?|银行卡(?:号)?|信用卡(?:号)?|家庭住址|住址|手机号码?|家庭电话|微信号|qq\s*号|邮箱地址)/i],
  ['health_private', /(?:确诊|诊断出|病历|医疗记录|抑郁症|焦虑症|双相情感障碍|精神分裂|艾滋病|hiv|化疗|医生(?:让|叫|开|说).{0,10}(?:吃|服|用|药|住院|手术)|(?:服用|吃|囤).{0,8}(?:安眠药|助眠药|褪黑素|抗抑郁药|止痛药)|失眠很严重)/i],
  ['sexual_private', /(?:裸照|私密照|性经历|性取向|成人内容|色情)/i],
])
const CONTACT_VALUE = /(?:1[3-9]\d{9}|[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,})/i
const LONG_SECRET = /(?:[a-f0-9]{40,}|[a-z0-9+/_-]{56,}={0,2})/i
const normalize = value => String(value ?? '').normalize('NFKC').replace(/\s+/g, ' ').trim()
const digest = value => createHash('sha256').update(normalize(value)).digest('hex').slice(0, 32)
const episodeIdFromKey = key => 'e-' + createHash('sha256').update(String(key)).digest('hex').slice(0, 18)
const arr = value => Array.isArray(value) ? value : []
const str = value => typeof value === 'string' ? value : ''

export function classifyMemoryText(...parts) {
  const values = parts.flat(Infinity).filter(value => typeof value === 'string' && value.trim())
  if (!values.length) return Object.freeze({ sensitivity: 'normal', categories: [] })
  const text = values.join('\n')
  const categories = []
  for (const [name, pattern] of PATTERNS) if (pattern.test(text)) categories.push(name)
  if (CONTACT_VALUE.test(text) && !categories.includes('identity_contact')) categories.push('identity_contact')
  if (LONG_SECRET.test(text) && !categories.includes('credential_secret')) categories.push('credential_secret')
  if (sensitiveSelfText(text) && !categories.includes('credential_secret')) categories.push('prompt_or_secret')
  return Object.freeze({ sensitivity: categories.length ? 'restricted' : 'normal', categories: Object.freeze([...new Set(categories)]) })
}

/** 如故式证据键 → life 节点：c-<sha18>（反思候选）与 e-<sha18>（可衰减经历）同哈希；m… 为长期记忆。 */
export function evidenceRef(key) {
  const value = String(key ?? '').trim()
  if (/^c-[a-f0-9]{18}$/.test(value)) return { kind: 'episode', id: 'e-' + value.slice(2) }
  if (/^e-[a-f0-9]{18}$/.test(value)) return { kind: 'episode', id: value }
  if (/^m[a-z0-9_-]{1,80}$/i.test(value)) return { kind: 'memory', id: value }
  return null
}

const AUTHORITY = Object.freeze({
  addManual: 'owner_explicit', rememberOwnerDmFact: 'owner_stated', rememberCompletedExperience: 'owner_message_grounded',
  addReflectedMemories: 'inferred', consolidate: 'inferred', 'coordinator:experience': 'owner_message_grounded',
  'coordinator:private-social': 'private_reviewed_low', 'coordinator:observed': 'observed_receipt',
})

export function createConservativeMemoryGuard({ dataDir, getConfig = () => ({}), logger = console, now = () => Date.now() } = {}) {
  if (!dataDir) throw TypeError('conservative memory guard 需要 dataDir')
  const policyDir = path.join(dataDir, 'memory-policy')
  const auditFile = path.join(policyDir, 'audit.jsonl')
  const provenanceFile = path.join(policyDir, 'provenance.json')
  const cascadeFile = path.join(policyDir, 'cascade-index.json')
  const cleanupFile = path.join(policyDir, 'vector-cleanup.json')
  let provenance = new Map()
  let cascade = { version: 1, memories: {} }
  let cleanupPending = []
  let rawLongTerm = null
  let rawGateway = null
  let vectorIndex = null
  let cleanupInFlight = null
  let cascadeBackfilled = false
  const stats = { allowed: 0, rejected: 0, suppressedAtRecall: 0, decorated: 0, byCategory: {}, byAuthority: {}, since: now() }

  const enabled = () => { try { return getConfig()?.conservativeMemoryGuard !== false } catch { return true } }
  const warn = message => { try { logger?.warn?.(message) } catch { /* 日志失败不阻断 */ } }
  function ensureDir() { try { fs.mkdirSync(policyDir, { recursive: true, mode: 0o700 }) } catch { /* 审计不可写不应阻断主流程 */ } }
  function rotateAudit() {
    try {
      if (!fs.existsSync(auditFile)) return
      if (fs.statSync(auditFile).size < AUDIT_MAX_BYTES) return
      const old = auditFile + '.1'
      try { fs.rmSync(old, { force: true }) } catch { /* ignore */ }
      fs.renameSync(auditFile, old)
    } catch { /* ignore */ }
  }
  function audit(record) {
    try {
      ensureDir(); rotateAudit()
      fs.appendFileSync(auditFile, JSON.stringify({ v: 1, at: now(), ...record }) + '\n', { encoding: 'utf8', mode: 0o600 })
    } catch (error) { warn('记忆守门审计写入失败：' + String(error?.message || error).slice(0, 100)) }
  }
  function loadProvenance() {
    try {
      const raw = JSON.parse(fs.readFileSync(provenanceFile, 'utf8'))
      if (raw?.version === 1 && raw.entries && typeof raw.entries === 'object') provenance = new Map(Object.entries(raw.entries).slice(-PROVENANCE_MAX))
    } catch { /* 首次运行没有文件 */ }
  }
  function saveProvenance() {
    try {
      ensureDir()
      const entries = Object.fromEntries([...provenance.entries()].slice(-PROVENANCE_MAX))
      const tmp = provenanceFile + '.' + process.pid + '.tmp'
      fs.writeFileSync(tmp, JSON.stringify({ version: 1, updatedAt: now(), entries }), { encoding: 'utf8', mode: 0o600 })
      fs.renameSync(tmp, provenanceFile)
    } catch (error) { warn('记忆来源标注保存失败：' + String(error?.message || error).slice(0, 100)) }
  }
  function count(map, key) { map[key] = (map[key] || 0) + 1 }
  function reject(surface, method, verdict, meta = {}) {
    stats.rejected += 1
    for (const category of verdict.categories) count(stats.byCategory, category)
    audit({ decision: 'reject', surface, method, categories: verdict.categories, ...meta })
  }
  function noteAllowed(surface, method, authority, text, meta = {}) {
    stats.allowed += 1; count(stats.byAuthority, authority)
    const key = digest(text)
    provenance.set(key, { authority, surface, method, at: now() })
    saveProvenance()
    audit({ decision: 'allow', surface, method, authority, textHash: key, textLength: normalize(text).length, ...meta })
  }
  function check(...parts) { return classifyMemoryText(parts) }
  function suppressAudit(surface, method, verdict) {
    stats.suppressedAtRecall += 1
    for (const category of verdict.categories) count(stats.byCategory, category)
    audit({ decision: 'suppress-recall', surface, method, categories: verdict.categories })
  }
  function rowText(row) {
    if (!row || typeof row !== 'object') return ''
    return [row.text, row.summary, row.semanticSummary, row.narrative, row.content, row.fuzzy, row.trace, row.quote, row.fact_key, row['事实键'], ...arr(row.tags)].filter(x => typeof x === 'string').join('\n')
  }
  function filterRows(rows, surface, method) {
    if (!enabled() || !Array.isArray(rows)) return rows
    return rows.filter(row => {
      const text = rowText(row)
      if (!text) return true
      const verdict = classifyMemoryText(text)
      if (verdict.sensitivity === 'restricted') { suppressAudit(surface, method, verdict); return false }
      return true
    })
  }
  function decorate(row) {
    if (!enabled() || !row || typeof row !== 'object' || typeof row.text !== 'string') return row
    const entry = provenance.get(digest(row.text))
    if (!entry || !['inferred', 'self_reported'].includes(entry.authority) || row.text.includes(CAUTION)) return row
    stats.decorated += 1
    return { ...row, text: row.text + CAUTION, memoryGovernance: { authority: entry.authority, verified: false } }
  }
  function filterResult(result, surface, method) {
    if (!enabled() || result == null) return result
    if (Array.isArray(result)) return filterRows(result, surface, method)
    if (typeof result === 'object' && Array.isArray(result.items)) return { ...result, items: filterRows(result.items, surface, method) }
    return result
  }
  function takeProvenanceSnapshot() { saveProvenance() }

  // ── 级联遗忘索引：长期记忆 m… ↔ 原始经历 e…；c-<sha18> 与 e-<sha18> 同源同哈希 ───────────
  function writeJsonAtomic(file, value) {
    ensureDir()
    const tmp = file + '.' + process.pid + '.' + Math.random().toString(16).slice(2) + '.tmp'
    fs.writeFileSync(tmp, JSON.stringify(value), { encoding: 'utf8', mode: 0o600 })
    fs.renameSync(tmp, file)
  }
  function loadCascade() {
    try {
      const raw = JSON.parse(fs.readFileSync(cascadeFile, 'utf8'))
      if (raw?.version === 1 && raw.memories && typeof raw.memories === 'object' && !Array.isArray(raw.memories)) {
        cascade = { version: 1, memories: {} }
        for (const [id, entry] of Object.entries(raw.memories)) {
          const episodes = arr(entry?.episodes).filter(x => /^e-[a-f0-9]{18}$/.test(String(x)))
          const memories = arr(entry?.memories).filter(x => /^m[a-z0-9_-]{1,80}$/i.test(String(x)) && String(x) !== id)
          if (episodes.length || memories.length) cascade.memories[id] = { episodes: [...new Set(episodes)], memories: [...new Set(memories)] }
        }
      }
    } catch { /* 首次运行没有索引 */ }
  }
  function saveCascade() {
    try { writeJsonAtomic(cascadeFile, { version: 1, updatedAt: now(), memories: cascade.memories }) }
    catch (error) { warn('级联遗忘索引保存失败：' + String(error?.message || error).slice(0, 100)) }
  }
  function loadCleanup() {
    try {
      const raw = JSON.parse(fs.readFileSync(cleanupFile, 'utf8'))
      if (raw?.version === 1 && Array.isArray(raw.pending)) cleanupPending = raw.pending.filter(x => x && typeof x === 'object').slice(-500)
    } catch { /* 首次运行没有待清理向量 */ }
  }
  function saveCleanup() {
    try { writeJsonAtomic(cleanupFile, { version: 1, updatedAt: now(), pending: cleanupPending.slice(-500) }) }
    catch (error) { warn('待清理向量日志保存失败：' + String(error?.message || error).slice(0, 100)) }
  }
  function indexMemoryEdges(id, evidenceKeys = [], { persist = true } = {}) {
    const memoryId = String(id || '')
    if (!memoryId) return
    const episodes = new Set(), memories = new Set()
    for (const key of arr(evidenceKeys)) {
      const ref = evidenceRef(key)
      if (!ref) continue
      if (ref.kind === 'episode') episodes.add(ref.id)
      else if (ref.id !== memoryId) memories.add(ref.id)
    }
    if (!episodes.size && !memories.size) {
      if (cascade.memories[memoryId]) { delete cascade.memories[memoryId]; if (persist) saveCascade() }
      return
    }
    cascade.memories[memoryId] = { episodes: [...episodes], memories: [...memories] }
    if (persist) saveCascade()
  }
  function backfillCascade() {
    if (cascadeBackfilled || !rawLongTerm) return
    try {
      for (const row of arr(rawLongTerm.list('', 100000))) {
        if (row?.id && arr(row.evidenceKeys).length) indexMemoryEdges(row.id, row.evidenceKeys, { persist: false })
      }
      cascadeBackfilled = true
      saveCascade()
    } catch (error) { warn('旧长期记忆证据索引回填失败：' + String(error?.message || error).slice(0, 100)) }
  }
  function collectCascadeClosure(startId) {
    const memories = new Set([startId]), episodes = new Set()
    const queue = [{ kind: 'memory', id: startId }]
    let visited = 0, rowsById = new Map()
    try { rowsById = new Map(arr(rawLongTerm?.list('', 100000)).map(row => [String(row.id), row])) } catch { /* 无底座时只用索引 */ }
    while (queue.length) {
      if (++visited > CASCADE_MAX_NODES) {
        const error = new Error('级联遗忘范围超过安全上限，拒绝执行'); error.code = 'CASCADE_TOO_LARGE'; throw error
      }
      const node = queue.shift()
      if (node.kind === 'memory') {
        const row = rowsById.get(node.id)
        if (row && arr(row.evidenceKeys).length) indexMemoryEdges(row.id, row.evidenceKeys, { persist: false })
        const edges = cascade.memories[node.id] || { episodes: [], memories: [] }
        for (const episodeId of arr(edges.episodes)) {
          if (!episodes.has(episodeId)) { episodes.add(episodeId); queue.push({ kind: 'episode', id: episodeId }) }
        }
        for (const sourceId of arr(edges.memories)) {
          if (!memories.has(sourceId)) { memories.add(sourceId); queue.push({ kind: 'memory', id: sourceId }) }
        }
        // 反向：别的长期记忆把当前条目当证据，则它也依赖这条记忆，应一起遗忘。
        for (const [otherId, other] of Object.entries(cascade.memories)) {
          if (otherId !== node.id && arr(other.memories).includes(node.id) && !memories.has(otherId)) {
            memories.add(otherId); queue.push({ kind: 'memory', id: otherId })
          }
        }
      } else if (node.kind === 'episode') {
        // 反向：多条长期记忆共用同一原始经历时，其中任一遗忘都让其他依赖它的认识一起失效。
        for (const [otherId, other] of Object.entries(cascade.memories)) {
          if (arr(other.episodes).includes(node.id) && !memories.has(otherId)) {
            memories.add(otherId); queue.push({ kind: 'memory', id: otherId })
          }
        }
      }
    }
    return { memories: [...memories], episodes: [...episodes] }
  }
  function enqueueVectorCleanup(entry) {
    cleanupPending.push({ id: 'fc-' + now().toString(36) + '-' + Math.random().toString(36).slice(2, 8), at: now(), reason: 'owner-cascade', ...entry })
    if (cleanupPending.length > 500) cleanupPending = cleanupPending.slice(-500)
    saveCleanup()
  }
  async function flushVectorCleanup(index = vectorIndex) {
    if (cleanupInFlight) return cleanupInFlight
    if (!index || typeof index.remove !== 'function') {
      loadCleanup()
      return { ok: cleanupPending.length === 0, reason: 'embedding-index-unavailable', removed: 0, doneEntries: 0, forgottenEpisodes: 0, failed: cleanupPending.length, remaining: cleanupPending.length }
    }
    cleanupInFlight = (async () => {
      loadCleanup()
      if (!cleanupPending.length) return { ok: true, removed: 0, doneEntries: 0, forgottenEpisodes: 0, failed: 0, remaining: 0 }
      const keep = []
      let removed = 0, doneEntries = 0, forgottenEpisodes = 0, failed = 0, lastError = ''
      for (const entry of cleanupPending) {
        try {
          let ok = true
          const memoryKeys = arr(entry.memoryIds).flatMap(id => ['memory:' + id, 'interest:' + id])
          if (memoryKeys.length) {
            const r = await index.remove(memoryKeys)
            if (r?.ok === false) ok = false
            else removed += Number(r?.removed) || 0
          }
          const episodeIds = arr(entry.episodeIds).filter(id => /^e-[a-f0-9]{18}$/.test(String(id)))
          if (episodeIds.length) {
            let r
            if (typeof index.removeVisualParents === 'function') r = await index.removeVisualParents(episodeIds, { includeEpisode: true })
            else r = await index.remove(episodeIds.map(id => 'episode:' + id))
            if (r?.ok === false) ok = false
            else removed += Number(r?.removed) || 0
          }
          if (ok) { doneEntries += 1; forgottenEpisodes += episodeIds.length }
          else { keep.push(entry); failed += 1 }
        } catch (error) {
          keep.push(entry); failed += 1; lastError = String(error?.message || error).slice(0, 120)
        }
      }
      cleanupPending = keep
      saveCleanup()
      return { ok: failed === 0, removed, doneEntries, forgottenEpisodes, failed, remaining: cleanupPending.length, ...(lastError ? { lastError } : {}) }
    })()
    try { return await cleanupInFlight } finally { cleanupInFlight = null }
  }
  function setEmbeddingIndex(index) {
    vectorIndex = index || null
    if (vectorIndex) {
      loadCleanup()
      if (cleanupPending.length) void flushVectorCleanup(vectorIndex).catch(error => warn('待清理向量补偿失败：' + String(error?.message || error).slice(0, 100)))
    }
  }
  function applyCascadeForget(id) {
    if (!rawLongTerm) return { deleted: false, reason: 'longterm-memory-unavailable' }
    const startId = String(id)
    let rows = []
    try { rows = arr(rawLongTerm.list('', 100000)) } catch { rows = [] }
    const before = rows.find(row => String(row.id) === startId) || null
    const closure = collectCascadeClosure(startId)
    const deleted = rawLongTerm.remove(startId)
    if (!deleted) { audit({ decision: 'forget-miss', surface: 'longterm', method: 'remove', id: startId }); return { deleted: false, reason: 'not-found' } }
    const removedMemories = [startId]
    for (const memoryId of closure.memories) {
      if (memoryId === startId) continue
      let ok = false
      try { ok = rawLongTerm.remove(memoryId) } catch { ok = false }
      if (ok) removedMemories.push(memoryId)
    }
    let episodeResult = { ok: true, forgotten: [], alreadyForgotten: [], notFound: [] }
    if (closure.episodes.length && rawGateway && typeof rawGateway.forgetEpisodes === 'function') {
      try { episodeResult = rawGateway.forgetEpisodes(closure.episodes, { reason: 'owner-cascade' }) }
      catch (error) { warn('级联遗忘原始经历失败：' + String(error?.message || error).slice(0, 100)); episodeResult = { ok: false, forgotten: [], alreadyForgotten: [], notFound: closure.episodes } }
    }
    if (before?.text) provenance.delete(digest(before.text))
    saveProvenance()
    for (const memoryId of closure.memories) delete cascade.memories[memoryId]
    saveCascade()
    if (removedMemories.length || closure.episodes.length) {
      enqueueVectorCleanup({ root: startId, memoryIds: closure.memories, episodeIds: closure.episodes })
      if (vectorIndex) void flushVectorCleanup(vectorIndex).catch(error => warn('级联向量清理失败，已留待补偿：' + String(error?.message || error).slice(0, 100)))
    }
    stats.forgotten = (stats.forgotten || 0) + 1
    stats.cascadeForgotten = (stats.cascadeForgotten || 0) + Math.max(0, removedMemories.length - 1)
    stats.cascadeEpisodes = (stats.cascadeEpisodes || 0) + arr(episodeResult.forgotten).length
    audit({ decision: 'forget-cascade', surface: 'longterm', method: 'remove', id: startId, memoryCount: removedMemories.length, episodeRequested: closure.episodes.length, episodeForgotten: arr(episodeResult.forgotten).length, episodeAlreadyForgotten: arr(episodeResult.alreadyForgotten).length, episodeNotFound: arr(episodeResult.notFound).length, gatewayOk: episodeResult.ok !== false })
    return { deleted: true, removedMemories, ...episodeResult }
  }

  function guardLongTermMemory(base) {
    if (!base || typeof base !== 'object') return base
    rawLongTerm = base
    backfillCascade()
    const guarded = { ...base }
    guarded.activeMemories = function () { return filterRows(base.activeMemories(), 'longterm', 'activeMemories').map(decorate) }
    guarded.readReflectionShareBasis = function (id) {
      const result = base.readReflectionShareBasis?.(id)
      if (result?.status !== 'valid') return { status: result?.status === 'invalid' ? 'invalid' : 'unavailable' }
      return filterRows([result.row], 'longterm', 'readReflectionShareBasis').length
        ? result : { status: 'invalid' }
    }
    guarded.selfRecallMemories = function () { return filterRows(base.selfRecallMemories(), 'longterm', 'selfRecallMemories').map(decorate) }
    guarded.listForVisualization = function (limit) { return filterRows(base.listForVisualization(limit), 'longterm', 'listForVisualization').map(decorate) }
    guarded.addManual = function (text, importance, tags) {
      if (!enabled()) return base.addManual(text, importance, tags)
      const verdict = check(text, arr(tags))
      if (verdict.sensitivity === 'restricted') { reject('longterm', 'addManual', verdict); return { ok: false, reason: 'memory-policy-restricted', message: '敏感内容不会写入普通长期记忆（保守策略，不保存原文）' } }
      const result = base.addManual(text, importance, tags)
      if (result?.ok) noteAllowed('longterm', 'addManual', AUTHORITY.addManual, text, { id: result.id || null })
      return result
    }
    guarded.addReflectedMemories = function (items = [], { onCommitted } = {}) {
      if (!enabled()) return base.addReflectedMemories(items, { onCommitted })
      const allowed = []
      for (const item of arr(items)) {
        const verdict = check(item?.text, arr(item?.tags))
        if (verdict.sensitivity === 'restricted') { reject('longterm', 'addReflectedMemories', verdict, { itemKind: item?.kind || null }); continue }
        allowed.push(item)
      }
      if (!allowed.length) return { added: 0, rows: [], filtered: arr(items).length }
      let fresh = []
      const result = base.addReflectedMemories(allowed, { onCommitted: rows => { fresh = rows } })
      let stored = []
      try { stored = base.list('', 100000) } catch { /* 列表不可用时只少标注，不影响写入 */ }
      if (Array.isArray(result?.rows)) for (const row of result.rows) {
        if (!row || row.id === '') continue
        const saved = fresh.find(m => String(m.id) === String(row.id)) || stored.find(m => String(m.id) === String(row.id))
        if (row.id) indexMemoryEdges(row.id, row.candidateIds || [])
        if (saved?.text) noteAllowed('longterm', 'addReflectedMemories', AUTHORITY.addReflectedMemories, saved.text, { id: row.id })
      }
      if (fresh.length && typeof onCommitted === 'function') {
        try { onCommitted(filterRows(fresh, 'longterm', 'reflection-share').map(decorate)) } catch { /* committed memory remains committed */ }
      }
      return arr(items).length === allowed.length ? result : { ...result, filtered: arr(items).length - allowed.length }
    }
    guarded.rememberCompletedExperience = async function (args = {}) {
      if (!enabled()) return base.rememberCompletedExperience(args)
      const proposal = args?.proposal || {}
      const verdict = check(proposal.text, arr(proposal.tags), args?.sourceText)
      if (verdict.sensitivity === 'restricted') { reject('gateway', 'rememberCompletedExperience', verdict); return { ok: false, reason: 'memory-policy-restricted', message: '该经历含高敏感个人内容，不进入普通可衰减记忆' } }
      const result = await base.rememberCompletedExperience(args)
      if (result?.ok || result?.admitted) noteAllowed('gateway', 'rememberCompletedExperience', AUTHORITY.rememberCompletedExperience, proposal.text, { id: result?.id || null })
      return result
    }
    guarded.rememberOwnerDmFact = function (args = {}) {
      if (!enabled()) return base.rememberOwnerDmFact(args)
      const proposal = args?.proposal || {}
      const verdict = check(args?.sourceText, proposal.quote, proposal.fact_key)
      if (verdict.sensitivity === 'restricted') { reject('longterm', 'rememberOwnerDmFact', verdict); return { ok: false, reason: 'memory-policy-restricted' } }
      const result = base.rememberOwnerDmFact(args)
      if (result?.ok) noteAllowed('longterm', 'rememberOwnerDmFact', AUTHORITY.rememberOwnerDmFact, '主人原话：' + (proposal.quote || ''))
      return result
    }
    guarded.consolidate = function (args = {}) {
      if (!enabled()) return base.consolidate(args)
      const verdict = check(args?.text, arr(args?.sourceSnapshots).map(x => x?.text))
      if (verdict.sensitivity === 'restricted') { reject('longterm', 'consolidate', verdict); return { ok: false, reason: 'memory-policy-restricted' } }
      const result = base.consolidate(args)
      if (result?.ok) {
        if (result.id) indexMemoryEdges(result.id, args.sourceIds || args.evidenceKeys || [])
        noteAllowed('longterm', 'consolidate', AUTHORITY.consolidate, args.text, { id: result.id || null })
      }
      return result
    }
    guarded.remove = function (id) {
      if (!enabled()) return base.remove(id)
      const result = applyCascadeForget(id)
      return result.deleted === true
    }
    return guarded
  }

  function guardCoordinator(base) {
    if (!base || typeof base !== 'object') return base
    const filterEvents = events => {
      const allowed = [], filtered = []
      for (const event of arr(events)) {
        // 公开回执/动作是已核验平台事实；只有个人经历与私密摘要进入高风险内容过滤。
        if (!event || !['experience', 'private-social'].includes(event.kind)) { allowed.push(event); continue }
        const verdict = check(event.text, event.semanticSummary, event.tags)
        if (verdict.sensitivity === 'restricted') { reject('gateway', 'recordEvents:' + event.kind, verdict, { eventKind: event.kind }); filtered.push(event); continue }
        allowed.push(event)
      }
      return { allowed, filtered }
    }
    return {
      ...base,
      async recordEvents(events = [], opts = {}) {
        if (!enabled()) return base.recordEvents(events, opts)
        const { allowed, filtered } = filterEvents(events)
        if (!allowed.length) return { ok: true, admitted: false, filtered: filtered.length, skipped: 'memory-policy-restricted' }
        const result = await base.recordEvents(allowed, opts)
        if (result?.ok || result?.admitted || result?.duplicate) {
          for (const event of allowed) {
            if (event?.kind === 'experience') noteAllowed('gateway', 'recordEvents:experience', AUTHORITY['coordinator:experience'], event.text, { eventKind: 'experience' })
            else if (event?.kind === 'private-social') noteAllowed('gateway', 'recordEvents:private-social', AUTHORITY['coordinator:private-social'], event.text || '', { eventKind: 'private-social' })
          }
        }
        return filtered.length ? { ...result, filtered: filtered.length } : result
      },
      async recordExperience(input, isCurrent) {
        if (!enabled()) return base.recordExperience(input, isCurrent)
        const verdict = check(input?.text, input?.semanticSummary, input?.tags)
        if (verdict.sensitivity === 'restricted') { reject('gateway', 'recordExperience', verdict); return { ok: true, admitted: false, filtered: 1, skipped: 'memory-policy-restricted', experienceReceipt: null } }
        const result = await base.recordExperience(input, isCurrent)
        if (result?.ok || result?.admitted || result?.duplicate) noteAllowed('gateway', 'recordExperience', AUTHORITY['coordinator:experience'], input?.text || input?.semanticSummary || '', { eventKind: input?.memoryKind || null })
        return result
      },
      inspectExperienceReceipt(input) { return base.inspectExperienceReceipt(input) },
    }
  }

  function guardGateway(base) {
    if (!base || typeof base !== 'object') return base
    rawGateway = base
    const guarded = { ...base }
    const reads = ['recall', 'semanticCandidates', 'privateInsights', 'privateInsightCandidates', 'ownerExperienceReviewCandidates', 'sameSourceExperienceCandidates', 'recentVisualExperienceContext', 'reflectionEvidence', 'emotionEvidence', 'publicVideoEvidence', 'publicSocialEvidence', 'recentEmotionEvents', 'ownerWatchEvidence', 'visualDetailCandidates', 'ownerPrivateVisualCandidates']
    for (const name of reads) {
      if (typeof base[name] !== 'function') continue
      guarded[name] = function (...args) { return filterResult(base[name](...args), 'gateway', name) }
    }
    if (typeof base.recordEvents === 'function') {
      guarded.recordEvents = function (events, options) {
        if (!enabled()) return base.recordEvents(events, options)
        const allowed = arr(events).filter(event => {
          if (!event || !['experience', 'private-social'].includes(event.kind)) return true
          const verdict = check(event.text, event.semanticSummary, event.tags)
          if (verdict.sensitivity === 'restricted') { reject('gateway-raw', 'recordEvents:' + event.kind, verdict, { eventKind: event.kind }); return false }
          return true
        })
        if (!allowed.length) return { ok: true, filtered: arr(events).length }
        return base.recordEvents(arr(events).length === allowed.length ? events : allowed, options)
      }
    }
    return guarded
  }

  loadProvenance()
  loadCascade()
  loadCleanup()
  return {
    version: VERSION,
    enabled,
    classify: classifyMemoryText,
    guardLongTermMemory,
    guardCoordinator,
    guardGateway,
    setEmbeddingIndex,
    flushVectorCleanup,
    forgetCascadeInfo: id => collectCascadeClosure(String(id)),
    onWrite: () => { saveProvenance() },
    status: () => ({ version: VERSION, enabled: enabled(), policyDir, auditFile, provenanceFile, cascadeFile, cleanupFile, ...stats, byCategory: { ...stats.byCategory }, byAuthority: { ...stats.byAuthority }, provenanceEntries: provenance.size, cascadeNodes: Object.keys(cascade.memories).length, vectorCleanupPending: cleanupPending.length }),
    __test: { classifyMemoryText, digest, CAUTION, evidenceRef, episodeIdFromKey },
  }
}

export const __test = { classifyMemoryText, digest, CAUTION, AUTHORITY, PATTERNS, evidenceRef, episodeIdFromKey }
