#!/usr/bin/env node
// Isolated read-only DSH CUA handshake diagnostic (NOT E01-E08 acceptance).
// It mounts the real DSH 0.3.0-rc.5 tools/subprocess/computer-use/cua-windows
// provider stack on Windows with an isolated copy of the helper executable and
// calls only getCapabilities/listApps (no launch, activation, window, screenshot
// or input requests). Agent/preset registrations are minimized for this probe;
// use an isolated --helper copy, never the production helper path.
//
// Usage: node verify-t06-cua-handshake.mjs --modules <DSH-node_modules> --helper <absolute helper exe>
import { isAbsolute, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { existsSync } from 'node:fs'

const argv = process.argv.slice(2)
const arg = k => { const i = argv.indexOf('--' + k); return i >= 0 ? argv[i + 1] : undefined }
const MODULES = arg('modules')
const helperPath = arg('helper')
if (!MODULES || !helperPath || !isAbsolute(helperPath) || !existsSync(helperPath)) {
  throw new Error('usage: verify-t06-cua-handshake.mjs --modules <DSH-node_modules> --helper <absolute isolated helper exe>')
}
const sdk = async name => import(pathToFileURL(join(MODULES, '@deepseek-ai', name, 'lib/index.js')).href)
const { Context } = await sdk('cordis')
const ctx = new Context()
// The CUA provider's tool execution only needs stable Agent identities for this
// read-only probe; no conversation/session persistence is claimed here.
const probeAgent = {
  id: 'cua-handshake-probe', session: { id: 'cua-handshake-probe' },
  ctx: { effect(fn) { const d = fn(); return () => { if (typeof d === 'function') d() } }, on() { return () => {} } },
}
ctx.provide('agents', { list: () => [probeAgent], get: id => id === probeAgent.id ? probeAgent : undefined })
const disposers = []
async function mount(name, config) {
  const mod = await sdk(name)
  const plugin = mod.default ?? mod
  const fiber = config === undefined ? ctx.plugin(plugin) : ctx.plugin(plugin, config)
  disposers.push(() => fiber.dispose())
  await fiber.await()
}
let summary
try {
  for (const name of ['dsh-session-data-persisted', 'dsh-session-store', 'dsh-session-projection']) await mount(name)
  await mount('dsh-system-prompt')
  await mount('dsh-tools')
  await mount('dsh-tool-registry-native')
  await mount('dsh-subprocess-local')
  await mount('dsh-computer-use')
  await mount('dsh-cua-windows', {
    helperPath, agentPreset: false, blockSystemInput: true, recentActivityWindowMs: 'off',
    cwd: process.cwd(), timeoutMs: 15000, connectTimeoutMs: 20000, graceMs: 2000,
  })
  if (ctx.computerUse?.providerName !== 'dsh-cua' || ctx.tools?.get('cua') === undefined) {
    throw new Error('CUA provider or cua tool was not registered')
  }
  async function call(method) {
    const { results } = await ctx.tools.execute({
      agent: probeAgent,
      calls: [{ id: 'probe-' + method, name: 'cua', arguments: JSON.stringify({ method, params: {} }) }],
      signal: new AbortController().signal,
    })
    const result = results[0]?.result
    if (result?.isError) throw new Error(method + ' failed: ' + (result.error?.message ?? 'unknown error'))
    return result.value
  }
  const capabilities = await call('getCapabilities')
  const apps = await call('listApps')
  summary = {
    pass: capabilities.platform === 'windows' && capabilities.systemInput === false && capabilities.methods.includes('screenshot') && Array.isArray(apps),
    readOnlyOperations: ['getCapabilities', 'listApps'],
    platform: capabilities.platform,
    systemInputBlocked: capabilities.systemInput === false,
    methodCount: capabilities.methods.length,
    screenshotMethodAdvertised: capabilities.methods.includes('screenshot'),
    permissions: capabilities.permissions,
    runningAppCount: Array.isArray(apps) ? apps.length : null,
    windowOrInputActionsSent: 0,
    cleanupOk: false,
  }
} catch (error) {
  summary = { pass: false, error: String(error?.message ?? error) }
} finally {
  try {
    for (const dispose of disposers.reverse()) await dispose()
    if (summary) summary.cleanupOk = true
  } catch (error) {
    if (summary) { summary.pass = false; summary.cleanupError = String(error?.message ?? error) }
  }
}
console.log(JSON.stringify(summary))
process.exitCode = summary?.pass === true && summary?.cleanupOk === true ? 0 : 1
