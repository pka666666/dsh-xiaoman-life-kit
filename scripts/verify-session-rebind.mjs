import assert from 'node:assert/strict'
import test from 'node:test'
import { mkdtemp, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { pathToFileURL } from 'node:url'

const [root, onebot] = process.argv.slice(2)
const load = (pkg, file) => import(pathToFileURL(join(pkg, 'lib', file)).href)
const { AsyncTaskRunner } = await load(onebot || join(root, 'dsh-onebot-qq'), 'async-task-runner.js')
const { createLongTermMemory } = await load(onebot ? root : join(root, 'dsh-dafeiyu-life'), 'long-term-memory.mjs')

function makeAgent(id) {
  const tools = new Map(), listeners = new Set()
  const ctx = {
    on(event, handler) {
      const item = { event, handler }
      listeners.add(item)
      return () => listeners.delete(item)
    },
    tools: { register(spec) {
      tools.set(spec.name, spec)
      return () => tools.delete(spec.name)
    } },
    systemPrompt: { section: () => () => {}, context: () => () => {} },
  }
  return { id, ctx, tools, listeners, session: { messages: [] },
    entered: Promise.withResolvers(), idle: Promise.withResolvers() }
}

// The synthetic host moves the selected Life Session when a QQ task takes over.
// The runner and memory facade both come from the staged release packages.
test('late QQ output and detached Life writes cannot cross a Session handover', { timeout: 7000 }, async t => {
  const dataDir = await mkdtemp(join(tmpdir(), 'xiaoman-rebind-'))
  t.after(() => rm(dataDir, { recursive: true, force: true }))
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 1800000000000 })
  const old = makeAgent('old'), fresh = makeAgent('fresh')
  const agents = new Map([[old.id, old], [fresh.id, fresh]])
  let mainSessionId = old.id
  const memory = createLongTermMemory({
    dataDir, agents, getConfig: () => ({ mainSessionId, dmOwnerUid: '123456' }),
    getSessionIntegration: () => ({ mode: 'autonomous-life', revision: 1 }),
    getSessionCapabilities: () => ({ persona: true, automaticMemory: true }),
    defineTool: spec => spec, logger: { warn() {}, info() {} },
  })
  const sent = []
  const runner = new AsyncTaskRunner({
    now: () => Date.now(), log() {},
    sendToChat: async (_, text) => { sent.push(text); return ['sent'] },
    stateFile: join(dataDir, 'tasks.json'), adminUsers: ['10001'],
    settings: { enabled: true, maxConcurrent: 1, maxQueued: 2, timeoutMs: 1000 },
    launchAgent: async ({ prompt }) => {
      const agent = agents.get(prompt)
      return {
        sessionId: agent.id,
        start() { mainSessionId = agent.id; memory.refreshSessionMount() },
        cancel() {}, dispose() {},
        whenIdle() { agent.entered.resolve(); return agent.idle.promise },
      }
    },
  })
  const submit = async name => runner.tasks.get((await runner.handleCommand({
    chatId: 'private:10001', userId: '10001', text: '/task ' + name
  })).taskId)
  const emit = (id, seq, text) => runner.onSessionEvent(id, {
    seq, type: 'assistant/message', data: { message: { content: [{ type: 'text', text }] } }
  })
  const remember = tool => tool.execute({
    memory_kind: 'experience', text: '我刚刚学会了新的绘画技巧', tags: ['学习'], importance: 0.6,
  }, { signal: new AbortController().signal })
  try {
    memory.start()
    await runner.start()
    const first = await submit(old.id)
    await old.entered.promise
    const stale = old.tools.get('dafeiyu_remember')
    assert.ok(stale)
    const second = await submit(fresh.id)
    assert.equal(second.status, 'queued')
    t.mock.timers.tick(1000)
    await new Promise(resolve => setImmediate(resolve))
    t.mock.timers.tick(2000)
    await first._done
    await fresh.entered.promise
    assert.equal(first.status, 'failed')
    assert.equal(old.tools.size + old.listeners.size, 0)
    const before = sent.length
    runner.onSessionEvent(fresh.id, { seq: 0, type: 'turn/start', data: {} })
    emit(fresh.id, 1, 'partial')
    emit(old.id, 99, 'stale-output')
    assert.equal((await remember(stale)).ok, false)
    assert.equal(memory.list().length, 0)
    runner.onSessionEvent(old.id, { seq: 100, type: 'turn/end', data: { reason: { kind: 'error', error: { message: 'old failed' } } } })
    old.idle.resolve()
    await new Promise(resolve => setImmediate(resolve))
    assert.equal(second.status, 'running')
    assert.equal(second._lastText, 'partial')
    assert.equal(sent.length, before)
    assert.deepEqual([...runner.bySession], [[fresh.id, second.id]])
    assert.equal((await remember(fresh.tools.get('dafeiyu_remember'))).ok, true)
    assert.equal(memory.list().length, 1)
    emit(fresh.id, 2, 'current-output')
    runner.onSessionEvent(fresh.id, { seq: 3, type: 'turn/end', data: { reason: { kind: 'completed' } } })
    fresh.idle.resolve()
    await second._done
    assert.equal(second.status, 'completed')
    assert.equal(second.result, 'current-output')
    assert.equal(sent.length, before + 1)
    assert.match(sent.at(-1), /current-output/)
    assert.doesNotMatch(sent.join(''), /stale-output/)
    assert.equal(runner.bySession.size + runner.active.size, 0)
  } finally {
    old.idle.resolve()
    fresh.idle.resolve()
    t.mock.timers.reset()
    memory.stop()
    await runner.stop()
  }
  assert.equal(fresh.tools.size + fresh.listeners.size, 0)
})
