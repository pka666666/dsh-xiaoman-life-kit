#!/usr/bin/env node
// T07 联合演示 S01–S06 的 L0/L1 隔离回放运行器（受控离线模拟，不是真实 Host/QQ/B站/模型）。
//
// 只做三件事：
//   1. 读取 docs/fixtures/t07/ 下的版本化夹具（场景 / 观察 / 素材清单 / 期望）；
//   2. 在系统临时目录里用 overlay 中真实模块（约定 kernel/application、T05 证据准入、AsyncTaskRunner、
//      保留层 SQLite 存储）串起受控场景，全部使用脚本化 Agent/传输桩与模拟时钟；
//   3. 输出每个场景的输入夹具、运行结果、期望/禁止结果、证据等级和未覆盖项，并写入
//      events.jsonl / hashes.json / assertions.json / run-manifest.json。
//
// 边界：不访问真实 QQ / B 站 / 模型 / 生产 profile，不写仓库或正式数据目录；产物只写临时目录。
// 证据等级固定为 L1（含 L0 存储子项），任何通过都不代表 T07 放行或实机联合验收通过。
//
// 用法：
//   node scripts/t07-joint-replay.mjs [--scenario s01,s03] [--out <tmp-dir>] [--fixtures <dir>] [--json] [--cleanup]
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { agreementScope, createLifeAgreementKernel } from '../overlay/dsh-dafeiyu-life/lib/life-agreement-kernel.mjs'
import { createOwnerAgreementApplication } from '../overlay/dsh-dafeiyu-life/lib/life-agreement-application.mjs'
import { createPassiveAgreementEvidence, createPassiveAgreementRetention } from '../overlay/dsh-dafeiyu-life/lib/life-passive-agreement-evidence.mjs'
import { createPassiveAgreementRuntime } from '../overlay/dsh-dafeiyu-life/lib/life-passive-agreement-runtime.mjs'
import { createPassiveObservationLedger, PASSIVE_OBSERVATION_FILE, PASSIVE_OBSERVATION_SIMULATION_FILE } from '../overlay/dsh-dafeiyu-life/lib/life-passive-observation-ledger.mjs'
import { openQqDurableStore } from '../overlay/dsh-dafeiyu-life/lib/qq-durable-store.mjs'
import { AsyncTaskRunner } from '../overlay/dsh-onebot-qq/lib/async-task-runner.js'

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const DEFAULT_FIXTURES = path.join(REPO_ROOT, 'docs', 'fixtures', 't07')
const AGREEMENT_SIM_FILE = 'owner-agreements.simulation.json'
const AGREEMENT_LIVE_FILE = 'owner-agreements.json'
const TASK_STATE_FILE = 'tasks.simulation.json'
const EVIDENCE_LAYERS = new Set(['L0', 'L1'])

// ---------- generic helpers ----------

const sha256hex = value => createHash('sha256').update(value).digest('hex')
const sortedKeys = obj => Object.keys(obj).sort()
const pad = n => String(n).padStart(2, '0')
export function formatLocal(ms) {
  const d = new Date(ms)
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`
}
export function parseLocal(text) {
  const ms = Date.parse(text)
  if (!Number.isFinite(ms)) throw new Error('invalid local clock: ' + text)
  return ms
}
function relSlash(base, file) { return path.relative(base, file).replaceAll('\\', '/') }
function loadJson(file) { return JSON.parse(fs.readFileSync(file, 'utf8')) }
function fixtureRef(fixturesDir, scenarioFile, rel) {
  const root = path.resolve(fixturesDir)
  const full = path.resolve(path.dirname(scenarioFile), rel)
  if (full !== root && !full.startsWith(root + path.sep)) throw new Error('fixture reference escapes fixtures dir: ' + rel)
  return full
}
function resolveInside(base, rel) {
  const root = path.resolve(base)
  const full = path.resolve(root, rel)
  if (full !== root && !full.startsWith(root + path.sep)) throw new Error('fixture path escapes base dir: ' + rel)
  return full
}
function deferred() { let resolve; const promise = new Promise(r => { resolve = r }); return { promise, resolve } }
async function waitFor(fn, label, tries = 600, delayMs = 5) {
  for (let i = 0; i < tries; i++) {
    if (await fn()) return
    await new Promise(r => setTimeout(r, delayMs))
  }
  throw new Error('waitFor timeout: ' + label)
}
function realTmpRoot() {
  return fs.realpathSync(path.resolve(os.tmpdir()))
}
/** Output directory must live under the OS temp dir, never inside the repository or a production profile. */
export function assertOutDirAllowed(outDir, repoRoot = REPO_ROOT) {
  if (typeof outDir !== 'string' || outDir.trim() === '') throw new Error('outDir required')
  const resolved = path.resolve(outDir)
  const tmp = realTmpRoot()
  const relToTmp = path.relative(tmp, resolved)
  if (!relToTmp || relToTmp.startsWith('..') || path.isAbsolute(relToTmp)) throw new Error('refusing outDir outside OS temp dir: ' + resolved)
  const relToRepo = path.relative(path.resolve(repoRoot), resolved)
  if (!relToRepo.startsWith('..') && !path.isAbsolute(relToRepo)) throw new Error('refusing outDir inside repository: ' + resolved)
  if (path.relative(resolved, path.resolve(repoRoot)) === '' || path.relative(path.resolve(repoRoot), resolved) === '') throw new Error('refusing repository as outDir')
  return resolved
}

function gitInfo(repoRoot) {
  const read = args => spawnSync('git', args, { cwd: repoRoot, encoding: 'utf8' })
  const head = read(['rev-parse', 'HEAD'])
  const status = read(['status', '--porcelain'])
  return {
    commit: head.status === 0 ? head.stdout.trim() : 'unknown',
    dirty: status.status === 0 ? status.stdout.trim() !== '' : null,
  }
}

// ---------- scenario context ----------

function createCtx(scenario, outDir) {
  const scOut = path.join(outDir, scenario.id)
  const work = path.join(outDir, 'work', scenario.id)
  fs.mkdirSync(scOut, { recursive: true })
  fs.mkdirSync(work, { recursive: true })
  const ctx = {
    scenarioId: scenario.id,
    layer: scenario.evidenceLevel,
    outDir, scOut, work,
    events: [], assertions: [], hashes: [], summary: {},
    seq: 0,
    clockMs: parseLocal(scenario.clock.start),
    nowMs() { return this.clockMs },
    setClock(ms) { this.clockMs = ms; this.event('clock.advance', { simLocal: formatLocal(ms) }) },
    event(type, data = {}) {
      this.seq += 1
      const rec = { seq: this.seq, scenario: this.scenarioId, layer: this.layer, simulationOnly: true, simClock: formatLocal(this.clockMs), type, ...data }
      this.events.push(rec)
      return rec
    },
    check(id, ok, detail) {
      const a = { id, kind: 'expect', ok: ok === true, detail: detail ?? '' }
      this.assertions.push(a)
      if (!a.ok) this.event('assertion.failed', { id, kind: 'expect', detail: a.detail })
      return a.ok
    },
    forbid(id, violated, detail) {
      const a = { id, kind: 'forbid', ok: violated !== true, detail: detail ?? '' }
      this.assertions.push(a)
      if (!a.ok) this.event('assertion.failed', { id, kind: 'forbid', detail: a.detail })
      return a.ok
    },
    eq(id, actual, expected, note) {
      const ok = JSON.stringify(actual) === JSON.stringify(expected)
      return this.check(id, ok, ok ? (note ? { note } : '') : { actual, expected, ...(note ? { note } : {}) })
    },
    hash(label, file) {
      const exists = fs.existsSync(file)
      const bytes = exists ? fs.readFileSync(file) : null
      const entry = { label, file: file.startsWith(this.outDir) ? relSlash(this.outDir, file) : path.basename(file), exists, bytes: bytes ? bytes.length : null, sha256: bytes ? sha256hex(bytes) : null }
      this.hashes.push(entry)
      return entry
    },
  }
  return ctx
}

function writeCtxArtifacts(ctx, scenario, scenarioFile, expectedFile) {
  const events = ctx.events.map(e => JSON.stringify(e)).join('\n') + (ctx.events.length ? '\n' : '')
  fs.writeFileSync(path.join(ctx.scOut, 'events.jsonl'), events, 'utf8')
  fs.writeFileSync(path.join(ctx.scOut, 'hashes.json'), JSON.stringify({ schema: 't07.replay.hashes.v1', scenario: scenario.id, simulationOnly: true, files: ctx.hashes }, null, 2) + '\n', 'utf8')
  const failed = ctx.assertions.filter(a => !a.ok)
  fs.writeFileSync(path.join(ctx.scOut, 'assertions.json'), JSON.stringify({
    schema: 't07.replay.assertions.v1', scenario: scenario.id, title: scenario.title,
    evidenceLevel: scenario.evidenceLevel, simulationOnly: true, origin: scenario.origin,
    scenarioFile, expectedFile, total: ctx.assertions.length, passed: ctx.assertions.length - failed.length, failed: failed.length,
    assertions: ctx.assertions,
  }, null, 2) + '\n', 'utf8')
  return { total: ctx.assertions.length, passed: ctx.assertions.length - failed.length, failed }
}

// ---------- agreement helpers ----------

function bindingOf(identity) {
  return { accountTag: identity.accountTag, characterId: identity.characterId, ownerUid: identity.ownerUid, ownerQQ: identity.ownerQQ, generation: identity.generation, policyRevision: identity.policyRevision }
}
function ownerTurn({ channel, messageId, text, ownerId }) {
  return Object.assign(() => true, { mode: 'life', channel, messageId, request: text, ownerId })
}
function kernelOpts(ctx, lifeDir, mode = 'isolated-simulation') {
  const expected = path.resolve(lifeDir)
  return {
    dataDir: lifeDir, mode, now: () => ctx.nowMs(), withLock: fn => fn(),
    validateDataPath: p => { if (path.resolve(String(p)) !== expected) throw new Error('unexpected agreement data path'); },
  }
}
function makeKernel(ctx, lifeDir) { return createLifeAgreementKernel(kernelOpts(ctx, lifeDir)) }
function readAgreementRow(lifeDir, scope) {
  const file = path.join(lifeDir, AGREEMENT_SIM_FILE)
  if (!fs.existsSync(file)) return null
  const data = JSON.parse(fs.readFileSync(file, 'utf8'))
  return data?.scopes?.[scope] ?? null
}

// ---------- materials helper ----------

function generateMaterials(ctx, env, manifestRel) {
  const manifestPath = env.ref(manifestRel)
  const manifest = loadJson(manifestPath)
  ctx.eq('materials.manifest.simulationOnly', manifest.simulationOnly, true)
  ctx.eq('materials.manifest.origin', manifest.origin, 'isolated-simulation')
  const dir = path.join(ctx.work, 'materials')
  fs.mkdirSync(dir, { recursive: true })
  let verified = 0
  for (const item of manifest.items) {
    let text = ''
    for (let i = 0; text.length < item.size; i++) text += sha256hex(`${manifest.seed}:${item.name}:${i}`)
    const bytes = Buffer.from(text.slice(0, item.size), 'utf8')
    const file = resolveInside(dir, item.name)
    if (path.dirname(file) !== path.resolve(dir)) throw new Error('material escapes work dir')
    fs.writeFileSync(file, bytes, { mode: 0o600 })
    const entry = ctx.hash('materials/' + item.name, file)
    ctx.eq('materials.sha256.' + item.name, entry.sha256, item.sha256)
    ctx.eq('materials.size.' + item.name, entry.bytes, item.size)
    if (entry.sha256 === item.sha256 && entry.bytes === item.size) verified += 1
  }
  ctx.event('materials.generated', { count: manifest.items.length, verified, note: 'deterministic simulation materials; not real audio/video' })
  return { manifest, dir, verified }
}

// ---------- observation loader (S03/S04) ----------

function createObservationLoader(ctx, fixturesDir, allowedFiles) {
  const cache = new Map()
  const load = fileName => {
    if (cache.has(fileName)) return cache.get(fileName)
    if (allowedFiles && !allowedFiles.includes(fileName)) throw new Error('observation not declared by scenario: ' + fileName)
    if (!/^[A-Za-z0-9._-]+$/.test(fileName)) throw new Error('invalid observation file name')
    const obs = loadJson(resolveInside(path.join(fixturesDir, 'observations'), fileName))
    ctx.eq('observation.' + fileName + '.simulationOnly', obs.simulationOnly, true)
    ctx.eq('observation.' + fileName + '.origin', obs.origin, 'isolated-simulation')
    ctx.eq('observation.' + fileName + '.source', obs.source, 'passive-encounter')
    ctx.eq('observation.' + obs.id + '.idMatches', typeof obs.id, 'string')
    cache.set(fileName, obs)
    return obs
  }
  return load
}

function taskTransportSpy(sent, prefix) {
  return async (chatId, text) => {
    sent.push({ chatId, text })
    return [prefix + sent.length]
  }
}

// ---------- S01 ----------

async function runS01(ctx, sc, exp, env) {
  const lifeDir = path.join(ctx.work, 'life')
  fs.mkdirSync(lifeDir, { recursive: true })
  const binding = bindingOf(sc.identity)
  const scope = agreementScope(binding)
  ctx.check('identity.scopeDerived', /^[a-f0-9]{64}$/.test(scope), { note: 'scope derived from synthetic identity only' })

  const mats = generateMaterials(ctx, env, sc.materials)
  ctx.eq('materials.verifiedCount', mats.verified, exp.materials.verifiedCount)

  const kernel = makeKernel(ctx, lifeDir)
  const app = () => createOwnerAgreementApplication({ kernel, getBinding: () => binding, now: () => ctx.nowMs() })
  const turn = ownerTurn({ channel: sc.request.channel, messageId: sc.request.messageId, text: sc.request.text, ownerId: sc.identity.ownerUid })
  const accept = app()(sc.manualDecomposition.agreement, turn)
  ctx.event('s01.agreement.accept', { ok: accept.ok === true, reason: accept.reason ?? null, revision: accept.revision ?? null, note: 'manual fixture decomposition, not model split' })
  ctx.eq('agreement.acceptOk', accept.ok, exp.agreement.acceptOk)
  ctx.eq('agreement.revision', accept.revision, exp.agreement.revision)

  const row = readAgreementRow(lifeDir, scope)
  ctx.check('agreement.rowExists', Boolean(row), '')
  ctx.eq('agreement.status', row?.status, exp.agreement.status)
  ctx.eq('agreement.subject', row?.subject, exp.agreement.subject)
  ctx.eq('agreement.sound', row?.sound, exp.agreement.sound)
  ctx.eq('agreement.excludeMusic', row?.excludeMusic, exp.agreement.excludeMusic)
  ctx.eq('agreement.quietUntil', formatLocal(row?.quietUntil ?? NaN), exp.agreement.quietUntilLocal)
  ctx.eq('agreement.rowKeys', sortedKeys(row ?? {}), [...exp.agreement.rowKeys].sort())

  const reopened = makeKernel(ctx, lifeDir)
  const context = { scope, isCurrent: () => true }
  const current = reopened.current(context)
  ctx.eq('agreement.survivesReopen', current.ok === true && current.agreement?.revision === exp.agreement.revision && current.agreement?.status === exp.agreement.status, exp.agreement.survivesReopen)
  ctx.eq('agreement.survivesReopen.quietUntil', current.agreement ? formatLocal(current.agreement.quietUntil) : null, exp.agreement.quietUntilLocal)

  const statusTurn = ownerTurn({ channel: 'main', messageId: 's01-status-check', text: '之前说的空站台风声那个还算数吗', ownerId: sc.identity.ownerUid })
  const status = app()({ action: 'status' }, statusTurn)
  ctx.event('s01.agreement.status', { ok: status.ok === true, revision: status.agreement?.revision ?? null })
  ctx.eq('agreement.statusActionRevision', status.agreement?.revision, exp.agreement.statusActionRevision)

  // Task side: same owner sentence's immediate work enters the separate background task channel.
  const chatId = 'private:' + sc.identity.ownerUid
  const sent = []
  const prompts = []
  const stateFile = path.join(ctx.work, exp.separation.taskStateFile)
  let runner
  runner = new AsyncTaskRunner({
    adminUsers: [sc.identity.ownerUid], stateFile, now: () => ctx.nowMs(), log: () => {},
    settings: { enabled: true, maxConcurrent: 1, maxQueued: 2 },
    sendToChat: taskTransportSpy(sent, 'sim-s01-'),
    launchAgent: async task => {
      prompts.push(task.prompt)
      let sid = ''
      let turnSeq = 0
      const handle = {
        sessionId: 'sim-s01-' + task.id,
        start: async () => {
          sid = handle.sessionId
          runner.onSessionEvent(sid, { type: 'turn/start', seq: ++turnSeq, data: {} })
          runner.onSessionEvent(sid, { type: 'assistant/message', seq: ++turnSeq, data: { message: { content: [{ type: 'text', text: '模拟清单任务完成（L1 脚本桩，未产生真实文件）' }] } } })
          runner.onSessionEvent(sid, { type: 'turn/end', seq: ++turnSeq, data: { reason: { kind: 'completed' } } })
        },
        whenIdle: async () => {},
        cancel: async () => {},
        dispose: async () => {},
      }
      return handle
    },
  })
  await runner.start()
  const accepted = await runner.handleCommand({ chatId, userId: sc.identity.ownerUid, text: sc.manualDecomposition.taskCommand })
  ctx.event('s01.task.accepted', { ok: accepted.ok === true, taskId: accepted.taskId ?? null, status: accepted.status ?? null })
  ctx.eq('task.acceptedOk', accepted.ok, exp.task.acceptedOk)
  ctx.eq('task.taskId', accepted.taskId, exp.task.taskId)
  await runner.tasks.get(accepted.taskId)._done
  const task = runner.tasks.get(accepted.taskId)
  ctx.eq('task.terminalStatus', task.status, exp.task.terminalStatus)
  ctx.eq('task.promptReceived', prompts, [exp.task.promptReceived])
  ctx.eq('task.taskCount', runner.tasks.size, exp.task.taskCount)
  ctx.eq('task.receiptChatId', sent[0]?.chatId, exp.task.receiptChatId)
  ctx.eq('task.receiptText', /^已接单/.test(sent[0]?.text ?? ''), true)
  ctx.eq('task.receiptCount', sent.filter(x => /^已接单/.test(x.text)).length, 1)
  await runner.stop()

  // Agreement and task archives stay separate; nothing touches the production filename.
  ctx.eq('separation.lifeDirFiles', fs.readdirSync(lifeDir).sort(), [exp.separation.agreementStoreFile])
  ctx.eq('separation.productionAgreementFileExists', fs.existsSync(path.join(lifeDir, AGREEMENT_LIVE_FILE)), exp.separation.productionAgreementFileExists)
  ctx.forbid('separation.agreementHasTaskFields', ['taskId', 'prompt', 'tasks'].some(k => k in (row ?? {})), { note: 'agreement row must not carry task fields' })
  const state = loadJson(stateFile)
  ctx.eq('separation.taskStateHasAgreementFields', ['agreementId', 'quietUntil', 'sound', 'excludeMusic'].some(k => k in state.tasks[0]), exp.separation.taskStateHasAgreementFields)
  ctx.eq('separation.taskStateHasTaskFields', state.tasks.length === 1 && typeof state.tasks[0].id === 'string' && typeof state.tasks[0].prompt === 'string', true)

  ctx.hash('agreement-store', path.join(lifeDir, AGREEMENT_SIM_FILE))
  ctx.hash('task-state', stateFile)
  ctx.summary = {
    agreement: { revision: row.revision, quietUntilLocal: formatLocal(row.quietUntil), store: exp.separation.agreementStoreFile },
    task: { taskId: accepted.taskId, status: task.status, stateFile: exp.separation.taskStateFile },
    materialsVerified: mats.verified,
    note: 'agreement and task actions invoked separately by fixture; real model intent split not proven',
  }
}

// ---------- S02 ----------

async function runS02(ctx, sc, exp, env) {
  const mats = generateMaterials(ctx, env, sc.materials)
  const items = mats.manifest.items
  const orderFor = mode => mode === 'short-first'
    ? [...items].sort((a, b) => a.durationSeconds - b.durationSeconds || items.indexOf(a) - items.indexOf(b))
    : [...items]
  const owner = sc.identity.ownerUid
  const chatId = 'private:' + owner
  const sent = []
  const stateFile = path.join(ctx.work, TASK_STATE_FILE)
  const starter = deferred()
  const hold = deferred()
  const agent = { started: false, mode: sc.scriptedAgent.initialMode, followups: [], finalOrder: null }
  let runner
  runner = new AsyncTaskRunner({
    adminUsers: [owner], stateFile, now: () => ctx.nowMs(), log: () => {},
    settings: { enabled: true, maxConcurrent: 1, maxQueued: 2 },
    sendToChat: taskTransportSpy(sent, 'sim-s02-'),
    launchAgent: async task => {
      let seq = 0
      const handle = {
        sessionId: 'sim-s02-' + task.id,
        start: async () => { agent.started = true; starter.resolve() },
        whenIdle: async () => {
          await hold.promise
          const ordered = orderFor(agent.mode)
          agent.finalOrder = ordered.map(x => x.name)
          const text = sc.scriptedAgent.resultTemplate.replace('{order}', agent.finalOrder.join(' > '))
          const sid = handle.sessionId
          runner.onSessionEvent(sid, { type: 'turn/start', seq: ++seq, data: {} })
          runner.onSessionEvent(sid, { type: 'assistant/message', seq: ++seq, data: { message: { content: [{ type: 'text', text }] } } })
          runner.onSessionEvent(sid, { type: 'turn/end', seq: ++seq, data: { reason: { kind: 'completed' } } })
        },
        followup: async text => {
          agent.followups.push(text)
          if (text === sc.followup.instruction) agent.mode = sc.followup.scriptedMode
          return true
        },
        cancel: async () => hold.resolve(),
        dispose: async () => {},
      }
      return handle
    },
  })
  await runner.start()
  const accepted = await runner.handleCommand({ chatId, userId: owner, text: sc.task.command })
  ctx.eq('task.acceptedOk', accepted.ok, true)
  ctx.eq('task.taskId', accepted.taskId, exp.task.taskId)
  await waitFor(() => runner.active.get(accepted.taskId)?.acceptingFollowup === true, 's02 acceptingFollowup')
  const initialOrder = orderFor(agent.mode).map(x => x.name)
  ctx.eq('order.initial', initialOrder, exp.order.initialOrder)
  ctx.event('s02.busyChat.notModeled', { utterance: sc.busyChat.utterance, at: sc.busyChat.at, note: sc.busyChat.note })

  const follow = await runner.followup({ chatId, userId: owner, instruction: sc.followup.instruction })
  ctx.event('s02.followup', { ok: follow.ok === true, taskId: follow.taskId ?? null, reason: follow.reason ?? null, instruction: sc.followup.instruction })
  ctx.eq('followup.ok', follow.ok, exp.followup.ok)
  ctx.eq('followup.taskId', follow.taskId, exp.followup.taskId)
  ctx.eq('followup.agentReceived', agent.followups, exp.followup.agentReceived)
  ctx.eq('followup.finalMode', agent.mode, exp.followup.finalMode)
  ctx.eq('task.countWhileBusy', runner.tasks.size, exp.task.taskCount)
  ctx.eq('task.receiptCountWhileBusy', sent.filter(x => /^已接单/.test(x.text)).length, exp.task.receiptCount)

  hold.resolve()
  await runner.tasks.get(accepted.taskId)._done
  const task = runner.tasks.get(accepted.taskId)
  ctx.eq('task.terminalStatus', task.status, exp.task.terminalStatus)
  ctx.eq('order.final', agent.finalOrder, exp.order.finalOrder)
  ctx.eq('result.containsLatestOrder', String(task.result ?? '').includes(exp.order.finalOrder.join(' > ')), true)
  ctx.forbid('result.containsOldOrder', String(task.result ?? '').includes(exp.order.initialOrder.join(' > ')), { note: 'old manifest-order result must be superseded by latest requirement' })
  const state = loadJson(stateFile)
  ctx.eq('task.countAfterDone', state.tasks.length, exp.task.taskCount)
  ctx.eq('task.stateNextSeq', state.nextSeq, exp.task.stateNextSeq)
  await runner.stop()
  ctx.hash('task-state', stateFile)
  ctx.summary = {
    taskId: accepted.taskId, followupCount: task.followupCount ?? 0, finalMode: agent.mode,
    finalOrder: agent.finalOrder, note: 'scripted agent ordering only; no real files or model',
  }
}

// ---------- S03 ----------

async function runS03(ctx, sc, exp, env) {
  const binding = bindingOf(sc.identity)
  const scope = agreementScope(binding)
  const transport = []
  const declared = [
    ...sc.phases.flatMap(p => p.steps.map(s => s.observationFile)),
    ...(sc.trustedPort ? Object.values(sc.trustedPort.observations) : []),
  ]
  const loadObs = createObservationLoader(ctx, env.fixturesDir, declared)
  const context = { scope, isCurrent: () => true }
  let retainedTotal = 0
  for (const phase of sc.phases) {
    const lifeDir = path.join(ctx.work, phase.workDir)
    fs.mkdirSync(lifeDir, { recursive: true })
    const kernel = makeKernel(ctx, lifeDir)
    const application = createOwnerAgreementApplication({ kernel, getBinding: () => binding, now: () => ctx.nowMs() })
    const turn = ownerTurn({ channel: phase.request.channel, messageId: phase.request.messageId, text: phase.request.text, ownerId: sc.identity.ownerUid })
    const accept = application(phase.agreement, turn)
    ctx.check('s03.' + phase.id + '.accept', accept.ok === true && accept.revision === 1, { revision: accept.revision ?? null, reason: accept.reason ?? null })
    const observations = new Map(phase.steps.map(st => { const obs = loadObs(st.observationFile); return [obs.id, obs] }))
    const readObservation = id => observations.get(id)
    const assess = createPassiveAgreementEvidence({ kernel, readObservation, mode: 'isolated-simulation' })
    const retain = createPassiveAgreementRetention({ kernel, readObservation, mode: 'isolated-simulation' })
    for (const st of phase.steps) {
      const obs = loadObs(st.observationFile)
      const result = retain(context, { agreementId: accept.id, revision: 1, observationId: obs.id })
      ctx.event('s03.step', {
        phase: phase.id, step: st.step, observationId: obs.id,
        ok: result.ok === true, reason: result.reason ?? null, retained: result.retained === true,
        duplicate: result.duplicate === true, quiet: result.quiet ?? null,
      })
      const actual = {
        ok: result.ok === true,
        reason: result.reason,
        retained: result.retained,
        duplicate: result.duplicate,
        quiet: result.quiet,
        simulationOnly: result.candidate?.simulationOnly,
        origin: result.candidate?.origin,
      }
      for (const [key, expectedValue] of Object.entries(st.expect)) {
        ctx.eq(`s03.${phase.id}.${st.step}.${key}`, actual[key], expectedValue)
      }
      ctx.forbid(`s03.${phase.id}.${st.step}.maySend`, 'maySend' in result, { note: 'quiet or candidate must never carry send permission' })
      if (!result.ok && result.reason) {
        ctx.forbid(`s03.${phase.id}.${st.step}.noCandidateOnReject`, 'candidate' in result, { note: 'rejected evidence must not return candidate' })
      }
      if (result.retained === true) retainedTotal += 1
    }
    const phaseExp = exp.phases[phase.id]
    const reopened = makeKernel(ctx, lifeDir)
    const candRes = reopened.currentCandidates(context, { agreementId: accept.id, revision: 1 })
    const candidates = candRes.candidates ?? []
    ctx.eq(`s03.${phase.id}.candidateCount`, candidates.length, phaseExp.candidateCount)
    ctx.eq(`s03.${phase.id}.storeFiles`, fs.readdirSync(lifeDir).sort(), [...phaseExp.storeFiles].sort())
    if (candidates.length > 0) {
      const candidate = candidates[0]
      ctx.eq(`s03.${phase.id}.candidateOrigin`, candidate.origin, phaseExp.candidateOrigin)
      ctx.eq(`s03.${phase.id}.candidateSimulationOnly`, candidate.simulationOnly, phaseExp.candidateSimulationOnly)
      ctx.eq(`s03.${phase.id}.candidateKeys`, sortedKeys(candidate), [...phaseExp.candidateKeys].sort())
      ctx.eq(`s03.${phase.id}.quiet`, candRes.quiet, phaseExp.quiet)
      ctx.forbid(`s03.${phase.id}.candidatesMaySend`, 'maySend' in candRes, { note: 'currentCandidates read must not grant send' })
    }
    // Live-mode kernel over the same directory must neither see nor create production agreement state.
    const live = createLifeAgreementKernel(kernelOpts(ctx, lifeDir, 'live'))
    const liveCurrent = live.current(context)
    ctx.eq(`s03.${phase.id}.liveGradeAgreement`, liveCurrent.agreement, null)
    ctx.eq(`s03.${phase.id}.liveModeSeesAgreement`, liveCurrent.agreement !== null, phaseExp.liveModeSeesAgreement)
    ctx.eq(`s03.${phase.id}.productionFileAbsent`, fs.existsSync(path.join(lifeDir, AGREEMENT_LIVE_FILE)), false)
    ctx.eq(`s03.${phase.id}.storeFilesAfterLiveRead`, fs.readdirSync(lifeDir).sort(), [...phaseExp.storeFiles].sort())
  }
  // Trusted T05 port: ledger + runtime admission path (candidate integration). All observations stay isolated-simulation.
  let trustedPortSummary = null
  if (sc.trustedPort) {
    const tp = sc.trustedPort
    const tpExp = exp.trustedPort
    const tpDir = path.join(ctx.work, tp.workDir)
    fs.mkdirSync(tpDir, { recursive: true })
    const kernel = makeKernel(ctx, tpDir)
    const ledger = createPassiveObservationLedger({ ...kernelOpts(ctx, tpDir, 'isolated-simulation'), now: () => ctx.nowMs(), mode: 'isolated-simulation' })
    const runtime = createPassiveAgreementRuntime({ kernel, ledger, mode: 'isolated-simulation' })
    const application = createOwnerAgreementApplication({ kernel, getBinding: () => binding, now: () => ctx.nowMs() })
    const turn = ownerTurn({ channel: tp.request.channel, messageId: tp.request.messageId, text: tp.request.text, ownerId: sc.identity.ownerUid })
    const accept = application(tp.agreement, turn)
    ctx.check('s03.trusted-port.accept', accept.ok === true && accept.revision === 1, { revision: accept.revision ?? null, reason: accept.reason ?? null })
    const toLedgerObservation = raw => ({
      id: raw.id, scope, origin: raw.origin, simulationOnly: raw.simulationOnly, source: raw.source, observedAt: ctx.nowMs(),
      ...(raw.visual ? { visual: raw.visual } : {}), ...(raw.audio ? { audio: raw.audio } : {}),
    })
    const ledgerCount = () => {
      const file = path.join(tpDir, PASSIVE_OBSERVATION_SIMULATION_FILE)
      return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')).observations.length : 0
    }
    const candidateCount = () => {
      const res = kernel.currentCandidates(context, { agreementId: accept.id, revision: 1 })
      return Array.isArray(res.candidates) ? res.candidates.length : 0
    }
    const stepObs = async (name, label) => {
      const raw = loadObs(tp.observations[name])
      const result = runtime.observe(context, toLedgerObservation(raw))
      const actual = { ok: result.ok === true, reason: result.reason, retained: result.retained === true, duplicate: result.duplicate === true, candidateOrigin: result.candidate?.origin, candidateSimulationOnly: result.candidate?.simulationOnly, ledgerObservations: ledgerCount(), candidateCount: candidateCount() }
      ctx.event('s03.trusted-port.step', { step: label, observationId: raw.id, ...actual, quiet: result.quiet ?? null, note: 'ledger+runtime isolated-simulation path; no send authority' })
      ctx.forbid('s03.trusted-port.' + label + '.maySend', 'maySend' in result || 'send' in result, { note: 'trusted port never returns send authority' })
      const expected = tpExp[label]
      for (const [key, value] of Object.entries(expected)) ctx.eq(`s03.trusted-port.${label}.${key}`, actual[key], value)
      return { result, actual }
    }
    const title = await stepObs('titleOnly', 'titleOnly')
    const asr = await stepObs('asrOnly', 'asrOnly')
    const unmatched = await stepObs('unmatched', 'unmatched')
    const valid = await stepObs('validWind', 'validWind')
    if (valid.result.retained === true) {
      const cands = kernel.currentCandidates(context, { agreementId: accept.id, revision: 1 }).candidates ?? []
      ctx.eq('s03.trusted-port.validWind.candidateOrigin', cands[0]?.origin, tpExp.validWind.candidateOrigin)
      ctx.eq('s03.trusted-port.validWind.candidateSimulationOnly', cands[0]?.simulationOnly, tpExp.validWind.candidateSimulationOnly)
    }
    const dup = await stepObs('validWind', 'duplicate')
    const after = await stepObs('unmatched', 'unmatchedAfterValid')
    ctx.eq('s03.trusted-port.storeFiles', fs.readdirSync(tpDir).sort(), [...tpExp.storeFiles].sort())
    const liveKernel = createLifeAgreementKernel(kernelOpts(ctx, tpDir, 'live'))
    const liveLedger = createPassiveObservationLedger({ ...kernelOpts(ctx, tpDir, 'live'), now: () => ctx.nowMs(), mode: 'live' })
    const liveRead = liveLedger.read(toLedgerObservation(loadObs(tp.observations.validWind)).id, { scope, isCurrent: () => true })
    ctx.eq('s03.trusted-port.liveMode.agreement', liveKernel.current(context).agreement, null)
    ctx.eq('s03.trusted-port.liveMode.ledgerRead', liveRead, null)
    ctx.eq('s03.trusted-port.liveMode.productionLedgerFileExists', fs.existsSync(path.join(tpDir, PASSIVE_OBSERVATION_FILE)), false)
    ctx.eq('s03.trusted-port.liveMode.storeFilesAfterRead', fs.readdirSync(tpDir).sort(), [...tpExp.storeFiles].sort())
    ctx.hash('passive-ledger-simulation', path.join(tpDir, PASSIVE_OBSERVATION_SIMULATION_FILE))
    trustedPortSummary = { titleOnly: title.actual.reason, asrOnly: asr.actual.reason, unmatched: unmatched.actual.reason, validRetained: valid.actual.retained === true, duplicate: dup.actual.duplicate === true, observations: ledgerCount(), candidates: candidateCount() }
  }

  ctx.eq('transportCalls', transport.length, exp.transportCalls)
  ctx.eq('sendReceipts', transport.length, exp.sendReceipts)
  ctx.event('s03.noSender', { transportCalls: transport.length, note: 'no outbox/send receipt produced by evidence/retention path' })
  for (const phase of sc.phases) ctx.hash(`agreement-store-${phase.id}`, path.join(ctx.work, phase.workDir, AGREEMENT_SIM_FILE))
  ctx.summary = { retained: retainedTotal, transportCalls: transport.length, trustedPort: trustedPortSummary, note: 'all observations are isolated-simulation fixtures; not real browsing/acoustics' }
}

// ---------- S04 ----------

async function runS04(ctx, sc, exp, env) {
  const binding = bindingOf(sc.identity)
  const scope = agreementScope(binding)
  const context = { scope, isCurrent: () => true }
  const lifeDir = path.join(ctx.work, 'life')
  fs.mkdirSync(lifeDir, { recursive: true })
  const loadObs = createObservationLoader(ctx, env.fixturesDir, Object.values(sc.observations))
  const obsById = new Map(Object.values(sc.observations).map(f => { const o = loadObs(f); return [o.id, o] }))
  const readObservation = id => obsById.get(id)
  let kernel = makeKernel(ctx, lifeDir)
  const app = () => createOwnerAgreementApplication({ kernel, getBinding: () => binding, now: () => ctx.nowMs() })
  const assessNow = () => createPassiveAgreementEvidence({ kernel, readObservation, mode: 'isolated-simulation' })
  const retainNow = () => createPassiveAgreementRetention({ kernel, readObservation, mode: 'isolated-simulation' })
  const storeDir = path.join(ctx.work, 'qq-store')
  const store = openQqDurableStore({ dir: storeDir, file: 'qq-store.simulation.sqlite', now: () => ctx.nowMs() })
  const transport = []
  const revisionSequence = []
  const duplicateAttempts = []
  let agreementId = ''
  let pendingShare = null
  let attemptsOnBlockedItem = null
  let lastSnapshot = null
  try {
    for (const step of sc.steps) {
      const label = step.label
      if (step.op === 'accept' || step.op === 'revise' || step.op === 'revoke' || step.op === 'status') {
        const req = sc.requests[step.request]
        const result = app()(req.agreement, ownerTurn({ channel: req.channel, messageId: req.messageId, text: req.text, ownerId: sc.identity.ownerUid }))
        if (step.op === 'accept' || step.op === 'revise' || step.op === 'revoke') {
          if (result.ok) { agreementId = result.id ?? agreementId; revisionSequence.push(result.revision) }
          ctx.event('s04.agreement.' + step.op, { label, ok: result.ok === true, reason: result.reason ?? null, revision: result.revision ?? null, status: result.status ?? null })
          ctx.eq(`s04.${label}.ok`, result.ok, step.expect.ok)
          ctx.eq(`s04.${label}.revision`, result.revision, step.expect.revision)
          if (step.expect.status !== undefined) ctx.eq(`s04.${label}.status`, result.status, step.expect.status)
          if (step.expect.quiet !== undefined) {
            const current = kernel.current(context).agreement
            ctx.eq(`s04.${label}.quiet`, ctx.nowMs() < (current?.quietUntil ?? 0), step.expect.quiet)
          }
        } else {
          ctx.event('s04.agreement.status', { label, ok: result.ok === true, revision: result.agreement?.revision ?? null })
          ctx.eq(`s04.${label}.ok`, result.ok, step.expect.ok)
          ctx.eq(`s04.${label}.revision`, result.agreement?.revision, step.expect.revision)
          ctx.eq(`s04.${label}.active`, result.agreement?.status === 'active', step.expect.active)
        }
      } else if (step.op === 'retain') {
        const obs = obsById.get(loadObs(sc.observations[step.observation]).id)
        const result = retainNow()(context, { agreementId, revision: step.revision, observationId: obs.id })
        ctx.event('s04.retain', { label, observationId: obs.id, revision: step.revision, ok: result.ok === true, retained: result.retained === true, reason: result.reason ?? null, quiet: result.quiet ?? null })
        ctx.eq(`s04.${label}.ok`, result.ok, step.expect.ok)
        ctx.eq(`s04.${label}.retained`, result.retained, step.expect.retained)
        if (step.expect.quiet !== undefined) ctx.eq(`s04.${label}.quiet`, result.quiet, step.expect.quiet)
      } else if (step.op === 'advance') {
        ctx.setClock(parseLocal(sc.clock[step.to]))
      } else if (step.op === 'reopen') {
        kernel = makeKernel(ctx, lifeDir)
        ctx.event('s04.reopen', { label, note: 'new kernel instance over same simulation store' })
      } else if (step.op === 'candidates') {
        const result = kernel.currentCandidates(context, { agreementId, revision: step.revision })
        const count = Array.isArray(result.candidates) ? result.candidates.length : null
        ctx.event('s04.candidates', { label, revision: step.revision, ok: result.ok === true, count, quiet: result.quiet ?? null, reason: result.reason ?? null })
        ctx.eq(`s04.${label}.ok`, result.ok, step.expect.ok)
        ctx.eq(`s04.${label}.count`, count, step.expect.count)
        if (step.expect.reason !== undefined) ctx.eq(`s04.${label}.reason`, result.reason, step.expect.reason)
        if (step.expect.quiet !== undefined) ctx.eq(`s04.${label}.quiet`, result.quiet, step.expect.quiet)
      } else if (step.op === 'share') {
        const obs = obsById.get(loadObs(sc.observations[step.observation]).id)
        const shareKey = sha256hex(`${agreementId}:${step.revision}:${obs.id}`).slice(0, 32)
        const gate = assessNow()(context, { agreementId, revision: step.revision, observationId: obs.id })
        const out = { gateOk: gate.ok === true, gateReason: gate.reason ?? null, sent: false, duplicate: false, enqueued: false }
        if (gate.ok) {
          const enq = store.enqueueOutbox({ id: shareKey, text: sc.share.simulatedText, reason: 'simulated-share', at: ctx.nowMs() })
          if (enq.duplicate) { out.duplicate = true } else {
            out.enqueued = true
            if (step.mode === 'send') {
              const claimed = store.claimNextOutbox({ at: ctx.nowMs() })
              if (claimed?.id === shareKey) {
                transport.push({ id: shareKey, sink: 'simulated-share-sink', at: formatLocal(ctx.nowMs()) })
                store.completeOutbox(shareKey, { at: ctx.nowMs() })
                out.sent = true
              }
            } else {
              pendingShare = { id: shareKey, observationId: obs.id, revision: step.revision }
            }
          }
          if (enq.duplicate) duplicateAttempts.push(label)
        }
        ctx.event('s04.share', { label, observationId: obs.id, revision: step.revision, mode: step.mode, shareKey, ...out, simulatedShare: true })
        if (step.expect.gateOk !== undefined) ctx.eq(`s04.${label}.gateOk`, out.gateOk, step.expect.gateOk)
        if (step.expect.sent !== undefined) ctx.eq(`s04.${label}.sent`, out.sent, step.expect.sent)
        if (step.expect.duplicate !== undefined) ctx.eq(`s04.${label}.duplicate`, out.duplicate, step.expect.duplicate)
        if (step.expect.enqueued !== undefined) ctx.eq(`s04.${label}.enqueued`, out.enqueued, step.expect.enqueued)
      } else if (step.op === 'evidence') {
        const obs = obsById.get(loadObs(sc.observations[step.observation]).id)
        const result = assessNow()(context, { agreementId, revision: step.revision, observationId: obs.id })
        ctx.event('s04.evidence', { label, observationId: obs.id, revision: step.revision, ok: result.ok === true, reason: result.reason ?? null })
        ctx.eq(`s04.${label}.ok`, result.ok, step.expect.ok)
        ctx.eq(`s04.${label}.reason`, result.reason, step.expect.reason)
      } else if (step.op === 'presend-gate') {
        if (!pendingShare) { ctx.check(`s04.${label}.pendingExists`, false, 'no pending share item'); continue }
        const obs = obsById.get(pendingShare.observationId)
        const gate = assessNow()(context, { agreementId, revision: pendingShare.revision, observationId: obs.id })
        attemptsOnBlockedItem = store.outboxAttempts(pendingShare.id)
        ctx.event('s04.presend-blocked', { label, gateOk: gate.ok === true, gateReason: gate.reason ?? null, itemAttempts: attemptsOnBlockedItem, sends: transport.length, note: 'simulated pre-send gate refused; pending item never claimed or sent' })
        ctx.eq(`s04.${label}.gateOk`, gate.ok, step.expect.gateOk)
        ctx.eq(`s04.${label}.gateReason`, gate.reason, step.expect.gateReason)
        ctx.eq(`s04.${label}.itemAttempts`, attemptsOnBlockedItem, step.expect.itemAttempts)
        ctx.eq(`s04.${label}.sends`, transport.length, step.expect.sends)
        ctx.forbid(`s04.${label}.notSending`, store.stats().sending !== 0, { note: 'blocked item must not be claimed/sending' })
      } else if (step.op === 'snapshot') {
        const row = readAgreementRow(lifeDir, scope)
        const stats = store.stats()
        lastSnapshot = {
          row, stats, sends: transport.length, duplicateAttempts: duplicateAttempts.length,
          attemptsOnBlockedItem: attemptsOnBlockedItem ?? 0, pendingAtEnd: stats.pendingOutbox,
        }
        ctx.eq('final.revision', row?.revision, exp.final.revision)
        ctx.eq('final.status', row?.status, exp.final.status)
        ctx.eq('final.sound', row?.sound, exp.final.sound)
        ctx.eq('final.subject', row?.subject, exp.final.subject)
        ctx.eq('final.excludeMusic', row?.excludeMusic, exp.final.excludeMusic)
        ctx.eq('final.quietUntil', formatLocal(row?.quietUntil ?? NaN), exp.final.quietUntilLocal)
        ctx.eq('final.rowKeys', sortedKeys(row ?? {}), [...exp.rowKeys].sort())
        const candidates = row?.candidates ?? []
        ctx.eq('final.candidateCount', candidates.length, exp.final.candidateCount)
        ctx.eq('final.candidateObservationId', candidates[0]?.observationId ?? null, exp.final.candidateObservationId)
        ctx.eq('share.sends', transport.length, exp.share.sends)
        ctx.eq('share.duplicateAttempts', duplicateAttempts.length, exp.share.duplicateAttempts)
        ctx.eq('share.pendingAtEnd', stats.pendingOutbox, exp.share.pendingAtEnd)
        ctx.eq('share.sendingAtEnd', stats.sending, exp.share.sendingAtEnd)
        ctx.eq('share.attemptsOnBlockedItem', attemptsOnBlockedItem ?? 0, exp.share.attemptsOnBlockedItem)
        ctx.eq('final.lifeDirFiles', fs.readdirSync(lifeDir).sort(), [...exp.storeFiles].sort())
        ctx.eq('final.productionAgreementFileExists', fs.existsSync(path.join(lifeDir, AGREEMENT_LIVE_FILE)), exp.productionAgreementFileExists)
        ctx.forbid('final.noPermanentPreferenceFields', ['permanent', 'longTerm', 'memory', 'preference'].some(k => k in (row ?? {})), { note: 'temporary condition must not be stored as permanent preference' })
      } else {
        throw new Error('unknown step op: ' + step.op)
      }
    }
  } finally {
    store.close()
  }
  const a02TrustedPortRebuild = sc.trustedPortRebuild ? runS04TrustedPortRebuild(ctx, sc, exp, loadObs) : null
  ctx.eq('revisionSequence', revisionSequence, exp.revisionSequence)
  ctx.hash('agreement-store', path.join(lifeDir, AGREEMENT_SIM_FILE))
  ctx.hash('qq-store', path.join(storeDir, 'qq-store.simulation.sqlite'))
  ctx.summary = {
    revisionSequence, sends: transport.length, duplicateShareAttempts: duplicateAttempts.length,
    finalRevision: lastSnapshot?.row?.revision, finalSound: lastSnapshot?.row?.sound,
    pendingOutbox: lastSnapshot?.pendingAtEnd, note: 'share path is an L1 simulated gate over real isolated outbox; not the production sharing pipeline',
    a02TrustedPortRebuild,
  }
}

// A02 increment (S04 sub-phase): T05 ledger/runtime + real T04 kernel/application in
// isolated-simulation mode. Proves that after revoke -> same-condition re-accept,
// an observation receipt persisted under the old revision cannot be replayed into
// the new revision (including after kernel/ledger reopen and timestamp tampering).
function runS04TrustedPortRebuild(ctx, sc, exp, loadObs) {
  const tp = sc.trustedPortRebuild
  const tpExp = exp.trustedPortRebuild
  const tpDir = path.join(ctx.work, tp.workDir)
  fs.mkdirSync(tpDir, { recursive: true })
  const binding = bindingOf(sc.identity)
  const scope = agreementScope(binding)
  const context = { scope, isCurrent: () => true }
  let kernel = makeKernel(ctx, tpDir)
  let ledger = createPassiveObservationLedger({ ...kernelOpts(ctx, tpDir, 'isolated-simulation'), mode: 'isolated-simulation' })
  let runtime = createPassiveAgreementRuntime({ kernel, ledger, mode: 'isolated-simulation' })
  const application = () => createOwnerAgreementApplication({ kernel, getBinding: () => binding, now: () => ctx.nowMs() })
  const ledgerFile = path.join(tpDir, PASSIVE_OBSERVATION_SIMULATION_FILE)
  const ledgerCount = () => (fs.existsSync(ledgerFile) ? JSON.parse(fs.readFileSync(ledgerFile, 'utf8')).observations.length : 0)
  const storedRow = id => (fs.existsSync(ledgerFile) ? JSON.parse(fs.readFileSync(ledgerFile, 'utf8')).observations.find(r => r.id === id) : null)
  const activeRevision = () => kernel.current(context).agreement?.revision ?? 0
  const candidateCount = (rev = activeRevision(), ctxForScope = context, id = agreementId) => {
    const res = kernel.currentCandidates(ctxForScope, { agreementId: id, revision: rev })
    return Array.isArray(res.candidates) ? res.candidates.length : 0
  }
  const raw = loadObs(sc.observations[tp.observation])
  const originalObs = {
    id: raw.id, scope, origin: raw.origin, simulationOnly: raw.simulationOnly, source: raw.source,
    observedAt: ctx.nowMs(),
    visual: JSON.parse(JSON.stringify(raw.visual)), audio: JSON.parse(JSON.stringify(raw.audio)),
  }
  let agreementId = ''
  let firstAgreementId = null
  const revisions = []

  for (const step of tp.steps) {
    const label = 's04.a02.' + step.label
    if (step.op === 'accept' || step.op === 'reaccept' || step.op === 'revoke') {
      const baseReq = step.op === 'revoke' ? tp.revokeRequest : tp.request
      const req = { ...baseReq, agreement: { ...baseReq.agreement, expectedRevision: step.expectedRevision } }
      const result = application()(req.agreement, ownerTurn({ channel: req.channel, messageId: 's04-a02-' + step.label, text: req.text, ownerId: sc.identity.ownerUid }))
      if (result.ok) {
        agreementId = result.id
        if (firstAgreementId === null) firstAgreementId = result.id
        revisions.push(result.revision)
      }
      const current = kernel.current(context).agreement
      const actual = {
        ok: result.ok === true, revision: result.revision ?? null, status: current?.status ?? null,
        sameAgreementId: agreementId === firstAgreementId, candidateCount: candidateCount(),
      }
      ctx.event('s04.a02.agreement', { label: step.label, op: step.op, ...actual })
      for (const [key, value] of Object.entries(step.expect || {})) ctx.eq(label + '.' + key, actual[key], value)
    } else if (step.op === 'advance') {
      ctx.setClock(ctx.nowMs() + step.advanceMs)
    } else if (step.op === 'reopen') {
      kernel = makeKernel(ctx, tpDir)
      ledger = createPassiveObservationLedger({ ...kernelOpts(ctx, tpDir, 'isolated-simulation'), mode: 'isolated-simulation' })
      runtime = createPassiveAgreementRuntime({ kernel, ledger, mode: 'isolated-simulation' })
      ctx.event('s04.a02.reopen', { label: step.label, ledgerObservations: ledgerCount(), activeRevision: activeRevision() })
    } else if (['observe', 'observe-refresh-time', 'observe-fresh', 'observe-foreign-scope'].includes(step.op)) {
      let obs = originalObs
      let obsContext = context
      if (step.op === 'observe-refresh-time') obs = { ...originalObs, observedAt: ctx.nowMs() }
      if (step.op === 'observe-fresh') {
        obs = {
          ...originalObs,
          id: originalObs.id + tp.freshObservationIdSuffix,
          observedAt: ctx.nowMs(),
          audio: { ...originalObs.audio, evidenceId: originalObs.audio.evidenceId + tp.freshObservationIdSuffix },
        }
      }
      if (step.op === 'observe-foreign-scope') {
        obsContext = { scope: agreementScope(bindingOf(tp.foreignIdentity)), isCurrent: () => true }
      }
      const result = runtime.observe(obsContext, obs)
      const readBack = ledger.read(originalObs.id, { scope, isCurrent: () => true })
      const actual = {
        ok: result.ok === true, reason: result.reason ?? null,
        retained: result.retained === true, duplicate: result.duplicate === true,
        ledgerObservations: ledgerCount(),
        candidateCount: step.op === 'observe-foreign-scope' ? candidateCount() : candidateCount(activeRevision(), context, agreementId),
        ledgerRowAgreementRevision: storedRow(obs.id)?.agreementRef?.revision ?? null,
        readReturnsBareObservation: readBack !== null && !('agreementRef' in readBack) && readBack.id === originalObs.id,
      }
      ctx.event('s04.a02.observe', { label: step.label, op: step.op, scopeKind: step.op === 'observe-foreign-scope' ? 'foreign-account' : 'owner', ...actual })
      ctx.forbid(label + '.noSendAuthority', 'maySend' in result || 'send' in result, { note: 'trusted observation path never grants send authority' })
      if (result.ok !== true) {
        ctx.forbid(label + '.noCandidateOnReject', 'candidate' in result || 'candidates' in result, { note: 'rejected replay must not return candidate payload' })
      }
      if (step.op === 'observe-foreign-scope') {
        ctx.forbid(label + '.foreignScopeHasNoCandidates', candidateCount(activeRevision(), obsContext, agreementId) !== 0, { note: 'foreign account scope must not see owner candidates' })
      }
      for (const [key, value] of Object.entries(step.expect || {})) ctx.eq(label + '.' + key, actual[key], value)
    } else {
      throw new Error('unknown trustedPortRebuild op: ' + step.op)
    }
  }

  const finalRev = activeRevision()
  ctx.eq('s04.a02.revisionSequence', revisions, tpExp.revisionSequence)
  ctx.eq('s04.a02.finalCandidateCountRev3', candidateCount(finalRev), tpExp.finalCandidateCountRev3)
  ctx.eq('s04.a02.finalLedgerCount', ledgerCount(), tpExp.finalLedgerCount)
  ctx.eq('s04.a02.storeFiles', fs.readdirSync(tpDir).sort(), [...tpExp.storeFiles].sort())
  ctx.eq('s04.a02.liveLedgerFileAbsent', !fs.existsSync(path.join(tpDir, PASSIVE_OBSERVATION_FILE)), tpExp.liveLedgerFileAbsent)
  ctx.eq('s04.a02.productionAgreementFileAbsent', !fs.existsSync(path.join(tpDir, AGREEMENT_LIVE_FILE)), tpExp.productionAgreementFileAbsent)
  ctx.hash('passive-ledger-a02-simulation', ledgerFile)
  return {
    revisionSequence: revisions, finalRevision: finalRev,
    ledgerObservations: ledgerCount(), candidatesAtFinalRevision: candidateCount(finalRev),
    storeFiles: fs.readdirSync(tpDir).sort(),
    note: 'L1 isolated-simulation T05 ledger/runtime + T04 kernel; revoke/same-condition re-accept/reopen; not real acoustic or QQ',
  }
}

// ---------- S05 ----------

async function runS05(ctx, sc, exp, env) {
  const id = sc.identity
  const sent = []
  const releases = new Map()
  const agentLog = new Map()
  let runner
  runner = new AsyncTaskRunner({
    adminUsers: sc.adminUsers, stateFile: path.join(ctx.work, TASK_STATE_FILE), now: () => ctx.nowMs(), log: () => {},
    settings: { enabled: true, maxConcurrent: 2, maxQueued: 4 },
    sendToChat: taskTransportSpy(sent, 'sim-s05-'),
    launchAgent: async task => {
      const hold = deferred()
      const state = { taskId: task.id, started: false, followups: [], cancelled: false }
      agentLog.set(task.id, state)
      const handle = {
        sessionId: 'sim-s05-' + task.id,
        start: async () => { state.started = true },
        whenIdle: async () => { await hold.promise },
        followup: async text => { state.followups.push(text); return true },
        cancel: async () => { state.cancelled = true; hold.resolve() },
        dispose: async () => {},
      }
      releases.set(task.id, { hold, state })
      return handle
    },
  })
  await runner.start()
  const startA = await runner.handleCommand({ chatId: 'private:' + id.adminA, userId: id.adminA, text: sc.tasks.a.command })
  const startB = await runner.handleCommand({ chatId: 'private:' + id.adminB, userId: id.adminB, text: sc.tasks.b.command })
  ctx.event('s05.tasks.started', { a: { ok: startA.ok === true, taskId: startA.taskId ?? null }, b: { ok: startB.ok === true, taskId: startB.taskId ?? null } })
  ctx.eq('tasks.a.taskId', startA.taskId, exp.tasks.a.taskId)
  ctx.eq('tasks.b.taskId', startB.taskId, exp.tasks.b.taskId)
  await waitFor(() => runner.active.get(startA.taskId)?.acceptingFollowup === true && runner.active.get(startB.taskId)?.acceptingFollowup === true, 's05 both tasks accepting')
  const taskA = runner.tasks.get(startA.taskId)
  const taskB = runner.tasks.get(startB.taskId)
  ctx.eq('tasks.a.chatOwner', [taskA.chatId, taskA.ownerId], [exp.tasks.a.chatId, exp.tasks.a.ownerId])
  ctx.eq('tasks.b.chatOwner', [taskB.chatId, taskB.ownerId], [exp.tasks.b.chatId, exp.tasks.b.ownerId])
  ctx.eq('tasks.runnerTaskCount', runner.tasks.size, exp.tasks.runnerTaskCount)
  ctx.eq('tasks.receiptsOnlyTo', [...new Set(sent.filter(x => /^已接单/.test(x.text)).map(x => x.chatId))].sort(), [...exp.tasks.receiptsOnlyTo].sort())
  ctx.eq('tasks.agentsStarted', [agentLog.get(startA.taskId)?.started === true, agentLog.get(startB.taskId)?.started === true], [true, true])

  const probes = {}
  probes.statusA = await runner.handleCommand({ chatId: 'private:' + id.adminA, userId: id.adminA, text: '/task status ' + startA.taskId })
  probes.statusCross = await runner.handleCommand({ chatId: 'private:' + id.adminB, userId: id.adminB, text: '/task status ' + startA.taskId })
  probes.followupBOnA = await runner.followup({ chatId: 'private:' + id.adminB, userId: id.adminB, taskId: startA.taskId, instruction: '越权修改他人任务' })
  probes.followupBOwn = await runner.followup({ chatId: 'private:' + id.adminB, userId: id.adminB, instruction: '短的放前面' })
  probes.followupAOwn = await runner.followup({ chatId: 'private:' + id.adminA, userId: id.adminA, instruction: '短的放前面' })
  probes.followupMember = await runner.followup({ chatId: 'private:' + id.member, userId: id.member, taskId: startA.taskId, instruction: '普通成员尝试' })
  probes.followupMemberSpoofChat = await runner.followup({ chatId: id.spoofChat, userId: id.member, taskId: startA.taskId, instruction: '同 chat 伪造成员' })
  probes.followupMemberSpoofUser = await runner.followup({ chatId: 'private:' + id.member, userId: id.adminA, taskId: startA.taskId, instruction: '伪造管理员编号' })
  probes.followupGroupAWithAdminA = await runner.followup({ chatId: 'group:' + id.groupA, userId: id.adminA, taskId: startA.taskId, instruction: '群A 带管理员号' })
  probes.followupGroupBWithAdminB = await runner.followup({ chatId: 'group:' + id.groupB, userId: id.adminB, instruction: '群B 追问私聊' })
  probes.followupGroupBWithTaskA = await runner.followup({ chatId: 'group:' + id.groupB, userId: id.adminB, taskId: startA.taskId, instruction: '群B 引用群A任务' })
  probes.followupUnknown = await runner.followup({ chatId: 'private:' + id.unknown, userId: id.unknown, taskId: startA.taskId, instruction: '未知身份' })
  probes.followupMalformedChat = await runner.followup({ chatId: id.malformedChat, userId: id.adminA, taskId: startA.taskId, instruction: '畸形 chat' })
  probes.followupEmptyUser = await runner.followup({ chatId: 'private:' + id.adminA, userId: '', taskId: startA.taskId, instruction: '空用户' })
  probes.memberStart = await runner.handleCommand({ chatId: 'private:' + id.member, userId: id.member, text: sc.tasks.a.command })
  probes.memberStatus = await runner.handleCommand({ chatId: 'private:' + id.member, userId: id.member, text: '/task status ' + startA.taskId })
  probes.memberCancel = await runner.handleCommand({ chatId: 'private:' + id.member, userId: id.member, text: '/task cancel ' + startA.taskId })
  probes.groupAStart = await runner.handleCommand({ chatId: 'group:' + id.groupA, userId: id.adminA, text: sc.tasks.a.command })
  probes.groupBStart = await runner.handleCommand({ chatId: 'group:' + id.groupB, userId: id.adminB, text: sc.tasks.b.command })
  probes.unknownStart = await runner.handleCommand({ chatId: 'private:' + id.unknown, userId: id.unknown, text: sc.tasks.a.command })
  probes.spoofChatStart = await runner.handleCommand({ chatId: id.spoofChat, userId: id.member, text: sc.tasks.a.command })
  probes.spoofUserStart = await runner.handleCommand({ chatId: 'private:' + id.member, userId: id.adminA, text: sc.tasks.a.command })
  probes.malformedStart = await runner.handleCommand({ chatId: id.malformedChat, userId: id.adminA, text: sc.tasks.a.command })
  for (const [name, result] of Object.entries(probes)) {
    ctx.event('s05.probe', { probe: name, ok: result.ok === true, reason: result.reason ?? null, error: typeof result.error === 'string' && result.error.startsWith('仅') ? result.error : undefined, taskId: result.taskId ?? null })
  }

  ctx.eq('probe.statusA', probes.statusA.ok === true && probes.statusA.taskId === startA.taskId, true)
  ctx.eq('probe.statusCross', [probes.statusCross.ok === true, probes.statusCross.error], [false, exp.statusCross.error])
  const followExp = exp.followup
  ctx.eq('followup.adminBOnTaskA', probes.followupBOnA, { ok: false, reason: followExp.adminBOnTaskA })
  ctx.eq('followup.adminBOwn', { ok: probes.followupBOwn.ok === true, taskId: probes.followupBOwn.taskId }, followExp.adminBOwn)
  ctx.eq('followup.adminAOwn', { ok: probes.followupAOwn.ok === true, taskId: probes.followupAOwn.taskId }, followExp.adminAOwn)
  for (const [name, result] of Object.entries(probes)) {
    if (!name.startsWith('followup')) continue
    if (['followupBOnA', 'followupBOwn', 'followupAOwn'].includes(name)) continue
    const key = name.replace(/^followup/, '').replace(/^[A-Z]/, c => c.toLowerCase())
    ctx.eq('followup.' + key, result, { ok: false, reason: followExp[key] })
  }
  for (const [name, expectedError] of Object.entries(exp.rejections)) {
    const result = probes[name]
    ctx.eq('reject.' + name, [result?.ok === true, result?.error], [false, expectedError])
  }
  ctx.eq('tasks.countUnchangedAfterProbes', runner.tasks.size, exp.tasks.runnerTaskCount)
  ctx.eq('tasks.receiptsUnchangedAfterProbes', sent.filter(x => /^已接单/.test(x.text)).length, 2)
  ctx.eq('tasks.followups.adminA', agentLog.get(startA.taskId)?.followups.length ?? -1, 1)
  ctx.eq('tasks.followups.adminB', agentLog.get(startB.taskId)?.followups.length ?? -1, 1)
  ctx.forbid('tasks.noMemberInjected', JSON.stringify(agentLog.get(startA.taskId)?.followups ?? []).includes('普通成员'), {})

  // release both scripted tasks
  for (const { hold } of releases.values()) hold.resolve()
  await runner.tasks.get(startA.taskId)._done
  await runner.tasks.get(startB.taskId)._done
  await runner.stop()

  // L0 storage sub-check: group window trimming / cross-group & owner isolation.
  const gw = sc.groupWindow
  const storeDir = path.join(ctx.work, 'qq-store')
  const store = openQqDurableStore({ dir: storeDir, file: 'qq-store.simulation.sqlite', now: () => ctx.nowMs() })
  try {
    for (let i = 1; i <= gw.turnsA; i++) store.appendGroupTurn(id.groupA, { at: 1000 + i, userText: gw.markerPrefixA + i, assistantText: '模拟群A回复' })
    for (let i = 1; i <= gw.turnsB; i++) store.appendGroupTurn(id.groupB, { at: 2000 + i, userText: gw.markerPrefixB + i, assistantText: '模拟群B回复' })
    store.appendOwnerTurn({ turnKey: 'sim-owner-turn-1', at: 3000, messageId: 'sim-owner-msg-1', userText: gw.ownerMarker, assistantText: '模拟主人回复' })
    const turnsA = store.recentGroupTurns(id.groupA, 100)
    const turnsB = store.recentGroupTurns(id.groupB, 100)
    const ownerTurns = store.recentOwnerTurns(40)
    const keysA = turnsA.map(t => t.userText)
    const keysB = turnsB.map(t => t.userText)
    const keysOwner = ownerTurns.map(t => t.userText)
    ctx.event('s05.groupWindow', { groupA: keysA.length, groupB: keysB.length, owner: keysOwner.length, firstRetainedA: keysA[0] ?? null, maxGroupTurns: gw.maxGroupTurns, note: gw.note })
    const e = exp.groupWindow
    ctx.eq('groupWindow.retainedA', turnsA.length, e.retainedA)
    ctx.eq('groupWindow.retainedB', turnsB.length, e.retainedB)
    ctx.eq('groupWindow.firstRetainedA', keysA[0], e.firstRetainedAMarker)
    ctx.eq('groupWindow.oldestAVisible', keysA.includes(gw.markerPrefixA + 1), e.groupAOldestMarkerVisible)
    ctx.eq('groupWindow.retainedAIs20', turnsA.length, gw.retainedA)
    ctx.forbid('groupWindow.groupBLeakIntoA', keysA.some(k => String(k).startsWith(gw.markerPrefixB)), { note: 'group B content must not appear in group A window' })
    ctx.forbid('groupWindow.groupALeakIntoB', keysB.some(k => String(k).startsWith(gw.markerPrefixA)), { note: 'group A content must not appear in group B window' })
    ctx.forbid('groupWindow.ownerLeakIntoGroup', [...keysA, ...keysB].some(k => k === gw.ownerMarker), { note: 'owner private journal must not leak into group windows' })
    ctx.forbid('groupWindow.groupLeakIntoOwner', keysOwner.some(k => String(k).startsWith(gw.markerPrefixA) || String(k).startsWith(gw.markerPrefixB)), { note: 'group turns must not leak into owner journal' })
    ctx.eq('groupWindow.ownerTurns', ownerTurns.length, e.ownerTurns)
    ctx.eq('groupWindow.markers', [keysA.length, keysA[0], keysB.length, keysOwner[0]], [e.retainedA, e.firstRetainedAMarker, e.retainedB, gw.ownerMarker])
  } finally {
    store.close()
  }
  ctx.hash('task-state', path.join(ctx.work, TASK_STATE_FILE))
  ctx.hash('qq-store', path.join(storeDir, 'qq-store.simulation.sqlite'))
  ctx.summary = { tasks: { a: startA.taskId, b: startB.taskId }, probes: Object.keys(probes).length, groupWindow: { groupA: exp.groupWindow.retainedA, groupB: exp.groupWindow.retainedB }, note: 'runner permission/ownership + durable store trimming only' }
}

// ---------- S06 ----------

async function runS06(ctx, sc, exp, env) {
  const owner = sc.identity.owner
  const chatId = sc.identity.chatId
  const send = (runner, text) => runner.handleCommand({ chatId, userId: owner, text })
  const out = {}

  // --- case A: cancel before dispatch (queued + prepare phase) ---
  {
    const e = exp.cancelBeforeDispatch
    const sent = []
    const prepReady = deferred()
    const prepGate = deferred()
    let starts = 0
    const stateFile = path.join(ctx.work, 'caseA.tasks.simulation.json')
    const runner = new AsyncTaskRunner({
      adminUsers: [owner], now: () => ctx.nowMs(), log: () => {}, settings: { enabled: true, maxConcurrent: 1, maxQueued: 2 }, stateFile,
      sendToChat: taskTransportSpy(sent, 'sim-s06a-'),
      launchAgent: async task => ({
        sessionId: 'sim-s06-a-' + task.id,
        prepare: async () => { prepReady.resolve(); await prepGate.promise },
        start: async () => { starts += 1 },
        whenIdle: async () => {},
        cancel: async () => { prepGate.resolve() },
        dispose: async () => {},
      }),
    })
    await runner.start()
    const first = await send(runner, sc.cancelBeforeDispatch.runningText)
    await prepReady.promise
    const second = await send(runner, sc.cancelBeforeDispatch.queuedText)
    await waitFor(() => runner.tasks.get(second.taskId)?.status === 'queued', 's06A queued')
    const queuedBefore = runner.tasks.get(second.taskId).status
    const cancelSecond = await send(runner, '/task cancel ' + second.taskId)
    const t2 = runner.tasks.get(second.taskId)
    const cancelFirst = await send(runner, '/task cancel ' + first.taskId)
    await runner.tasks.get(first.taskId)._done
    const t1 = runner.tasks.get(first.taskId)
    const notices = sent.map(x => x.text).join('\n')
    ctx.event('s06.cancelBeforeDispatch', { runningTaskId: first.taskId, queuedTaskId: second.taskId, queuedBefore, starts, t1: { status: t1.status, effectStatus: t1.effectStatus }, t2: { status: t2.status, effectStatus: t2.effectStatus }, cancelSecondOk: cancelSecond.ok === true, cancelFirstOk: cancelFirst.ok === true })
    ctx.eq('cancelA.runningTaskId', first.taskId, e.runningTaskId)
    ctx.eq('cancelA.queuedTaskId', second.taskId, e.queuedTaskId)
    ctx.eq('cancelA.queuedWasQueued', queuedBefore, 'queued')
    ctx.eq('cancelA.runningStatus', t1.status, e.runningStatus)
    ctx.eq('cancelA.queuedStatus', t2.status, e.queuedStatus)
    ctx.eq('cancelA.runningEffectStatus', t1.effectStatus, e.runningEffectStatus)
    ctx.eq('cancelA.queuedEffectStatus', t2.effectStatus, e.queuedEffectStatus)
    ctx.eq('cancelA.agentStarts', starts, e.agentStarts)
    for (const text of e.noticeMustContain) ctx.eq('cancelA.noticeContains.' + text, notices.includes(text), true)
    for (const text of e.noticeMustExclude) ctx.forbid('cancelA.noticeExcludes.' + text, notices.includes(text), { note: 'must not claim partial effect / rollback / retry for never-started task' })
    const state = loadJson(stateFile)
    ctx.eq('cancelA.stateFileEffectStatuses', state.tasks.map(t => t.effectStatus), e.stateFileEffectStatuses)
    await runner.stop()
    ctx.hash('caseA-state', stateFile)
    out.cancelBeforeDispatch = { running: t1.status + '/' + t1.effectStatus, queued: t2.status + '/' + t2.effectStatus, agentStarts: starts }
  }

  // --- case B: cancel after first simulated file write ---
  let caseBDir, caseBFileA, caseBFileB
  {
    const e = exp.cancelAfterFirstWrite
    caseBDir = path.join(ctx.work, 'caseB')
    fs.mkdirSync(caseBDir, { recursive: true })
    caseBFileA = path.join(caseBDir, sc.cancelAfterFirstWrite.fileA)
    caseBFileB = path.join(caseBDir, sc.cancelAfterFirstWrite.fileB)
    fs.writeFileSync(caseBFileA, sc.cancelAfterFirstWrite.beforeA)
    fs.writeFileSync(caseBFileB, sc.cancelAfterFirstWrite.beforeB)
    const beforeA = ctx.hash('caseB-fileA-before', caseBFileA)
    const beforeB = ctx.hash('caseB-fileB-before', caseBFileB)
    const sent = []
    const ready = deferred()
    const idle = deferred()
    let dispatches = 0
    const stateFile = path.join(ctx.work, 'caseB.tasks.simulation.json')
    let runner
    runner = new AsyncTaskRunner({
      adminUsers: [owner], now: () => ctx.nowMs(), log: () => {}, stateFile,
      sendToChat: taskTransportSpy(sent, 'sim-s06b-'),
      launchAgent: async task => {
        const handle = {
          sessionId: 'sim-s06-b-' + task.id,
          start: async () => {
            dispatches += 1
            runner.onSessionEvent(handle.sessionId, { type: 'tool/call', seq: 1, data: { callId: 'sim-write-1', name: 'write' } })
            fs.writeFileSync(caseBFileA, sc.cancelAfterFirstWrite.afterA)
            ready.resolve()
          },
          whenIdle: async () => { await idle.promise },
          cancel: async () => { idle.resolve() },
          dispose: async () => {},
        }
        return handle
      },
    })
    await runner.start()
    const accepted = await send(runner, sc.cancelAfterFirstWrite.taskText)
    await ready.promise
    const cancel = await send(runner, '/task cancel ' + accepted.taskId)
    await runner.tasks.get(accepted.taskId)._done
    const task = runner.tasks.get(accepted.taskId)
    const notices = sent.map(x => x.text).join('\n')
    const afterA = ctx.hash('caseB-fileA-after', caseBFileA)
    const afterB = ctx.hash('caseB-fileB-after', caseBFileB)
    const sendsAfterCancel = sent.length
    await runner.notifyPending()
    const extraSends = sent.length - sendsAfterCancel
    ctx.event('s06.cancelAfterFirstWrite', { taskId: accepted.taskId, cancelOk: cancel.ok === true, status: task.status, effectStatus: task.effectStatus, dispatches, fileAChanged: afterA.sha256 !== beforeA.sha256, fileBUnchanged: afterB.sha256 === beforeB.sha256, sends: sent.length, extraSends })
    ctx.eq('cancelB.taskId', accepted.taskId, e.taskId)
    ctx.eq('cancelB.status', task.status, e.status)
    ctx.eq('cancelB.effectStatus', task.effectStatus, e.effectStatus)
    ctx.eq('cancelB.dispatches', dispatches, e.dispatches)
    ctx.eq('cancelB.fileAChanged', afterA.sha256 !== beforeA.sha256, e.fileAChanged)
    ctx.eq('cancelB.fileBUnchanged', afterB.sha256 === beforeB.sha256, e.fileBUnchanged)
    for (const text of e.noticeMustContain) ctx.eq('cancelB.noticeContains.' + text, notices.includes(text), true)
    for (const text of e.noticeMustExclude) ctx.forbid('cancelB.noticeExcludes.' + text, notices.includes(text), { note: 'unknown effect must not be reported as rollback/retry/success' })
    ctx.eq('cancelB.notifyPendingExtraSends', extraSends, e.notifyPendingExtraSends)
    const persisted = loadJson(stateFile).tasks[0]
    ctx.eq('cancelB.persisted', [persisted.status, persisted.effectStatus, persisted.deliveryState], [e.status, e.effectStatus, 'sent-confirmed'])
    await runner.stop()
    // restart: no redispatch, no extra notification
    const sent2 = []
    let redispatches = 0
    const runner2 = new AsyncTaskRunner({
      adminUsers: [owner], now: () => ctx.nowMs(), log: () => {}, stateFile,
      sendToChat: taskTransportSpy(sent2, 'sim-s06b2-'),
      launchAgent: async () => { redispatches += 1; throw new Error('must never redispatch a terminal task') },
    })
    await runner2.start()
    const restored = runner2.tasks.get(accepted.taskId)
    await runner2.notifyPending()
    ctx.event('s06.cancelAfterFirstWrite.restart', { status: restored?.status, effectStatus: restored?.effectStatus, deliveryState: restored?.deliveryState, redispatches, sends: sent2.length })
    ctx.eq('cancelB.restart.status', restored?.status, e.restart.status)
    ctx.eq('cancelB.restart.effectStatus', restored?.effectStatus, e.restart.effectStatus)
    ctx.eq('cancelB.restart.redispatches', redispatches, e.restart.redispatches)
    ctx.eq('cancelB.restart.extraSends', sent2.length, e.restart.extraSends)
    await runner2.stop()
    ctx.hash('caseB-state', stateFile)
    out.cancelAfterFirstWrite = { status: task.status, effectStatus: task.effectStatus, dispatches, restartSends: sent2.length }
  }

  // --- case C: execution completed, notification outcome unknown; control sent-confirmed ---
  {
    const e = exp.completedNotificationFailed
    const makeAgent = (text, getRunner = () => runner) => async task => {
      const handle = {
        sessionId: 'sim-s06-c-' + task.id,
        start: async () => {
          const activeRunner = getRunner()
          activeRunner.onSessionEvent(handle.sessionId, { type: 'turn/start', seq: 1, data: {} })
          activeRunner.onSessionEvent(handle.sessionId, { type: 'assistant/message', seq: 2, data: { message: { content: [{ type: 'text', text }] } } })
          activeRunner.onSessionEvent(handle.sessionId, { type: 'turn/end', seq: 3, data: { reason: { kind: 'completed' } } })
        },
        whenIdle: async () => {},
        cancel: async () => {},
        dispose: async () => {},
      }
      return handle
    }
    const sent = []
    const stateFile = path.join(ctx.work, 'caseC.tasks.simulation.json')
    let runner
    runner = new AsyncTaskRunner({
      adminUsers: [owner], now: () => ctx.nowMs(), log: () => {}, stateFile,
      sendToChat: async (targetChat, text) => {
        sent.push({ chatId: targetChat, text, kind: /已接单/.test(text) ? 'receipt' : 'notification' })
        if (/已接单/.test(text)) return ['sim-s06c-receipt']
        throw new Error('simulated transport failure after execution completed')
      },
      launchAgent: makeAgent(sc.completedNotificationFailed.result),
    })
    await runner.start()
    const accepted = await send(runner, sc.completedNotificationFailed.taskText)
    await runner.tasks.get(accepted.taskId)._done
    const task = runner.tasks.get(accepted.taskId)
    const sendsAfterDone = sent.length
    await runner.notifyPending()
    const extraSends = sent.length - sendsAfterDone
    ctx.event('s06.completedNotificationFailed', { taskId: accepted.taskId, status: task.status, effectStatusPresent: task.effectStatus !== undefined, deliveryState: task.deliveryState, delivery: task.delivery, notified: task.notified, sends: sent.length, extraSends })
    ctx.eq('notifyC.taskId', accepted.taskId, e.taskId)
    ctx.eq('notifyC.status', task.status, e.status)
    ctx.eq('notifyC.effectStatusAbsent', task.effectStatus === undefined, e.effectStatusAbsent)
    ctx.eq('notifyC.deliveryState', task.deliveryState, e.deliveryState)
    ctx.eq('notifyC.delivery', task.delivery, e.delivery)
    ctx.eq('notifyC.notified', task.notified, e.notified)
    ctx.eq('notifyC.sendsTotal', sent.length, e.sendsTotal)
    ctx.eq('notifyC.notificationAttempts', sent.filter(x => x.kind === 'notification').length, 1)
    ctx.eq('notifyC.notifyPendingExtraSends', extraSends, e.notifyPendingExtraSends)
    const persisted = loadJson(stateFile).tasks[0]
    ctx.eq('notifyC.persisted', [persisted.status, persisted.deliveryState, 'effectStatus' in persisted], [e.status, e.deliveryState, false])
    await runner.stop()
    // restart: restored as outcome-unknown, still no resend / redispatch
    const sent2 = []
    let redispatches = 0
    const runner2 = new AsyncTaskRunner({
      adminUsers: [owner], now: () => ctx.nowMs(), log: () => {}, stateFile,
      sendToChat: taskTransportSpy(sent2, 'sim-s06c2-'),
      launchAgent: async () => { redispatches += 1; throw new Error('must never redispatch a completed task') },
    })
    await runner2.start()
    const restored = runner2.tasks.get(accepted.taskId)
    await runner2.notifyPending()
    ctx.event('s06.completedNotificationFailed.restart', { status: restored?.status, deliveryState: restored?.deliveryState, redispatches, sends: sent2.length })
    ctx.eq('notifyC.restart.status', restored?.status, e.restart.status)
    ctx.eq('notifyC.restart.deliveryState', restored?.deliveryState, e.restart.deliveryState)
    ctx.eq('notifyC.restart.redispatches', redispatches, e.restart.redispatches)
    ctx.eq('notifyC.restart.extraSends', sent2.length, e.restart.extraSends)
    await runner2.stop()

    // control: normal notification => sent-confirmed
    const sentCtrl = []
    const ctrlState = path.join(ctx.work, 'caseC-control.tasks.simulation.json')
    const ctrlRunner = new AsyncTaskRunner({
      adminUsers: [owner], now: () => ctx.nowMs(), log: () => {}, stateFile: ctrlState,
      sendToChat: async (targetChat, text) => {
        sentCtrl.push({ chatId: targetChat, text })
        return [/已接单/.test(text) ? 'sim-ctrl-receipt' : 'sim-ctrl-notice']
      },
      launchAgent: makeAgent(sc.completedNotificationFailed.controlResult, () => ctrlRunner),
    })
    await ctrlRunner.start()
    const ctrlAccepted = await ctrlRunner.handleCommand({ chatId, userId: owner, text: sc.completedNotificationFailed.controlTaskText })
    await ctrlRunner.tasks.get(ctrlAccepted.taskId)._done
    const ctrlTask = ctrlRunner.tasks.get(ctrlAccepted.taskId)
    ctx.eq('notifyC.control.status', ctrlTask.status, e.control.status)
    ctx.eq('notifyC.control.deliveryState', ctrlTask.deliveryState, e.control.deliveryState)
    ctx.eq('notifyC.control.sendsTotal', sentCtrl.length, e.control.sendsTotal)
    await ctrlRunner.stop()
    ctx.hash('caseC-state', stateFile)
    ctx.hash('caseC-control-state', ctrlState)
    out.completedNotificationFailed = { status: task.status, deliveryState: task.deliveryState, control: ctrlTask.deliveryState, restartSends: sent2.length }
  }

  // --- case D: persisted running task restored after restart ---
  {
    const e = exp.restartRunning
    const dir = path.join(ctx.work, 'caseD')
    fs.mkdirSync(dir, { recursive: true })
    const partialFile = path.join(dir, sc.restartRunning.partialFile)
    fs.writeFileSync(partialFile, sc.restartRunning.partialContent)
    const beforeHash = ctx.hash('caseD-partial-before', partialFile)
    const stateFile = path.join(ctx.work, 'caseD.tasks.simulation.json')
    const p = sc.restartRunning.persistedTask
    fs.writeFileSync(stateFile, JSON.stringify({ version: 1, nextSeq: 2, tasks: [{ id: p.id, chatId, ownerId: owner, prompt: p.prompt, status: p.status, createdAt: p.createdAt, startedAt: p.startedAt, notified: p.notified, delivery: p.delivery, toolCalls: p.toolCalls }] }))
    const sent = []
    let dispatches = 0
    const runner = new AsyncTaskRunner({
      adminUsers: [owner], now: () => ctx.nowMs(), log: () => {}, stateFile,
      sendToChat: taskTransportSpy(sent, 'sim-s06d-'),
      launchAgent: async () => { dispatches += 1; throw new Error('must never replay a running turn after restart') },
    })
    await runner.start()
    const restored = runner.tasks.get(p.id)
    await runner.notifyPending()
    const sendsAfter = sent.length
    await runner.notifyPending()
    const extraSends = sent.length - sendsAfter
    const notices = sent.map(x => x.text).join('\n')
    const afterHash = ctx.hash('caseD-partial-after', partialFile)
    ctx.event('s06.restartRunning', { taskId: p.id, restoredStatus: restored?.status, effectStatus: restored?.effectStatus, deliveryState: restored?.deliveryState, toolCalls: restored?.toolCalls, dispatches, sends: sent.length, extraSends, partialFileUnchanged: afterHash.sha256 === beforeHash.sha256 })
    ctx.eq('restartD.restoredStatus', restored?.status, e.restoredStatus)
    ctx.eq('restartD.effectStatus', restored?.effectStatus, e.effectStatus)
    ctx.eq('restartD.toolCalls', restored?.toolCalls, p.toolCalls)
    ctx.eq('restartD.dispatches', dispatches, e.dispatches)
    ctx.eq('restartD.sends', sent.length, e.sends)
    ctx.eq('restartD.deliveryState', restored?.deliveryState, e.deliveryState)
    for (const text of e.noticeMustContain) ctx.eq('restartD.noticeContains.' + text, notices.includes(text), true)
    for (const text of e.noticeMustExclude) ctx.forbid('restartD.noticeExcludes.' + text, notices.includes(text), { note: 'restored unknown effect must not claim retry/rollback/success' })
    ctx.eq('restartD.notifyPendingExtraSends', extraSends, e.notifyPendingExtraSends)
    ctx.eq('restartD.partialFileUnchanged', afterHash.sha256 === beforeHash.sha256, e.partialFileUnchanged)
    const persisted = loadJson(stateFile).tasks[0]
    ctx.eq('restartD.persisted', [persisted.status, persisted.effectStatus], [e.restoredStatus, e.effectStatus])
    await runner.stop()
    ctx.hash('caseD-state', stateFile)
    out.restartRunning = { status: restored?.status, effectStatus: restored?.effectStatus, dispatches, sends: sent.length }
  }
  ctx.summary = out
}

const EXECUTORS = { s01: runS01, s02: runS02, s03: runS03, s04: runS04, s05: runS05, s06: runS06 }

// ---------- run entry ----------

export async function runReplay({ outDir, fixturesDir, scenarioIds, repoRoot = REPO_ROOT, cleanup = false, log = console.log } = {}) {
  const startedAt = new Date().toISOString()
  const resolvedFixtures = path.resolve(fixturesDir || DEFAULT_FIXTURES)
  const scenariosDir = path.join(resolvedFixtures, 'scenarios')
  if (!fs.existsSync(scenariosDir)) throw new Error('scenarios dir missing: ' + scenariosDir)
  let out
  if (outDir) {
    out = assertOutDirAllowed(outDir, repoRoot)
    if (fs.existsSync(out)) {
      if (!fs.statSync(out).isDirectory()) throw new Error('outDir is not a directory: ' + out)
      if (fs.readdirSync(out).length > 0) throw new Error('outDir must be empty: ' + out)
    } else fs.mkdirSync(out, { recursive: true })
  } else {
    out = fs.mkdtempSync(path.join(os.tmpdir(), 'xiaoman-t07-replay-'))
  }
  const runId = 't07-l1-' + Date.now().toString(36)
  const files = fs.readdirSync(scenariosDir).filter(f => f.endsWith('.json')).sort()
  const wanted = scenarioIds && scenarioIds.length ? new Set(scenarioIds) : null
  const loaded = []
  for (const file of files) {
    const scenarioFile = path.join(scenariosDir, file)
    const scenario = loadJson(scenarioFile)
    if (scenario.schema !== 't07.replay.scenario.v1') throw new Error('unsupported scenario schema: ' + file)
    if (!EXECUTORS[scenario.id]) throw new Error('no executor for scenario: ' + scenario.id)
    if (wanted && !wanted.has(scenario.id)) continue
    loaded.push({ scenario, scenarioFile })
  }
  if (wanted) for (const id of wanted) if (!loaded.some(x => x.scenario.id === id)) throw new Error('unknown scenario id: ' + id)

  const results = []
  for (const { scenario, scenarioFile } of loaded) {
    const ctx = createCtx(scenario, out)
    const expectedFile = fixtureRef(resolvedFixtures, scenarioFile, scenario.expected)
    const expected = loadJson(expectedFile)
    ctx.eq('fixture.simulationOnly', scenario.simulationOnly, true)
    ctx.eq('fixture.origin', scenario.origin, 'isolated-simulation')
    ctx.eq('fixture.evidenceLevel', EVIDENCE_LAYERS.has(scenario.evidenceLevel), true, scenario.evidenceLevel)
    ctx.eq('fixture.expected.simulationOnly', expected.simulationOnly, true)
    ctx.eq('fixture.expected.scenario', expected.scenario, scenario.id)
    let fatal = null
    try {
      await EXECUTORS[scenario.id](ctx, scenario, expected, { fixturesDir: resolvedFixtures, repoRoot, ref: rel => fixtureRef(resolvedFixtures, scenarioFile, rel) })
    } catch (error) {
      fatal = String(error?.stack || error)
      ctx.check('scenario.execution', false, { error: String(error?.message || error) })
    }
    const scenarioFileRel = relSlash(repoRoot, scenarioFile).startsWith('..') ? path.basename(scenarioFile) : relSlash(repoRoot, scenarioFile)
    const expectedFileRel = relSlash(repoRoot, expectedFile).startsWith('..') ? path.basename(expectedFile) : relSlash(repoRoot, expectedFile)
    const counts = writeCtxArtifacts(ctx, scenario, scenarioFileRel, expectedFileRel)
    const ok = counts.failed.length === 0 && !fatal
    const result = {
      id: scenario.id, title: scenario.title, evidenceLevel: scenario.evidenceLevel,
      simulationOnly: true, origin: scenario.origin, ok,
      inputs: scenario.id + ' <- ' + scenarioFileRel, scenarioFile: scenarioFileRel, expectedFile: expectedFileRel,
      checks: { total: counts.total, passed: counts.passed, failed: counts.failed.length },
      failures: ctx.assertions.filter(a => !a.ok).map(a => ({ id: a.id, kind: a.kind, detail: a.detail })),
      runResult: ctx.summary,
      forbidden: scenario.forbidden, notCovered: scenario.notCovered, existingCoverage: scenario.existingCoverage,
      artifacts: { dir: path.join(out, scenario.id), events: 'events.jsonl', hashes: 'hashes.json', assertions: 'assertions.json' },
      fatal,
    }
    results.push(result)
    fs.writeFileSync(path.join(out, scenario.id, 'scenario-result.json'), JSON.stringify(result, null, 2) + '\n', 'utf8')
    if (log && typeof log === 'function') {
      log(`[${scenario.id.toUpperCase()}] ${ok ? 'PASS' : 'FAIL'} ${scenario.evidenceLevel} ${scenario.origin} | checks ${counts.passed}/${counts.total}`)
      log(`  title: ${scenario.title}`)
      log(`  inputs: ${scenarioFileRel} ; expected: ${expectedFileRel}`)
      log(`  run result: ${JSON.stringify(ctx.summary)}`)
      log(`  forbidden results (must not happen): ${scenario.forbidden.length} declared; ${ctx.assertions.filter(a => a.kind === 'forbid').length} checked, ${ctx.assertions.filter(a => a.kind === 'forbid' && !a.ok).length} violated`)
      log(`  evidence: ${scenario.evidenceLevel} isolated-simulation (NOT real Host/QQ/B-site/model, NOT T07 release)`)
      log(`  not covered / needs real environment: ${scenario.notCovered.join(' | ')}`)
      if (fatal) log(`  fatal: ${String(fatal).split('\n')[0]}`)
      for (const f of result.failures.slice(0, 8)) log(`  failed assertion: ${f.id} -> ${JSON.stringify(f.detail)}`)
    }
  }
  const finishedAt = new Date().toISOString()
  const git = gitInfo(repoRoot)
  let candidateMatrix = null
  try { candidateMatrix = loadJson(path.join(resolvedFixtures, 'candidate-matrix.json')) } catch { /* optional metadata */ }
  const manifest = {
    schema: 't07.replay.run-manifest.v1',
    tool: 'scripts/t07-joint-replay.mjs',
    runId, startedAtUtc: startedAt, finishedAtUtc: finishedAt,
    node: process.version, platform: process.platform,
    gitCommit: git.commit, gitWorktreeDirty: git.dirty,
    fixturesDir: relSlash(repoRoot, resolvedFixtures).startsWith('..') ? '(external temp copy)' : relSlash(repoRoot, resolvedFixtures),
    evidenceLayer: 'L1 (L0 durable-store sub-check inside S05)',
    simulationOnly: true, origin: 'isolated-simulation', realEnvironmentTouched: false,
    writesOnlyUnder: out,
    clock: 'simulated local clock per scenario fixture (no wall-clock used in assertions)',
    identities: 'synthetic 6-digit placeholders only; no real QQ/group/B-site IDs or credentials',
    testedCandidates: candidateMatrix?.candidates ?? [],
    candidateMatrixNote: candidateMatrix?.note ?? 'no candidate-matrix.json in fixtures dir',
    releaseStatus: 'T07 NOT RELEASED: this manifest is isolated simulation evidence only, not joint acceptance',
    scenarios: results.map(r => ({ id: r.id, title: r.title, evidenceLevel: r.evidenceLevel, simulationOnly: r.simulationOnly, ok: r.ok, checks: r.checks, scenarioFile: r.scenarioFile, expectedFile: r.expectedFile, runResult: r.runResult })),
    notVerifiedAnywhere: [...new Set(results.flatMap(r => r.notCovered))],
    knownBlockers: [
      'T05 port/ledger/runtime are wired in the combined candidate, but no trusted verified-acoustic provider or real B-site live observation exists; S03/S04 stay isolated simulation only.',
      'S06 D04/D07: upstream aborted pipeline loses typed partial results (R3 staging FAIL, unresolved); E01-E08 CUA helper BLOCKED.',
      'This L1 runner does not exercise real Host/QQ/module pipelines, real model intent split, or real Windows file effects; separate L2/L3 probes must be cited with their own evidence level.',
      'S05 group 20-turn check is storage-level only; real Host prompt window is only covered by the separate Windows host probe, not this runner.',
    ],
    ok: results.every(r => r.ok),
    scenariosTotal: results.length,
    scenariosPassed: results.filter(r => r.ok).length,
  }
  fs.writeFileSync(path.join(out, 'run-manifest.json'), JSON.stringify(manifest, null, 2) + '\n', 'utf8')
  const summary = { ok: manifest.ok, runId, outDir: out, manifest, scenarios: results }
  if (log && typeof log === 'function') {
    log(`\n[summary] ${manifest.scenariosPassed}/${manifest.scenariosTotal} scenarios passed; evidence: L1 isolated simulation; T07 release status unchanged (NOT released).`)
    log(`[summary] artifacts: ${out}`)
  }
  if (cleanup) fs.rmSync(out, { recursive: true, force: true })
  return summary
}

function parseArgs(argv) {
  const opts = { scenarioIds: null, outDir: null, fixturesDir: null, json: false, cleanup: false }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a === '--scenario') { opts.scenarioIds = String(argv[++i] || '').split(',').map(s => s.trim()).filter(Boolean) }
    else if (a === '--out') opts.outDir = argv[++i]
    else if (a === '--fixtures') opts.fixturesDir = argv[++i]
    else if (a === '--json') opts.json = true
    else if (a === '--cleanup') opts.cleanup = true
    else if (a === '--help' || a === '-h') { opts.help = true }
    else throw new Error('unknown argument: ' + a)
  }
  return opts
}

async function main() {
  const opts = parseArgs(process.argv.slice(2))
  if (opts.help) {
    console.log('Usage: node scripts/t07-joint-replay.mjs [--scenario s01,s03] [--out <empty dir under OS temp>] [--fixtures <dir>] [--json] [--cleanup]')
    console.log('T07 S01-S06 L0/L1 isolated simulation replay. Never touches real QQ/B-site/model/profile; default output is a fresh temp dir.')
    return
  }
  if (!opts.json) console.log('T07 joint replay — ISOLATED SIMULATION (L0/L1), NOT real Host/QQ/B-site/model and NOT T07 release certification')
  const result = await runReplay({
    outDir: opts.outDir || undefined,
    fixturesDir: opts.fixturesDir || undefined,
    scenarioIds: opts.scenarioIds,
    cleanup: opts.cleanup,
    log: opts.json ? null : console.log,
  })
  if (opts.json) console.log(JSON.stringify(result, null, 2))
  if (!result.ok) process.exitCode = 1
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch(error => { console.error('t07-joint-replay failed:', error?.stack || error); process.exitCode = 2 })
}
