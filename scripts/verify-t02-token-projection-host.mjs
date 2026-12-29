#!/usr/bin/env node
// T02 真实 Host 投影语义探针（只读加载已安装 DSH 运行时，不触碰生产 profile、不联网、不调用模型）。
//
// 依据安装版 @deepseek-ai/dsh-token-meter@0.3.0-rc.5 的 tokenUsageProjectionDefinition
// 实际代码驱动累计投影，再用 overlay 的 ForegroundUsageMeter 观察同样的合成 Session 事件，
// 核对：
//   1. assistant/attempt 的 compact stream（{type:'chunk',chunk:{type:'usage',usage}}）回执；
//   2. 同 turn/step 的最终 message 替换临时 attempt，重复同值样本忽略；
//   3. llm/retry-started 是否/按何条件清空替换槽位，重试尝试独立累加；
//   4. assistant/message 的 data.usage 优先于 stream（与 Host usageOf 一致）；
//   5. 缺失缓存桶被 Host 归一化为 0；
//   6. turn/end 前投影未更新时保持未知，不把迟到差额归入下一回合；
//   7. 真实 Host 事件顺序：sessionData 投影先折叠、随后 session/event 监听者读取
//      （本探针按“先 apply 再 observe”模拟；反向顺序单独演示为不完整而非猜测）。
//
// 用法：node scripts/verify-t02-token-projection-host.mjs <DSH-node_modules>
//   例：node scripts/verify-t02-token-projection-host.mjs D:/AI/resources/app/dsh/node_modules
import assert from 'node:assert/strict'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { ForegroundUsageMeter } from '../overlay/dsh-onebot-qq/lib/foreground-usage.js'

const [modulesArg] = process.argv.slice(2)
if (!modulesArg) throw Error('usage: node verify-t02-token-projection-host.mjs <DSH-node_modules>')
const modules = resolve(modulesArg)
const tokenMeterDir = join(modules, '@deepseek-ai', 'dsh-token-meter')
const definitionFile = join(tokenMeterDir, 'lib', 'types', 'usage-projection.js')
let definition
try {
  ;({ tokenUsageProjectionDefinition: definition } = await import(pathToFileURL(definitionFile).href))
} catch (error) {
  throw Error(`无法加载已安装 DSH token-meter 投影定义 ${definitionFile}: ${error.message}`)
}
assert.equal(definition?.key, 'tokenUsage')
assert.equal(definition?.stateVersion, 2)
const runtimeVersion = JSON.parse(readFileSync(join(tokenMeterDir, 'package.json'), 'utf8')).version

const CHAT = 'private:SIM_CHAT'
const scope = { account: 'SIM_ACCOUNT', generation: 1, connected: true, session: { id: 'sim-session' }, agent: { id: 'sim-agent' } }
const compact = usage => [{ type: 'text-chunks', time0: 100, index: 0, dt: [], texts: ['ok'], lastTime: 100 },
  { type: 'chunk', time: 110, chunk: { type: 'usage', usage } }]

function host() {
  let state = definition.init()
  let clock = 5000
  const meter = new ForegroundUsageMeter({ read: () => definition.wire.view(state), now: () => clock++ })
  const apply = event => {
    state = definition.apply(state, event)
    definition.stateSchema.parse(state)
    definition.wire.viewSchema.parse(definition.wire.view(state))
  }
  const emit = (seq, type, turn, data = {}) => {
    const event = { seq, type, data: { turn, ...data } }
    apply(event)
    meter.observe(CHAT, scope, event)
  }
  return { apply, emit, meter, view: () => definition.wire.view(state) }
}

const pass = []
const done = name => { pass.push(name); console.log('[t02-projection-host] PASS ' + name) }

// 1/2/5: compact attempt stream -> final message replacement -> duplicate sample ignored; missing cache buckets become 0
{
  const h = host()
  h.emit(1, 'turn/start', 1)
  h.emit(2, 'assistant/attempt', 1, { step: 1, stream: compact({ inputTokens: 5, outputTokens: 2 }) })
  assert.deepEqual({ ...h.view() }, { uncachedInputTokens: 5, outputTokens: 2, cacheReadTokens: 0, cacheWriteTokens: 0 })
  h.emit(3, 'assistant/message', 1, { step: 1, usage: { inputTokens: 5, outputTokens: 3, cacheReadTokens: 4, cacheWriteTokens: 1 }, stream: compact({ inputTokens: 5, outputTokens: 3, cacheReadTokens: 4, cacheWriteTokens: 1 }) })
  assert.deepEqual({ ...h.view() }, { uncachedInputTokens: 5, outputTokens: 3, cacheReadTokens: 4, cacheWriteTokens: 1 })
  // Same sample repeated (new seq, same turn/step): projection ignores; meter delta stays the final message sample.
  h.emit(4, 'assistant/message', 1, { step: 1, usage: { inputTokens: 5, outputTokens: 3, cacheReadTokens: 4, cacheWriteTokens: 1 } })
  assert.deepEqual({ ...h.view() }, { uncachedInputTokens: 5, outputTokens: 3, cacheReadTokens: 4, cacheWriteTokens: 1 })
  h.emit(5, 'turn/end', 1, { reason: { kind: 'completed' } })
  const rows = h.meter.snapshot(scope)
  assert.equal(rows.length, 1)
  assert.equal(rows[0].status, 'observed-delta')
  assert.equal(rows[0].usage.totalTokens, 13)
  assert.deepEqual({ ...h.view() }, { uncachedInputTokens: 5, outputTokens: 3, cacheReadTokens: 4, cacheWriteTokens: 1 })
  done('compact attempt stream, message replacement, duplicate ignore, missing cache buckets normalized to 0')
}

// 3/4: retry-started clears replacement slot; retried attempt adds; data.usage takes precedence over stream
{
  const h = host()
  h.emit(1, 'turn/start', 1)
  h.emit(2, 'assistant/attempt', 1, { step: 1, stream: compact({ inputTokens: 5, outputTokens: 2 }) })
  h.emit(3, 'llm/retry-started', 1, { step: 1, retry: 1 })
  h.emit(4, 'assistant/attempt', 1, { step: 1, stream: compact({ inputTokens: 6, outputTokens: 1 }) })
  assert.deepEqual({ ...h.view() }, { uncachedInputTokens: 11, outputTokens: 3, cacheReadTokens: 0, cacheWriteTokens: 0 }, 'retry attempt adds independently after slot reset')
  // message data.usage wins over a different stream usage
  h.emit(5, 'assistant/message', 1, { step: 1, usage: { inputTokens: 6, outputTokens: 2, cacheReadTokens: 2 }, stream: compact({ inputTokens: 99, outputTokens: 99, cacheReadTokens: 99 }) })
  assert.deepEqual({ ...h.view() }, { uncachedInputTokens: 11, outputTokens: 4, cacheReadTokens: 2, cacheWriteTokens: 0 })
  h.emit(6, 'turn/end', 1, { reason: { kind: 'completed' } })
  const row = h.meter.snapshot(scope)[0]
  assert.equal(row.status, 'observed-delta')
  assert.equal(row.usage.totalTokens, 17)
  assert.deepEqual(row.usage, { uncachedInputTokens: 11, outputTokens: 4, cacheReadTokens: 2, cacheWriteTokens: 0, totalTokens: 17 })
  done('retry-started slot reset, independent retry accumulation, data.usage precedence')
}

// 3b: retry-started for a different turn/step does NOT clear the slot; same-sample replacement still applies
{
  const h = host()
  h.emit(1, 'turn/start', 1)
  h.emit(2, 'assistant/attempt', 1, { step: 1, stream: compact({ inputTokens: 3, outputTokens: 1 }) })
  h.emit(3, 'llm/retry-started', 1, { step: 2, retry: 1 })
  assert.deepEqual({ ...h.view() }, { uncachedInputTokens: 3, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 })
  h.emit(4, 'assistant/message', 1, { step: 1, usage: { inputTokens: 4, outputTokens: 1 } })
  assert.deepEqual({ ...h.view() }, { uncachedInputTokens: 4, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 }, 'slot survives non-matching retry and is replaced in place')
  h.emit(5, 'turn/end', 1, { reason: { kind: 'completed' } })
  assert.equal(h.meter.snapshot(scope)[0].usage.totalTokens, 5)
  done('retry-started for another step does not clear the replacement slot')
}

// Failed attempt with only compact stream: usage must be observed, not reported as missing
{
  const h = host()
  h.emit(1, 'turn/start', 1)
  h.emit(2, 'assistant/attempt', 1, { step: 1, stream: compact({ inputTokens: 2, outputTokens: 1 }) })
  h.emit(3, 'turn/end', 1, { reason: { kind: 'error' } })
  const row = h.meter.snapshot(scope)[0]
  assert.equal(row.status, 'observed-delta')
  assert.equal(row.outcome, 'error')
  assert.equal(row.usage.totalTokens, 3)
  done('failed attempt with compact stream usage is observed (not usage-not-reported)')
}

// 6: projection not yet updated at turn/end (out-of-order read) stays unknown; late delta not attributed to next turn
{
  const h = host()
  h.emit(1, 'turn/start', 1)
  h.emit(2, 'assistant/message', 1, { step: 1, usage: { inputTokens: 10, outputTokens: 4, cacheReadTokens: 2 } })
  h.emit(3, 'turn/end', 1, { reason: { kind: 'completed' } })
  assert.equal(h.meter.snapshot(scope)[0].usage.totalTokens, 16)
  // Turn 2 receives a positive receipt but the projection read at turn/end is still at turn 1 (simulate stopped/late projection)
  h.emit(4, 'turn/start', 2)
  h.meter.observe(CHAT, scope, { seq: 5, type: 'assistant/message', data: { turn: 2, step: 1, usage: { inputTokens: 7, outputTokens: 3 } } })
  h.meter.observe(CHAT, scope, { seq: 6, type: 'turn/end', data: { turn: 2, reason: { kind: 'completed' } } })
  // Only now does the projection fold the late message (apply, but meter already finished turn 2)
  h.apply({ seq: 5, type: 'assistant/message', data: { turn: 2, step: 1, usage: { inputTokens: 7, outputTokens: 3 } } })
  const rows = h.meter.snapshot(scope)
  assert.equal(rows[1].status, 'projection-incomplete')
  assert.equal(rows[1].usage, null)
  // Turn 3 baseline includes the late delta; it must not be reported as turn 3 usage
  h.emit(7, 'turn/start', 3)
  h.emit(8, 'assistant/message', 3, { step: 1, usage: { inputTokens: 4, outputTokens: 1 } })
  h.emit(9, 'turn/end', 3, { reason: { kind: 'completed' } })
  assert.equal(h.meter.snapshot(scope)[2].status, 'observed-delta')
  assert.equal(h.meter.snapshot(scope)[2].usage.totalTokens, 5)
  assert.equal(h.meter.snapshot(scope).some(row => row.usage?.totalTokens === 26), false)
  done('late projection update stays unknown at turn end and is not attributed to a later turn')
}

console.log(`[t02-projection-host] installed dsh-token-meter ${runtimeVersion}; ${pass.length}/${pass.length} checks passed`)
