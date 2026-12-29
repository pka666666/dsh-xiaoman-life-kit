// T03 regression: real ChatBridge.installChannelScope prompt section must inject
// configured memoryFiles ONLY into the configured Life owner's private chat.
// Non-owner admin private chats, member private chats and groups must not read
// or receive memory text; clearing the live policy immediately removes it.
import test from 'node:test'
import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const overlayLib = path.join(repoRoot, 'overlay/dsh-onebot-qq/lib')
const sharedChannelUrl = pathToFileURL(path.join(repoRoot, 'shared/qq-bridge-channel.mjs')).href
const realSpecs = new Set([
  './tools.js', './xiaoman-qq-authority.js', './qq-agreement-owner-turn.js', './qq-owner-agreement-tool.js',
  './prompt.js', './prompt-setup.js', './prompt-paths.js',
])

async function loadChatBridge() {
  const urls = ['bridge.js', 'tools.js'].map(name => pathToFileURL(path.join(overlayLib, name)).href)
  const stubs = new Map()
  for (const url of urls) {
    const source = fs.readFileSync(new URL(url), 'utf8')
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
    registerAskUserTool: '() => {}',
    createUserMessage: 'input => ({ id: "host-msg", role: "user", content: input?.content, source: input?.source })',
    napcatApiRules: '() => ({ legacy: false })',
    napcatToolDescription: '() => "napcat"',
    napcatActionDescription: '() => "action"',
    NAPCAT_API_LIST_ACTION: '"list"',
    napcatApiListing: '() => ({})',
    checkNapcatAction: '() => undefined',
    checkNapcatParamPaths: 'async () => undefined',
    cleanOutboundText: 'text => text',
    numericReplyId: 'value => /^-?\\d+$/.test(String(value)) ? String(value) : undefined',
    stripMarkdown: 'text => text',
    parseMessage: '() => []',
    cqUnescape: 'text => text',
    fileToBase64: 'async () => ""',
    isUrl: '() => false',
  }
  const hook = registerHooks({
    resolve(spec, ctx, next) {
      if (spec.endsWith('shared/qq-bridge-channel.mjs')) {
        return { shortCircuit: true, url: sharedChannelUrl }
      }
      // Unmodified upstream helper that is not part of overlay/ (present only in the installed package).
      if (spec === './errors.js' && ctx.parentURL?.includes('/overlay/dsh-onebot-qq/lib/')) {
        return { shortCircuit: true, url: 'data:text/javascript,' + encodeURIComponent('export const describeError = error => String(error?.message ?? error)\nexport const errorStack = () => ""') }
      }
      if (!urls.includes(ctx.parentURL) || !stubs.has(spec)) return next(spec, ctx)
      const source = [...stubs.get(spec)].map(name => expressions[name] !== undefined
        ? 'export const ' + name + ' = ' + expressions[name]
        : 'export function ' + name + '() { throw Error("unexpected adapter: ' + name + '") }').join('\n')
      return { shortCircuit: true, url: 'data:text/javascript,' + encodeURIComponent(source) }
    },
  })
  try { return await Promise.all(urls.map(url => import(url))) }
  finally { hook.deregister() }
}
const [[{ ChatBridge }], { PromptLoader }] = await Promise.all([
  loadChatBridge(),
  import(pathToFileURL(path.join(overlayLib, 'prompt-setup.js')).href),
])

const OWNER = '100001'
const OTHER_ADMIN = '100002'
const MEMBER = '200001'
const GROUP = '300001'
const BOT = '900001'

function createCtx() {
  const listeners = new Map()
  const sections = []
  const ctx = {
    tools: {
      register: () => () => {},
      guard: () => () => {},
    },
    systemPrompt: { section: def => { sections.push(def); return () => {} } },
    on(name, fn) {
      const list = listeners.get(name) ?? []
      list.push(fn)
      listeners.set(name, list)
      return () => {}
    },
  }
  ctx.__sections = sections
  return ctx
}

test('bridge prompt section: memory only in configured Life owner private chat, live policy change revoked', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'xiaoman-t03-prompt-'))
  try {
    const dm = path.join(dir, 'dm.md')
    const group = path.join(dir, 'group.md')
    const mem = path.join(dir, 'mem.md')
    fs.writeFileSync(dm, 'DM_EXTRA_CANARY')
    fs.writeFileSync(group, 'GROUP_EXTRA_CANARY')
    fs.writeFileSync(mem, 'OWNER_PRIVATE_MEMORY_CANARY')
    const policy = { lifeOwnerQQ: OWNER, adminUsers: [OWNER, OTHER_ADMIN] }
    const bridge = Object.assign(Object.create(ChatBridge.prototype), {
      deps: {
        connection: { selfId: BOT, connected: true, accountGeneration: 1 },
        policy,
        config: {
          dmPromptFile: dm, groupPromptFile: group,
          memoryFilesEnabled: true, memoryFiles: [mem],
          restrictedMemberPrefix: '', permissions: { memberTools: 'none' }, promptStyle: 'tag',
          maxImageBytes: 1, maxVoiceBytes: 1, maxFileBytes: 1,
        },
        log: () => {},
      },
      registry: { chats: new Map(), bySession: new Map() },
      prompts: new PromptLoader({ log: () => {} }),
      proactiveTiers: new Map(),
      interim: { onNewUserTurn() {} },
      tails: { push() {}, drop() {} },
      prefixTurn: (_chatId, text) => text,
      syncSessionTitle: () => {},
      startTyping: () => {},
      memberToolTier: () => 'admin',
    })
    const sections = {}
    for (const [alias, chatId] of [
      ['owner', 'private:' + OWNER],
      ['otherAdmin', 'private:' + OTHER_ADMIN],
      ['member', 'private:' + MEMBER],
      ['group', 'group:' + GROUP],
    ]) {
      const ctx = createCtx()
      bridge.installChannelScope(ctx, chatId)
      assert.equal(ctx.__sections.length, 1, alias + ' should install exactly one prompt section')
      sections[alias] = () => ctx.__sections[0].text()
    }
    const ownerText = sections.owner()
    assert.match(ownerText, /## 我的记忆/, 'owner private chat gets memory section')
    assert.ok(ownerText.includes('OWNER_PRIVATE_MEMORY_CANARY'), 'owner private chat gets memory content')
    assert.ok(ownerText.includes('DM_EXTRA_CANARY'), 'owner private chat gets dm extra prompt')

    for (const alias of ['otherAdmin', 'member', 'group']) {
      const text = sections[alias]()
      assert.ok(!text.includes('## 我的记忆'), alias + ' must not get memory section')
      assert.ok(!text.includes('OWNER_PRIVATE_MEMORY_CANARY'), alias + ' must not get memory content')
    }
    assert.ok(sections.otherAdmin().includes('DM_EXTRA_CANARY'), 'non-owner admin private chat still gets dm extra prompt only')
    assert.ok(sections.member().includes('DM_EXTRA_CANARY'), 'member private chat still gets dm extra prompt only')
    assert.ok(sections.group().includes('GROUP_EXTRA_CANARY'), 'group gets group extra prompt')

    // Live policy: once lifeOwnerQQ is cleared the very next prompt assembly stops injecting memory.
    policy.lifeOwnerQQ = ''
    const revoked = sections.owner()
    assert.ok(!revoked.includes('## 我的记忆') && !revoked.includes('OWNER_PRIVATE_MEMORY_CANARY'), 'cleared owner immediately loses memory injection')
    // Bind to another admin: only that chat receives memory, never the old owner.
    policy.lifeOwnerQQ = OTHER_ADMIN
    assert.ok(sections.otherAdmin().includes('OWNER_PRIVATE_MEMORY_CANARY'), 'new binding receives memory')
    assert.ok(!sections.owner().includes('OWNER_PRIVATE_MEMORY_CANARY'), 'old owner loses memory on rebind')
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})
