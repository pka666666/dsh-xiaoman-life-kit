/**
 * R17-P06-DSH-TASK isolated prototype — goal-revision-bound evidence ledger.
 *
 * This module is deliberately NOT wired into the production overlay. It demonstrates the
 * minimal Xiaoman-side extension proposed by the R17-P06 research report:
 *
 *   1. The current objective is the DSH native Goal (`goal/change`, id + revision) when the
 *      session has one; otherwise it is the task prompt / a follow-up that declares a new
 *      checkable objective. Only a follow-up that explicitly continues the same objective
 *      keeps the previous revision and its evidence.
 *   2. Evidence is never inferred from tool names, assistant claims or keyword hits. It is a
 *      host filesystem observation (`fs/observed`: target displayPath, kind present/absent,
 *      version) bound to (goal revision window, tool callId, seq).
 *   3. Completion requires every checkable clause of the current objective to be covered by
 *      valid evidence in the CURRENT revision window. Any clause the parser cannot reduce to
 *      a concrete file/operation predicate makes the whole verdict fail-closed (`unverified`).
 *   4. A goal clear tombstone removes the objective and makes the task `unverified`; stale
 *      objectives never linger.
 *
 * The parser below is a small structural grammar (path token + operation verb + literal), not
 * a task-completion keyword classifier: keywords never declare success; if the grammar cannot
 * prove coverage the result is `unverified`.
 */

import { createHash } from 'node:crypto'

const PATH_RE = /[A-Za-z0-9_\-./\\]+\.(?:txt|md|json|js|mjs|cjs|ts|py|csv|ya?ml|html?|log|toml|ini|xml|tsv|png|jpe?g|gif|pdf|zip|sh|ps1|docx|xlsx|pptx)/gi
const CHINESE_WRITE_RE = /(?:改成|改为|换成|替换为|替换成|写入|写到|写进|改写为|改写为|设为|设置为)\s*[“"「']?([^\s，,。;；、”"」']+)/g
const ENGLISH_WRITE_RE = /(?:to\s+say|to|as|with\s+content|content)\s+["']?([A-Za-z0-9_.\-]+)/gi
const QUOTED_RE = /[“"「']([^”"」']+)[”"」']/g
const NEGATION_RE = /(?:不要|别|勿|禁止|不许|不能|不得|无需|不用|\bdo\s+not\b|\bdon't\b|\bnever\b)/i
const DELETE_RE = /(?:删除|删掉|删去|移除|去掉|清除|\bremove\b|\bdelete\b)/i
const WRITE_RE = /(?:创建|新建|建立|写入|写到|写进|改写|重写|修改|更改|改成|改为|换成|替换|设为|设置|保存|\bupdate\b|\bmodify\b|\bchange\b|\brewrite\b|\bwrite\b|\breplace\b|\bcreate\b|\bedit\b|\bset\b)/i
const READ_RE = /(?:查看|读取|读一下|读|看看|告诉|是否包含|是否为|\bread\b|\bopen\b|\bshow\b|\bcat\b|\bcheck\b|\btell\b)/i
const CONTINUATION_RE = /(?:^\s*(?:继续|接着|还有|然后)|继续|接着|\bcontinue\b|\bcarry\s+on\b|\bgo\s+on\b)/i
const READ_TOOLS = new Set(['read_file', 'read', 'view_file'])
const WRITE_TOOLS = new Set(['apply_patch', 'write_file', 'edit_file', 'delete_file'])

export function normalizePath(value) {
  return String(value ?? '').trim().replace(/\\/g, '/').replace(/^\.\//, '').replace(/\/+/g, '/')
}

function sha256Hex(text) {
  return createHash('sha256').update(text, 'utf8').digest('hex')
}

/** All digest spellings accepted for one expected literal (optional trailing newline). */
export function contentDigests(content) {
  const c = String(content)
  return new Set([sha256Hex(c), sha256Hex(c + '\n'), sha256Hex(c + '\r\n')])
}

function normalizeVersion(version) {
  return String(version ?? '').trim().replace(/^sha256:/i, '').toLowerCase()
}

function digestMatches(version, expectedContent) {
  const v = normalizeVersion(version)
  if (!/^[0-9a-f]{64}$/.test(v)) return false
  return contentDigests(expectedContent).has(v)
}

function extractLiteral(text) {
  let found
  for (const m of text.matchAll(QUOTED_RE)) found = m[1]
  for (const m of text.matchAll(CHINESE_WRITE_RE)) found = m[1]
  for (const m of text.matchAll(ENGLISH_WRITE_RE)) found = m[1]
  if (!found) return undefined
  const token = String(found).trim().replace(/[.,;:!?)）】]+$/, '')
  if (!token) return undefined
  if (/^(?:保存|回执|then|and|it|save|done)$/i.test(token)) return undefined
  return token
}

function detectOperation(text) {
  if (DELETE_RE.test(text)) return 'delete'
  if (WRITE_RE.test(text)) return 'write'
  if (READ_RE.test(text)) return 'read'
  return undefined
}

/**
 * Decompose an objective into clauses and checkable predicates.
 * @returns {{ clauses: Array<{kind: string, path: string, content?: string, negated?: boolean}>, checkable: boolean, unknown: string[] }}
 */
export function parseObjectiveRequirements(objective) {
  const text = String(objective ?? '')
  const clauses = []
  const unknown = []
  let lastPath
  let lastOp
  let lastContent

  const segments = text.split(/[，,。；;\n]+/).map(s => s.trim()).filter(Boolean)
  for (const segment of segments) {
    const parts = segment.split(/(?:和|以及|、|\band\b|\s*&\s*)/i).map(s => s.trim()).filter(Boolean)
    for (const part of parts) {
      const paths = [...part.matchAll(PATH_RE)].map(m => normalizePath(m[0]))
      const negated = NEGATION_RE.test(part) && detectOperation(part) !== undefined
      if (paths.length === 0) {
        // "只读取它并告诉我..." — a read follow-up that refers to the last mentioned path.
        const op = detectOperation(part)
        if (op === 'read' && lastPath && READ_RE.test(part) && !negated) {
          clauses.push({ kind: 'read', path: lastPath })
        } else if (op === 'write' && lastPath && !negated) {
          // "然后把 hello 换成 hello2" — inherits the previous path.
          const content = extractLiteral(part)
          clauses.push({ kind: 'write', path: lastPath, content })
        }
        continue
      }
      for (const p of paths) {
        const op = detectOperation(part) ?? lastOp
        const content = op === 'write' || op === 'delete' ? extractLiteral(part) ?? lastContent : undefined
        lastPath = p
        if (negated) {
          clauses.push({ kind: op ?? 'unknown', path: p, negated: true })
          continue
        }
        if (!op || op === 'read' && !part.match(PATH_RE)) {
          unknown.push(p)
          clauses.push({ kind: 'unknown', path: p })
          continue
        }
        lastOp = op
        if (op === 'write') {
          lastContent = content
          clauses.push({ kind: 'write', path: p, ...(content !== undefined ? { content } : {}) })
        } else if (op === 'delete') {
          lastContent = undefined
          clauses.push({ kind: 'delete', path: p })
        } else {
          lastContent = undefined
          clauses.push({ kind: 'read', path: p })
        }
      }
    }
  }
  const required = clauses.filter(c => !c.negated)
  const checkable = unknown.length === 0 && required.every(c => c.kind === 'write' || c.kind === 'delete' || c.kind === 'read')
  return { clauses, required, checkable, unknown }
}

function messageText(message) {
  if (!message) return ''
  const content = message.content
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  return content.filter(b => b && b.type === 'text' && typeof b.text === 'string').map(b => b.text).join('')
}

function parseArguments(raw) {
  if (raw === undefined || raw === null) return {}
  if (typeof raw === 'object') return raw
  if (typeof raw === 'string') {
    try { const o = JSON.parse(raw); return o && typeof o === 'object' ? o : {} } catch { return {} }
  }
  return {}
}

export class TaskGoalLedger {
  constructor(taskId) {
    this.taskId = String(taskId ?? 'task')
    this.lastSeq = -1
    this.current = null // { source, goalId, revision, objective, phase, sinceSeq, phaseUpdatedSeq }
    this.cleared = false
    this.clearedSeq = -1
    this.calls = [] // { callId, name, arguments, seq, revisionKey }
    this.results = [] // { callId, isError, seq, revisionKey }
    this.observations = [] // { path, kind, version, callId, actorName, recordedSeq, revisionKey }
    this.answerTexts = [] // { text, seq, revisionKey }
    this.toolCallsInWindow = 0
  }

  _revKey() {
    if (!this.current) return null
    return `${this.current.sinceSeq}:${this.current.revision}`
  }

  bindInitialInstruction(text) {
    const objective = String(text ?? '').trim()
    this.current = {
      source: 'task-prompt', goalId: `task:${this.taskId}`, revision: 1,
      objective, phase: 'active', sinceSeq: -1, phaseUpdatedSeq: -1,
    }
    return this.snapshot()
  }

  /** Follow-up: a continuation keeps goal + revision; otherwise it is a new local revision. */
  applyFollowup(text) {
    const instruction = String(text ?? '').trim()
    if (this.current?.source === 'goal-change') return { continuation: true, revisionChanged: false }
    if (CONTINUATION_RE.test(instruction)) return { continuation: true, revisionChanged: false }
    const prevRevision = this.current?.revision ?? 0
    this.current = {
      source: 'task-prompt', goalId: this.current?.goalId ?? `task:${this.taskId}`,
      revision: prevRevision + 1, objective: instruction, phase: 'active',
      sinceSeq: this.lastSeq, phaseUpdatedSeq: this.lastSeq,
    }
    this.cleared = false
    return { continuation: false, revisionChanged: true }
  }

  ingest(event) {
    if (!event || typeof event.type !== 'string') return
    const seq = Number.isSafeInteger(event.seq) ? event.seq : this.lastSeq + 1
    this.lastSeq = Math.max(this.lastSeq, seq)
    const data = event.data ?? {}
    switch (event.type) {
      case 'goal/change':
        this._ingestGoalChange(data, seq)
        break
      case 'tool/call': {
        const args = parseArguments(data.arguments)
        this.calls.push({ callId: String(data.callId ?? ''), name: String(data.name ?? ''), arguments: args, seq, revisionKey: this._revKey() })
        this.toolCallsInWindow++
        break
      }
      case 'tool/result': {
        const message = data.message ?? {}
        const callId = String(message.toolCallId ?? message.source?.callId ?? data.callId ?? '')
        const isError = message.isError === true || data.isError === true
        this.results.push({ callId, isError, seq, revisionKey: this._revKey() })
        break
      }
      case 'assistant/message': {
        const text = messageText(data.message).trim()
        if (text) this.answerTexts.push({ text, seq, revisionKey: this._revKey() })
        break
      }
      default:
        break
    }
  }

  _ingestGoalChange(data, seq) {
    const operation = String(data.operation ?? '')
    if (operation === 'clear') {
      const clearedRef = data.cleared ?? null
      this.current = null
      this.cleared = true
      this.clearedSeq = seq
      this.clearedRef = clearedRef
      return
    }
    const goal = data.goal && typeof data.goal === 'object' ? data.goal : data
    const objective = String(goal.objective ?? this.current?.objective ?? '').trim()
    const phase = String(goal.phase ?? this.current?.phase ?? 'active')
    const goalId = String(goal.id ?? this.current?.goalId ?? `goal:${this.taskId}`)
    const revision = Number.isSafeInteger(goal.revision)
      ? goal.revision
      : (this.current?.revision ?? 0) + 1
    this.current = {
      source: 'goal-change', goalId, revision, objective, phase,
      sinceSeq: seq, phaseUpdatedSeq: seq,
    }
    this.cleared = false
  }

  /**
   * Mirrors the real host `fs/observed` event: (target {displayPath}, observation {kind, version}, actor {name, callId}).
   * The ledger accepts the fact for audit; validity is decided at evaluation time.
   */
  recordObservation(target, observation, actor) {
    const path = normalizePath(target?.displayPath ?? target?.path ?? observation?.path ?? observation?.displayPath ?? '')
    this.observations.push({
      path,
      kind: String(observation?.kind ?? ''),
      version: observation?.version ?? null,
      callId: String(actor?.callId ?? ''),
      actorName: String(actor?.name ?? ''),
      recordedSeq: this.lastSeq,
      revisionKey: this._revKey(),
    })
    return true
  }

  snapshot() {
    if (!this.current) return { cleared: this.cleared, clearedRef: this.clearedRef ?? null, goal: null }
    return {
      cleared: false,
      goal: {
        source: this.current.source, goalId: this.current.goalId, revision: this.current.revision,
        objective: this.current.objective, phase: this.current.phase, sinceSeq: this.current.sinceSeq,
      },
    }
  }

  evaluate() {
    const cur = this.current
    const result = { taskId: this.taskId, verdict: 'unverified', reason: '', goal: null, requirements: null, coverage: [] }
    if (!cur) {
      result.reason = this.cleared ? 'goal-cleared' : 'no-goal'
      return result
    }
    const window = this.calls.filter(c => c.revisionKey === this._revKey())
    const answers = this.answerTexts.filter(a => a.revisionKey === this._revKey())
    result.goal = { source: cur.source, goalId: cur.goalId, revision: cur.revision, objective: cur.objective, phase: cur.phase }
    const parsed = parseObjectiveRequirements(cur.objective)
    result.requirements = parsed
    if (parsed.required.length === 0) {
      if (!parsed.checkable) { result.reason = 'objective-not-checkable'; return result }
      if (window.length === 0 && answers.length > 0) { result.verdict = 'chat-complete'; result.reason = 'conversational'; return result }
      result.reason = 'no-checkable-requirement'
      return result
    }
    if (!parsed.checkable) { result.reason = 'objective-has-uncheckable-clause'; return result }

    const evaluateClause = (clause) => {
      const evidence = []
      const seqFloor = cur.sinceSeq
      const matchingCalls = window.filter(c => c.seq > seqFloor)
      if (clause.kind === 'write' || clause.kind === 'delete') {
        for (const obs of this.observations) {
          if (obs.revisionKey !== this._revKey()) continue
          if (obs.path !== clause.path) continue
          if (obs.kind !== (clause.kind === 'delete' ? 'absent' : 'present')) continue
          if (!WRITE_TOOLS.has(obs.actorName)) continue
          const call = matchingCalls.find(c => c.callId === obs.callId)
          if (!call) continue
          const answer = this.results.find(r => r.callId === obs.callId && r.revisionKey === this._revKey())
          if (!answer || answer.seq <= call.seq || answer.isError) continue
          if (clause.content !== undefined) {
            if (!digestMatches(obs.version, clause.content)) continue
          } else if (obs.recordedSeq < call.seq) {
            // No content digest to self-authenticate: the observation must have been recorded
            // at/after the tool call became visible (the real host emits fs/observed inside
            // execution, after tool/call and before tool/result, so recordedSeq === call.seq).
            continue
          }
          evidence.push({ path: obs.path, kind: obs.kind, version: obs.version, callId: obs.callId, recordedSeq: obs.recordedSeq, callSeq: call.seq })
        }
      } else if (clause.kind === 'read') {
        for (const call of matchingCalls) {
          if (!READ_TOOLS.has(call.name)) continue
          const answer = this.results.find(r => r.callId === call.callId && r.revisionKey === this._revKey())
          if (!answer || answer.seq <= call.seq || answer.isError) continue
          const argsPath = call.arguments && typeof call.arguments === 'object' ? call.arguments.path : undefined
          if (argsPath !== undefined && normalizePath(argsPath) !== clause.path) continue
          if (answers.length === 0) continue
          evidence.push({ callId: call.callId, name: call.name, callSeq: call.seq, target: clause.path, answerSeq: answers.at(-1).seq })
        }
      }
      return { ...clause, satisfied: evidence.length > 0, evidence }
    }

    result.coverage = parsed.required.map(evaluateClause)
    const missing = result.coverage.filter(c => !c.satisfied)
    if (missing.length === 0) {
      result.verdict = 'task-complete'
      result.reason = 'all-clauses-covered'
    } else {
      result.verdict = 'unverified'
      result.reason = `missing:${missing.map(m => `${m.kind}:${m.path}`).join(',')}`
    }
    return result
  }
}
