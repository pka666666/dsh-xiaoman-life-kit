import test from 'node:test'
import assert from 'node:assert/strict'
import { renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { mirrorOverlay } from './helpers/overlay-mirror.mjs'

test('outbox gets only scoped dependencies and preserves the sender receiver', async () => {
  const mirror = mirrorOverlay('xiaoman-outbox-boundary-')
  let bridge
  try {
    // Wrap the real factory in this isolated module graph, without process-wide hooks.
    const factory = join(mirror.lifeLib, 'qq-proactive-outbox.mjs')
    renameSync(factory, join(mirror.lifeLib, 'real-outbox.mjs'))
    writeFileSync(factory, `
      import { createProactiveOutbox as original } from './real-outbox.mjs'
      export let injected
      export function createProactiveOutbox(options) {
        injected = options
        return original(options)
      }
    `)
    const probe = await import(pathToFileURL(factory).href)
    const { createQQOwnerBridge } = await import(pathToFileURL(join(mirror.lifeLib, 'qq-owner-bridge.mjs')).href)
    const transport = {
      sent: [],
      sendOwnerPrivate({ text }) {
        assert.equal(this, transport)
        this.sent.push(text)
        return { ok: true }
      }
    }
    bridge = createQQOwnerBridge({
      dataDir: join(mirror.root, 'data'),
      getTransport: () => transport,
      getMemoryGuard: () => ({ classify: () => ({ categories: [] }) })
    })
    const deps = probe.injected
    assert.deepEqual(Reflect.ownKeys(deps).sort(), [
      'captureBasis', 'checkBasis', 'classify', 'clean', 'digest', 'getConfig', 'isClosed', 'now', 'resolveSender', 'stats', 'store', 'warn'
    ])
    assert.deepEqual(Reflect.ownKeys(deps.store).sort(), [
      'claimNextOutbox', 'completeOutbox', 'enqueueOutbox', 'failOutbox',
      'getMeta', 'getMetaNumber', 'markOutboxDispatched', 'outboxPendingCount', 'setMeta'
    ])
    assert.equal(typeof deps.resolveSender(), 'function')
    assert.equal(bridge.queueProactive('offline test').queued, true)
    assert.equal((await bridge.flushProactive()).sent, 1)
    assert.deepEqual(transport.sent, ['offline test'])
  } finally {
    bridge?.close()
    mirror.cleanup()
  }
})

test('owner outbox rejects unavailable policy and preserves pending messages until configuration recovers', async () => {
  const mirror = mirrorOverlay('xiaoman-outbox-policy-')
  let bridge
  try {
    const { createQQOwnerBridge } = await import(pathToFileURL(join(mirror.lifeLib, 'qq-owner-bridge.mjs')).href)
    const sent = []
    const validConfig = () => ({ masterEnabled: true, qqOwnerProactiveEnabled: true })
    const unavailable = () => { throw Error('offline policy') }
    let config = validConfig
    let guard
    bridge = createQQOwnerBridge({
      dataDir: join(mirror.root, 'data'),
      now: () => 1798347000000,
      getConfig: () => config(),
      getMemoryGuard: () => guard,
      sendOwnerPrivate: async ({ text }) => { sent.push(text); return { ok: true } },
    })
    for (const invalid of [
      null, {}, { classify: unavailable }, { classify: () => undefined },
      { classify: () => ({ categories: 'invalid' }) }, { classify: () => ({}) },
    ]) {
      guard = invalid
      assert.equal(bridge.queueProactive('blocked message').reason, 'classification-unavailable')
      bridge.notifyLifeReflection([{ text: 'blocked reflection' }])
      assert.equal(bridge.status().pendingProactive, 0)
      assert.deepEqual(sent, [])
    }
    guard = { classify: () => ({ sensitivity: 'restricted', categories: [] }) }
    assert.equal(bridge.queueProactive('restricted message').ok, false)
    assert.equal(bridge.status().pendingProactive, 0)
    guard = { classify: () => ({ sensitivity: 'normal', categories: [] }) }
    assert.equal(bridge.queueProactive('allowed message').queued, true)
    for (const invalid of [unavailable, () => undefined, () => null]) {
      config = invalid
      assert.equal(bridge.queueProactive('blocked by config').reason, 'config-unavailable')
      assert.equal((await bridge.flushProactive()).reason, 'config-unavailable')
      assert.equal(bridge.status().pendingProactive, 1)
      assert.deepEqual(sent, [])
    }
    config = validConfig
    assert.equal((await bridge.flushProactive()).sent, 1)
    assert.deepEqual(sent, ['allowed message'])
    assert.equal(bridge.status().pendingProactive, 0)
  } finally {
    bridge?.close()
    mirror.cleanup()
  }
})
