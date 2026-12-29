import test from 'node:test'
import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'

test('QQ group profile depends only on the Life interests API', async () => {
  const entry = new URL('../overlay/dsh-dafeiyu-life/lib/qq-group-interest-profile.mjs', import.meta.url)
  // Force a fresh module even when the runner shares the ESM cache across tests.
  entry.search = '?boundary'
  const dependencies = new Set()
  const hooks = registerHooks({
    resolve(specifier, context, nextResolve) {
      if (context.parentURL !== entry.href) return nextResolve(specifier, context)
      dependencies.add(specifier)
      assert.equal(specifier, './life-interests.mjs', 'unexpected direct group profile dependency: ' + specifier)
      // The upstream module isn't shipped in the overlay. Expose only its read API.
      return {
        shortCircuit: true,
        url: 'data:text/javascript,' + encodeURIComponent(`
          export const listLifeInterests = () => [{ topic: 'games', stage: 'stable' }]
          export const normalizeCoreInterestTopics = topics => topics
        `),
      }
    },
  })
  try {
    const { readLifeGroupInterestProfile } = await import(entry.href)
    assert.deepEqual(readLifeGroupInterestProfile().high, ['games'])
    assert.deepEqual([...dependencies], ['./life-interests.mjs'])
  } finally {
    hooks.deregister()
  }
})
