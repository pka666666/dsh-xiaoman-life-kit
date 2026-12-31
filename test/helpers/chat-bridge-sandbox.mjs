// 离线加载真实 ChatBridge / 真实 qq-owner-bridge（仅桩掉仓库外的宿主/上游依赖）。
// 与 test/t04-owner-agreement-lifecycle.test.mjs 同法：registerHooks 只作用于显式列出的模块说明符，
// shared/qq-bridge-channel.mjs 统一指向仓库 shared 真实字节，使 Life 与 OneBot 共享同一 Symbol 通道。
import { registerHooks } from 'node:module'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const onebotLib = path.join(repoRoot, 'overlay', 'dsh-onebot-qq', 'lib')
const lifeLib = path.join(repoRoot, 'overlay', 'dsh-dafeiyu-life', 'lib')
const sharedChannelUrl = pathToFileURL(path.join(repoRoot, 'shared', 'qq-bridge-channel.mjs')).href

export async function loadChatBridge({ libDir = onebotLib } = {}) {
  const urls = ['bridge.js', 'tools.js'].map(name => pathToFileURL(path.join(libDir, name)).href)
  const realSpecs = new Set(['./tools.js', './xiaoman-qq-authority.js', './qq-agreement-owner-turn.js', './qq-owner-agreement-tool.js'])
  const stubs = new Map()
  for (const url of urls) {
    const source = readFileSync(new URL(url), 'utf8')
    for (const [, names, spec] of source.matchAll(/^(?:import|export)\s*\{([^}]+)\}\s*from\s*['"]([^'"]+)['"]/gm)) {
      if (spec.startsWith('node:') || realSpecs.has(spec)) continue
      if (!stubs.has(spec)) stubs.set(spec, new Set())
      for (const name of names.split(',')) {
        const exported = name.trim().split(/\s+as\s+/)[0]
        if (exported) stubs.get(spec).add(exported)
      }
    }
  }
  const expressions = {
    defineTool: 'value => value',
    currentInjectRound: '() => undefined',
    currentTrace: '() => undefined',
    describeError: 'error => String(error?.message ?? error)',
    errorStack: '() => ""',
    TRACE_REASONS: 'new Proxy({}, { get: (_target, key) => String(key) })',
    ASK_USER_TIMEOUT_SECONDS: '300',
    isSilenceText: 'text => false',
    registerAskUserTool: '() => {}',
    buildPlatformPrompt: '(prefix, extra, memoryText) => [prefix, extra, memoryText].filter(Boolean).join("\\n")',
    createUserMessage: 'input => ({ id: "host-" + (globalThis.__t12HostSeq = (globalThis.__t12HostSeq ?? 0) + 1), role: "user", content: input?.content, source: input?.source })',
    napcatApiRules: '() => ({ legacy: false })',
    napcatToolDescription: '() => "napcat"',
    napcatActionDescription: '() => "action"',
    NAPCAT_API_LIST_ACTION: '"list"',
    napcatApiListing: '() => ({})',
    checkNapcatAction: '() => undefined',
    checkNapcatParamPaths: 'async () => undefined',
  }
  const hook = registerHooks({
    resolve(spec, ctx, next) {
      if (spec.endsWith('shared/qq-bridge-channel.mjs')) return { shortCircuit: true, url: sharedChannelUrl }
      if (!urls.includes(ctx.parentURL) || !stubs.has(spec)) return next(spec, ctx)
      const source = [...stubs.get(spec)].map(name => expressions[name] !== undefined
        ? 'export const ' + name + ' = ' + expressions[name]
        : 'export function ' + name + '() { throw Error("unexpected adapter: ' + name + '") }').join('\n')
      return { shortCircuit: true, url: 'data:text/javascript,' + encodeURIComponent(source) }
    },
  })
  try { return (await import(urls[0])).ChatBridge }
  finally { hook.deregister() }
}

export async function loadLifeOwnerBridge() {
  // 仅 life-interests.mjs（上游未改、未入 overlay）用最小桩；SQLite、守门、outbox、提示词组装均为 overlay 原字节。
  const interestsStub = 'data:text/javascript,' + encodeURIComponent([
    'export function listLifeInterests() { return [] }',
    'export function normalizeCoreInterestTopics(value) { return Array.isArray(value) ? value : [] }',
  ].join('\n'))
  const url = pathToFileURL(path.join(lifeLib, 'qq-owner-bridge.mjs')).href
  const hook = registerHooks({
    resolve(spec, ctx, next) {
      if (spec.includes('shared/qq-bridge-channel.mjs')) return { shortCircuit: true, url: sharedChannelUrl }
      if (spec === './life-interests.mjs') return { shortCircuit: true, url: interestsStub }
      return next(spec, ctx)
    },
  })
  try { return await import(url) }
  finally { hook.deregister() }
}
