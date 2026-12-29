import test from 'node:test'
import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import { readFileSync } from 'node:fs'

// Load the real bridge and task helpers. Only the QQ perimeter and host API
// are absent from the offline kit. Unused dependencies fail if invoked.
async function loadBridge() {
  const url = new URL('../overlay/dsh-onebot-qq/lib/bridge.js', import.meta.url)
  const stubs = new Map()
  for (const [, names, spec] of readFileSync(url, 'utf8').matchAll(/^(?:import|export)\s*\{([^}]+)\}\s*from\s*['"]([^'"]+)['"]/gm)) {
    if (spec.startsWith('node:') || ['./task-profile.js', './task-workspace.js'].includes(spec)) continue
    if (!stubs.has(spec)) stubs.set(spec, new Set())
    for (const name of names.split(',')) {
      const exported = name.trim().split(/\s+as\s+/)[0]
      if (exported) stubs.get(spec).add(exported)
    }
  }
  const runtimeContextUrl = new URL('../shared/runtime-context.mjs', import.meta.url).href
  const hook = registerHooks({
    resolve(spec, context, next) {
      if (spec.endsWith('/shared/runtime-context.mjs') || spec === '../../../../../shared/runtime-context.mjs')
        return { shortCircuit: true, url: runtimeContextUrl }
      if (context.parentURL !== url.href || !stubs.has(spec)) return next(spec, context)
      const source = [...stubs.get(spec)].map(name => {
        if (name === 'SessionId') return 'export const SessionId = id => id'
        if (name === 'createUserMessage') return 'export const createUserMessage = spec => spec'
        if (name === 'installModelSelection') return 'export function installModelSelection() {}'
        return 'export function ' + name + '() { throw Error("unexpected dependency") }'
      }).join('\n')
      return { shortCircuit: true, url: 'data:text/javascript,' + encodeURIComponent(source) }
    }
  })
  try { return (await import(url.href)).ChatBridge } finally { hook.deregister() }
}
const ChatBridge = await loadBridge()

function fixture(mode) {
  const guards = []
  const jobKills = []
  let disposed = 0, created = 0
  const jobs = {
    list(owner) { return [
      { id: 'owned-job', owner, status: 'running' },
      { id: 'foreign-job', owner: 'other-session', status: 'running' },
      { id: 'unowned-job', status: 'running' },
      { id: 'stopping-job', owner, status: 'stopping' },
    ] },
    kill(id, owner, reason) { jobKills.push({ id, owner, reason }); return 'requested' },
  }
  const deps = {
    config: {}, policy: { adminUsers: ['10001'] },
    connection: { selfId: 'bot-01', socket: { id: 'socket-1' }, accountGeneration: 7 },
    ctx: { get(name) { return name === 'jobs' ? jobs : undefined } },
    log() {},
    agents: {
      async create({ sessionId, setup }) {
        created++
        const tools = mode === 'no-guard' ? {} : { guard: fn => guards.push(fn) }
        const agent = { id: sessionId, session: mode === 'no-session' ? {} : { id: sessionId }, cancel() {} }
        if (mode !== 'skip-setup') await setup({ tools }, agent)
        if (mode === 'swapped') agent.session = { id: 'other' }
        return { agent, dispose() { disposed++ } }
      }
    }
  }
  const bridge = Object.assign(Object.create(ChatBridge.prototype), {
    deps, stopping: false, registry: { effectiveCwd: () => process.cwd(), modelWiring: () => ({}) }
  })
  const task = { id: 'T1', ownerId: '10001', chatId: 'private:10001', prompt: 'offline',
    status: 'running', createdAt: Date.now(), timeoutAt: Date.now() + 60000 }
  return { task, deps, guards, launch: () => bridge.launchTaskAgent(task), disposed: () => disposed, created: () => created, jobKills: () => jobKills }
}

for (const change of ['revoke', 'bot-change', 'idle-before-poll', 'allowed']) {
  test('running task authority: ' + change, async t => {
    t.mock.timers.enable({ apis: ['setInterval'] })
    const f = fixture()
    const handle = await f.launch()
    const controller = new AbortController()
    const wait = Promise.withResolvers()
    let cancellations = 0, writes = 0
    handle.agent.cancel = () => { cancellations++; controller.abort() }
    handle.agent.followup = () => {}
    handle.agent.whenIdle = () => wait.promise
    try {
      handle.start()
      const done = handle.whenIdle()
      if (change === 'revoke') f.deps.policy.adminUsers = []
      if (change === 'bot-change') f.deps.connection.selfId = 'other'
      t.mock.timers.tick(500)
      if (!controller.signal.aborted) writes++
      if (change === 'idle-before-poll') f.deps.policy.adminUsers = []
      wait.resolve()
      await done
      t.mock.timers.tick(1000)
      assert.equal(writes, ['revoke', 'bot-change'].includes(change) ? 0 : 1)
      assert.equal(cancellations, change === 'allowed' ? 0 : 1)
      assert.equal(Boolean(f.task.authorityLost), change !== 'allowed')
      assert.equal(f.task.runtimeContext.lifecycle, change === 'allowed' ? 'running' : 'cancelling')
      assert.equal(f.jobKills().length, change === 'allowed' ? 0 : 1)
      if (change !== 'allowed') assert.equal(f.jobKills()[0].id, 'owned-job')
    } finally {
      await handle.dispose()
      t.mock.timers.reset()
    }
  })
}

test('launchTaskAgent registers a live guard for the originating session, admin and bot', async () => {
  const f = fixture()
  const handle = await f.launch()
  try {
    const bridgeSource = readFileSync(new URL('../overlay/dsh-onebot-qq/lib/bridge.js', import.meta.url), 'utf8')
    assert.match(bridgeSource, /transitionRuntimeContext: transitionRuntimeContextV1/)
    assert.equal(f.guards.length, 1)
    const dispatch = (agent = handle.agent) => f.guards[0]({ agent, signal: new AbortController().signal })
    assert.equal(dispatch(), undefined)
    f.deps.policy = { adminUsers: [] }
    assert.match(dispatch(), /管理员权限/)
    f.deps.policy = { adminUsers: ['10001'] }
    assert.match(dispatch({ session: { id: 'other' } }), /上下文不匹配/)
    f.deps.connection = { selfId: 'bot-02' }
    assert.match(dispatch(), /账号身份/)
  } finally { await handle.dispose() }
  assert.equal(f.disposed(), 1)
})

test('bot identity is captured before awaiting preset selection', async () => {
  const f = fixture()
  const pending = f.launch()
  f.deps.connection.selfId = 'bot-02'
  const handle = await pending
  try { assert.match(f.guards[0]({ agent: handle.agent }), /账号身份/) }
  finally { await handle.dispose() }
})

test('socket generation is captured before asynchronous preset resolution', async () => {
  const f = fixture()
  const pending = f.launch()
  f.deps.connection.socket = { id: 'socket-2' }
  const handle = await pending
  try { assert.match(f.guards[0]({ agent: handle.agent }), /连接代际/) }
  finally { await handle.dispose() }
})

test('monotonic account generation changes invalidate a task even if socket reference is reused', async () => {
  const f = fixture()
  const handle = await f.launch()
  try {
    assert.equal(f.guards[0]({ agent: handle.agent }), undefined)
    f.deps.connection.accountGeneration++
    assert.match(f.guards[0]({ agent: handle.agent }), /账号代际/)
  } finally { await handle.dispose() }
})

test('same QQ account on a replacement WebSocket cannot continue the old task', async () => {
  const f = fixture()
  const handle = await f.launch()
  try {
    const dispatch = () => f.guards[0]({ agent: handle.agent, signal: new AbortController().signal })
    assert.equal(dispatch(), undefined)
    f.deps.connection.socket = { id: 'socket-2' }
    assert.match(dispatch(), /连接代际/)
  } finally { await handle.dispose() }
})

test('explicit task cancellation kills only running jobs owned by its exact Agent', async () => {
  const f = fixture()
  const handle = await f.launch()
  await handle.cancel({ kind: 'user' })
  assert.equal(f.task.cancelRequested, true)
  assert.equal(f.task.runtimeContext.lifecycle, 'cancelling')
  assert.deepEqual(f.jobKills(), [{ id: 'owned-job', owner: handle.agent.id, reason: 'task cancellation' }])
  await handle.dispose()
})

test('explicit task cancellation kills only running jobs owned by its exact Agent', async () => {
  const f = fixture()
  const handle = await f.launch()
  await handle.cancel({ kind: 'user' })
  assert.equal(f.task.cancelRequested, true)
  assert.equal(f.task.runtimeContext.lifecycle, 'cancelling')
  assert.deepEqual(f.jobKills(), [{ id: 'owned-job', owner: handle.agent.id, reason: 'task cancellation' }])
  await handle.dispose()
})

test('invalid QQ task origins are rejected before creating an Agent', async () => {
  for (const [ownerId, chatId] of [['10001', 'group:90009'], ['10001', 'private:20002']]) {
    const f = fixture()
    f.task.ownerId = ownerId
    f.task.chatId = chatId
    await assert.rejects(f.launch(), /来源身份/)
    assert.equal(f.created(), 0)
  }
})

test('setup rejects absent guard registration or absent Agent session', async () => {
  for (const [mode, reason] of [['no-guard', /工具授权门禁/], ['no-session', /Session 身份不匹配/]]) {
    const f = fixture(mode)
    await assert.rejects(f.launch(), reason)
    assert.equal(f.guards.length, 0)
  }
})

test('a different session returned after setup is rejected and released once', async () => {
  const f = fixture('swapped')
  await assert.rejects(f.launch(), /Session 身份不匹配/)
  assert.equal(f.disposed(), 1)
})

test('a matching session returned without setup is rejected and released once', async () => {
  const f = fixture('skip-setup')
  await assert.rejects(f.launch(), /未安装授权门禁/)
  assert.equal(f.guards.length, 0)
  assert.equal(f.disposed(), 1)
})
