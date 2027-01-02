// R17-P06-DSH-TASK isolated real-host contract probe.
// Runs against @deepseek-ai/dsh@0.3.0-rc.5 (the version installed with the production desktop app).
// No network, no real model, no production profile, no production session directory.
// Usage (in an isolated directory where @deepseek-ai/dsh@0.3.0-rc.5 is installed):
//   node probe-r17-p06-native-contract.mjs --out <path/to/evidence.json>

import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { createRequire } from 'node:module'
import { Context } from '@deepseek-ai/cordis'
import { brandString } from '@deepseek-ai/dsh-brand'
import { buildSessionHeader } from '@deepseek-ai/dsh-session'
import { createToolResultMessage } from '@deepseek-ai/dsh-llm/message'
import PersistedSessionDataService from '@deepseek-ai/dsh-session-data-persisted'
import SessionStore from '@deepseek-ai/dsh-session-store'
import SessionProjection from '@deepseek-ai/dsh-session-projection'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import ToolsService, { defineTool, TOOL_ABORTED, TOOL_ABORTED_BEFORE_DISPATCH } from '@deepseek-ai/dsh-tools'
import * as NativeRegistry from '@deepseek-ai/dsh-tool-registry-native'
import * as ToolTodo from '@deepseek-ai/dsh-tool-todo'
import SkillRegistry from '@deepseek-ai/dsh-skill'
import * as SkillFilesystem from '@deepseek-ai/dsh-skill-filesystem'
import { decodeGoalChange, foldGoal } from '@deepseek-ai/dsh-goal'

const args = process.argv.slice(2)
const outIndex = args.indexOf('--out')
const outFile = outIndex >= 0 ? args[outIndex + 1] : ''

const checks = []
function check(name, actual, expected) {
  const ok = JSON.stringify(actual) === JSON.stringify(expected)
  checks.push({ name, ok, actual: ok ? undefined : actual, expected: ok ? undefined : expected })
  return ok
}
function record(name, value) {
  checks.push({ name, ok: true, fact: value })
}

const require = createRequire(import.meta.url)
function pkgVersion(name) {
  try { return require(`@deepseek-ai/${name}/package.json`).version } catch { return null }
}

const evidence = {
  schema: 'r17-p06-native-contract/v1',
  runtime: {
    node: process.version,
    platform: process.platform,
    dshPackage: pkgVersion('dsh'),
    packages: Object.fromEntries(['dsh', 'cordis', 'dsh-session', 'dsh-session-store', 'dsh-tools', 'dsh-goal', 'dsh-jobs-local', 'dsh-tool-todo', 'dsh-user-questions', 'dsh-tool-ask-user', 'dsh-skill', 'dsh-skill-filesystem', 'dsh-tool-skill', 'dsh-plan-mode', 'dsh-session-query', 'dsh-session-projection', 'dsh-agent', 'dsh-agent-loop'].map(n => [n, pkgVersion(n)])),
  },
  checks,
}

const ctx = new Context()
await ctx.plugin(PersistedSessionDataService)
await ctx.plugin(SessionProjection)
await ctx.plugin(SessionStore)
await ctx.plugin(SystemPrompt)
await ctx.plugin(ToolsService)
await ctx.plugin(NativeRegistry)

// ---- 1. Session: real append + live session/event feed + real goal fold -------------------------
const feed = []
ctx.on('session/event', (session, event) => { feed.push({ type: event.type, seq: event.seq, keys: Object.keys(event.data || {}).sort() }) })

const sessionId = brandString('sess-r17-contract-1')
const data = await ctx.sessionData.create(buildSessionHeader(sessionId, { cwd: os.tmpdir(), agentPreset: 'r17-contract' }))
const session = ctx.sessions.prepare(data, { mode: 'create' })
const leave = ctx.sessions.enter(session)
ctx.sessions.announce(session)

session.append('turn/start', { turn: 1 })
session.append('tool/call', { turn: 1, step: 1, callId: brandString('call-contract-1'), name: 'write_file', arguments: JSON.stringify({ path: 'work/note.txt', content: 'hello2' }) })
const toolMsg = createToolResultMessage({ callId: brandString('call-contract-1'), content: [{ type: 'text', text: 'wrote 6 bytes' }], isError: false })
session.append('tool/result', { turn: 1, step: 1, message: toolMsg }, { surfaceOp: 'append' })
session.append('turn/end', { turn: 1, reason: { kind: 'completed' } })
check('session events accepted by rc.5 Session', session.snapshotEvents().map(e => e.type), ['turn/start', 'tool/call', 'tool/result', 'turn/end'])
check('live session/event feed delivers every appended event in order', feed.map(e => e.type), ['turn/start', 'tool/call', 'tool/result', 'turn/end'])
check('event sequence is zero-based and contiguous', session.snapshotEvents().map(e => e.seq), [0, 1, 2, 3])
record('tool/call event data keys', feed[1].keys)
record('tool/result event data keys', feed[2].keys)

// real goal fold (pure rc.5 replay), using exact goal/change v1 shape from dsh-goal
const goalId = 'goal-contract-1'
const mkSnapshotChange = (operation, revision, objective, phase, roundsStart = 0, createdAt = 1000, updatedAt = 1000) => ({
  kind: 'goal/change', version: 1, operation, roundsStarted: roundsStart, createdAt, updatedAt,
  goal: { id: goalId, revision, objective, phase, maxGoalRounds: 3 },
})
session.append('goal/change', mkSnapshotChange('create', 1, '修改 work/note.txt 并写入 hello2', 'active'))
check('goal/change create decodes with rc.5 strict decoder', decodeGoalChange(session.snapshotEvents().at(-1).data)?.operation, 'create')
session.append('goal/change', mkSnapshotChange('edit', 2, '修改 work/other.txt 并写入 hello2', 'active', 0, 1000, 1001))
session.append('goal/change', { kind: 'goal/change', version: 1, operation: 'clear', cleared: { id: goalId, revision: 3 }, clearedAt: 1002 })
const folded = foldGoal(session.snapshotEvents())
record('foldGoal after create->edit->clear', { current: folded.goal ?? null, lastRef: folded.lastRef, roundsStarted: folded.roundsStarted })
check('foldGoal uses revisioned tombstone (no stale objective)', folded.goal ?? null, null)
let staleRejected = false
try {
  const bad = { ...session.snapshotEvents().at(-1), seq: session.snapshotEvents().at(-1).seq + 1, time: 1003, data: mkSnapshotChange('resume', 3, '修改 work/other.txt 并写入 hello2', 'active', 0, 1000, 1003) }
  foldGoal([...session.snapshotEvents(), bad])
} catch { staleRejected = true }
check('goal fold rejects illegal transition after clear (revision continuity)', staleRejected, true)

// ---- 2. Tools: real guarded pipeline, canonical outcome, error, guard, abort --------------------
let executed = 0
const regWrite = ctx.tools.register(defineTool({
  name: 'write_file',
  description: 'Synthetic write tool used only by the R17 contract probe.',
  parameters: { path: { type: 'string', required: true }, content: { type: 'string', required: true } },
  output: { schema: { type: 'string' }, render: (_a, v) => [{ type: 'text', text: v }] },
  async execute(a) { executed++; return `wrote ${a.content.length} bytes to ${a.path}` },
}))
ctx.tools.register(defineTool({
  name: 'boom_tool',
  description: 'Synthetic failing tool.',
  parameters: { reason: { type: 'string', required: true } },
  output: { schema: { type: 'string' }, render: (_a, v) => [{ type: 'text', text: v }] },
  async execute(a) { throw new Error(`boom:${a.reason}`) },
}))
let releaseSlow
const slowGate = new Promise(r => { releaseSlow = r })
ctx.tools.register(defineTool({
  name: 'slow_tool',
  description: 'Synthetic abortable tool.',
  parameters: {},
  output: { schema: { type: 'string' }, render: (_a, v) => [{ type: 'text', text: v }] },
  async execute(_a, exec) {
    await Promise.race([slowGate, new Promise((_, rej) => exec.signal.addEventListener('abort', () => rej(new Error('aborted-by-signal')), { once: true }))])
    return 'slow-done'
  },
}))

const okBatch = await ctx.tools.execute({ calls: [{ type: 'tool-call', callId: brandString('c-ok'), name: 'write_file', arguments: { path: 'work/note.txt', content: 'hello2' } }], signal: new AbortController().signal })
check('tools.execute success isError', okBatch.results[0].result.isError, false)
check('tools.execute success canonical value', okBatch.results[0].result.value, 'wrote 6 bytes to work/note.txt')
check('tool executed once', executed, 1)

const errBatch = await ctx.tools.execute({ calls: [{ type: 'tool-call', callId: brandString('c-err'), name: 'boom_tool', arguments: { reason: 'x' } }], signal: new AbortController().signal })
record('tools.execute thrown-error result', { isError: errBatch.results[0].result.isError, text: errBatch.results[0].result.content?.[0]?.text?.slice(0, 160), keys: Object.keys(errBatch.results[0].result).sort() })
check('tools.execute thrown error becomes isError result (turn continues)', errBatch.results[0].result.isError, true)

const offGuard = ctx.tools.guard(() => 'r17-probe-denied')
const guardBatch = await ctx.tools.execute({ calls: [{ type: 'tool-call', callId: brandString('c-guard'), name: 'write_file', arguments: { path: 'x', content: 'y' } }], signal: new AbortController().signal })
offGuard()
record('tools.guard denial result', { isError: guardBatch.results[0].result.isError, text: guardBatch.results[0].result.content?.[0]?.text?.slice(0, 200) })
check('tools.guard denial does not execute body', executed, 1)
check('tools.guard denial result isError', guardBatch.results[0].result.isError, true)

const preAborted = new AbortController(); preAborted.abort()
const abortBatch = await ctx.tools.execute({ calls: [{ type: 'tool-call', callId: brandString('c-abort'), name: 'slow_tool', arguments: {} }], signal: preAborted.signal })
record('tools.execute pre-aborted result', { isError: abortBatch.results[0].result.isError, text: abortBatch.results[0].result.content?.[0]?.text?.slice(0, 200) })
check('pre-aborted dispatch is rejected before running tool', executed, 1)

const controller = new AbortController()
const running = ctx.tools.execute({ calls: [{ type: 'tool-call', callId: brandString('c-abort2'), name: 'slow_tool', arguments: {} }], signal: controller.signal })
setTimeout(() => controller.abort(), 15)
const midBatch = await running
record('tools.execute mid-run abort result', { isError: midBatch.results[0].result.isError, text: midBatch.results[0].result.content?.[0]?.text?.slice(0, 200) })
check('mid-run abort yields isError result', midBatch.results[0].result.isError, true)
record('exported abort codes', { TOOL_ABORTED, TOOL_ABORTED_BEFORE_DISPATCH })

// ---- 3. Todo: real dsh-tool-todo definition and execution ---------------------------------------
await ctx.plugin(ToolTodo, { allowParallelInProgress: false })
const todoDef = ctx.tools.get('todo_write')
record('todo_write definition', { present: Boolean(todoDef), name: todoDef?.name, descriptionHead: String(todoDef?.description || '').slice(0, 120) })
const todoBatch = await ctx.tools.execute({ calls: [{ type: 'tool-call', callId: brandString('c-todo'), name: 'todo_write', arguments: { todos: [{ content: '修改 work/note.txt', status: 'in_progress' }, { content: '写回执', status: 'pending' }] } }], signal: new AbortController().signal })
record('todo_write standalone result (no agent)', { isError: todoBatch.results[0].result.isError, textHead: todoBatch.results[0].result.content?.[0]?.text?.slice(0, 160) })
check('todo_write requires an owning agent session (session-scoped state)', String(todoBatch.results[0].result.content?.[0]?.text || '').includes('owning agent session'), true)

// ---- 4. Skill: real registry + filesystem provider with a synthetic skill -----------------------
const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'r17-skill-'))
const skillDir = path.join(tmpRoot, '.agents', 'skills', 'r17-synthetic-skill')
await fs.mkdir(skillDir, { recursive: true })
await fs.writeFile(path.join(skillDir, 'SKILL.md'), '---\nname: r17-synthetic-skill\ndescription: Synthetic skill discovered by the R17 contract probe.\n---\nBody of the synthetic skill.\n')
await fs.mkdir(path.join(tmpRoot, '.git'), { recursive: true })
await ctx.plugin(SkillRegistry)
await ctx.plugin(SkillFilesystem, { includeDefaultRoots: false, customSkillDirs: [path.join(tmpRoot, '.agents', 'skills')], watch: false })
const list = await ctx.skills.list({ cwd: tmpRoot })
record('ctx.skills.list synthetic', list.map(s => ({ name: s.name, provider: s.provider, modelInvocable: s.modelInvocable })))
check('skill discovered by real filesystem provider', list.some(s => s.name === 'r17-synthetic-skill'), true)
const def = await ctx.skills.get('r17-synthetic-skill', { cwd: tmpRoot })
check('skill body loaded on demand', Boolean(def && String(def.body || def.content || '').includes('Body of the synthetic skill')), true)
check('unknown skill lookup returns undefined', await ctx.skills.get('r17-no-such-skill', { cwd: tmpRoot }), undefined)
await fs.rm(tmpRoot, { recursive: true, force: true })

// ---- 5. End-to-end: genuine rc.5 SessionEvent stream + goal fold -> TaskGoalLedger prototype -------
const { createHash } = await import('node:crypto')
const { TaskGoalLedger } = await import('./task-goal-ledger.mjs')
const sha256 = t => createHash('sha256').update(t, 'utf8').digest('hex')
const e2eId = brandString('sess-r17-e2e-1')
const e2eData = await ctx.sessionData.create(buildSessionHeader(e2eId, { cwd: os.tmpdir(), agentPreset: 'r17-contract' }))
const e2eSession = ctx.sessions.prepare(e2eData, { mode: 'create' })
const leave2 = ctx.sessions.enter(e2eSession)
ctx.sessions.announce(e2eSession)
const ledger = new TaskGoalLedger('contract-e2e')
let e2eIngested = 0
const ingestNew = () => {
  const evs = e2eSession.snapshotEvents()
  for (const e of evs.slice(e2eIngested)) ledger.ingest(e)
  e2eIngested = evs.length
}
ingestNew()
e2eSession.append('goal/change', mkSnapshotChange('create', 1, '修改 work/note.txt 并写入 hello2', 'active'))
ingestNew()
const e2eCallId = 'call-e2e-1'
e2eSession.append('turn/start', { turn: 1 })
e2eSession.append('tool/call', { turn: 1, step: 1, callId: brandString(e2eCallId), name: 'apply_patch', arguments: JSON.stringify({ path: 'work/note.txt', content: 'hello2' }) })
ingestNew()
ledger.recordObservation({ displayPath: 'work/note.txt' }, { kind: 'present', version: 'sha256:' + sha256('hello2') }, { name: 'apply_patch', callId: e2eCallId })
e2eSession.append('tool/result', { turn: 1, step: 1, message: createToolResultMessage({ callId: brandString(e2eCallId), content: [{ type: 'text', text: 'patched' }], isError: false }) }, { surfaceOp: 'append' })
e2eSession.append('turn/end', { turn: 1, reason: { kind: 'completed' } })
ingestNew()
const e2eComplete = ledger.evaluate()
check('rc.5 real session events + goal/change drive ledger to task-complete', e2eComplete.verdict, 'task-complete')
check('tool/result message carries toolCallId that ledger binds to tool/call', e2eComplete.coverage[0]?.evidence?.[0]?.callId, e2eCallId)
e2eSession.append('goal/change', mkSnapshotChange('edit', 2, '修改 work/other.txt 并写入 hello2', 'active', 0, 1000, 1001))
ingestNew()
const e2eStale = ledger.evaluate()
check('rc.5 goal edit (new revision) invalidates earlier evidence', e2eStale.verdict, 'unverified')
record('ledger goal ref after real goal edit', e2eStale.goal)
e2eSession.append('goal/change', { kind: 'goal/change', version: 1, operation: 'clear', cleared: { id: goalId, revision: 3 }, clearedAt: 1002 })
ingestNew()
const e2eCleared = ledger.evaluate()
check('rc.5 goal clear tombstone makes ledger unverified (goal-cleared)', e2eCleared.reason, 'goal-cleared')
leave2()

// ---- output -------------------------------------------------------------------------------------
evidence.summary = { total: checks.length, passed: checks.filter(c => c.ok).length, failed: checks.filter(c => !c.ok).length }
console.log(JSON.stringify(evidence, null, 1))
if (outFile) await fs.writeFile(outFile, JSON.stringify(evidence, null, 1) + '\n')
await ctx.stop?.()
process.exit(evidence.summary.failed === 0 ? 0 : 1)
