#!/usr/bin/env node
// R22-D02-DSH-METERING-C: real rc.5 host regression for sequence observation vs
// metering filtering, true gaps, replay, privacy and parent/child isolation.
// Stages the patched onebot package from the pinned tarball, mounts the real
// plugin against installed DSH rc.5 services, and never calls a model or QQ.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { EventEmitter } from 'node:events'
import { spawnSync } from 'node:child_process'
import { createRequire, registerHooks } from 'node:module'
import { gunzipSync } from 'node:zlib'
import { fileURLToPath, pathToFileURL } from 'node:url'

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const args = process.argv.slice(2)
const arg = name => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined }
const runtimeRoot = arg('--runtime')
const localArchives = arg('--local-archives')
let onebotRoot = arg('--onebot-root')
if (!runtimeRoot || (!localArchives && !onebotRoot)) {
  console.error('usage: node scripts/verify-r22-native-metering-host.mjs --runtime <DSH root> (--local-archives <dir> | --onebot-root <dir>)')
  process.exit(2)
}
const modules = path.join(runtimeRoot, 'node_modules')
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'xiaoman-r22-host-'))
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
  const overlayRoot = path.join(repo, 'overlay', 'dsh-onebot-qq')
  for (const file of walk(overlayRoot)) {
    const rel = path.relative(overlayRoot, file)
    const upstream = path.join(target, rel)
    if (fs.existsSync(upstream) && fs.statSync(upstream).isFile()) {
      fs.writeFileSync(upstream, fs.readFileSync(upstream, 'utf8').replaceAll('\r\n', '\n'), 'utf8')
    }
  }
  for (const patch of ['dsh-onebot-qq.patch', 'dsh-onebot-qq-overlay-sync.patch', 'dsh-onebot-qq-final-sync.patch']) {
    const file = path.join(repo, 'patches', patch)
    runGit(['-c', 'core.autocrlf=false', 'apply', '--check', file], target)
    runGit(['-c', 'core.autocrlf=false', 'apply', file], target)
  }
  fs.cpSync(path.join(repo, 'shared'), path.join(stageRoot, 'shared'), { recursive: true })
  return target
}
if (!onebotRoot) onebotRoot = stageOnebotFromArchive(localArchives)
onebotRoot = path.resolve(onebotRoot)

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

let ChatBridge, plugin, NativeMeteringShadow
let originalStart
const phases = []
async function mount({ label }) {
  const { Context } = await import(sdkUrl('cordis'))
  const ctx = new Context()
  const fibers = []
  for (const name of ['dsh-session-data-persisted', 'dsh-session-store', 'dsh-session-projection', 'dsh-token-meter']) {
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
  const parentId = 'r22-parent-host-' + label
  const data = await ctx.sessionData.create(parentId, { createdAt: Date.now() })
  const session = ctx.sessions.prepare(data, { mode: 'create' })
  ctx.sessions.enter(session)
  ctx.sessions.announce(session)
  const childId = 'r22-child-host-' + label
  const childData = await ctx.sessionData.create(childId, {
    createdAt: Date.now(), parentSession: session.id, origin: 'subagent', delegationDepth: 1,
  })
  const childSession = ctx.sessions.prepare(childData, { mode: 'create' })
  ctx.sessions.enter(childSession)
  ctx.sessions.announce(childSession)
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
  const observed = []
  const off = typeof ctx.on === 'function' ? ctx.on('session/event', (s, e) => observed.push({ sessionId: s.id, event: e })) : null
  const phase = { ctx, fibers, fiber, captured, session, childSession, observed, off, label }
  phases.push(phase)
  return phase
}
function parentEvents(turn, usage, withUserMessage) {
  const events = []
  if (withUserMessage) events.push(['user/message', { id: 'u-' + turn, role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: 'hi r22' }] }, { surfaceOp: 'append' }])
  events.push(
    ['turn/start', { turn }, undefined],
    ['step/start', { turn, step: 1 }, undefined],
    ['assistant/message', {
      turn, step: 1, stream: [], usage,
      message: { id: 'a-' + turn, role: 'assistant', source: { kind: 'model', provider: 'deepseek', model: 'chat' }, content: [{ type: 'text', text: 'ok' }] },
    }, { surfaceOp: 'append' }],
    ['step/end', { turn, step: 1 }, undefined],
    ['turn/end', { turn, reason: { kind: 'completed' } }, undefined],
  )
  return events
}
function childEvents(turn, usage) {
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
async function main() {
  const bridgeMod = await import(pathToFileURL(path.join(onebotRoot, 'lib', 'bridge.js')).href)
  const shadowMod = await import(pathToFileURL(path.join(onebotRoot, 'lib', 'native-metering-shadow.js')).href)
  ChatBridge = bridgeMod.ChatBridge
  NativeMeteringShadow = shadowMod.NativeMeteringShadow
  originalStart = ChatBridge.prototype.start
  plugin = await import(pathToFileURL(path.join(onebotRoot, 'lib', 'index.js')).href)
  const installedClient = JSON.parse(fs.readFileSync(path.join(modules, '@deepseek-ai', 'dsh-token-meter', 'package.json'), 'utf8'))
  assert.equal(installedClient.version, '0.3.0-rc.5')
  delete process.env.XIAOMAN_NATIVE_METERING_SHADOW
  delete process.env.XIAOMAN_DSH_NATIVE_METERING_SHADOW
  delete process.env.DSH_NATIVE_METERING_SHADOW
  delete process.env.DSH_RUNTIME_ROOT
  process.env.DSH_HOME = path.join(temp, 'dsh-home')

  // Phase 1: default off.
  const off = await mount({ label: 'off' })
  assert.equal(off.captured.nativeMeteringShadow, null)
  for (const [type, payload, opts] of childEvents(1, { inputTokens: 10, outputTokens: 1, totalTokens: 11 })) off.childSession.append(type, payload, opts)
  await new Promise(resolve => setTimeout(resolve, 30))
  await off.fiber.dispose()
  for (const fiber of off.fibers.reverse()) await fiber.dispose()
  out.defaultOff = { shadowIsNull: true }

  // Phase 2: real host opt-in with realistic contiguous events (user/message between turns).
  process.env.DSH_RUNTIME_ROOT = runtimeRoot
  process.env.XIAOMAN_NATIVE_METERING_SHADOW = '1'
  const on = await mount({ label: 'on' })
  const bridge = on.captured
  const shadow = bridge.nativeMeteringShadow
  assert.ok(shadow)
  assert.equal(shadow.status, 'active')
  const binding = bridge.deps.connection
  const account = String(binding.selfId)
  const generation = binding.accountGeneration
  const chatId = 'private:100001'
  bridge.registry.bySession.set(on.session.id, chatId)
  bridge.registry.chats.set(chatId, {
    chatId, sessionId: on.session.id,
    agent: { id: 'a1', session: on.session, status: 'idle', ctx: {} },
    pendingTurnRoles: [], pendingTurnUserIds: [],
  })
  // Parent contiguous log: seq0 user/message, seq1..5 turn1, seq6 user/message, seq7..11 turn2.
  for (const [type, payload, opts] of parentEvents(1, { inputTokens: 100, outputTokens: 10, totalTokens: 110 }, true)) on.session.append(type, payload, opts)
  for (const [type, payload, opts] of parentEvents(2, { inputTokens: 50, outputTokens: 5, totalTokens: 55 }, true)) on.session.append(type, payload, opts)
  // Native child session contiguous two turns: seq0..4, seq5..9.
  for (const [type, payload, opts] of childEvents(1, { inputTokens: 200, outputTokens: 20, totalTokens: 220 })) on.childSession.append(type, payload, opts)
  for (const [type, payload, opts] of childEvents(2, { inputTokens: 40, outputTokens: 4, totalTokens: 44 })) on.childSession.append(type, payload, opts)
  await new Promise(resolve => setTimeout(resolve, 80))
  const scope = { account, generation, chat: chatId }
  const snapshot = shadow.snapshot(scope)
  const summary = shadow.summary(scope)
  const diagnostics = shadow.diagnostics()
  assert.equal(diagnostics.sequenceGaps, 0)
  assert.equal(diagnostics.lastSequenceGap, null)
  assert.equal(diagnostics.rejectedEvents, 0)
  assert.equal(summary.samples, 2)
  assert.equal(summary.turns.provableSubtotal.totalTokens, 165)
  assert.equal(summary.subagent.samples, 2)
  assert.equal(summary.subagent.provableSubtotal.totalTokens, 264)
  assert.equal(summary.byCategory.foreground.provableSubtotal.totalTokens, 165)
  assert.equal(summary.byCategory.subagent.provableSubtotal.totalTokens, 264)
  const childRows = snapshot.filter(row => row.category === 'subagent' && row.kind === 'native-turn-usage')
  const parentRows = snapshot.filter(row => row.category === 'foreground' && row.kind === 'native-turn-usage')
  assert.equal(childRows.length, 2)
  assert.equal(parentRows.length, 2)
  assert.equal(childRows[0].parentSessionRef, parentRows[0].sessionRef)
  assert.equal(bridge.bySession.get(on.childSession.id), undefined)
  const serialized = JSON.stringify({ snapshot, summary, diagnostics })
  assert.doesNotMatch(serialized, new RegExp(on.session.id))
  assert.doesNotMatch(serialized, new RegExp(on.childSession.id))
  assert.doesNotMatch(serialized, /private:100001|subagent:/)
  out.continuous = {
    rawSeqRange: [0, 11],
    parentSamples: summary.samples,
    parentTokens: summary.turns.provableSubtotal.totalTokens,
    subagentSamples: summary.subagent.samples,
    subagentTokens: summary.subagent.provableSubtotal.totalTokens,
    sequenceGaps: diagnostics.sequenceGaps,
    lastSequenceGap: diagnostics.lastSequenceGap,
    rawIdsLeaked: false,
  }

  // Replay real captured events into the live host shadow: stale, no new rows/gaps/tokens.
  const captured = on.observed.filter(item => item.sessionId === on.session.id).map(item => item.event)
  assert.equal(captured.length, 12)
  const beforeReplay = { rows: shadow.snapshot(scope).length, samples: shadow.summary(scope).samples, total: shadow.summary(scope).turns.provableSubtotal.totalTokens }
  const replayResults = captured.map(event => shadow.observe(chatId, {
    account, generation, connected: true, session: on.session,
    agent: bridge.registry.chats.get(chatId).agent, role: 'foreground', chat: chatId,
  }, event))
  assert.ok(replayResults.every(result => result.recorded === false && result.status === 'stale-sequence'))
  assert.deepEqual({ rows: shadow.snapshot(scope).length, samples: shadow.summary(scope).samples, total: shadow.summary(scope).turns.provableSubtotal.totalTokens }, beforeReplay)
  assert.equal(shadow.diagnostics().sequenceGaps, 0)
  out.replay = { replayed: captured.length, allStale: true, rowsUnchanged: true, sequenceGaps: 0 }

  // True gap using real host captured events/fold: omit the normal user/message between turns.
  const gapShadow = new NativeMeteringShadow({
    enabled: true,
    deriveTurnTokenUsage: shadowMod.loadNativeTokenMeterClient({ runtimeRoot }).deriveTurnTokenUsage,
  })
  const parentScope = {
    account, generation, connected: true, session: on.session,
    agent: bridge.registry.chats.get(chatId).agent, role: 'foreground', chat: chatId,
  }
  const gapEvents = captured.filter(event => event.seq !== 6)
  for (const event of gapEvents) gapShadow.observe(chatId, parentScope, event)
  const gapDiag = gapShadow.diagnostics()
  assert.equal(gapDiag.sequenceGaps, 1)
  assert.equal(gapDiag.lastSequenceGap.fromSeq, 5)
  assert.equal(gapDiag.lastSequenceGap.toSeq, 7)
  assert.equal(gapDiag.lastSequenceGap.missing, 1)
  assert.match(gapDiag.lastSequenceGap.streamKey, /^[0-9a-f]{12}$/)
  assert.doesNotMatch(JSON.stringify(gapDiag), /private:100001|r22-parent-host/)
  assert.equal(gapShadow.summary(scope).turns.provableSubtotal.totalTokens, 165)
  // A real gap inside an active turn makes that turn unknown with null usage.
  const inTurnGap = new NativeMeteringShadow({
    enabled: true,
    deriveTurnTokenUsage: shadowMod.loadNativeTokenMeterClient({ runtimeRoot }).deriveTurnTokenUsage,
  })
  for (const event of captured.filter(event => event.seq !== 2)) inTurnGap.observe(chatId, parentScope, event)
  const inTurnRows = inTurnGap.snapshot(scope).filter(row => row.kind.startsWith('native-turn-usage'))
  assert.equal(inTurnRows[0].status, 'unknown')
  assert.equal(inTurnRows[0].usage, null)
  assert.equal(inTurnRows[0].reason, 'invalid-event-sequence')
  assert.equal(inTurnGap.diagnostics().sequenceGaps, 1)
  out.realGap = {
    betweenTurns: { sequenceGaps: gapDiag.sequenceGaps, gap: gapDiag.lastSequenceGap },
    insideTurn: { status: inTurnRows[0].status, reason: inTurnRows[0].reason, usage: inTurnRows[0].usage },
  }

  await on.fiber.dispose()
  for (const fiber of on.fibers.reverse()) await fiber.dispose()
  console.log(JSON.stringify(out, null, 2))
  console.log('[r22-native-metering-host] PASS: realistic contiguous host events have zero false gaps; replay/gap/privacy/parent-child isolation confirmed on real rc.5 host.')
}
try {
  await main()
} finally {
  hook.deregister()
  restoreEnv()
  try { fs.rmSync(temp, { recursive: true, force: true }) } catch {}
}
