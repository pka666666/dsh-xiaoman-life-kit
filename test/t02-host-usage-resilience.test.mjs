// T02 计量完善：Life Host 模型调用 runHostModelText 的观测失败隔离 / 缓存未知 / 快照语义受控离线测试。
// 使用合成 llm.stream 流与合成 usage；不调用真实模型、不读取真实 Host 配置、不产生费用。
import test from 'node:test'
import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'

const entry = new URL('../overlay/dsh-dafeiyu-life/lib/host-model-call.mjs', import.meta.url)
const hooks = registerHooks({
  resolve(id, ctx, next) {
    if (id !== './model-catalog.mjs' || ctx.parentURL !== entry.href) return next(id, ctx)
    return { shortCircuit: true, url: 'data:text/javascript,' + encodeURIComponent(
      'export let modelIds,modelReasoningEfforts,resolveHostModelInfo,hostProviderRegistered') }
  },
})
const { runHostModelText } = await import(entry.href).finally(() => hooks.deregister())

const FULL = Object.freeze({ inputTokens: 10, cacheReadTokens: 20, cacheWriteTokens: 3, outputTokens: 7, totalTokens: 40 })
const endChunk = { type: 'finish', reason: { kind: 'stop' } }
const textChunk = { type: 'text-delta', text: ' 合成回复 ' }
const call = (chunks, { onUsage, onTiming, signal } = {}) => runHostModelText({
  llm: { stream: async function* () { yield* chunks } },
  prompt: '合成提示词', selection: { provider: 'synthetic', model: 'synthetic-model' }, onUsage, onTiming, signal,
})

test('T02 Host 观测失败：onUsage 抛错/异步拒绝/永不返回/篡改对象均不改变模型结果', async () => {
  const seen = []
  const mutator = usage => {
    seen.push({ ...usage })
    if (usage) { usage.totalTokens = 999_999; usage.inputTokens = -1; usage.injected = 'should-not-leak' }
  }
  const observers = [
    undefined,
    () => { throw Error('synthetic sync onUsage failure') },
    async () => { throw Error('synthetic async onUsage failure') },
    () => new Promise(() => {}),
    mutator,
  ]
  for (const onUsage of observers) {
    const output = await call([{ type: 'usage', usage: { ...FULL } }, textChunk, endChunk], { onUsage })
    assert.equal(output.trim(), '合成回复')
    await new Promise(resolve => setTimeout(resolve, 0))
  }
  // 第 5 个观察者只收到一次快照；它篡改的是当次快照对象，后续调用仍收到干净的新快照
  assert.equal(seen.length, 1)
  assert.equal(seen[0].totalTokens, 40)
  const fresh = []
  assert.equal((await call([{ type: 'usage', usage: { ...FULL } }, textChunk, endChunk], { onUsage: row => fresh.push(row) })).trim(), '合成回复')
  await new Promise(resolve => setTimeout(resolve, 0))
  assert.deepEqual(fresh, [FULL])
  assert.equal(Object.hasOwn(fresh[0], 'injected'), false)
})

test('T02 Host 观测失败：onTiming 抛错/异步拒绝/永不返回均不影响输出，失败调用仍上报阶段耗时', async () => {
  for (const onTiming of [() => { throw Error('sync timing failure') }, async () => { throw Error('async timing failure') }, () => new Promise(() => {})]) {
    const output = await call([textChunk, endChunk], { onTiming })
    assert.equal(output.trim(), '合成回复')
  }
  const timings = []
  async function* failing() {
    yield { type: 'usage', usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 } }
    await new Promise(resolve => setTimeout(resolve, 0))
    throw Error('synthetic stream failure after usage')
  }
  await assert.rejects(runHostModelText({
    llm: { stream: () => failing() }, prompt: '合成失败提示词', selection: { provider: 'synthetic', model: 'synthetic-model' },
    onTiming: value => { timings.push(value) },
  }), /synthetic stream failure after usage/)
  await new Promise(resolve => setTimeout(resolve, 0))
  assert.equal(timings.length, 1)
  assert.ok(Number.isFinite(timings[0].providerStreamMs) && timings[0].providerStreamMs >= 0)
})

test('T02 Host 缓存字段：cacheReadTokens/cacheWriteTokens 缺失保持 null，零值保留为已知，非法值单项拒绝', async () => {
  const rows = []
  const report = row => rows.push(row)
  // 只有输入与输出：缓存字段保持 null（未知），total 也保持 null 不自行相加
  await call([{ type: 'usage', usage: { inputTokens: 12, outputTokens: 4 } }, textChunk, endChunk], { onUsage: report })
  // 缓存为零：合法已知零
  await call([{ type: 'usage', usage: { inputTokens: 12, outputTokens: 4, cacheReadTokens: 0, cacheWriteTokens: 0 } }, textChunk, endChunk], { onUsage: report })
  // 缓存字段非法：单项为 null，其余仍保留；不把非法值当零
  await call([{ type: 'usage', usage: { inputTokens: 12, cacheReadTokens: -3, cacheWriteTokens: 2.5, outputTokens: 4, totalTokens: 16 } }, textChunk, endChunk], { onUsage: report })
  // 权威 total 与四分量之和不一致时原样保留，不重算
  await call([{ type: 'usage', usage: { inputTokens: 1, cacheReadTokens: 1, cacheWriteTokens: 1, outputTokens: 1, totalTokens: 9 } }, textChunk, endChunk], { onUsage: report })
  // 供应商额外字段与 reasoningTokens 不进入快照
  await call([{ type: 'usage', usage: { ...FULL, reasoningTokens: 5, providerExtra: 'PRIVATE_PROVIDER_FIELD' } }, textChunk, endChunk], { onUsage: report })
  await new Promise(resolve => setTimeout(resolve, 0))
  assert.deepEqual(rows, [
    { inputTokens: 12, cacheReadTokens: null, cacheWriteTokens: null, outputTokens: 4, totalTokens: null },
    { inputTokens: 12, cacheReadTokens: 0, cacheWriteTokens: 0, outputTokens: 4, totalTokens: null },
    { inputTokens: 12, cacheReadTokens: null, cacheWriteTokens: null, outputTokens: 4, totalTokens: 16 },
    { inputTokens: 1, cacheReadTokens: 1, cacheWriteTokens: 1, outputTokens: 1, totalTokens: 9 },
    { ...FULL },
  ])
  assert.doesNotMatch(JSON.stringify(rows), /PRIVATE_PROVIDER_FIELD|reasoningTokens/)
})

test('T02 Host 异常 usage 载荷：字段 getter 抛错被吞掉并保留此前合法快照或 null，不改变业务结果', async () => {
  const rows = []
  const report = row => rows.push(row)
  const hostile = { type: 'usage', usage: { get inputTokens() { throw Error('hostile usage getter') } } }
  const output = await call([{ type: 'usage', usage: { ...FULL } }, hostile, textChunk, endChunk], { onUsage: report })
  assert.equal(output.trim(), '合成回复')
  const onlyHostile = await call([hostile, textChunk, endChunk], { onUsage: report })
  assert.equal(onlyHostile.trim(), '合成回复')
  await new Promise(resolve => setTimeout(resolve, 0))
  assert.deepEqual(rows, [{ ...FULL }, null])
})

test('T02 Host 已上报 usage 后失败或取消：保留已上报快照，取消前无 usage 保持 null（受控合成流）', async () => {
  const rows = []
  const report = row => rows.push(row)
  const error = Error('synthetic provider error after usage')
  async function* failAfterUsage() { yield { type: 'usage', usage: { ...FULL } }; throw error }
  await assert.rejects(call(failAfterUsage(), { onUsage: report }), error)
  const controller = new AbortController()
  const cancel = Error('synthetic cancelled after usage')
  async function* cancelAfterUsage() { yield { type: 'usage', usage: { ...FULL } }; controller.abort(cancel) }
  await assert.rejects(call(cancelAfterUsage(), { onUsage: report, signal: controller.signal }), cancel)
  const pre = new AbortController()
  pre.abort(Error('synthetic already aborted'))
  await assert.rejects(call([textChunk, endChunk], { onUsage: report, signal: pre.signal }))
  await new Promise(resolve => setTimeout(resolve, 0))
  assert.deepEqual(rows, [{ ...FULL }, { ...FULL }, null])
})
