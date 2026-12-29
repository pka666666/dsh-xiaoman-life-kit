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
const full = { inputTokens: 10, cacheReadTokens: 20, cacheWriteTokens: 3, outputTokens: 7, totalTokens: 40 }
const usage = { type: 'usage', usage: { ...full, reasoningTokens: 3, other: 'private' } }
const end = [{ type: 'text-delta', text: ' OK ' }, { type: 'finish', reason: { kind: 'stop' } }]
const call = (chunks, onUsage, signal) => runHostModelText({
  llm: { stream: () => chunks }, prompt: 'private', selection: { provider: 'test', model: 'test' }, onUsage, signal,
})

test('reports one disjoint snapshot with no provider extras or reasoning double count', async () => {
  const rows = []
  assert.equal(await call([usage, usage, ...end], row => rows.push(row)), 'OK')
  assert.deepEqual(rows, [full])
})

test('preserves zero, rejects malformed counts and never invents missing usage', async () => {
  const rows = []
  const report = row => rows.push(row)
  await call(end, report)
  await call([{ type: 'usage', usage: { inputTokens: 0, outputTokens: 2.25, cacheReadTokens: -1,
    cacheWriteTokens: '4', totalTokens: Number.MAX_SAFE_INTEGER + 1 } }, ...end], report)
  assert.deepEqual(rows, [null, { inputTokens: 0, outputTokens: null, cacheReadTokens: null, cacheWriteTokens: null, totalTokens: null }])
})

test('preserves exact call failure, cancellation and already-reported usage', async () => {
  const rows = []
  const report = row => rows.push(row)
  const error = Error('provider failed')
  async function* fail() { yield usage; throw error }
  await assert.rejects(call(fail(), report), e => e === error)
  const controller = new AbortController()
  async function* cancel() { yield usage; controller.abort(error) }
  await assert.rejects(call(cancel(), report, controller.signal), e => e === error)
  await assert.rejects(call(end, report, controller.signal), e => e === error)
  assert.deepEqual(rows, [full, full, null])
})

test('telemetry failures and pending observers never interfere with model output', async () => {
  const fail = () => { throw Error('observer failed') }
  for (const observer of [undefined, fail, async () => fail(), () => new Promise(() => {})]) {
    assert.equal(await call([usage, ...end], observer), 'OK')
  }
})
