#!/usr/bin/env node
// R21-V02 independent real-host probe for PR #92 (09e6cfe237107fb3f8c681e44cf6bbc5f4367d6e).
// Read-only against candidate sources; stages the patched onebot package in a temp dir,
// mounts the real plugin in a real DSH rc.5 cordis Context with real session-data/store/
// projection/query/token-meter services, and creates real native parent and subagent
// sessions (child header produced by rc.5 dsh-subagent childSessionMeta). No real model,
// QQ, network or production DSH_HOME is touched.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { EventEmitter } from 'node:events'
import { spawnSync } from 'node:child_process'
import { createRequire, registerHooks } from 'node:module'
import { gunzipSync } from 'node:zlib'
import { fileURLToPath, pathToFileURL } from 'node:url'

const evidenceRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..', '..', '..')
const candidateRepo = process.env.R21_CANDIDATE_ROOT || evidenceRoot
const args = process.argv.slice(2)
const arg = name => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined }
const runtimeRoot = arg('--runtime')
const localArchives = arg('--local-archives')
if (!runtimeRoot || !localArchives) {
  console.error('usage: node host-native-probe.mjs --runtime <DSH rc.5 root> --local-archives <dir with onebot-0.12.1.tgz>')
  process.exit(2)
}
const modules = path.join(runtimeRoot, 'node_modules')
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'xiaoman-r21-host-'))
const savedEnv = {
  DSH_HOME: process.env.DSH_HOME,
  DSH_RUNTIME_ROOT: process.env.DSH_RUNTIME_ROOT,
  XIAOMAN_NATIVE_METERING_SHADOW: process.env.XIAOMAN_NATIVE_METERING_SHADOW,
  XIAOMAN_DSH_NATIVE_METERING_SHADOW: process.env.XIAOMAN_DSH_NATIVE_METERING_SHADOW,
  DSH_NATIVE_METERING_SHADOW: process.env.DSH_NATIVE_METERING_SHADOW,
}
const restoreEnv = () => {
  for (const [key, value] of Object.entries(savedEnv)) {
    if (value === undefined) delete process.env[key]
    else process.env[key] = value
  }
}
function walk(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
    const full = path.join(dir, entry.name)
    return entry.isDirectory() ? walk(full) : [full]
  })
}
function extractTarGz(archive, destination) {
  const data = gunzipSync(fs.readFileSync(archive))
  fs.mkdirSync(destination, { recursive: true })
  let offset = 0, longName = '', pax = {}
  const field = (header, start, length) => header.subarray(start, start + length).toString('utf8').split('\0', 1)[0]
  const parsePax = body => {
    const result = {}
    let cursor = 0
    while (cursor < body.length) {
      const space = body.indexOf(0x20, cursor)
      if (space < 0) break
      const recordLength = Number(body.subarray(cursor, space).toString('ascii'))
      if (!Number.isInteger(recordLength) || recordLength <= 0 || cursor + recordLength > body.length) break
      const record = body.subarray(space + 1, cursor + recordLength - 1).toString('utf8')
      const equals = record.indexOf('=')
      if (equals > 0) result[record.slice(0, equals)] = record.slice(equals + 1)
      cursor += recordLength
    }
    return result
  }
  while (offset + 512 <= data.length) {
    const header = data.subarray(offset, offset + 512)
    if (header.every(byte => byte === 0)) break
    const name = field(header, 0, 100)
    const prefix = field(header, 345, 155)
    const type = field(header, 156, 1) || '0'
    const size = Number.parseInt(field(header, 124, 12).trim() || '0', 8)
    if (!Number.isFinite(size) || size < 0) throw new Error('invalid tarball entry size')
    const bodyStart = offset + 512
    const body = data.subarray(bodyStart, bodyStart + size)
    if (body.length !== size) throw new Error('truncated tarball')
    offset = bodyStart + Math.ceil(size / 512) * 512
    if (type === 'x' || type === 'g') { pax = { ...pax, ...parsePax(body) }; continue }
    if (type === 'L') { longName = body.toString('utf8').split('\0', 1)[0]; continue }
    const archivePath = pax.path || longName || [prefix, name].filter(Boolean).join('/')
    const relative = archivePath.replace(/^package\//, '')
    pax = {}; longName = ''
    if (!relative || (relative === archivePath && !archivePath.startsWith('package/'))) continue
    if (path.posix.isAbsolute(relative) || relative.split('/').some(part => part === '..')) throw new Error('unsafe tarball path: ' + archivePath)
    const target = path.resolve(destination, ...relative.split('/'))
    if (!target.startsWith(path.resolve(destination) + path.sep)) throw new Error('tarball path escapes extraction root')
    if (type === '5') { fs.mkdirSync(target, { recursive: true }); continue }
    if (type !== '0' && type !== '7') continue
    fs.mkdirSync(path.dirname(target), { recursive: true })
    fs.writeFileSync(target, body)
  }
}
function runGit(gitArgs, cwd) {
  const result = spawnSync('git', gitArgs, { cwd, encoding: 'utf8' })
  if (result.status !== 0) throw new Error('git ' + gitArgs.join(' ') + '\n' + (result.stderr || result.stdout || 'failed'))
  return result.stdout
}
function stageOnebotFromArchive(archives) {
  const stageRoot = path.join(temp, 'stage')
  const target = path.join(stageRoot, 'profiles', 'desktop', 'node_modules', 'dsh-onebot-qq')
  extractTarGz(path.join(archives, 'onebot-0.12.1.tgz'), target)
  const overlayRoot = path.join(candidateRepo, 'overlay', 'dsh-onebot-qq')
  for (const file of walk(overlayRoot)) {
    const rel = path.relative(overlayRoot, file)
    const upstream = path.join(target, rel)
    if (fs.existsSync(upstream) && fs.statSync(upstream).isFile()) {
      fs.writeFileSync(upstream, fs.readFileSync(upstream, 'utf8').replaceAll('\r\n', '\n'), 'utf8')
    }
  }
  for (const patch of ['dsh-onebot-qq.patch', 'dsh-onebot-qq-overlay-sync.patch', 'dsh-onebot-qq-final-sync.patch']) {
    const file = path.join(candidateRepo, 'patches', patch)
    runGit(['-c', 'core.autocrlf=false', 'apply', '--check', file], target)
    runGit(['-c', 'core.autocrlf=false', 'apply', file], target)
  }
  fs.cpSync(path.join(candidateRepo, 'shared'), path.join(stageRoot, 'shared'), { recursive: true })
  return target
}
const onebotRoot = stageOnebotFromArchive(localArchives)
const sdkUrl = name => pathToFileURL(path.join(modules, '@deepseek-ai', name, 'lib', 'index.js')).href
const requireFromRuntime = createRequire(path.join(runtimeRoot, 'package.json'))
const stub = code => ({ shortCircuit: true, url: 'data:text/javascript,' + encodeURIComponent(code) })
const hook = registerHooks({
  resolve(spec, context, next) {
    if (spec === 'ws') {
      return stub(`import { EventEmitter } from 'node:events';
export default class WebSocket extends EventEmitter {
  static OPEN = 1; static CLOSING = 2; static CLOSED = 3;
  constructor() { super(); throw Error('no outbound network'); }
}
export class WebSocketServer extends EventEmitter {
  constructor(opts) {
    super(); this.opts = opts; this._server = {}; this.clients = new Set();
    queueMicrotask(() => {
      this.emit('listening');
      const socket = new EventEmitter();
      socket.readyState = 1;
      socket.send = function () {};
      socket.close = function (code, reason) { this.readyState = 3; this.emit('close', code ?? 1000, Buffer.from(reason ?? '')); };
      socket.terminate = function () { this.readyState = 3; this.emit('close', 1006, Buffer.alloc(0)); };
      this.clients.add(socket);
      this.emit('connection', socket, { headers: { authorization: 'Bearer probe-token' }, url: '/' });
    });
  }
  address() { return { address: '127.0.0.1', port: 0 }; }
  close(cb) { this.emit('close'); cb?.(); }
}`)
    }
    if (spec.startsWith('@deepseek-ai/') && context.parentURL?.startsWith(pathToFileURL(onebotRoot).href + '/')) {
      return { shortCircuit: true, url: pathToFileURL(requireFromRuntime.resolve(spec)).href }
    }
    if (spec === '@napi-rs/canvas') {
      return stub("export const GlobalFonts = {}; export function createCanvas(){ throw Error('no rendering') } export { createCanvas as loadImage }")
    }
    return next(spec, context)
  },
})

let ChatBridge, plugin
let originalStart
const phases = []
async function mount({ enabled, label }) {
  const { Context } = await import(sdkUrl('cordis'))
  const ctx = new Context()
  const fibers = []
  for (const name of ['dsh-session-data-persisted', 'dsh-session-store', 'dsh-session-projection', 'dsh-session-query', 'dsh-token-meter']) {
    const mod = await import(sdkUrl(name))
    const fiber = ctx.plugin(mod.default ?? mod)
    fibers.push(fiber)
    await fiber.await()
  }
  const noop = () => () => {}
  ctx.provide('tools', { register: () => () => {}, get: () => undefined })
  ctx.provide('systemPrompt', { section: () => () => {}, context: () => () => {} })
  ctx.provide('agents', { list: () => [], get: () => undefined })
  ctx.provide('agentDefaultModel', { currentSelection: () => ({ provider: 'deepseek', model: 'chat' }) })
  ctx.provide('agentPresets', { get: () => undefined, list: () => [] })
  ctx.provide('workspaceRegistry', { resolveByPath: async () => undefined, create: async () => ({}) })
  ctx.provide('commands', { register: noop, list: () => [] })
  ctx.provide('llm', { listProviders: () => [], listModels: () => [] })
  const mediaDir = path.join(temp, 'media-' + label)
  const workDir = path.join(temp, 'work-' + label)
  fs.mkdirSync(mediaDir, { recursive: true }); fs.mkdirSync(workDir, { recursive: true })
  const data = await ctx.sessionData.create('r21-parent-' + label, { createdAt: Date.now() })
  const session = ctx.sessions.prepare(data, { mode: 'create' })
  ctx.sessions.enter(session)
  ctx.sessions.announce(session)
  // Create two native child-shaped sessions through the same real rc.5 services before
  // the read-only persistence stub replaces the optional persistence service.
  const childData = await ctx.sessionData.create('r21-native-subagent-' + label, {
    createdAt: Date.now(), parentSession: session.id, origin: 'subagent', delegationDepth: 1,
  })
  const childSession = ctx.sessions.prepare(childData, { mode: 'create' })
  ctx.sessions.enter(childSession)
  ctx.sessions.announce(childSession)
  const activeChildData = await ctx.sessionData.create('r21-native-subagent-active-' + label, {
    createdAt: Date.now(), parentSession: session.id, origin: 'subagent', delegationDepth: 1,
  })
  const activeChildSession = ctx.sessions.prepare(activeChildData, { mode: 'create' })
  ctx.sessions.enter(activeChildSession)
  ctx.sessions.announce(activeChildSession)
  ctx.provide('sessionPersistence', { stat: async () => undefined, list: async () => [] })
  let captured = null
  const rawConfig = {
    mode: 'reverse', host: '127.0.0.1', port: 0, accessToken: 'probe-token',
    botQQ: '900001', adminUsers: ['100001'], lifeOwnerQQ: '100001',
    mediaDir, workspacePath: workDir, startupResumeEnabled: false, logLevel: 'warn',
  }
  const config = plugin.Config(rawConfig)
  ChatBridge.prototype.start = function (...startArgs) { captured = this; return originalStart.apply(this, startArgs) }
  const fiber = ctx.plugin(plugin, config)
  await fiber.await()
  const deadline = Date.now() + 3000
  while (!captured && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 10))
  assert.ok(captured, 'plugin apply must construct the ChatBridge')
  const phase = { ctx, fibers, fiber, captured, session, childSession, activeChildSession, childMeta: childSession.header, label }
  phases.push(phase)
  return phase
}
function parentEvents(usage = { inputTokens: 100, outputTokens: 10, totalTokens: 110 }, turn = 1) {
  return [
    ['user/message', { id: 'u-' + turn, role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: 'hello r21' }] }, { surfaceOp: 'append' }],
    ['turn/start', { turn }, undefined],
    ['step/start', { turn, step: 1 }, undefined],
    ['assistant/message', {
      turn, step: 1, stream: [], usage,
      message: { id: 'a-' + turn, role: 'assistant', source: { kind: 'model', provider: 'deepseek', model: 'chat' }, content: [{ type: 'text', text: 'ok' }] },
    }, { surfaceOp: 'append' }],
    ['step/end', { turn, step: 1 }, undefined],
    ['turn/end', { turn, reason: { kind: 'completed' } }, undefined],
  ]
}
function childEvents(usage = { inputTokens: 200, outputTokens: 20, totalTokens: 220 }, turn = 1) {
  return [
    ['turn/start', { turn }, undefined],
    ['step/start', { turn, step: 1 }, undefined],
    ['assistant/message', {
      turn, step: 1, stream: [], usage,
      message: { id: 'ca-' + turn, role: 'assistant', source: { kind: 'model', provider: 'deepseek', model: 'chat' }, content: [{ type: 'text', text: 'child ok' }] },
    }, { surfaceOp: 'append' }],
    ['step/end', { turn, step: 1 }, undefined],
    ['turn/end', { turn, reason: { kind: 'completed' } }, undefined],
  ]
}
const out = {}
try {
  const bridgeMod = await import(pathToFileURL(path.join(onebotRoot, 'lib', 'bridge.js')).href)
  const shadowMod = await import(pathToFileURL(path.join(onebotRoot, 'lib', 'native-metering-shadow.js')).href)
  const subagentMod = await import(sdkUrl('dsh-subagent'))
  ChatBridge = bridgeMod.ChatBridge
  originalStart = ChatBridge.prototype.start
  plugin = await import(pathToFileURL(path.join(onebotRoot, 'lib', 'index.js')).href)
  const installedClient = JSON.parse(fs.readFileSync(path.join(modules, '@deepseek-ai', 'dsh-token-meter', 'package.json'), 'utf8'))
  assert.equal(installedClient.version, '0.3.0-rc.5')

  delete process.env.XIAOMAN_NATIVE_METERING_SHADOW
  delete process.env.XIAOMAN_DSH_NATIVE_METERING_SHADOW
  delete process.env.DSH_NATIVE_METERING_SHADOW
  delete process.env.DSH_RUNTIME_ROOT
  process.env.DSH_HOME = path.join(temp, 'dsh-home')

  // Phase 1: default off, with real session + real child-shaped session events.
  const off = await mount({ enabled: false, label: 'off' })
  out.defaultOff = { shadowIsNull: off.captured.nativeMeteringShadow === null }
  assert.equal(out.defaultOff.shadowIsNull, true)
  for (const [type, payload, opts] of childEvents()) off.childSession.append(type, payload, opts)
  await new Promise(resolve => setTimeout(resolve, 30))
  await off.fiber.dispose()
  for (const fiber of off.fibers.reverse()) await fiber.dispose()

  // Phase 2: explicit isolated opt-in.
  process.env.DSH_RUNTIME_ROOT = runtimeRoot
  process.env.XIAOMAN_NATIVE_METERING_SHADOW = '1'
  const on = await mount({ enabled: true, label: 'on' })
  const bridge = on.captured
  const shadow = bridge.nativeMeteringShadow
  assert.ok(shadow, 'explicit opt-in must assemble a shadow')
  assert.equal(shadow.status, 'active')
  const binding = bridge.deps.connection
  assert.equal(binding.connected, true)
  const account = String(binding.selfId)
  const generation = binding.accountGeneration
  assert.equal(account, '900001')
  assert.ok(Number.isSafeInteger(generation) && generation > 0)
  const chatId = 'private:100001'
  bridge.registry.bySession.set(on.session.id, chatId)
  bridge.registry.chats.set(chatId, {
    chatId, sessionId: on.session.id,
    agent: { id: 'a1', session: on.session, status: 'idle', ctx: {} },
    pendingTurnRoles: [], pendingTurnUserIds: [],
  })

  // Parent turn 1 with realistic user/message prelude.
  for (const [type, payload, opts] of parentEvents(undefined, 1)) on.session.append(type, payload, opts)

  // Real native subagent session (official rc.5 childSessionMeta header + real store/session object).
  // The session was created inside mount by real SessionData/SessionStore before the persistence
  // stub; verify its header matches the official helper's metadata exactly.
  const childMeta = subagentMod.childSessionMeta(
    { session: { header: on.session.header }, ctx: { get: () => undefined } },
    1,
  )
  const childId = on.childSession.id
  assert.equal(on.childSession.header.origin, childMeta.origin)
  assert.equal(on.childSession.header.parentSession, childMeta.parentSession)
  assert.equal(on.childSession.header.delegationDepth, childMeta.delegationDepth)
  assert.equal(on.childSession.header.origin, 'subagent')
  assert.equal(on.childSession.header.parentSession, on.session.id)
  assert.equal(on.childSession.header.delegationDepth, 1)
  for (const [type, payload, opts] of childEvents(undefined, 1)) on.childSession.append(type, payload, opts)

  // Parent turn 2 after an ignored user/message between turns (realistic sequence).
  for (const [type, payload, opts] of parentEvents({ inputTokens: 50, outputTokens: 5, totalTokens: 55 }, 2)) on.session.append(type, payload, opts)
  await new Promise(resolve => setTimeout(resolve, 60))

  const scope = { account, generation, chat: chatId }
  const snapshot = shadow.snapshot(scope)
  const summary = shadow.summary(scope)
  const parentRow1 = snapshot.find(r => r.kind === 'native-turn-usage' && r.category === 'foreground' && r.turn === 1)
  const parentRow2 = snapshot.find(r => r.kind === 'native-turn-usage' && r.category === 'foreground' && r.turn === 2)
  const childRow = snapshot.find(r => r.kind === 'native-turn-usage' && r.category === 'subagent' && r.turn === 1)
  const childProjection = snapshot.find(r => r.kind === 'native-session-projection' && r.category === 'subagent')
  const parentProjections = snapshot.filter(r => r.kind === 'native-session-projection' && r.category !== 'subagent')
  out.realHost = {
    shadowStatus: shadow.status,
    parentSessionId: on.session.id,
    childSessionId: childId,
    childNativeHeader: { origin: on.childSession.header.origin, parentSession: on.childSession.header.parentSession, delegationDepth: on.childSession.header.delegationDepth },
    childNotMappedToChat: bridge.bySession.get(childId) === undefined && bridge.chats.has(childId) === false,
    parentTurns: [parentRow1 && { status: parentRow1.status, usage: parentRow1.usage.totalTokens, outcome: parentRow1.outcome }, parentRow2 && { status: parentRow2.status, usage: parentRow2.usage.totalTokens, outcome: parentRow2.outcome }],
    childTurn: childRow && { status: childRow.status, usage: childRow.usage.totalTokens, outcome: childRow.outcome, category: childRow.category, parentSessionRef: childRow.parentSessionRef },
    parentSessionRefMatches: Boolean(parentRow1 && childRow && parentRow1.sessionRef === childRow.parentSessionRef),
    parentProjectionCount: parentProjections.length,
    childProjection: childProjection && { status: childProjection.status, asOfSeq: childProjection.asOfSeq, usage: childProjection.usage.totalTokens },
    summary: {
      samples: summary.samples,
      turnsTotal: summary.turns.provableSubtotal.totalTokens,
      subagentSamples: summary.subagent.samples,
      subagentTotal: summary.subagent.provableSubtotal.totalTokens,
      foregroundTotal: summary.byCategory.foreground.provableSubtotal.totalTokens,
      subagentCategoryTotal: summary.byCategory.subagent.provableSubtotal.totalTokens,
    },
    diagnostics: shadow.diagnostics(),
    rawIdsLeaked: /r21-native-subagent-on|r21-native-subagent-active-on|r21-parent-on/.test(JSON.stringify({ snapshot, summary })),
    liveSubagentObserved: Boolean(childRow),
  }
  assert.equal(Boolean(parentRow1), true, 'parent turn 1 row via real session/event bus')
  assert.equal(Boolean(parentRow2), true, 'parent turn 2 row via real session/event bus')
  assert.equal(out.realHost.liveSubagentObserved, true, 'real native subagent session events must reach the shadow without direct bridge calls')
  assert.equal(out.realHost.parentSessionRefMatches, true)
  assert.equal(out.realHost.childNotMappedToChat, true)
  assert.equal(out.realHost.rawIdsLeaked, false)

  // B1 real observation lease through rc.5 ctx.sessionQuery.
  let capturedLease = null
  const realQuery = on.ctx.sessionQuery
  assert.ok(realQuery && typeof realQuery.observeSession === 'function', 'real rc.5 sessionQuery must be mounted')
  const queryProxy = {
    readSession: (...a) => realQuery.readSession(...a),
    observeSession: async (...a) => { const lease = await realQuery.observeSession(...a); capturedLease = lease; return lease },
  }
  const analysis = await shadowMod.analyzePersistedSession({
    sessionQuery: queryProxy,
    sessionId: on.session.id,
    deriveTurnTokenUsage: installedClient && shadowMod.loadNativeTokenMeterClient({ runtimeRoot }).deriveTurnTokenUsage,
    role: 'foreground',
  })
  let retainAfterAnalysis = null
  try { capturedLease.retain(); retainAfterAnalysis = 'retained' } catch (error) { retainAfterAnalysis = String(error && error.message || error) }
  out.realObservationLease = {
    leaseObserved: capturedLease !== null,
    leaseSource: capturedLease?.source ?? null,
    hasOwnDisposeMethod: typeof capturedLease?.dispose === 'function',
    hasSymbolDispose: typeof capturedLease?.[Symbol.dispose] === 'function',
    analysisTurnKinds: analysis.turns.map(t => ({ kind: t.kind, status: t.status, total: t.usage?.totalTokens ?? null })),
    retainAfterAnalysis,
    released: /disposed/.test(retainAfterAnalysis),
  }
  assert.equal(out.realObservationLease.released, true, 'real rc.5 live lease must be disposed exactly through [Symbol.dispose]')

  // Abnormal plugin exit while a real child turn is active.
  const activeChild = on.activeChildSession
  activeChild.append('turn/start', { turn: 9 })
  await new Promise(resolve => setTimeout(resolve, 30))
  const activeBeforeExit = shadow.diagnostics().activeChats
  await on.fiber.dispose()
  const snapshotAfterExit = shadow.snapshot(scope)
  const interrupted = snapshotAfterExit.find(r => r.kind === 'native-turn-usage-unknown' && r.category === 'subagent' && r.reason === 'interrupted-turn' && r.turn === 9)
  const rowsAfterExit = shadow.snapshot(scope).length
  activeChild.append('turn/end', { turn: 9, reason: { kind: 'completed' } })
  await new Promise(resolve => setTimeout(resolve, 30))
  const rowsAfterLateEvent = shadow.snapshot(scope).length
  out.abnormalExit = {
    activeBeforeExit,
    bridgeStopping: bridge.stopping === true,
    activeAfterExit: shadow.diagnostics().activeChats,
    interruptedSubagentRowWritten: Boolean(interrupted),
    sessionListenerRemoved: bridge.sessionEventOff === undefined,
    parentMapsCleared: bridge._subagentAgents?.size === 0 && bridge._subagentStreamsByChat?.size === 0 && bridge._sessionParents?.size === 0,
    lateEventIgnored: rowsAfterExit === rowsAfterLateEvent,
  }
  assert.equal(interrupted !== undefined, true, 'abnormal plugin disposal must finalize active child turn as interrupted-turn')
  for (const fiber of on.fibers.reverse()) await fiber.dispose()

  console.log(JSON.stringify(out, null, 2))
  if (process.env.R21_PROBE_OUT) fs.writeFileSync(process.env.R21_PROBE_OUT, JSON.stringify(out, null, 2))
} finally {
  hook.deregister()
  restoreEnv()
  try { fs.rmSync(temp, { recursive: true, force: true }) } catch {}
}
