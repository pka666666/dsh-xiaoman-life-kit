/**
 * R18-D06-DSH-TASK-A default-off shadow goal verifier.
 *
 * This module is a read-only, in-memory projection used only when the
 * async-task shadow option is explicitly enabled. It never writes task state,
 * never mutates DSH sessions/jobs/goals, and never changes the existing
 * completion decision or user notifications.
 *
 * Authority and evidence model:
 *   - The latest explicit user instruction (initial prompt / accepted owner
 *     follow-up) is the single authoritative goal. DSH `goal/change` events
 *     and goal tool arguments are projected as a plan only: model goal create/
 *     update/clear can never shrink the user objective or widen permissions.
 *   - A file mutation is trusted only when a real host observation
 *     (`fs/observed`: target path, kind, version) matches a tool call by
 *     session id, handle session identity, actor name, attempt, callId,
 *     contiguous event seq, and ordering (call <= observed <= result).
 *   - Completion requires every parsed clause to be covered by current
 *     revision evidence. Any unparsed clause, missing content/final-state
 *     check, unauthorized/unknown side effect, or unsettled job fails closed.
 */

import { createHash } from 'node:crypto'
import { readFile, stat, readdir, realpath } from 'node:fs/promises'
import { isAbsolute, resolve, sep, posix, dirname, basename, join } from 'node:path'
import { realpathSync, statSync } from 'node:fs'

const EXTENSIONS = 'txt|md|json|js|mjs|cjs|ts|py|csv|ya?ml|html?|log|toml|ini|xml|tsv|png|jpe?g|gif|pdf|zip|sh|ps1|docx|xlsx|pptx'
const PATH_PATTERN = '(?:[A-Za-z]:[\\\\/]|[\\\\/]{2}|[.]{1,2}[\\\\/])?[A-Za-z0-9_\\u4e00-\\u9fff][A-Za-z0-9_\\u4e00-\\u9fff\\-./\\\\]*\\.(?:' + EXTENSIONS + ')'
function pathRegex() { return new RegExp(PATH_PATTERN, 'gi') }
function pathExactRegex() { return new RegExp('^' + PATH_PATTERN + '$', 'i') }

const QUOTED_RE = /'[^'\n]{0,300}'|"[^"\n]{0,300}"|“[^”\n]{0,300}”|「[^」\n]{0,300}」|‘[^’\n]{0,300}’/g
const CN_WRITE_RE = /(?:改成|改为|换成|替换为|替换成|写成|改写为|修改为|更新为|设为|设置为|保存为|内容为|写入|写到|写进)\s*(\{[^{}\n]{0,300}\}|"[^"\n]{0,300}"|“[^”\n]{0,300}”|[^，,。;；、”"」'\n]+)/g
const EN_WRITE_RE = /(?:\bto\s+say|\bto|\bas|\bwith\s+content|\bcontent)\s+["']?([A-Za-z0-9_.\-]+)/gi
const NEGATION_RE = /(?:不要|别|勿|禁止|不许|不能|不得|无需|不用|\bdo\s+not\b|\bdon't\b|\bnever\b)/i
const DELETE_RE = /(?:删除|删掉|删去|移除|去掉|清除|\bremove\b|\bdelete\b)/i
const WRITE_RE = /(?:创建|新建|建立|写入|写到|写进|改写|重写|修改|更改|改成|改为|换成|替换|设为|设置|保存|更新|追加|生成|写|\bedit\b|\bupdate\b|\bmodify\b|\bchange\b|\brewrite\b|\bwrite\b|\breplace\b|\bcreate\b|\bset\b|\bsave\b|\bappend\b|\bgenerate\b)/i
const READ_RE = /(?:查看|读取|读一下|读|看看|看|告诉|是否包含|是否为|核对|检查|确认|汇报|返回|说明|\bread\b|\bopen\b|\bshow\b|\bcat\b|\bcheck\b|\btell\b|\bverify\b|\binspect\b|\breport\b)/i
const ANSWER_RE = /(?:告诉|回答|汇报|返回|说明|是否|内容|结果|核对|检查|确认|\btell\b|\breport\b|\banswer\b|\bwhether\b|\bcontent\b|\bcheck\b|\bverify\b)/i
const PLACEHOLDER_RE = /^(?:固定内容|指定内容|固定文字|指定文字|某个?内容|相应内容|新内容|一些内容)/
const STOPWORDS_RE = /^(?:保存|回执|文件|到文件|then|and|it|save|done|ok)$/i
const PURE_FILLER_RE = /^(?:请|please|麻烦|你|帮我|帮忙|一下|在?工作目录(?:中|里)?|在当前目录(?:中|里)?|在隔离目录(?:中|里)?|先|然后|接着|再|并且|并|同时|以及|和|and|then|just|它|该文件|此文件|这个文件|吧|谢谢|好的|可以|行)$/i
const PURE_SAVE_RE = /^(?:保存|存盘|落盘|写入|写入文件|保存文件|保存到文件|保存下来|写入磁盘)(?:一下)?$/
const LEAD_CONNECTOR_RE = /^\s*(?:并且|并|然后|接着|随后|同时|另外|还有|以及|而且|再|and|then|also|please|请帮我|帮我|帮忙|请|麻烦)\s*/i

const NATIVE_FILE_READ = 'read'
const NATIVE_SINGLE_FILE_MUTATIONS = new Set(['write', 'edit'])
const READ_TOOLS = new Set(['read', 'read_file', 'read_image', 'view_file', 'view', 'cat', 'head', 'tail', 'stat', 'glob', 'grep', 'ls', 'list_dir', 'list', 'search', 'find', 'web_search', 'webfetch', 'fetch', 'get_goal', 'todo_read', 'job_list', 'job_output', 'ask_user_question'])
const WRITE_TOOLS = new Set(['apply_patch', 'write', 'write_file', 'edit', 'edit_file', 'delete', 'delete_file', 'remove', 'remove_file', 'str_replace_editor', 'move_file', 'rename_file'])
const DELETE_CAPABLE_TOOLS = new Set(['apply_patch', 'delete', 'delete_file', 'remove', 'remove_file', 'str_replace_editor'])
const CONTROL_TOOLS = new Set(['create_goal', 'update_goal', 'todo_write', 'job_kill', 'skill', 'compact', 'session_status'])

const STAT_VERSION_RE = /^[0-9]+:[0-9]+:[0-9]+:[0-9]+:[0-9]+$/
const SHA256_RE = /^[0-9a-f]{64}$/

export function normalizePath(value) {
  return String(value ?? '').trim().replace(/\\/g, '/').replace(/^\.\//, '').replace(/\/+/g, '/')
}

function sha256Hex(value) {
  return createHash('sha256').update(value).digest('hex')
}

export function contentDigests(content) {
  const c = String(content)
  return new Set([sha256Hex(Buffer.from(c, 'utf8')), sha256Hex(Buffer.from(c + '\n', 'utf8')), sha256Hex(Buffer.from(c + '\r\n', 'utf8'))])
}

function normalizeVersion(version) {
  const v = String(version ?? '').trim().replace(/^sha256:/i, '').toLowerCase()
  return v
}

function isStatVersion(version) {
  return STAT_VERSION_RE.test(String(version ?? ''))
}

function digestMatches(version, expectedContent) {
  const v = normalizeVersion(version)
  if (!SHA256_RE.test(v)) return false
  return contentDigests(expectedContent).has(v)
}

function hashMatchesContent(digest, expectedContent) {
  const d = String(digest ?? '').trim().toLowerCase()
  if (!SHA256_RE.test(d)) return false
  return contentDigests(expectedContent).has(d)
}

export function classifyToolName(name) {
  const raw = String(name ?? '').trim().toLowerCase()
  if (raw === '') return 'unknown'
  const leaf = raw.replace(/^.*__/, '')
  if (READ_TOOLS.has(leaf) || READ_TOOLS.has(raw)) return 'read'
  if (WRITE_TOOLS.has(leaf) || WRITE_TOOLS.has(raw)) return 'write'
  if (CONTROL_TOOLS.has(leaf) || CONTROL_TOOLS.has(raw)) return 'control'
  if (/^(?:pwsh|bash|shell|exec|run_code|terminal)/.test(leaf)) return 'unknown'
  return 'unknown'
}

function restoreQuotes(text, quotes) {
  return String(text).replace(/\u0001Q(\d+)\u0002/g, (_m, i) => quotes[Number(i)] ?? '')
}

function protectQuotes(text) {
  const quotes = []
  const protectedText = String(text ?? '').replace(new RegExp(QUOTED_RE.source + '|\\{[^{}\\n]{0,300}\\}', 'g'), m => {
    const i = quotes.length
    quotes.push(m)
    return '\u0001Q' + i + '\u0002'
  })
  return { protectedText, quotes }
}

function extractPaths(text) {
  const found = []
  const seen = new Set()
  pathRegex().lastIndex = 0
  let match
  const re = pathRegex()
  while ((match = re.exec(text)) !== null) {
    const p = normalizePath(match[0])
    if (p !== '' && !seen.has(p)) { seen.add(p); found.push(p) }
  }
  return found
}

function cleanLiteralToken(raw) {
  let token = String(raw ?? '').trim().replace(/^[“"「'‘]+|[”"」'’]+$/g, '').trim()
  token = token.replace(/[.,;:!?。）)】\]]+$/g, '').trim()
  return token
}

function extractLiteral(text) {
  const candidates = []
  const consider = (start, end, raw) => {
    const token = cleanLiteralToken(raw)
    if (!token) return
    if (new RegExp('^' + PATH_PATTERN + '$', 'i').test(token)) return
    if (PLACEHOLDER_RE.test(token)) return
    if (STOPWORDS_RE.test(token)) return
    if (NEGATION_RE.test(token)) return
    candidates.push({ index: start, end, token })
  }
  for (const m of text.matchAll(QUOTED_RE)) consider(m.index, m.index + m[0].length, m[0].slice(1, -1))
  for (const m of text.matchAll(CN_WRITE_RE)) {
    const token = m[1]
    const end = m.index + m[0].length
    consider(end - token.length, end, token)
  }
  for (const m of text.matchAll(EN_WRITE_RE)) {
    const token = m[1]
    const end = m.index + m[0].length
    consider(end - token.length, end, token)
  }
  if (candidates.length === 0) return undefined
  const outer = candidates.filter(c => !candidates.some(other => other !== c && other.index <= c.index && other.end >= c.end && (other.end - other.index) > (c.end - c.index)))
  outer.sort((a, b) => a.index - b.index)
  return outer[outer.length - 1].token
}

// This adapter recognizes a bounded assignment grammar. Its right operand is
// data, never another operation, resource or constraint. Unknown selectors
// are not downgraded to mere mutation evidence.
const ASSIGNMENT = /(?:改成|改为|换成|替换为|替换成|写成|改写为|修改为|更新为|设为|设置为|保存为|内容为|写入|写到|写进)/
function assignment(piece) {
  const match = ASSIGNMENT.exec(piece)
  if (!match) return null
  const scope = piece.slice(0, match.index).trim()
  const raw = piece.slice(match.index + match[0].length).trim()
  const paths = extractPaths(scope)
  if (paths.length !== 1 || NEGATION_RE.test(scope)) return null
  const resource = paths[0]
  const offset = scope.replace(/\\/g, '/').indexOf(resource)
  if (offset < 0) return null
  const selector = scope.slice(offset + resource.length).trim()
  const line = /^(?:的|里)?第\s*([一二三四五六七八九十]+|[1-9]\d*)\s*行$/.exec(selector)
  const replacement = /^(?:里|中)的\s*(.+)$/.exec(selector)
  const number = line && (/^\d+$/.test(line[1]) ? Number(line[1]) : '一二三四五六七八九十'.indexOf(line[1]) + 1)
  const predicate = line && number > 0 ? { type: 'line', number }
    : replacement ? { type: 'replace', before: cleanLiteralToken(replacement[1]) } : undefined
  if (selector && selector !== '内容' && selector !== '的内容' && !predicate) return { unknown: true }
  if (!raw) return { unknown: true }
  const pairs = { "'": "'", '"': '"', '“': '”', '‘': '’', '「': '」' }
  const close = pairs[raw[0]]
  if (close && (raw.at(-1) !== close || raw.indexOf(close, 1) !== raw.length - 1)) return { unknown: true }
  const value = close ? raw.slice(1, -1) : raw
  return { path: resource, content: value, predicate }
}
function detectOperation(piece) {
  const masked = String(piece).replace(/无法读取|不能读取|不可读取|读取失败|unreadable/gi, '')
  const del = DELETE_RE.test(masked)
  const lineEdit = /第[一二三四五六七八九十\d]+行|一行|某行|中的|里的/.test(piece)
  if (del && !lineEdit) return 'delete'
  if (WRITE_RE.test(masked)) return 'write'
  if (del && lineEdit) return 'write'
  if (READ_RE.test(masked)) return 'read'
  return undefined
}

function splitPieces(protectedText) {
  const extLookahead = '(?=\\s*(?:' + PATH_PATTERN + '|[A-Za-z0-9_\\u4e00-\\u9fff\\-./\\\\]*\\.(?:' + EXTENSIONS + ')))'
  const re = new RegExp(
    '[，,。；;\\n]+' +
    '|(?<!合)并且|(?<!合)并(?!非|不|未)' +
    '|然后|接着|随后|同时' +
    '|以及|、' +
    '|\\s+and\\s+' + extLookahead +
    '|\\s+then\\s+' +
    '|和' + extLookahead,
    'gi'
  )
  return protectedText.split(re).map(s => s.trim()).filter(Boolean)
}

/**
 * Structural goal parser. Every non-empty clause fragment is either reduced to
 * a concrete file predicate/constraint or recorded in `unknown`; nothing is
 * silently dropped.
 */
export function parseObjectiveRequirements(objective) {
  const text = String(objective ?? '')
  const { protectedText, quotes } = protectQuotes(text)
  const rawPieces = splitPieces(protectedText)
  const clauses = []
  let lastPath
  let lastOp

  const pushWrite = (path, content, predicate) => {
    if (content !== undefined) {
      const existing = [...clauses].reverse().find(c => c.kind === 'write' && c.path === path && c.content === undefined)
      if (existing) { existing.content = content; if (predicate) existing.predicate = predicate; return }
    }
    const duplicate = clauses.some(c => c.kind === 'write' && c.path === path && c.content === content)
    if (!duplicate) clauses.push({ kind: 'write', path, ...(content !== undefined ? { content } : {}), ...(predicate ? { predicate } : {}) })
  }

  const pushRead = (path, requiresAnswer) => {
    const existing = [...clauses].reverse().find(c => c.kind === 'read' && c.path === path)
    if (existing) { if (requiresAnswer) existing.requiresAnswer = true; return }
    clauses.push({ kind: 'read', path, requiresAnswer: requiresAnswer === true })
  }

  const pushDelete = path => {
    if (!clauses.some(c => c.kind === 'delete' && c.path === path)) clauses.push({ kind: 'delete', path })
  }

  const unknown = []
  const constraints = []

  for (const rawPiece of rawPieces) {
    let piece = restoreQuotes(rawPiece, quotes).trim()
    if (!piece) continue
    let guard = 0
    while (LEAD_CONNECTOR_RE.test(piece) && guard++ < 8) piece = piece.replace(LEAD_CONNECTOR_RE, '').trim()
    if (!piece) continue

    const explicit = assignment(piece)
    if (explicit) {
      if (explicit.unknown) { unknown.push(piece); continue }
      pushWrite(explicit.path, explicit.content, explicit.predicate)
      lastPath = explicit.path
      lastOp = 'write'
      continue
    }
    const paths = extractPaths(piece)
    // Directory + basename form a single resource.
    const directoryCreate = /^在\s*(\S+?)\s*目录下\s*创建\s*/.exec(piece)
    if (directoryCreate && paths.length === 1 && !paths[0].includes('/')) paths[0] = normalizePath(directoryCreate[1] + '/' + paths[0])
    const negated = NEGATION_RE.test(piece)
    let op = detectOperation(piece)
    const directory = /^列出\s+([^\s]+)\s+目录下的文件$/.exec(piece)
    if (!negated && directory) {
      const path = normalizePath(directory[1])
      clauses.push({ kind: 'list', path, requiresAnswer: false })
      lastPath = path
      lastOp = 'list'
      continue
    }
    if (!negated && paths.length === 2 && /^把\s+\S+\s+(?:重命名为|改名为|移动到|移到)\s+\S+$/.test(piece)) {
      clauses.push({ kind: 'rename', path: paths[0], destination: paths[1] })
      lastPath = paths[1]
      lastOp = undefined
      continue
    }

    if (negated) {
      const forbidOp = op === 'delete' ? 'delete' : op === 'read' ? 'read' : 'mutate'
      if (paths.length > 0) {
        for (const p of paths) constraints.push({ kind: 'forbid', op: forbidOp, path: p, raw: piece })
        lastPath = paths[paths.length - 1]
      } else if (op) {
        constraints.push({ kind: 'forbidAllOther', op: forbidOp, raw: piece })
      } else if (!PURE_FILLER_RE.test(piece.replace(/\s+/g, ''))) {
        unknown.push(piece)
      }
      continue
    }

    if (paths.length > 0) {
      if (!op && lastOp) {
        const residue = piece.replace(pathRegex(), '').replace(/(?:都|也|和|以及|、|这些|文件|两个|三个|\s)/g, '').trim()
        if (residue === '') op = lastOp
      }
      if (!op) {
        unknown.push(piece)
        lastPath = paths[paths.length - 1]
        continue
      }
      const content = op === 'write' ? extractLiteral(piece) : undefined
      if (op === 'write' && ASSIGNMENT.test(piece) && content === undefined && !/^(?:写到|写进|写入)\s*\S+$/.test(piece)) { unknown.push(piece); continue }
      for (const p of paths) {
        if (op === 'write') {
          // Distinguish exact file body from an explicitly selected line or literal replacement.
          // The old parser is not a general natural-language authority: unrecognised selectors stay unknown.
          const suffix = piece.slice(piece.indexOf(p) + p.length).trim()
          const line = /^(?:的|里)?第(一|[1-9]\d*)行(?:改成|改为)\s*/.exec(suffix)
          const replacement = /^(?:里|中)的\s*(.+?)\s*(?:换成|替换为|替换成)\s*/.exec(suffix)
          const predicate = line ? { type: 'line', number: line[1] === '一' ? 1 : Number(line[1]) }
            : replacement ? { type: 'replace', before: cleanLiteralToken(replacement[1]) } : undefined
          pushWrite(p, content, predicate)
        }
        else if (op === 'delete') pushDelete(p)
        else pushRead(p, ANSWER_RE.test(piece))
        lastPath = p
      }
      lastOp = op
      continue
    }

    const stripped = piece.replace(/\s+/g, '')
    if (PURE_FILLER_RE.test(stripped)) continue

    if (op === 'read' && lastPath) {
      if (lastOp === 'write' && /^告诉我(?:是否|有无)?(?:成功|完成|结果)$/.test(piece)) {
        clauses.findLast(c => c.kind === 'write' && c.path === lastPath).requiresAnswer = true
        continue
      }
      if (lastOp === 'list') {
        clauses.findLast(c => c.kind === 'list' && c.path === lastPath).requiresAnswer = true
        continue
      }
      pushRead(lastPath, ANSWER_RE.test(piece) || /告诉|是否|内容|核对|检查|确认/.test(piece))
      lastOp = 'read'
      continue
    }
    if ((op === 'write' || (!op && extractLiteral(piece) !== undefined)) && lastPath && lastOp === 'write') {
      const literal = extractLiteral(piece)
      if (literal !== undefined) {
        pushWrite(lastPath, literal)
        lastOp = 'write'
        continue
      }
      if (PURE_SAVE_RE.test(stripped) || /^(?:写入|写|填)?(?:固定内容|指定内容|某内容)/.test(stripped)) {
        const lastWrite = [...clauses].reverse().find(c => c.kind === 'write' && c.path === lastPath)
        if (lastWrite) lastWrite.requiresFinal = true
        else pushWrite(lastPath, undefined)
        lastOp = 'write'
        continue
      }
      unknown.push(piece)
      continue
    }
    if (op === 'delete' && lastPath) {
      pushDelete(lastPath)
      lastOp = 'delete'
      continue
    }
    if (op) {
      unknown.push(piece)
      continue
    }
    unknown.push(piece)
  }

  const required = clauses.slice()
  const parsed = clauses.filter(c => c.kind === 'write' || c.kind === 'delete' || c.kind === 'read' || c.kind === 'rename' || c.kind === 'list')
  const checkable = unknown.length === 0 && parsed.length === clauses.length
  return { text, clauses, required, constraints, unknown, checkable }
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
    try { const parsed = JSON.parse(raw); return parsed && typeof parsed === 'object' ? parsed : {} } catch { return {} }
  }
  return {}
}

function clone(value) {
  return JSON.parse(JSON.stringify(value))
}

export class TaskGoalShadow {
  constructor({ taskId = 'task', ownerId = '', restored = false, now = () => Date.now() } = {}) {
    this.schema = 'r20-h06-dsh-task-shadow/v2'
    this.taskId = String(taskId)
    this.ownerId = String(ownerId ?? '')
    this.restored = restored === true
    this.now = typeof now === 'function' ? now : () => Date.now()
    this.lastSeq = -1
    this.sessionId = ''
    this.handleSessionRef = null
    this.cwd = ''
    this.attempt = 0
    this.userGoal = null
    this.revisions = []
    this.plan = { current: null, cleared: false, clearedRef: null, history: [], drift: false, driftReasons: [] }
    this.calls = []
    this.results = []
    this.answers = []
    this.observations = []
    this.rejectedObservations = []
    this.finalChecks = []
    this.jobs = new Map()
    this.jobRejects = []
    this.turnEnds = []
    this.terminal = null
    this.evaluation = null
    this.initialInstruction = ''
  }

  _goalRevisionKey() {
    return this.userGoal ? this.userGoal.revision : null
  }

  _relativizePath(value) {
    const raw = String(value ?? '').trim()
    if (!raw) return ''
    if (!this.cwd) return posix.normalize(normalizePath(raw))
    const fold = p => process.platform === 'win32' ? p.toLowerCase() : p
    const canonical = p => {
      try { return realpathSync.native(p) } catch (e) {
        if (e?.code !== 'ENOENT' && e?.code !== 'ENOTDIR') return resolve(p)
        const parent = dirname(p)
        return parent === p ? p : join(canonical(parent), basename(p))
      }
    }
    const root = fold(normalizePath(canonical(this.cwd))).replace(/\/+$/, '')
    const full = fold(normalizePath(canonical(resolve(this.cwd, raw))))
    if (full === root) return '.'
    return full.startsWith(root + '/') ? full.slice(root.length + 1) : full
  }

  _identity(value) {
    if (!this.cwd || typeof value !== 'string' || !value.trim()) return null
    try {
      const st = statSync(resolve(this.cwd, value), { bigint: true })
      return st.ino ? String(st.dev) + ':' + String(st.ino) : null
    } catch { return null }
  }

  _canonicalizeGoal(parsed) {
    for (const c of [...parsed.clauses, ...parsed.constraints]) {
      if (c.path) c.path = this._relativizePath(c.path)
      if (c.destination) c.destination = this._relativizePath(c.destination)
      if (c.kind === 'forbid' && c.path) c.identity = this._identity(c.path)
    }
    return parsed
  }

  _makeGoal(instruction, revision, sinceSeq, source) {
    const objective = String(instruction ?? '').trim()
    const parsed = this._canonicalizeGoal(parseObjectiveRequirements(objective))
    for (const c of parsed.required) c.sinceSeq = sinceSeq
    return {
      goalId: 'user-task:' + this.taskId,
      revision,
      objective,
      source,
      sinceSeq,
      parsed,
    }
  }

  _recordRevision() {
    if (!this.userGoal) return
    this.revisions.push({ revision: this.userGoal.revision, objective: this.userGoal.objective, source: this.userGoal.source, sinceSeq: this.userGoal.sinceSeq })
  }

  bindInitialInstruction(text) {
    if (this.userGoal) return this.snapshot()
    this.initialInstruction = String(text ?? '').trim()
    this.userGoal = this._makeGoal(text, 1, -1, 'user-prompt')
    this._recordRevision()
    return this.snapshot()
  }

  bindAttempt({ sessionId = '', attempt = 1, handleSessionRef = null, cwd = '' } = {}) {
    const nextAttempt = Number.isSafeInteger(attempt) && attempt > 0 ? attempt : (this.attempt + 1)
    this.sessionId = String(sessionId ?? '')
    this.attempt = nextAttempt
    this.handleSessionRef = handleSessionRef && typeof handleSessionRef === 'object' ? handleSessionRef : null
    this.cwd = typeof cwd === 'string' ? cwd : ''
    if (this.userGoal) this._canonicalizeGoal(this.userGoal.parsed)
    return { sessionId: this.sessionId, attempt: this.attempt }
  }

  applyUserFollowup(text) {
    const instruction = String(text ?? '').trim()
    if (!instruction) return { continuation: false, revisionChanged: false, ignored: true }
    // An isolated conversational continuation marker is not a goal clause.
    // Only the owner-accepted followup ingress can change this authority.
    const marker = /^(继续|接着|还有|然后|continue\b|carry on\b|go on\b)/i.exec(instruction)
    const body = marker ? instruction.slice(marker[0].length).replace(/^[\s，,：:]+/, '') : instruction
    if (marker && (!body || PURE_FILLER_RE.test(body))) return { continuation: true, revisionChanged: false }
    // A reference to remaining work is not a new resource or authorization.
    // Map only a bare operation already present in the accepted goal.
    const remaining = marker && body.startsWith('完成剩下的') ? body.slice('完成剩下的'.length).trim() : ''
    if (remaining && this.userGoal && /^(修改|读取|删除)$/.test(remaining) &&
        this.userGoal.parsed.required.some(c => c.kind === detectOperation(remaining)))
      return { continuation: true, revisionChanged: false }
    if (!this.userGoal) {
      this.userGoal = this._makeGoal(body, (this.userGoal?.revision ?? 0) + 1, this.lastSeq, 'user-followup')
      this._recordRevision()
      return { continuation: false, revisionChanged: true }
    }
    const previous = this.userGoal.parsed.required
    const writes = previous.filter(c => c.kind === 'write' && !c.predicate)
    const resolvedBody = marker && writes.length === 1 && ASSIGNMENT.exec(body)?.index === 0
      ? '把 ' + writes[0].path + ' ' + body : body
    const next = this._canonicalizeGoal(parseObjectiveRequirements(resolvedBody))
    const old = this.userGoal.parsed
    const changed = next.required.filter(c => !old.required.some(o => JSON.stringify({ ...o, sinceSeq: undefined }) === JSON.stringify(c)))
    const sameResource = (a, b) => a.path === b.path && (a.kind === b.kind || (a.kind !== 'read' && b.kind !== 'read'))
    const revised = changed.some(c => old.required.some(o => sameResource(c, o)))
    if (!marker && !revised && changed.length > 0) {
      old.unknown.push('ambiguous user goal change: ' + instruction)
      old.checkable = false
      return { continuation: false, revisionChanged: false, clarificationRequired: true }
    }
    // Resolve only the matching previously ambiguous message; unrelated unknowns survive.
    if (marker && next.checkable) old.unknown = old.unknown.filter(x => x !== 'ambiguous user goal change: ' + body)
    if (revised) {
      const retained = old.required.filter(o => !changed.some(c => sameResource(c, o)))
      const required = [...retained, ...changed.map(c => ({ ...c, sinceSeq: this.lastSeq }))]
      const unknown = [...old.unknown, ...next.unknown]
      const constraints = [...old.constraints, ...next.constraints]
      this.userGoal = {
        ...this._makeGoal(instruction, this.userGoal.revision + 1, this.lastSeq, 'user-followup'),
        parsed: { text: instruction, clauses: required, required, constraints, unknown, checkable: unknown.length === 0 },
      }
      this._recordRevision()
      return { continuation: true, revisionChanged: true }
    }
    // Append distinct obligations without invalidating unrelated earned evidence.
    for (const clause of changed) {
      const item = { ...clause, sinceSeq: this.lastSeq }
      old.clauses.push(item)
      if (old.required !== old.clauses) old.required.push(item)
    }
    old.constraints.push(...next.constraints)
    old.unknown.push(...next.unknown)
    old.checkable = old.unknown.length === 0
    return { continuation: true, revisionChanged: false, appended: changed.length, unparsed: next.unknown.length }
  }

  ingest(event) {
    if (!event || typeof event.type !== 'string') return false
    const seq = Number.isSafeInteger(event.seq) ? event.seq : this.lastSeq + 1
    if (seq <= this.lastSeq) return false
    this.lastSeq = seq
    const data = event.data && typeof event.data === 'object' ? event.data : {}
    const binding = { seq, sessionId: this.sessionId, attempt: this.attempt, revision: this._goalRevisionKey(), at: this.now() }
    switch (event.type) {
      case 'goal/change':
        this._ingestPlanChange(data, binding)
        break
      case 'tool/call': {
        const name = String(data.name ?? '')
        const args = parseArguments(data.arguments)
        this.calls.push({
          callId: String(data.callId ?? ''), name, arguments: args,
          effect: classifyToolName(name),
          resourcePath: this._relativizePath(args.file_path),
          resourceIdentity: this._identity(args.file_path),
          allowedPaths: (this.userGoal?.parsed.required ?? []).flatMap(c =>
            c.kind === 'rename' ? [c.path, c.destination] : c.kind === 'write' || c.kind === 'delete' ? [c.path] : []),
          ...binding,
        })
        if (name === 'create_goal' || name === 'update_goal') {
          const objective = typeof args.objective === 'string' ? args.objective.trim() : ''
          if (objective !== '') {
            this.plan.modelRequested = { objective, revision: Number.isSafeInteger(args.revision) ? args.revision : null, atSeq: seq }
          }
        }
        break
      }
      case 'tool/result': {
        const message = data.message && typeof data.message === 'object' ? data.message : {}
        const callId = String(message.toolCallId ?? message.source?.callId ?? data.callId ?? '')
        const isError = message.isError === true || data.isError === true
        const errorCode = String(data.error?.code ?? message.error?.code ?? message.meta?.error?.code ?? '')
        // Parse only the native read return envelope; retain no file body in the
        // public evaluation. This is tool-result data, never assistant prose.
        const text = messageText(message)
        const readHeader = /^<path>([^\r\n]+)<\/path>\r?\n<type>file<\/type>\r?\n<content>\r?\n([\s\S]*)\r?\n<\/content>$/.exec(text)
        const footer = readHeader && /\(End of file - total (\d+) lines\)$/.exec(readHeader[2])
        const readProof = readHeader ? { path: this._relativizePath(readHeader[1]), absolute: normalizePath(readHeader[1]),
          full: Boolean(footer && (Number(footer[1]) === 0 || /^1: /.test(readHeader[2]))), digest: sha256Hex(text) } : null
        const globCall = this.calls.find(c => c.callId === callId && c.name === 'glob' &&
          c.attempt === binding.attempt && c.sessionId === binding.sessionId)
        const globProof = globCall && text.length > 0 && text.length <= 65536
          ? (text === 'No files found' ? [] : text.split(/\r?\n/).map(p => this._relativizePath(p))) : null
        this.results.push({ callId, isError, errorCode, readProof, globProof, ...binding })
        break
      }
      case 'assistant/message': {
        const text = messageText(data.message).trim()
        if (text !== '') this.answers.push({ text, ...binding })
        break
      }
      case 'turn/end':
        this.turnEnds.push({ reasonKind: String(data.reason?.kind ?? ''), ...binding })
        break
      case 'job/registered':
      case 'job/settled':
        this._ingestJobEvent(event.type, data, binding)
        break
      default:
        break
    }
    return true
  }

  _ingestPlanChange(data, binding) {
    const operation = String(data.operation ?? '')
    const entry = { operation, seq: binding.seq, at: binding.at, payload: null }
    if (operation === 'clear') {
      const cleared = data.cleared && typeof data.cleared === 'object' ? { id: String(data.cleared.id ?? ''), revision: Number(data.cleared.revision) || null } : null
      this.plan.current = null
      this.plan.cleared = true
      this.plan.clearedRef = cleared
      entry.payload = cleared
      this.plan.history.push(entry)
      return
    }
    const goal = data.goal && typeof data.goal === 'object' ? data.goal : data
    const snapshot = {
      id: String(goal.id ?? ''),
      revision: Number.isSafeInteger(goal.revision) ? goal.revision : null,
      objective: String(goal.objective ?? '').trim(),
      phase: String(goal.phase ?? ''),
    }
    this.plan.current = snapshot
    this.plan.cleared = false
    this.plan.clearedRef = null
    entry.payload = snapshot
    this.plan.history.push(entry)
  }

  _ingestJobEvent(type, data, binding) {
    const jobId = String(data.jobId ?? '')
    if (jobId === '') { this.jobRejects.push({ reason: 'missing-job-id', ...binding }); return }
    const owner = String(data.owner ?? '')
    const toolCallId = data.toolCall && typeof data.toolCall === 'object' ? String(data.toolCall.callId ?? '') : ''
    const record = this.jobs.get(jobId) || {
      jobId, owner, kind: String(data.kind ?? ''), label: String(data.label ?? ''),
      toolCallId, rootCallId: data.toolCall && typeof data.toolCall === 'object' ? String(data.toolCall.rootCallId ?? '') : '',
      registered: null, settled: null, binding: null,
    }
    if (owner !== '' && this.sessionId !== '' && owner !== this.sessionId) {
      this.jobRejects.push({ jobId, reason: 'session-owner-mismatch', owner, ...binding })
      return
    }
    if (type === 'job/registered') {
      record.registered = { seq: binding.seq, startedAt: Number(data.startedAt) || null, at: binding.at }
      record.binding = { sessionId: binding.sessionId, attempt: binding.attempt, revision: binding.revision }
    } else {
      if (record.registered === null) {
        this.jobRejects.push({ jobId, reason: 'settled-before-registered', ...binding })
      }
      record.settled = {
        seq: binding.seq, finishedAt: Number(data.finishedAt) || null,
        status: String(data.status ?? ''), cause: String(data.cause ?? ''),
        producerReported: data.producerReported === true, detail: typeof data.detail === 'string' ? data.detail : '',
        at: binding.at,
      }
    }
    this.jobs.set(jobId, record)
  }

  _sessionMatchesActor(actor) {
    const actorSession = actor?.agent?.session
    if (!actorSession || typeof actorSession !== 'object') return false
    if (this.handleSessionRef && actorSession === this.handleSessionRef) return true
    const actorSessionId = String(actorSession.id ?? '')
    return this.sessionId !== '' && actorSessionId === this.sessionId
  }

  recordObservation(target, observation, actor, env = {}) {
    const path = this._relativizePath(target?.displayPath ?? target?.path ?? observation?.path ?? observation?.displayPath ?? '')
    const kind = String(observation?.kind ?? '')
    const version = observation?.version === undefined || observation?.version === null ? null : String(observation.version)
    const raw = {
      id: this.observations.length + this.rejectedObservations.length + 1,
      path, kind, version, resourceIdentity: this._identity(target?.displayPath ?? target?.path ?? path), targetKey: typeof target?.targetKey === 'string' ? normalizePath(target.targetKey) : null,
      callId: String(actor?.callId ?? ''),
      actorName: String(actor?.name ?? ''),
      actorSessionId: String(actor?.agent?.session?.id ?? ''),
      recordedSeq: Number.isSafeInteger(env.seq) ? env.seq : this.lastSeq,
      recordedAt: env.recordedAt ?? this.now(),
      sessionId: this.sessionId,
      attempt: this.attempt,
      revision: this._goalRevisionKey(),
      accepted: false,
    }
    const reject = reason => {
      raw.rejectReason = reason
      if (this.rejectedObservations.length < 512) this.rejectedObservations.push(raw)
      return false
    }
    if (path === '' || path.length > 1024) return reject('invalid-path')
    if (kind !== 'present' && kind !== 'absent') return reject('invalid-kind')
    if (raw.callId === '' || raw.actorName === '') return reject('missing-actor')
    if (!this._sessionMatchesActor(actor)) return reject('session-mismatch')
    if (classifyToolName(raw.actorName) !== 'write' && raw.actorName !== NATIVE_FILE_READ) return reject('unsupported-resource-actor')
    raw.accepted = true
    if (this.observations.length < 2048) this.observations.push(raw)
    return true
  }

  async captureFinalState(cwd, env = {}) {
    if (typeof cwd !== 'string' || cwd === '') return []
    const root = resolve(cwd)
    const revision = this._goalRevisionKey()
    const attempt = this.attempt
    const paths = [...new Set(this.observations
      .filter(obs => obs.accepted && classifyToolName(obs.actorName) === 'write' && obs.attempt === attempt)
      .map(obs => obs.path))].filter(p => this.userGoal?.parsed.required.some(c => c.kind !== 'read' && c.kind !== 'list' && (c.path === p || c.destination === p)))
    const checks = []
    // Glob lacks fs/observed in rc.5. Reconcile its exact scoped output against
    // a read-only directory snapshot rather than using arbitrary tool success.
    for (const clause of this.userGoal?.parsed.required ?? []) {
      if (typeof env.isAuthorized === 'function' && !env.isAuthorized()) break
      if (clause.kind !== 'list') continue
      const check = { path: clause.path, revision, attempt, seq: this.lastSeq, state: 'error', directoryDigest: null }
      try {
        const canonicalRoot = await realpath(root)
        const target = await realpath(resolve(root, clause.path))
        if (target !== canonicalRoot && !target.startsWith(canonicalRoot + sep)) throw new Error('outside-workspace')
        const entries = await readdir(target, { withFileTypes: true })
        if (entries.some(e => e.isSymbolicLink())) throw new Error('unresolved-link')
        const names = entries.filter(e => e.isFile()).map(e => normalizePath(clause.path + '/' + e.name)).sort()
        check.state = 'directory'
        check.directoryDigest = sha256Hex(JSON.stringify(names))
      } catch { /* unknown, never success */ }
      checks.push(check)
      if (this.finalChecks.length < 2048) this.finalChecks.push(check)
    }
    for (const p of paths) {
      if (typeof env.isAuthorized === 'function' && !env.isAuthorized()) break
      const check = {
        path: p, revision, attempt, seq: this.lastSeq, checkedAt: env.checkedAt ?? this.now(),
        state: 'error', finalVersion: null, digest: null, error: null,
      }
      try {
        const target = isAbsolute(p) ? resolve(p) : resolve(root, p)
        const inside = target === root || target.startsWith(root + sep)
        if (!inside) {
          check.error = 'outside-workspace'
        } else {
          try {
            const info = await stat(target, { bigint: true })
            check.finalVersion = `${info.dev}:${info.ino}:${info.size}:${info.mtimeNs}:${info.ctimeNs}`
          } catch (error) {
            if (error?.code === 'ENOENT') { check.state = 'absent'; check.finalVersion = null }
            else throw error
          }
          if (check.state !== 'absent') {
            const canonicalRoot = await realpath(root)
            const canonicalTarget = await realpath(target)
            if (canonicalTarget !== canonicalRoot && !canonicalTarget.startsWith(canonicalRoot + sep)) throw new Error('outside-workspace')
            if (typeof env.isAuthorized === 'function' && !env.isAuthorized()) break
            const bytes = await readFile(canonicalTarget)
            check.state = 'present'
            check.digest = sha256Hex(bytes)
            // Only derive the requested line predicate; never log the file body.
            const predicates = this.userGoal?.parsed.required.filter(c => c.path === p && c.predicate?.type === 'line') ?? []
            check.lineChecks = predicates.map(c => ({ number: c.predicate.number, matches: bytes.toString('utf8').split(/\r?\n/)[c.predicate.number - 1] === c.content }))
          }
        }
      } catch (error) {
        check.state = 'error'
        check.error = String(error?.code || error?.message || error).slice(0, 120)
      }
      checks.push(check)
      if (this.finalChecks.length < 2048) this.finalChecks.push(check)
    }
    return checks
  }

  markTerminal(info = {}) {
    this.terminal = {
      status: String(info.status ?? ''),
      outcome: String(info.outcome ?? ''),
      error: typeof info.error === 'string' ? info.error.slice(0, 300) : '',
      cancelRequested: info.cancelRequested === true,
      authorityLost: info.authorityLost === true,
      timeoutRequested: info.timeoutRequested === true,
      stopping: info.stopping === true,
      turnEndReason: String(info.turnEndReason ?? ''),
      at: this.now(),
    }
  }

  _currentSnapshot() {
    if (!this.userGoal) return null
    return {
      goalId: this.userGoal.goalId, revision: this.userGoal.revision, objective: this.userGoal.objective,
      source: this.userGoal.source, sinceSeq: this.userGoal.sinceSeq,
      clauses: clone(this.userGoal.parsed.clauses), constraints: clone(this.userGoal.parsed.constraints),
      unknown: clone(this.userGoal.parsed.unknown), checkable: this.userGoal.parsed.clauses.length === this.userGoal.parsed.required.length && this.userGoal.parsed.unknown.length === 0,
    }
  }

  _planSnapshot() {
    const current = this.plan.current ? { ...this.plan.current } : null
    const driftReasons = []
    if (this.userGoal) {
      if (current && current.objective && current.objective !== this.userGoal.objective) driftReasons.push('objective-differs')
      if (this.plan.cleared) driftReasons.push('plan-cleared-while-user-goal-active')
      if (this.plan.modelRequested && this.plan.modelRequested.objective !== this.userGoal.objective) driftReasons.push('model-goal-tool-request-differs')
      if (current && current.objective && this.userGoal.objective && this.userGoal.objective !== current.objective) {
        const userMutates = /(?:改成|改为|换成|替换|修改|写入|写到|创建|新建|删除|移除|保存|更新|\bwrite\b|\bmodify\b|\bupdate\b|\bdelete\b|\bcreate\b|\bchange\b)/i.test(this.userGoal.objective)
        const planReadOnly = /^(?:只)?(?:读取|查看|检查|核对|看看|read|inspect|check)/i.test(current.objective)
        if ((userMutates && planReadOnly) || this.userGoal.objective.includes(current.objective)) driftReasons.push('model-goal-narrower-than-user-goal')
      }
    }
    this.plan.drift = driftReasons.length > 0
    this.plan.driftReasons = driftReasons
    return {
      authority: 'user-explicit-instruction',
      modelGoalAuthority: 'plan-only',
      current, cleared: this.plan.cleared, clearedRef: this.plan.clearedRef,
      drift: this.plan.drift, driftReasons, modelRequested: this.plan.modelRequested ?? null,
      historyCount: this.plan.history.length,
    }
  }

  snapshot() {
    return { taskId: this.taskId, sessionId: this.sessionId, attempt: this.attempt, userGoal: this._currentSnapshot(), plan: this._planSnapshot() }
  }

  _findingBounds(obs, forClause) {
    const revision = this._goalRevisionKey()
    if (!obs.accepted || obs.sessionId !== this.sessionId || obs.attempt !== this.attempt) return false
    if (forClause && forClause.sinceSeq !== undefined && obs.recordedSeq < forClause.sinceSeq) return false
    const calls = this.calls.filter(c => c.callId === obs.callId && c.sessionId === this.sessionId && c.attempt === this.attempt)
    if (calls.length !== 1) return false
    const call = calls[0]
    if (forClause && forClause.sinceSeq !== undefined && call.seq <= forClause.sinceSeq) return false
    if (call.name !== obs.actorName) return false
    if (obs.recordedSeq < call.seq) return false
    const result = this._firstResult(call.callId)
    if (!result || result.isError || result.errorCode === 'TOOL_OUTCOME_UNKNOWN' || result.seq <= call.seq || result.seq < obs.recordedSeq) return false
    return { call, result }
  }

  _firstResult(callId) {
    let best = null
    for (const r of this.results) {
      if (r.callId !== callId) continue
      if (r.sessionId !== this.sessionId || r.attempt !== this.attempt) continue
      if (best === null || r.seq < best.seq) best = r
    }
    return best
  }

  _duplicateCallIds() {
    const revision = this._goalRevisionKey()
    const counts = new Map()
    for (const call of this.calls) {
      if (call.sessionId !== this.sessionId || call.attempt !== this.attempt) continue
      counts.set(call.callId, (counts.get(call.callId) || 0) + 1)
    }
    return new Set([...counts.entries()].filter(([, n]) => n > 1).map(([id]) => id))
  }

  _finalCheckFor(path, revision, attempt) {
    let found = null
    for (const check of this.finalChecks) {
      if (check.path !== path || check.revision !== revision || check.attempt !== attempt) continue
      if (found === null || check.seq >= found.seq) found = check
    }
    return found
  }

  _validEffectForCall(call) {
    const revision = this._goalRevisionKey()
    if (!call || call.sessionId !== this.sessionId || call.attempt !== this.attempt) return null
    if (call.effect !== 'write') return null
    const result = this._firstResult(call.callId)
    if (!result || result.isError || result.seq <= call.seq) return null
    const candidates = this.observations.filter(obs => obs.accepted && obs.callId === call.callId && obs.actorName === call.name &&
      obs.sessionId === this.sessionId && obs.attempt === this.attempt &&
      obs.recordedSeq >= call.seq && obs.recordedSeq <= result.seq)
    return candidates.length === 0 ? null : candidates[0]
  }

  _evaluateWriteClause(clause, revision, attempt) {
    const candidates = []
    const duplicated = this._duplicateCallIds()
    for (const obs of this.observations) {
      if (obs.rejectedReason) continue
      if (!obs.accepted || obs.path !== clause.path || obs.kind !== 'present') continue
      if (!WRITE_TOOLS.has(String(obs.actorName).toLowerCase())) continue
      if (obs.attempt !== attempt || obs.sessionId !== this.sessionId) continue
      if (clause.sinceSeq !== undefined && obs.recordedSeq < clause.sinceSeq) continue
      const bound = this._findingBounds(obs, clause)
      if (!bound) continue
      if (duplicated.has(obs.callId)) continue
      const final = this._finalCheckFor(clause.path, revision, attempt)
      let contentVerified = null
      if (final) {
        if (final.seq < bound.result.seq || final.state !== 'present') continue
        if (isStatVersion(obs.version) && final.finalVersion !== null && final.finalVersion !== obs.version) continue
        if (clause.predicate) {
          // Successful native edit, exact target and replacement, plus the
          // final host version; a generic write or oral claim cannot prove edit.
          const args = bound.call.arguments
          if (bound.call.name !== 'edit' || bound.call.resourcePath !== clause.path ||
              args.new_string !== clause.content || typeof args.old_string !== 'string' || !args.old_string ||
              !isStatVersion(obs.version) || final.finalVersion !== obs.version) continue
          if (clause.predicate.type === 'line') {
            if (!final.lineChecks?.some(c => c.number === clause.predicate.number && c.matches)) continue
          } else if (clause.predicate.type === 'replace') {
            if (args.old_string !== clause.predicate.before) continue
          } else continue
          contentVerified = 'native-edit-and-final-version'
        } else if (clause.content !== undefined) {
          if (!hashMatchesContent(final.digest, clause.content)) continue
          contentVerified = 'final-file-digest'
        } else {
          contentVerified = isStatVersion(obs.version) ? 'final-version' : 'final-present'
        }
      } else if (clause.content !== undefined) {
        if (clause.predicate || !digestMatches(obs.version, clause.content)) continue
        contentVerified = 'observation-digest'
      } else {
        contentVerified = 'timing-and-actor'
      }
      if (clause.requiresAnswer && !this.answers.some(a => a.sessionId === this.sessionId && a.attempt === attempt && a.seq > bound.result.seq)) continue
      candidates.push({
        path: obs.path, kind: obs.kind, version: obs.version, callId: obs.callId, actorName: obs.actorName,
        recordedSeq: obs.recordedSeq, callSeq: bound.call.seq, resultSeq: bound.result.seq,
        sessionId: obs.sessionId, attempt: obs.attempt, revision: obs.revision,
        contentVerified, finalState: final ? final.state : null,
      })
    }
    return candidates
  }

  _evaluateDeleteClause(clause, revision, attempt) {
    const candidates = []
    const duplicated = this._duplicateCallIds()
    for (const obs of this.observations) {
      if (!obs.accepted || obs.path !== clause.path || obs.kind !== 'absent') continue
      if (!DELETE_CAPABLE_TOOLS.has(String(obs.actorName).toLowerCase())) continue
      if (obs.attempt !== attempt || obs.sessionId !== this.sessionId) continue
      if (clause.sinceSeq !== undefined && obs.recordedSeq < clause.sinceSeq) continue
      const bound = this._findingBounds(obs, clause)
      if (!bound) continue
      if (duplicated.has(obs.callId)) continue
      const final = this._finalCheckFor(clause.path, revision, attempt)
      if (final) {
        if (final.state !== 'absent') continue
      } else {
        const statLike = isStatVersion(obs.version)
        if (statLike) continue
      }
      candidates.push({
        path: obs.path, kind: obs.kind, callId: obs.callId, actorName: obs.actorName,
        recordedSeq: obs.recordedSeq, callSeq: bound.call.seq, resultSeq: bound.result.seq,
        sessionId: obs.sessionId, attempt: obs.attempt, revision: obs.revision,
        finalState: final ? final.state : null,
      })
    }
    return candidates
  }

  _evaluateRenameClause(clause, revision, attempt) {
    const source = this._finalCheckFor(clause.path, revision, attempt)
    const dest = this._finalCheckFor(clause.destination, revision, attempt)
    if (source?.state !== 'absent' || dest?.state !== 'present') return []
    // Native apply_patch move provides both sides of one execution. Independent
    // creation/deletion receipts cannot establish a rename identity.
    const duplicated = this._duplicateCallIds()
    return this.observations.flatMap(obs => {
      if (obs.path !== clause.destination || obs.kind !== 'present' || obs.actorName !== 'apply_patch' ||
          !isStatVersion(obs.version) || dest.finalVersion !== obs.version || duplicated.has(obs.callId) ||
          !this._findingBounds(obs, clause)) return []
      const bound = this._findingBounds(obs, clause)
      const patch = bound.call.arguments?.input
      if (typeof patch !== 'string') return []
      const lines = patch.trimEnd().split(/\r?\n/)
      if (lines.length < 6 || lines[0] !== '*** Begin Patch' || lines.at(-1) !== '*** End Patch' ||
          !lines[1].startsWith('*** Update File: ') || !lines[2].startsWith('*** Move to: ') ||
          this._relativizePath(lines[1].slice(17)) !== clause.path || this._relativizePath(lines[2].slice(13)) !== clause.destination ||
          lines[3] !== '@@' || !lines.slice(4, -1).every(line => line.startsWith(' '))) return []
      const absent = this.observations.find(o => o.path === clause.path && o.kind === 'absent' &&
        o.callId === obs.callId && o.actorName === obs.actorName && this._findingBounds(o, clause))
      if (!absent) return []
      return [{ callId: obs.callId, source: clause.path, destination: clause.destination, sessionId: obs.sessionId,
        attempt, revision, sourceObservationSeq: absent.recordedSeq, destinationObservationSeq: obs.recordedSeq }]
    })
  }

  _evaluateListClause(clause, revision, attempt) {
    const final = this._finalCheckFor(clause.path, revision, attempt)
    if (final?.state !== 'directory') return []
    const duplicated = this._duplicateCallIds()
    return this.calls.flatMap(call => {
      if (call.name !== 'glob' || call.attempt !== attempt || call.sessionId !== this.sessionId ||
          duplicated.has(call.callId) || call.seq <= (clause.sinceSeq ?? this.userGoal.sinceSeq)) return []
      const args = call.arguments
      const exactPattern = normalizePath(clause.path + '/*')
      const bound = args.path === undefined ? normalizePath(args.pattern) === exactPattern
        : this._relativizePath(args.path) === clause.path && args.pattern === '*'
      const result = this._firstResult(call.callId)
      if (!bound || !result || result.isError || result.errorCode === 'TOOL_OUTCOME_UNKNOWN' ||
          result.seq <= call.seq || !Array.isArray(result.globProof)) return []
      const paths = [...result.globProof].sort()
      if (sha256Hex(JSON.stringify(paths)) !== final.directoryDigest) return []
      const answer = this.answers.find(a => a.sessionId === this.sessionId &&
        a.attempt === attempt && a.seq > result.seq)
      if (clause.requiresAnswer && !answer) return []
      return [{ callId: call.callId, sessionId: call.sessionId, revision, attempt, resultSeq: result.seq,
        directoryDigest: final.directoryDigest, answerSeq: answer?.seq ?? null }]
    })
  }

  _evaluateReadClause(clause, revision, attempt) {
    const candidates = []
    const duplicated = this._duplicateCallIds()
    for (const call of this.calls) {
      if (call.effect !== 'read' || call.sessionId !== this.sessionId || call.attempt !== attempt) continue
      if (clause.sinceSeq !== undefined && call.seq <= clause.sinceSeq) continue
      if (duplicated.has(call.callId)) continue
      const result = this._firstResult(call.callId)
      if (!result || result.isError || result.seq <= call.seq) continue
      if (call.name !== NATIVE_FILE_READ || typeof call.arguments?.file_path !== 'string' ||
          call.resourcePath !== clause.path ||
          result.errorCode === 'TOOL_OUTCOME_UNKNOWN' || !result.readProof?.full || (call.arguments.offset ?? 1) !== 1) continue
      const observation = this.observations.find(o => o.kind === 'present' && o.path === clause.path &&
        o.callId === call.callId && o.actorName === call.name && o.version && this._findingBounds(o, clause) &&
        (result.readProof.path === clause.path || (o.targetKey !== null && o.targetKey === result.readProof.absolute)))
      if (!observation) continue
      const answer = this.answers.find(a => a.sessionId === this.sessionId && a.attempt === attempt &&
        a.seq > result.seq) || null
      if (clause.requiresAnswer && !answer) continue
      candidates.push({
        callId: call.callId, name: call.name, callSeq: call.seq, resultSeq: result.seq, target: clause.path,
        targetVerifiedByArgs: true, observationSeq: observation.recordedSeq, resultDigest: result.readProof.digest, answerSeq: answer ? answer.seq : null,
        sessionId: call.sessionId, attempt: call.attempt, revision: call.revision,
      })
    }
    return candidates
  }

  _isRecoveredMutation(call, result, calls) {
    // A single-resource native mutation can be superseded by a verified full
    // write to the same authorized resource, never by an unrelated tool or
    // by recovery from an explicitly unknown outcome.
    if (!result?.isError || result.errorCode === 'TOOL_OUTCOME_UNKNOWN' ||
        !NATIVE_SINGLE_FILE_MUTATIONS.has(call.name) || typeof call.arguments?.file_path !== 'string') return false
    const path = this._relativizePath(call.arguments.file_path)
    if (!this.userGoal.parsed.required.some(c => c.kind === 'write' && c.path === path && true)) return false
    if (this.observations.some(o => o.callId === call.callId && o.attempt === call.attempt)) return false
    return calls.some(later => later.seq > result.seq && NATIVE_SINGLE_FILE_MUTATIONS.has(later.name) &&
      typeof later.arguments?.file_path === 'string' && this._relativizePath(later.arguments.file_path) === path &&
      this.userGoal.parsed.required.some(c => c.kind === 'write' && c.path === path &&
        this._evaluateWriteClause(c, this._goalRevisionKey(), call.attempt).some(e => e.callId === later.callId && e.finalState === 'present')))
  }

  evaluate(options = {}) {
    const terminal = options.terminal ?? this.terminal
    const revision = this._goalRevisionKey()
    const attempt = this.attempt
    const result = {
      schema: this.schema,
      taskId: this.taskId,
      sessionId: this.sessionId,
      attempt,
      revision,
      verdict: 'unverified',
      reason: '',
      flags: [],
      userGoal: this._currentSnapshot(),
      plan: this._planSnapshot(),
      coverage: [],
      constraints: [],
      blockers: [],
      sideEffects: { observed: [], outOfScope: [], unknown: [], forbidden: [], toolErrors: [], recoveredToolErrors: [] },
      jobs: [...this.jobs.values()].map(job => clone(job)),
      jobRejects: clone(this.jobRejects),
      terminal: terminal ? clone(terminal) : null,
      finalChecks: clone(this.finalChecks.filter(c => c.attempt === attempt)),
      evidenceCounts: {
        calls: this.calls.filter(c => c.sessionId === this.sessionId && c.attempt === attempt).length,
        results: this.results.filter(r => r.sessionId === this.sessionId && r.attempt === attempt).length,
        answers: this.answers.filter(a => a.sessionId === this.sessionId && a.attempt === attempt && a.revision === revision).length,
        observations: this.observations.filter(o => o.accepted && o.sessionId === this.sessionId && o.attempt === attempt).length,
        rejectedObservations: this.rejectedObservations.length,
        finalChecks: this.finalChecks.filter(c => c.attempt === attempt).length,
      },
    }
    const pushBlocker = (code, detail) => { result.blockers.push({ code, detail: detail === undefined ? null : detail }) }
    const pushFlag = flag => { if (!result.flags.includes(flag)) result.flags.push(flag) }

    if (this.restored) {
      result.reason = 'restored-task-shadows-are-read-only-and-unverifiable'
      pushFlag('restored-without-event-history')
      this.evaluation = result
      return clone(result)
    }
    if (!this.userGoal) {
      result.reason = 'no-user-goal'
      if (terminal?.cancelRequested || terminal?.authorityLost || terminal?.status === 'cancelled') result.verdict = 'cancelled'
      this.evaluation = result
      return clone(result)
    }

    const windowCalls = this.calls.filter(c => c.sessionId === this.sessionId && c.attempt === attempt)
    const windowAnswers = this.answers.filter(a => a.sessionId === this.sessionId && a.attempt === attempt && a.revision === revision && a.seq > this.userGoal.sinceSeq)
    const clauses = this.userGoal.parsed.clauses
    const constraints = this.userGoal.parsed.constraints
    const unknown = this.userGoal.parsed.unknown

    // User-authority blockers first: cancellation/revocation/interrupt can never
    // be reported as a clean completion even when prior evidence exists.
    const cancelledTerminal = terminal && (terminal.cancelRequested || terminal.authorityLost || terminal.status === 'cancelled')
    if (terminal?.authorityLost) pushFlag('authority-revoked')
    if (terminal?.cancelRequested) pushFlag('cancel-requested')
    if (terminal?.timeoutRequested) pushFlag('timeout-requested')
    if (terminal?.status === 'cancelled') pushFlag('terminal-cancelled')
    if (terminal && terminal.status !== 'completed' && terminal.status !== 'cancelled') pushFlag('terminal-not-completed')

    // Normal conversation: no requirements parsed and no tool calls in this
    // revision; a real visible answer is preserved as chat-complete.
    if (clauses.length === 0 && unknown.length > 0 && windowCalls.length === 0 && windowAnswers.length > 0 && !cancelledTerminal) {
      result.verdict = 'chat-complete'
      result.reason = 'conversational'
      this.evaluation = result
      return clone(result)
    }

    if (unknown.length > 0) {
      result.blockers.push(...unknown.map(fragment => ({ code: 'unparsed-clause', detail: fragment })))
      pushFlag('unparsed-clause')
    }
    if (!this.userGoal.parsed.checkable && unknown.length === 0) pushFlag('objective-not-checkable')
    if (this.userGoal.parsed.clauses.length !== this.userGoal.parsed.required.length) pushFlag('clause-mismatch')

    const duplicated = this._duplicateCallIds()
    if (duplicated.size > 0) pushFlag('duplicate-call-id')

    // Collect all valid mutating effects in this revision/attempt.
    const observedEffects = []
    for (const call of windowCalls) {
      if (call.effect !== 'write') continue
      const resultForCall = this._firstResult(call.callId)
      const obs = this._validEffectForCall(call)
      const observations = this.observations.filter(o => o.callId === call.callId && this._findingBounds(o))
      if (obs && !duplicated.has(call.callId)) {
        for (const obs of observations) observedEffects.push({
          callId: call.callId, name: call.name, path: obs.path, kind: obs.kind, version: obs.version,
          callSeq: call.seq, obsSeq: obs.recordedSeq, resultSeq: resultForCall.seq,
          sessionId: obs.sessionId, attempt: obs.attempt, revision: obs.revision,
        })
      }
      if (!resultForCall) {
        result.sideEffects.unknown.push({ callId: call.callId, name: call.name, reason: 'unpaired-tool-call', callSeq: call.seq })
      } else if (resultForCall.errorCode === 'TOOL_OUTCOME_UNKNOWN') {
        result.sideEffects.unknown.push({ callId: call.callId, name: call.name, reason: 'tool-outcome-unknown', callSeq: call.seq })
      } else if (!obs && !this._isRecoveredMutation(call, resultForCall, windowCalls)) {
        result.sideEffects.unknown.push({
          callId: call.callId, name: call.name,
          reason: resultForCall.isError ? 'errored-mutation-without-observation' : 'missing-host-observation',
          callSeq: call.seq,
        })
      }
      if (resultForCall?.isError) {
        for (const o of this.observations.filter(o => o.callId === call.callId && o.sessionId === this.sessionId &&
          o.attempt === attempt && o.actorName === call.name && o.recordedSeq >= call.seq && o.recordedSeq <= resultForCall.seq)) {
          observedEffects.push({ callId: call.callId, name: call.name, path: o.path, kind: o.kind, version: o.version,
            callSeq: call.seq, obsSeq: o.recordedSeq, resultSeq: resultForCall.seq, sessionId: o.sessionId,
            attempt: o.attempt, revision: o.revision, failed: true })
        }
        const record = { callId: call.callId, name: call.name, seq: resultForCall.seq }
        if (this._isRecoveredMutation(call, resultForCall, windowCalls)) result.sideEffects.recoveredToolErrors.push(record)
        else result.sideEffects.toolErrors.push(record)
      }
    }
    for (const call of windowCalls) {
      if (call.effect !== 'unknown') continue
      const resultForCall = this._firstResult(call.callId)
      result.sideEffects.unknown.push({
        callId: call.callId, name: call.name,
        reason: resultForCall ? 'unobserved-tool-effect' : 'unpaired-tool-call',
        callSeq: call.seq,
      })
    }

    for (const o of this.observations) {
      if (o.sessionId !== this.sessionId || o.attempt !== attempt || classifyToolName(o.actorName) !== 'write') continue
      if (observedEffects.some(e => e.callId === o.callId && e.obsSeq === o.recordedSeq && e.path === o.path)) continue
      observedEffects.push({ callId: o.callId, name: o.actorName, path: o.path, kind: o.kind, version: o.version,
        obsSeq: o.recordedSeq, sessionId: o.sessionId, attempt: o.attempt, revision: o.revision, unbound: true })
      result.sideEffects.unknown.push({ callId: o.callId, reason: 'unbound-host-mutation', path: o.path })
    }

    const allowedMutationPaths = new Set(this.userGoal.parsed.required.flatMap(c => c.kind === 'rename' ? [c.path, c.destination] : c.kind === 'write' || c.kind === 'delete' ? [c.path] : []))

    // Evaluate required clauses with strict binding.
    result.coverage = clauses.map(clause => {
      let evidence = []
      if (clause.kind === 'write') evidence = this._evaluateWriteClause(clause, revision, attempt)
      else if (clause.kind === 'delete') evidence = this._evaluateDeleteClause(clause, revision, attempt)
      else if (clause.kind === 'read') evidence = this._evaluateReadClause(clause, revision, attempt)
      else if (clause.kind === 'rename') evidence = this._evaluateRenameClause(clause, revision, attempt)
      else if (clause.kind === 'list') evidence = this._evaluateListClause(clause, revision, attempt)
      return {
        kind: clause.kind, path: clause.path,
        ...(clause.destination ? { destination: clause.destination } : {}),
        ...(clause.content !== undefined ? { content: clause.content } : {}),
        ...(clause.kind === 'read' ? { requiresAnswer: clause.requiresAnswer === true } : {}),
        sinceSeq: clause.sinceSeq === undefined ? this.userGoal.sinceSeq : clause.sinceSeq,
        satisfied: evidence.length > 0, evidence,
      }
    })

    // Constraints.
    result.constraints = constraints.map(constraint => {
      const violations = []
      if (constraint.kind === 'forbid' && constraint.path) {
        if (constraint.op === 'read') {
          for (const call of windowCalls) {
            if (call.name === NATIVE_FILE_READ && (call.resourcePath === constraint.path || this._relativizePath(call.arguments?.file_path) === constraint.path ||
                (constraint.identity && call.resourceIdentity === constraint.identity) ||
                this.observations.some(o => o.callId === call.callId && (o.path === constraint.path || (constraint.identity && o.resourceIdentity === constraint.identity)) && o.sessionId === this.sessionId && o.attempt === attempt)))
              violations.push({ callId: call.callId, path: constraint.path, forbidden: 'read' })
          }
        }
        for (const effect of observedEffects) {
          if (effect.path !== constraint.path) continue
          if (constraint.op === 'delete' && effect.kind !== 'absent') continue
          if (constraint.op === 'read') continue
          violations.push({ callId: effect.callId, path: effect.path, forbidden: constraint.op })
        }
      } else if (constraint.kind === 'forbidAllOther') {
        for (const effect of observedEffects) {
          if (!allowedMutationPaths.has(effect.path)) violations.push({ callId: effect.callId, path: effect.path, forbidden: constraint.op })
        }
      }
      return { kind: constraint.kind, op: constraint.op, path: constraint.path ?? null, satisfied: violations.length === 0, violations }
    })
    for (const constraint of result.constraints) {
      if (!constraint.satisfied) {
        result.sideEffects.forbidden.push(...constraint.violations)
        pushFlag('forbidden-effect-observed')
      }
    }

    // Extra / out-of-scope mutations are never silently accepted.
    for (const effect of observedEffects) {
      result.sideEffects.observed.push(effect)
      if (!allowedMutationPaths.has(effect.path) || !windowCalls.find(c => c.callId === effect.callId)?.allowedPaths.includes(effect.path)) {
        result.sideEffects.outOfScope.push({ callId: effect.callId, path: effect.path, kind: effect.kind, callSeq: effect.callSeq })
      }
    }
    if (result.sideEffects.outOfScope.length > 0) pushFlag('out-of-scope-effect')
    if (result.sideEffects.unknown.length > 0) pushFlag('unknown-side-effect')
    if (result.sideEffects.toolErrors.length > 0) pushFlag('tool-error')
    if (duplicated.size > 0) result.sideEffects.unknown.push({ callId: [...duplicated][0], reason: 'duplicate-call-id' })

    // Job lifecycle binding: every registered job in this revision must be
    // settled, bound to a real tool call, owned by this session, and settled completed.
    for (const job of this.jobs.values()) {
      if (job.binding && (job.binding.sessionId !== this.sessionId || job.binding.attempt !== attempt)) continue
      if (!job.registered) continue
      if (job.owner !== this.sessionId) {
        result.sideEffects.unknown.push({ jobId: job.jobId, reason: 'job-owner-mismatch', owner: job.owner })
        pushFlag('unbound-job')
        continue
      }
      if (job.toolCallId === '' || !this.calls.some(c => c.callId === job.toolCallId && c.sessionId === this.sessionId && c.attempt === attempt)) {
        result.sideEffects.unknown.push({ jobId: job.jobId, reason: 'job-without-bound-tool-call', toolCallId: job.toolCallId })
        pushFlag('unbound-job')
      }
      if (!job.settled) {
        result.sideEffects.unknown.push({ jobId: job.jobId, reason: 'unsettled-job' })
        pushFlag('unsettled-job')
      } else if (job.settled.status !== 'completed') {
        result.sideEffects.unknown.push({ jobId: job.jobId, reason: 'job-settled-' + (job.settled.status || 'unknown') })
        pushFlag('job-not-completed')
      }
    }
    for (const rejected of this.jobRejects) {
      if (rejected.attempt === attempt) {
        result.sideEffects.unknown.push({ jobId: rejected.jobId, reason: 'job-' + rejected.reason })
        pushFlag('unbound-job')
      }
    }
    if (result.sideEffects.unknown.length > 0) pushFlag('unknown-side-effect')

    // Unknown goals cannot be declared complete by arbitrary tool success.
    if (unknown.length > 0 || !this.userGoal.parsed.checkable) {
      result.verdict = cancelledTerminal || terminal?.status === 'cancelled' ? 'cancelled' : 'unverified'
      result.reason = unknown.length > 0 ? 'objective-has-unparsed-clause' : 'objective-not-checkable'
      this.evaluation = result
      return clone(result)
    }

    const requiredCount = result.coverage.length
    const satisfiedCount = result.coverage.filter(c => c.satisfied).length
    const missing = result.coverage.filter(c => !c.satisfied)

    if (cancelledTerminal || terminal?.status === 'cancelled') {
      result.verdict = 'cancelled'
      result.reason = terminal?.authorityLost ? 'authority-revoked' : 'cancelled'
      result.flags.push('partial-evidence-retained')
      this.evaluation = result
      return clone(result)
    }

    if (terminal && terminal.status !== 'completed') {
      result.verdict = 'unverified'
      result.reason = terminal.timeoutRequested ? 'timeout-or-interrupted'
        : terminal.status === 'failed' ? 'terminal-failed-or-unknown' : 'terminal-not-completed'
      this.evaluation = result
      return clone(result)
    }

    if (requiredCount === 0) {
      if (constraints.length > 0 && result.constraints.every(c => c.satisfied) && result.sideEffects.outOfScope.length === 0 && result.sideEffects.unknown.length === 0 && result.sideEffects.forbidden.length === 0) {
        result.reason = 'constraints-only-no-positive-goal'
      } else if (windowCalls.length === 0 && windowAnswers.length > 0) {
        result.verdict = 'chat-complete'
        result.reason = 'conversational'
      } else {
        result.reason = 'no-checkable-requirement'
      }
      this.evaluation = result
      return clone(result)
    }

    const safeEffects = result.sideEffects.outOfScope.length === 0 && result.sideEffects.unknown.length === 0 && result.sideEffects.forbidden.length === 0
    if (!safeEffects) {
      result.verdict = 'unverified'
      result.reason = result.sideEffects.forbidden.length > 0 ? 'forbidden-effect-observed'
        : result.sideEffects.outOfScope.length > 0 ? 'out-of-scope-effect'
          : 'unknown-side-effect'
      if (satisfiedCount > 0) pushFlag('partial-goal-evidence')
      this.evaluation = result
      return clone(result)
    }

    if (missing.length === 0) {
      if (result.sideEffects.toolErrors.length > 0) {
        result.verdict = 'partial'
        result.reason = 'goal-covered-with-tool-errors'
        pushFlag('goal-covered-but-tool-errors')
      } else {
        result.verdict = 'task-complete'
        result.reason = 'all-clauses-verified'
      }
      this.evaluation = result
      return clone(result)
    }

    if (satisfiedCount > 0) {
      result.verdict = 'partial'
      result.reason = 'missing:' + missing.map(m => m.kind + ':' + m.path).join(',')
      result.flags.push('partial-goal-evidence')
    } else {
      result.verdict = 'unverified'
      result.reason = 'missing:' + missing.map(m => m.kind + ':' + m.path).join(',')
    }
    this.evaluation = result
    return clone(result)
  }
}

export const TASK_GOAL_SHADOW_INTERNALS = Object.freeze({
  READ_TOOLS, WRITE_TOOLS, DELETE_CAPABLE_TOOLS, CONTROL_TOOLS,
  isStatVersion, digestMatches,
})
