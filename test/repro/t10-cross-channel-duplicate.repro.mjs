// G-CROSS-CHANNEL RED 复现（T10/S10：没有跨端重复打扰；同一记忆/经历跨渠道只应主动打扰一次）。
// 运行：node --test test/repro/t10-cross-channel-duplicate.repro.mjs
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { fileURLToPath } from 'node:url'
import { createRecallHarness } from '../fixtures/t08-t12-extended/recall-harness.mjs'
import { createQQOwnerBridgeSandbox } from '../helpers/qq-owner-bridge-runtime-sandbox.mjs'
import { cleanupDir } from '../fixtures/prep-t08-t11/load-facade.mjs'

const here = path.dirname(fileURLToPath(import.meta.url))
const fixture = JSON.parse(fs.readFileSync(path.resolve(here, '../fixtures/prep-t10/s10-life-recall.json'), 'utf8'))

test('G-CROSS-CHANNEL RED：同一旧记忆在同一时段分别经主会话/私信主动回忆与 QQ 主动分享各发一次', async t => {
  const decision = '{"action":"share","key":"m-reflect-rain-1:watch:BV1000000001","memory_id":"m-reflect-rain-1","channel":"main"}'
  const recall = await createRecallHarness(t, { fixture, decision })
  const r1 = await recall.recall.tick()
  assert.equal(r1.sent, true, 'emotion-recall 已在主会话渠道发出关于 m-reflect-rain-1 的主动分享')

  const sandbox = await createQQOwnerBridgeSandbox()
  const dataDir = path.join(recall.dataDir, 'qq-bridge')
  let clock = Date.parse(fixture.clock.day1)
  const { createConservativeMemoryGuard } = await import(pathToFileURL(path.resolve(here, '../../overlay/dsh-dafeiyu-life/lib/conservative-memory-guard.mjs')).href)
  const guard = createConservativeMemoryGuard({ dataDir: path.join(dataDir, 'guard'), now: () => clock })
  const qqSent = []
  const bridge = sandbox.module.createQQOwnerBridge({
    dataDir,
    getConfig: () => ({ masterEnabled: true, qqOwnerShareEnabled: true, qqOwnerProactiveEnabled: true, qqOwnerProactiveCooldownMinutes: 5, qqOwnerProactiveDailyLimit: 5 }),
    getOwnerId: () => '123456',
    getMemoryGuard: () => guard,
    sendOwnerPrivate: async ({ text }) => { qqSent.push(text); return { ok: true } },
    logger: { warn() {} },
    now: () => clock,
  })
  t.after(() => { try { bridge.close() } catch { /* ignore */ } sandbox.close(); cleanupDir(dataDir) })

  const memory = fixture.memories[0]
  const q = bridge.queueProactive('主人，小满刚才在 life 里有了个新念头，想告诉你：' + memory.text, { reason: 'life-reflection', dedupeKey: 'reflection:' + memory.id })
  assert.equal(q.queued, true)
  clock += 2 * 60_000
  const qf = await bridge.flushProactive()
  assert.equal(qf.sent, 1)

  assert.equal(recall.sent.length + qqSent.length <= 1, true,
    `T10 期望同一记忆不跨端重复打扰；实际主会话发了 ${recall.sent.length} 次、QQ 又发了 ${qqSent.length} 次（crossChannelCooldownMs 在 index.js 配置为 0，且两条队列互不共享去重账本）`)
})
