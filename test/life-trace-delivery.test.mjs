import test from 'node:test'
import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

// These pinned package dependencies are absent in a bare overlay checkout.
const entry = new URL('../overlay/dsh-dafeiyu-life/lib/life-decision-trace.mjs', import.meta.url)
const deps = new Map([
  ['./runtime-log-retention.mjs', 'export const RUNTIME_LOG_RETENTION={traceMaxRuns:50,traceDays:7}'],
  ['./storage-location.mjs', 'export const validateLocalDataPath=()=>{throw Error("unexpected raw path")}'],
  ['./video-visual-failure.mjs', 'export const trustedVideoVisionErrorCode=()=>false'],
  ['./life-continuation.mjs', 'export const isContinuationStopReason=()=>false'],
])
const hooks = registerHooks({
  resolve(id, context, next) {
    if (context.parentURL === entry.href && deps.has(id))
      return { shortCircuit: true, url: 'data:text/javascript,' + encodeURIComponent(deps.get(id)) }
    return next(id, context)
  },
})
const { createLifeDecisionTrace, lifeTraceExplanation } = await import(entry.href).finally(() => hooks.deregister())

function journal(t) {
  const dataDir = mkdtempSync(join(tmpdir(), 'life-trace-'))
  t.after(() => rmSync(dataDir, { recursive: true, force: true }))
  const state = { scope: 'aaaaaaaaaaaaaaaa', events: [] }
  const api = createLifeDecisionTrace({ dataDir, getAccountTag: () => state.scope, onChange: key => state.events.push(key) })
  return { ...api, state }
}

test('verified private reads and actual platform receipts remain distinct', t => {
  const api = journal(t)
  for (const action of ['session_private_read', 'share_video']) {
    const trace = api.begin({ mode: 'willingness' })
    const receipt = { action, result: 'verified', delivery: 'platform-confirmed' }
    trace.step('execution-result', receipt)
    trace.step('action-result', { action, result: 'verified' })
    trace.finish({ state: 'finished', result: 'verified' })
    const { run, explanation } = api.get(trace.id)
    const local = action === 'session_private_read'
    assert.equal(run.steps[0].delivery, local ? 'local-read-verified' : 'platform-confirmed')
    assert.equal(explanation.proof, local ? 'local-receipt' : 'platform-receipt')
    const legacy = { ...run, steps: [{ type: 'execution-result', ...receipt }] }
    assert.equal(lifeTraceExplanation(legacy).proof, explanation.proof)
    assert.equal(legacy.steps[0].delivery, 'platform-confirmed')
  }
})

for (const next of ['bbbbbbbbbbbbbbbb', '']) {
  test('stale willingness closes only the original diagnostic after ' + (next ? 'switch' : 'logout'), t => {
    const api = journal(t)
    const trace = api.begin({ mode: 'willingness' })
    trace.step('model-call')
    const before = api.state.events.length
    api.state.scope = next
    assert.throws(() => trace.step('action-result', { result: 'verified' }))
    trace.finish({ state: 'finished', result: 'verified', reason: 'new-scope-data' })
    assert.equal(api.state.events.length, before)
    if (next) assert.equal(api.get(trace.id).ok, false)
    api.state.scope = 'aaaaaaaaaaaaaaaa'
    trace.finish({ state: 'finished' })
    trace.step('execution-plan')
    const { run } = api.get(trace.id)
    assert.equal(run.state, 'blocked')
    assert.deepEqual(run.steps.map(s => s.type), ['model-call', 'finish'])
    assert.equal(run.steps.at(-1).code, 'life-account-changed')
    assert.doesNotMatch(JSON.stringify(run), /verified|new-scope-data/)
  })
}

test('stale completion cannot resurrect discarded rows or overwrite settled receipts', t => {
  const api = journal(t)
  const gone = api.begin({ mode: 'willingness' })
  const done = api.begin({ mode: 'willingness' })
  gone.discard()
  done.finish({ state: 'finished' })
  api.state.scope = 'bbbbbbbbbbbbbbbb'
  gone.finish({ state: 'blocked' })
  done.finish({ state: 'blocked' })
  api.state.scope = 'aaaaaaaaaaaaaaaa'
  assert.equal(api.get(gone.id).ok, false)
  assert.equal(api.get(done.id).run.state, 'finished')
})
