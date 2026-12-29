import assert from 'node:assert/strict'
import { realpathSync, existsSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { registerHooks } from 'node:module'

export const name = 'xiaoman-stage-probe'

export async function apply(ctx) {
  const cleanup = []
  const routes = new Set(), tools = new Set()
  const sessionTools = new Set(), prompts = new Set(), handlers = new Set()
  let effects = 0, released = 0
  const errors = []
  const report = {}
  try {
    const root = realpathSync(process.env.DSH_HOME)
    assert.equal(process.env.STAGE_ISOLATED, '1')
    assert.equal(realpathSync(process.env.USERPROFILE), root)
    assert.equal(realpathSync(process.env.HOME), root)
    assert.equal(process.permission?.has('child'), false)
    assert.equal(process.permission?.has('fs.write', dirname(root)), false)
    assert.equal(basename(root), 'staging')
    assert.match(basename(dirname(root)), /^xiaoman-acceptance-/)
    const profile = join(root, 'profiles', 'acceptance')
    assert.equal(realpathSync(fileURLToPath(import.meta.url)), join(profile, 'stage-probe.mjs'))
    const entry = join(profile, 'node_modules', 'dsh-dafeiyu-life', 'index.js')
    assert.equal(realpathSync(entry), entry)
    const restart = process.env.STAGE_RESTART === '1'
    assert.equal(existsSync(join(root, 'bili-duty')), restart, 'unexpected staging home state')
    assert.equal(typeof ctx.effect, 'function')

    // Real Cordis effect setup. The same once-only cleanup runs either on
    // immediate probe disposal or later when the CLI unloads the plugin.
    function effect(setup, ...args) {
      return ctx.effect(() => {
        const dispose = setup()
        assert.equal(typeof dispose, 'function')
        effects++
        let active = true
        const release = async () => {
          if (!active) return
          active = false
          await dispose()
          released++
        }
        cleanup.push(release)
        return release
      }, ...args)
    }
    function register(set, spec) {
      assert(spec)
      set.add(spec)
      return () => { set.delete(spec) }
    }
    const agent = {
      id: 'probe', session: { messages: [] },
      ctx: {
        on: (event, handler) => register(handlers, { event, handler }),
        tools: { register: spec => register(sessionTools, spec) },
        systemPrompt: {
          section: spec => register(prompts, spec),
          context: spec => register(prompts, spec),
        },
      },
    }
    const services = {
      dshHomePath: (...segments) => join(root, ...segments),
      tools: { register: spec => effect(() => register(tools, spec)) },
      webServer: { register: spec => register(routes, spec) },
      agents: { list: () => [agent], get: id => id === agent.id ? agent : undefined },
      settings: { describe: () => [{ ns: life.name, value: config, user: config }] },
      connection: {}, sessionTitle: { get: () => undefined }, systemPrompt: {},
    }
    const scoped = {
      ...services, effect, logger: ctx.logger,
      get: key => Object.hasOwn(services, key) ? services[key] : undefined,
    }
    // Reject the unconditional video bridge bind without allocating any socket.
    const video = new URL('./node_modules/dsh-dafeiyu-life/lib/life-video-action-bridge.mjs', import.meta.url)
    const hooks = registerHooks({
      resolve(specifier, context, next) {
        if (context.parentURL !== video.href || specifier !== 'node:http') return next(specifier, context)
        report.videoHttp = 'denied-listen-stub'
        return { shortCircuit: true, url: 'data:text/javascript,' + encodeURIComponent(`
          import { EventEmitter } from 'node:events'
          export function createServer() {
            return Object.assign(new EventEmitter(), {
              listen() { throw Error('No network in staging') }, close() {},
            })
          }
        `) }
      },
    })
    const life = await import('./node_modules/dsh-dafeiyu-life/index.js').finally(() => hooks.deregister())
    const { validateLocalDataPath } = await import('./node_modules/dsh-dafeiyu-life/lib/storage-location.mjs')
    validateLocalDataPath(root)
    assert.equal(life.name, 'dafeiyu-life')
    report.mode = 'disabled'
    const config = {
      perDay: 1, mentionName: 'probe', overlayMcp: false,
      masterEnabled: false, lifeAgentMode: 'off', autoComment: false,
      commentSyncDynamic: false, qqOwnerProactiveEnabled: false,
      mainSessionId: agent.id, mainSessionBridgeEnabled: false, mainSessionAutoSync: false,
      ownerSpontaneousChatEnabled: false, mainSessionBackgroundResumeEnabled: false,
    }
    await life.apply(scoped, config)
    report.tools = tools.size
    report.routes = routes.size
    report.sessionTools = [...sessionTools].map(spec => spec.name)
    report.handlers = handlers.size
    report.prompts = prompts.size
    assert(tools.size > 0 && routes.size > 0, 'Life failed to register tools or routes')
    for (const tool of ['dafeiyu_remember', 'dafeiyu_memory_recall', 'dafeiyu_life_recall']) {
      const spec = [...sessionTools].find(item => item.name === tool)
      assert(spec, 'missing tool ' + tool)
      assert(spec.output?.schema && typeof spec.output.schema === 'object', tool + ' schema')
      assert.equal(typeof spec.output.render, 'function', tool + ' render')
    }
    report.memoryContracts = 3
    const run = (name, args) => [...sessionTools].find(item => item.name === name)
      .execute(args, { signal: new AbortController().signal })
    const message = { id: 'probe-1', role: 'user', content: '我最喜欢的饮料是乌龙茶' }
    for (const type of ['agent/inbox/inserted', 'agent/inbox/claimed']) {
      for (const { event, handler } of handlers) {
        if (event === type) await handler(type.endsWith('claimed') ? { turn: 1, message } : { message })
      }
    }
    const args = { text: '主人最喜欢的饮料是乌龙茶', memory_category: 'stable_profile',
      fact_key: '主人.偏好.饮料', importance: 0.8, tags: ['饮料'] }
    const initial = await run('dafeiyu_remember', args)
    report.write = initial.ok === true
    report.duplicateOnEntry = initial.duplicate === true
    assert.equal(report.duplicateOnEntry, restart, 'identity fact must survive a full CLI restart')
    assert(report.write, 'test fact was not written')
    if (report.write) {
      const replay = await run('dafeiyu_remember', args)
      report.duplicate = replay.ok === true && replay.duplicate === true
      assert(report.duplicate, 'exact fact was not deduplicated')
      const question = { id: 'probe-2', role: 'user', content: '你还记得我最喜欢的饮料是什么吗？' }
      for (const type of ['agent/inbox/inserted', 'agent/inbox/claimed']) {
        for (const { event, handler } of handlers) {
          if (event === type) await handler(type.endsWith('claimed') ? { turn: 2, message: question } : { message: question })
        }
      }
      const recall = await run('dafeiyu_memory_recall', { query: '饮料' })
      report.recallDecision = recall?.choice
      report.recallReason = recall?.ownerDiagnostic?.reason
      assert.equal(report.recallDecision, 'unavailable')
      assert.equal(report.recallReason, 'life-private-read-unavailable')
      assert(!JSON.stringify(recall).includes('乌龙茶'), 'blocked recall disclosed test fact')
      report.recall = recall?.ok === true && JSON.stringify(recall).includes('乌龙茶')
      report.recallFields = Object.keys(recall || {})
    }
  } catch (error) {
    errors.push(String(error.stack || error).slice(0, 900))
  } finally {
    for (const release of cleanup.reverse()) {
      try { await release() } catch (e) { errors.push(String(e).slice(0, 200)) }
    }
  }
  if (tools.size || routes.size || released !== effects) errors.push('incomplete disposal')
  if (sessionTools.size || prompts.size || handlers.size) errors.push('session registrations remain')
  const ok = !errors.length
  console.log(ok ? 'STAGE_READY' : 'STAGE_ERROR', JSON.stringify({ ...report, effects, released, errors }))
  process.exitCode = ok ? 0 : 1
}
