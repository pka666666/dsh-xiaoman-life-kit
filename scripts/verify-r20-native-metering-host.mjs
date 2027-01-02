#!/usr/bin/env node
// R20-D02-DSH-METERING-B: verify the native metering shadow wiring against a real DSH rc.5 host.
// Loads the patched onebot plugin, mounts the real session services from the installed
// runtime, appends one real in-memory session turn, and checks the shadow rows.
// Default stays off; only the isolated explicit opt-in env enables the shadow.
//
// Usage:
//   node scripts/verify-r20-native-metering-host.mjs --runtime <DSH root> --local-archives <dir> [--onebot-root <dir>]
// --local-archives expects onebot-0.12.1.tgz (same naming as verify-patch-apply.mjs);
// when --onebot-root is given, that staged patched package is used instead.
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
  console.error('usage: node scripts/verify-r20-native-metering-host.mjs --runtime <DSH root> (--local-archives <dir> | --onebot-root <dir>)')
  process.exit(2)
}
const modules = path.join(runtimeRoot, 'node_modules')
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'xiaoman-r20-host-'))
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
function runGit(args, cwd) {
  const result = spawnSync('git', args, { cwd, encoding: 'utf8' })
  if (result.status !== 0) throw new Error('git ' + args.join(' ') + '\n' + (result.stderr || result.stdout || 'failed'))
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

let ChatBridge, plugin
let originalStart
const phases = []
async function mount({ enabled }) {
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
  const mediaDir = path.join(temp, 'media-' + phases.length)
  const workDir = path.join(temp, 'work-' + phases.length)
  fs.mkdirSync(mediaDir, { recursive: true }); fs.mkdirSync(workDir, { recursive: true })
  // Real DSH in-memory session: create before providing the read-only persistence stub
  // so no bytes are written outside the temporary DSH_HOME.
  const data = await ctx.sessionData.create('chat-session-probe-' + phases.length, { createdAt: Date.now() })
  const session = ctx.sessions.prepare(data, { mode: 'create' })
  ctx.sessions.enter(session)
  ctx.sessions.announce(session)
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
  const phase = { ctx, fibers, fiber, captured, session }
  phases.push(phase)
  return phase
}
async function main() {
  const bridgeMod = await import(pathToFileURL(path.join(onebotRoot, 'lib', 'bridge.js')).href)
  ChatBridge = bridgeMod.ChatBridge
  originalStart = ChatBridge.prototype.start
  plugin = await import(pathToFileURL(path.join(onebotRoot, 'lib', 'index.js')).href)
  delete process.env.XIAOMAN_NATIVE_METERING_SHADOW
  delete process.env.XIAOMAN_DSH_NATIVE_METERING_SHADOW
  delete process.env.DSH_NATIVE_METERING_SHADOW
  delete process.env.DSH_RUNTIME_ROOT
  process.env.DSH_HOME = path.join(temp, 'dsh-home')
  // Phase 1: no opt-in env -> shadow stays absent (default off).
  const off = await mount({ enabled: false })
  assert.equal(off.captured.nativeMeteringShadow, null, 'default must stay disabled without explicit isolated opt-in')
  await off.fiber.dispose()
  for (const fiber of off.fibers.reverse()) await fiber.dispose()
  // Phase 2: isolated explicit opt-in env -> real rc.5 client + session projection read.
  process.env.DSH_RUNTIME_ROOT = runtimeRoot
  process.env.XIAOMAN_NATIVE_METERING_SHADOW = '1'
  const on = await mount({ enabled: true })
  const shadow = on.captured.nativeMeteringShadow
  assert.ok(shadow, 'explicit isolated opt-in must assemble the shadow')
  assert.equal(shadow.status, 'active', 'shadow must be active with real rc.5 client and projection service')
  const installedClient = JSON.parse(fs.readFileSync(path.join(modules, '@deepseek-ai', 'dsh-token-meter', 'package.json'), 'utf8'))
  assert.equal(installedClient.version, '0.3.0-rc.5', 'host runtime must be DSH rc.5')
  const binding = on.captured.deps.connection
  assert.equal(binding.connected, true, 'simulated reverse WS socket must connect')
  assert.equal(binding.accountGeneration, 1, 'connection must advance account generation')
  const chatId = 'private:100001'
  on.captured.registry.bySession.set(on.session.id, chatId)
  on.captured.registry.chats.set(chatId, {
    chatId, sessionId: on.session.id,
    agent: { id: 'a1', session: on.session, status: 'idle', ctx: {} },
    pendingTurnRoles: [], pendingTurnUserIds: [],
  })
  const events = [
    ['turn/start', { turn: 1 }, undefined],
    ['step/start', { turn: 1, step: 1 }, undefined],
    ['assistant/message', {
      turn: 1, step: 1,
      usage: { inputTokens: 100, outputTokens: 10, totalTokens: 110 },
      message: { role: 'assistant', source: { provider: 'deepseek', model: 'chat' }, content: [{ type: 'text', text: 'ok' }] },
    }, { surfaceOp: 'append' }],
    ['step/end', { turn: 1, step: 1 }, undefined],
    ['turn/end', { turn: 1, reason: { kind: 'completed' } }, undefined],
  ]
  for (const [type, payload, opts] of events) on.session.append(type, payload, opts)
  await new Promise(resolve => setTimeout(resolve, 50))
  const scope = { account: String(binding.selfId), generation: binding.accountGeneration, chat: chatId }
  const snapshot = shadow.snapshot(scope)
  assert.equal(snapshot.length, 2, 'one real turn produces one turn row plus one session projection row')
  const turnRow = snapshot.find(row => row.kind === 'native-turn-usage')
  assert.ok(turnRow, 'real host events must produce a native-turn-usage row')
  assert.equal(turnRow.status, 'provable')
  assert.equal(turnRow.category, 'foreground')
  assert.deepEqual(turnRow.usage, { uncachedInputTokens: 100, outputTokens: 10, totalTokens: 110 })
  const projectionRow = snapshot.find(row => row.kind === 'native-session-projection')
  assert.ok(projectionRow, 'real sessionProjections snapshot must produce a provable cumulative row')
  assert.equal(projectionRow.status, 'provable')
  assert.equal(projectionRow.asOfSeq, 4)
  assert.equal(projectionRow.stateVersion, 2)
  assert.deepEqual(projectionRow.usage, { uncachedInputTokens: 100, outputTokens: 10, cacheReadTokens: 0, cacheWriteTokens: 0 })
  const summary = shadow.summary(scope)
  assert.equal(summary.samples, 1)
  assert.equal(summary.turns.provableSubtotal.totalTokens, 110)
  const diagnostics = shadow.diagnostics()
  assert.equal(diagnostics.rejectedEvents, 0)
  assert.equal(diagnostics.sequenceGaps, 0)
  const serialized = JSON.stringify(snapshot)
  assert.ok(!serialized.includes(on.session.id), 'snapshot must not leak raw session ids')
  await on.fiber.dispose()
  for (const fiber of on.fibers.reverse()) await fiber.dispose()
  console.log('[r20-native-metering-host] PASS: default off; explicit isolated opt-in active on real DSH rc.5; real session turn produced provable native-turn-usage 110 and provable native-session-projection asOfSeq=4 stateVersion=2.')
}
try {
  await main()
} finally {
  hook.deregister()
  restoreEnv()
  fs.rmSync(temp, { recursive: true, force: true })
}
