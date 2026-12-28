#!/usr/bin/env node
// Native ESM integration check against the exact patched npm package unpacked by
// verify-patch-apply.mjs. Unlike the offline characterization test, this loads
// the real facade, kernel, adapter and every relative upstream dependency.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

const packageRoot = path.resolve(process.argv[2] || '')
const facadePath = path.join(packageRoot, 'lib', 'long-term-memory.mjs')
if (!fs.existsSync(facadePath)) throw new Error('patched Life package is missing lib/long-term-memory.mjs')

const { createLongTermMemory, validateIdentityMemoryBackup } =
  await import(pathToFileURL(facadePath).href)
assert.equal(typeof createLongTermMemory, 'function', 'facade must load through native ESM')
assert.equal(typeof validateIdentityMemoryBackup, 'function', 'public backup validator export must remain available')

const makeAgent = id => {
  const eventHandlers = new Map()
  const tools = new Map()
  const prompts = new Map()
  const on = (map, key, value) => {
    const rows = map.get(key) || []
    rows.push(value)
    map.set(key, rows)
    return () => {
      const current = map.get(key) || []
      const next = current.filter(item => item !== value)
      if (next.length) map.set(key, next)
      else map.delete(key)
    }
  }
  const mountPrompt = spec => {
    prompts.set(spec.name, spec)
    return () => { if (prompts.get(spec.name) === spec) prompts.delete(spec.name) }
  }
  const ctx = {
    on: (event, handler) => on(eventHandlers, event, handler),
    tools: {
      register(spec) {
        tools.set(spec.name, spec)
        return () => { if (tools.get(spec.name) === spec) tools.delete(spec.name) }
      },
    },
    systemPrompt: { section: mountPrompt, context: mountPrompt },
  }
  return { id, ctx, eventHandlers, tools, prompts, session: { messages: [] } }
}

const createRuntime = ({ dataDir, agents, getSessionId, getRevision }) => {
  fs.mkdirSync(dataDir, { recursive: true })
  return createLongTermMemory({
    dataDir,
    agents,
    getConfig: () => ({ mainSessionId: getSessionId(), dmOwnerUid: '123456' }),
    getSessionIntegration: () => ({ mode: 'autonomous-life', revision: getRevision() }),
    getSessionCapabilities: () => ({ persona: true, automaticMemory: true }),
    defineTool: spec => spec,
    logger: { warn() {}, info() {} },
  })
}

const dispatch = (agent, event, payload) => {
  for (const handler of agent.eventHandlers.get(event) || []) handler(payload)
}
const requiredTools = ['dafeiyu_remember', 'dafeiyu_memory_recall', 'dafeiyu_life_recall']
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'xiaoman-identity-memory-esm-'))

try {
  const first = makeAgent('session-a')
  const second = makeAgent('session-b')
  const agents = new Map([['session-a', first], ['session-b', second]])
  let sessionId = 'session-a'
  let revision = 1
  const memory = createRuntime({
    dataDir: path.join(root, 'identity'),
    agents,
    getSessionId: () => sessionId,
    getRevision: () => revision,
  })

  try {
    memory.start()
    for (const name of requiredTools) {
      const spec = first.tools.get(name)
      assert.ok(spec, 'real ESM facade must register ' + name)
      assert.equal(typeof spec.output?.schema, 'object', name + ' must retain output.schema')
      assert.equal(typeof spec.output?.render, 'function', name + ' must retain output.render')
    }
    assert.ok(first.eventHandlers.size > 0, 'main Session event hooks must mount')
    assert.ok(first.prompts.size > 0, 'main Session prompt sections must mount')

    const beforeRevision = first.tools.get('dafeiyu_remember')
    revision++
    memory.refreshSessionMount()
    assert.notEqual(first.tools.get('dafeiyu_remember'), beforeRevision, 'revision changes must dispose and remount the same Session')
    assert.ok(first.eventHandlers.size > 0)

    const message = { id: 'esm-owner-message-1', role: 'user', content: '我最喜欢的饮料是乌龙茶' }
    dispatch(first, 'agent/inbox/inserted', { message })
    dispatch(first, 'agent/inbox/claimed', { turn: 1, message })
    const remember = first.tools.get('dafeiyu_remember')
    const args = {
      text: '主人最喜欢的饮料是乌龙茶',
      memory_category: 'stable_profile',
      fact_key: '主人.偏好.饮料',
      importance: 0.8,
      tags: ['饮料'],
    }
    const firstWrite = await remember.execute(args, { signal: new AbortController().signal })
    assert.equal(firstWrite.ok, true, 'tool execution must persist through the real facade and kernel')
    const duplicateWrite = await remember.execute(args, { signal: new AbortController().signal })
    assert.equal(duplicateWrite.ok, true)
    assert.equal(duplicateWrite.duplicate, true, 'replayed exact facts must deduplicate')

    const stored = JSON.parse(fs.readFileSync(path.join(memory.storeDir, 'dafeiyu.json'), 'utf8'))
    assert.equal(stored.version, 3)
    assert.equal(stored.scope, 'dafeiyu-identity')
    assert.equal(stored.memories.length, 1)
    assert.equal(stored.memories[0].text, args.text)
    assert.equal(stored.memories[0].事实键, args.fact_key)
    assert.ok(fs.readFileSync(path.join(memory.storeDir, 'dafeiyu.json'), 'utf8').endsWith('\n'))

    const backup = memory.exportBackup()
    assert.equal(backup.format, 'dsh-dafeiyu-identity-memory-backup')
    assert.equal(backup.schema, 1)
    assert.equal(validateIdentityMemoryBackup(backup).summary.total, 1)
    memory.clear()
    assert.equal(memory.list().length, 0)
    memory.restoreBackup(backup)
    assert.equal(memory.list().length, 1, 'backup restore must round-trip through the real facade')

    sessionId = 'session-b'
    revision++
    memory.refreshSessionMount()
    for (const name of requiredTools) {
      assert.equal(first.tools.has(name), false, 'old Session must release ' + name)
      assert.ok(second.tools.has(name), 'new Session must mount ' + name)
    }
    assert.equal(first.eventHandlers.size, 0, 'old Session event hooks must be disposed')
    assert.equal(first.prompts.size, 0, 'old Session prompts must be disposed')
  } finally {
    memory.stop()
  }
  for (const name of requiredTools) assert.equal(second.tools.has(name), false, 'plugin stop must release ' + name)
  assert.equal(second.eventHandlers.size, 0, 'plugin stop must release event hooks')
  assert.equal(second.prompts.size, 0, 'plugin stop must release prompts')

  // Exercise the legacy per-Session migration through the same native ESM facade.
  const legacyAgent = makeAgent('session-legacy')
  const legacyAgents = new Map([['session-legacy', legacyAgent]])
  const legacyMemory = createRuntime({
    dataDir: path.join(root, 'legacy'),
    agents: legacyAgents,
    getSessionId: () => 'session-legacy',
    getRevision: () => 1,
  })
  try {
    fs.mkdirSync(legacyMemory.storeDir, { recursive: true })
    const row = { id: 'legacy-memory-1', text: '主人喜欢乌龙茶', category: 'stable_profile', importance: 0.8, 事实键: '主人.偏好.饮料' }
    const legacy = { version: 2, memories: [row], traces: [], deleted: [] }
    fs.writeFileSync(path.join(legacyMemory.storeDir, 'session-a.json'), JSON.stringify(legacy), 'utf8')
    fs.writeFileSync(path.join(legacyMemory.storeDir, 'session-b.json'), JSON.stringify({ ...legacy, memories: [{ ...row, id: 'legacy-memory-2' }] }), 'utf8')
    legacyMemory.start()
    assert.equal(legacyMemory.list().length, 1, 'equivalent legacy memories must deduplicate')
    assert.equal(fs.existsSync(path.join(legacyMemory.storeDir, 'session-a.json')), true, 'migration must preserve the first source file')
    assert.equal(fs.existsSync(path.join(legacyMemory.storeDir, 'session-b.json')), true, 'migration must preserve the second source file')
    const migrated = JSON.parse(fs.readFileSync(path.join(legacyMemory.storeDir, 'dafeiyu.json'), 'utf8'))
    assert.deepEqual(migrated.migration.legacySessionFiles.sort(), ['session-a.json', 'session-b.json'])
    assert.equal(migrated.memories[0].source, 'v2478-session-memory-migration')
  } finally {
    legacyMemory.stop()
  }

  // A malformed existing identity store must fail closed without being replaced.
  const damagedAgent = makeAgent('session-damaged')
  const damagedMemory = createRuntime({
    dataDir: path.join(root, 'damaged'),
    agents: new Map([['session-damaged', damagedAgent]]),
    getSessionId: () => 'session-damaged',
    getRevision: () => 1,
  })
  const damagedPath = path.join(damagedMemory.storeDir, 'dafeiyu.json')
  fs.mkdirSync(damagedMemory.storeDir, { recursive: true })
  fs.writeFileSync(damagedPath, 'not-json', 'utf8')
  assert.throws(() => damagedMemory.start(), /JSON|Unexpected|长期记忆|身份记忆/i)
  assert.equal(fs.readFileSync(damagedPath, 'utf8'), 'not-json', 'damaged source bytes must be preserved')
  damagedMemory.stop()
} finally {
  fs.rmSync(root, { recursive: true, force: true })
}

console.log('[memory-runtime] native ESM facade/kernel/adapter integration passed')
