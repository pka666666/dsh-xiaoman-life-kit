#!/usr/bin/env node
// T13 isolated hot-reload / reconnect probe.
// Uses the real DSH 0.3.0-rc.5 Cordis runtime, the release-patched dsh-onebot-qq
// entry, and a local loopback OneBot WebSocket peer. No production profile,
// account, model call or Host restart is touched.
//
// usage: node scripts/verify-hot-reload.mjs <patched-onebot-root> <DSH-node_modules>
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { createRequire, registerHooks } from 'node:module'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const repo = resolve(fileURLToPath(new URL('..', import.meta.url)))

const [onebotArg, modulesArg] = process.argv.slice(2)
if (!onebotArg || !modulesArg) {
  throw Error('usage: node scripts/verify-hot-reload.mjs <patched-onebot-root> <DSH-node_modules>')
}
const onebotRoot = resolve(onebotArg)
const modules = resolve(modulesArg)
const require = createRequire(resolve(modules, '../package.json'))
const stub = code => ({ shortCircuit: true, url: 'data:text/javascript,' + encodeURIComponent(code) })
const hook = registerHooks({
  resolve(spec, context, next) {
    if (/shared\/(qq-bridge-channel|runtime-context)\.mjs$/.test(spec) && context.parentURL?.startsWith(pathToFileURL(onebotRoot).href + '/')) {
      return { shortCircuit: true, url: pathToFileURL(join(repo, 'shared', spec.slice(spec.lastIndexOf('/') + 1))).href }
    }
    if (spec === 'ws' && context.parentURL?.startsWith(pathToFileURL(onebotRoot).href + '/')) {
      const wsUrl = pathToFileURL(require.resolve('ws')).href
      return stub(`
import pkg from ${JSON.stringify(wsUrl)};
const servers = globalThis.__hotReloadServers ??= [];
export class WebSocketServer extends pkg.WebSocketServer {
  constructor(...args) { super(...args); servers.push(this); }
}
export default pkg;
export const WebSocket = pkg;
`)
    }
    if (spec.startsWith('@deepseek-ai/') && context.parentURL?.startsWith(pathToFileURL(onebotRoot).href + '/')) {
      return { shortCircuit: true, url: pathToFileURL(require.resolve(spec)).href }
    }
    if (spec === '@napi-rs/canvas') return stub("export const GlobalFonts = {}; export function createCanvas(){throw Error('no rendering')} export {createCanvas as loadImage}")
    return next(spec, context)
  },
})

const { WebSocketServer } = require('ws')
const WebSocket = require('ws')
const { Context } = await import(pathToFileURL(join(modules, '@deepseek-ai/cordis/lib/index.js')).href)
const entry = await import(pathToFileURL(join(onebotRoot, 'lib/index.js')).href)
const { Config, apply, name, inject } = entry

const mediaDir = mkdtempSync(join(tmpdir(), 'xiaoman-hot-reload-'))
const pass = []
const record = (label, detail) => {
  pass.push(label)
  console.log('[hot-reload] PASS ' + label + (detail ? ': ' + detail : ''))
}
const sleep = ms => new Promise(r => setTimeout(r, ms))
async function waitFor(predicate, label, timeoutMs = 8000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (predicate()) return
    await sleep(25)
  }
  throw Error('timeout waiting for ' + label)
}

const server = new WebSocketServer({ host: '127.0.0.1', port: 0 })
await new Promise(resolve => server.once('listening', resolve))
const port = server.address().port
let connections = 0
const clients = new Set()
server.on('connection', socket => {
  connections++
  clients.add(socket)
  socket.on('close', () => clients.delete(socket))
  socket.send(JSON.stringify({ meta_event_type: 'lifecycle', sub_type: 'connect', self_id: '900001', time: Math.floor(Date.now() / 1000) }))
})

function makeContext() {
  const ctx = new Context()
  const noop = () => {}
  const services = {
    tools: { register: () => noop, guard: () => fn => fn, get: () => undefined, list: () => [] },
    systemPrompt: {},
    agents: { create: async () => ({ id: 'stub-agent', cancel: async () => {} }), get: () => undefined, list: () => [] },
    sessions: {},
    agentDefaultModel: { currentSelection: () => undefined },
    agentPresets: { get: () => undefined, list: () => [] },
    sessionPersistence: {},
    workspaceRegistry: {},
    commands: {},
    llm: { listProviders: () => [], listModels: () => [] },
  }
  for (const [key, value] of Object.entries(services)) ctx.provide(key, value)
  return ctx
}
const baseConfig = {
  mode: 'forward',
  url: 'ws://127.0.0.1:' + port,
  accessToken: '',
  mediaDir,
  logLevel: 'warn',
  adminUsers: ['123456'],
  botQQ: '900001',
  reconnectMaxAttempts: 0,
}
const plugin = {
  name,
  inject,
  apply: (ctx, cfg) => apply(ctx, Config(cfg)),
}

try {
  const ctx = makeContext()
  const fiber = ctx.plugin(plugin, Config(baseConfig))
  await fiber.await()
  await waitFor(() => connections === 1 && clients.size === 1, 'initial forward WS')
  record('cold start connects once', 'connections=' + connections)
  assert.equal(fiber.getEffects().filter(e => e.label === 'dsh-onebot.lifecycle').length, 1)

  // Cordis config reload re-executes apply on the same fiber; old effect must be
  // disposed before the new connection starts, leaving exactly one live socket.
  for (let i = 0; i < 3; i++) {
    const before = connections
    await fiber.update(Config({ ...baseConfig, logLevel: i % 2 ? 'info' : 'warn' }), true)
    await waitFor(() => connections >= before + 1, 'reload #' + (i + 1) + ' reconnect')
    await sleep(120)
    assert.equal(clients.size, 1, 'reload #' + (i + 1) + ' left ghost sockets: ' + clients.size)
    assert.equal(fiber.getEffects().filter(e => e.label === 'dsh-onebot.lifecycle').length, 1, 'reload #' + (i + 1) + ' left duplicate lifecycle effects')
    record('config reload #' + (i + 1) + ' has single owner', 'connections=' + connections + ' live=' + clients.size)
  }

  // Unexpected peer disconnect must climb the reconnect ladder back to one socket.
  const beforeDrop = connections
  for (const socket of clients) socket.close(4001, 'peer restart')
  await waitFor(() => connections >= beforeDrop + 1, 'disconnect reconnect', 10000)
  await sleep(120)
  assert.equal(clients.size, 1, 'reconnect left ghost sockets: ' + clients.size)
  record('peer disconnect reconnects once', 'connections=' + connections + ' live=' + clients.size)

  // Unload must stop the transport and cancel every reconnect timer.
  const beforeStop = connections
  await fiber.dispose()
  await waitFor(() => clients.size === 0, 'unload closes socket')
  await sleep(2400)
  assert.equal(connections, beforeStop, 'socket dialed after dispose')
  assert.equal(fiber.getEffects().length, 0)
  record('unload releases transport and timers', 'connections=' + connections)
  await ctx.fiber.dispose()

  // Cold start in a fresh Cordis context still connects.
  const fresh = makeContext()
  const freshFiber = fresh.plugin(plugin, Config(baseConfig))
  await freshFiber.await()
  await waitFor(() => clients.size === 1 && connections > beforeStop, 'cold restart reconnect')
  record('cold start after unload reconnects', 'connections=' + connections)
  await freshFiber.dispose()
  await fresh.fiber.dispose()

  // Reverse mode (NapCat dials into the plugin's WS server) has a distinct
  // ownership boundary: reload must release the port before the new instance
  // binds, and only one server may own the port at a time.
  const probeServer = new WebSocketServer({ host: '127.0.0.1', port: 0 })
  await new Promise(resolve => probeServer.once('listening', resolve))
  const reversePort = probeServer.address().port
  await new Promise(resolve => probeServer.close(resolve))
  let reverseAccepts = 0
  let peerSocket
  let dialerOn = true
  const dial = () => {
    if (!dialerOn || peerSocket) return
    const socket = new WebSocket('ws://127.0.0.1:' + reversePort + '/?access_token=test-token')
    socket.on('open', () => { if (peerSocket !== socket) reverseAccepts++; peerSocket = socket })
    socket.on('close', () => { if (peerSocket === socket) peerSocket = undefined })
    socket.on('error', () => { if (peerSocket === socket) peerSocket = undefined })
  }
  const dialer = setInterval(dial, 250)
  const reverseCtx = makeContext()
  const reverseConfig = {
    ...baseConfig,
    mode: 'reverse',
    host: '127.0.0.1',
    port: reversePort,
    accessToken: 'test-token',
  }
  const reverseFiber = reverseCtx.plugin(plugin, Config(reverseConfig))
  await reverseFiber.await()
  await waitFor(() => reverseAccepts >= 1, 'reverse dial-in', 10000)
  record('reverse cold start accepts dial-in', 'accepts=' + reverseAccepts)

  // Track accepted server-side sockets by wrapping the dialer's counterpart:
  // count a new accept whenever the plugin's server emits a fresh connection.
  for (let i = 0; i < 3; i++) {
    const before = reverseAccepts
    const t0 = Date.now()
    await reverseFiber.update(Config({ ...reverseConfig, logLevel: i % 2 ? 'info' : 'warn' }), true)
    await waitFor(() => peerSocket && reverseAccepts >= before + 1, 'reverse reload #' + (i + 1) + ' dial-in', 25000)
    record('reverse reload #' + (i + 1) + ' restores dial-in', 'elapsedMs=' + (Date.now() - t0))
  }
  // Fault injection: close the live reverse server outside stop() (simulating a
  // host-level socket teardown during reload). A live instance with no pending
  // retry must re-arm within the 15s liveness window instead of stalling forever.
  const beforeFault = reverseAccepts
  const liveServer = globalThis.__hotReloadServers.at(-1)
  assert.ok(liveServer, 'reverse server instance was not observed')
  for (const client of liveServer.clients) client.terminate()
  await new Promise(resolve => liveServer.close(resolve))
  await waitFor(() => reverseAccepts >= beforeFault + 1, 'reverse fault self-heal', 22000)
  record('external reverse server close self-heals', 'accepts=' + reverseAccepts)

  await reverseFiber.dispose()
  await reverseCtx.fiber.dispose()
  const afterDispose = reverseAccepts
  await sleep(900)
  assert.equal(reverseAccepts, afterDispose, 'reverse server accepted a dial after dispose')
  record('reverse unload releases port', 'accepts=' + reverseAccepts)
  dialerOn = false
  clearInterval(dialer)
  if (peerSocket) peerSocket.terminate()
  console.log('[hot-reload] ALL ' + pass.length + ' PASSED')
} finally {
  for (const socket of clients) socket.terminate()
  await new Promise(resolve => server.close(resolve))
  rmSync(mediaDir, { recursive: true, force: true })
}
