// G3 RED 复现（期望行为断言，故意不放进 check-all 的 *.test.mjs 集合）：
// 依据记忆被删除后，已入队的 QQ 主动反思分享在实际出队前仍发送（S08「失去依据的相关动作会停止」未满足）。
// 用法：node --test test/repro/g3-queued-forgotten-basis.repro.mjs
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { loadFacadeFactory, createFacade, cleanupDir } from '../fixtures/prep-t08-t11/load-facade.mjs'
import { createQQOwnerBridgeSandbox } from '../helpers/qq-owner-bridge-runtime-sandbox.mjs'

async function harness(t) {
  const sandbox = await createQQOwnerBridgeSandbox()
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'repro-g3-data-'))
  const memDir = fs.mkdtempSync(path.join(os.tmpdir(), 'repro-g3-mem-'))
  const policyDir = fs.mkdtempSync(path.join(os.tmpdir(), 'repro-g3-pol-'))
  let clock = new Date(2026, 11, 30, 10, 0, 0).getTime()
  const { createConservativeMemoryGuard } = await import(pathToFileURL(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../overlay/dsh-dafeiyu-life/lib/conservative-memory-guard.mjs')).href)
  const guard = createConservativeMemoryGuard({ dataDir: policyDir, now: () => clock })
  const { createLongTermMemory } = await loadFacadeFactory({ sensitiveSelfText: () => false })
  const facade = createFacade(createLongTermMemory, memDir)
  const memory = guard.guardLongTermMemory(facade)
  const sent = []
  const bridge = sandbox.module.createQQOwnerBridge({
    dataDir,
    getConfig: () => ({
      masterEnabled: true, qqOwnerShareEnabled: true, qqOwnerProactiveEnabled: true,
      qqOwnerProactiveCooldownMinutes: 30, qqOwnerProactiveDailyLimit: 5,
    }),
    getOwnerId: () => '123456',
    getVoice: () => '',
    getLongTermMemory: () => memory,
    getMemoryGuard: () => guard,
    sendOwnerPrivate: async ({ text }) => { sent.push(text); return { ok: true } },
    logger: { warn() {} },
    now: () => clock,
  })
  t.after(() => {
    try { bridge.close() } catch { /* ignore */ }
    try { facade.stop() } catch { /* ignore */ }
    sandbox.close()
    cleanupDir(dataDir); cleanupDir(memDir); cleanupDir(policyDir)
  })
  // 先发出一条 warm-up 分享，让随后的 notifyLifeReflection 自动 flush 进入 cooldown 而挂起在队列里。
  assert.equal(bridge.queueProactive('主人，先是一条此前的日常分享。', { reason: 'life-share', dedupeKey: 'warmup' }).queued, true)
  assert.equal((await bridge.flushProactive()).sent, 1)
  clock += 5 * 60_000
  assert.deepEqual(sent.length, 1)
  return { bridge, memory, facade, sent, advance: ms => { clock += ms } }
}

test('G3 RED：notifyLifeReflection 已入队的反思分享，在依据记忆删除后 flush 仍被发出', async t => {
  const h = await harness(t)
  const text = '我在周末的茶馆里记下过一段关于雨天和乌龙的安静联想。'
  const added = h.memory.addReflectedMemories([{ text, candidateIds: ['c-aaaaaaaaaaaaaaaaaa'], sourceKey: 'life-reflection:rain-tea', importance: 0.7 }])
  assert.equal(added.added, 1)
  const row = h.facade.activeMemories().find(m => m.text === text)
  assert.ok(row)

  // 与 index.js commitMemories 回调一致的入口：notifyLifeReflection(fresh)
  h.bridge.notifyLifeReflection([row])
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(h.bridge.status().pendingProactive, 1, '反思分享已真实落库在 SQLite outbox 中待发送')

  // 删除该条派生记忆：守门未绑定 episode gateway 时删除目标为这条长期记忆本身
  assert.equal(h.memory.remove(row.id), true)
  assert.equal(h.facade.activeMemories().some(m => m.id === row.id), false)

  h.advance(26 * 60_000) // 冷却结束，累计距上次发送 31 分钟
  const flushed = await h.bridge.flushProactive()
  assert.equal(flushed.sent ?? 0, 0, 'S08 期望：依据已删除时失去依据的排队分享应在出队前停止')
  assert.equal(h.sent.length, 1, '实际发送器不应再收到这条反思分享')
})

test('对照（GREEN）：依据反思记忆仍然有效时，冷却结束后的队列分享正常发出', async t => {
  const h = await harness(t)
  const text = '我在雨后的小巷里记住了一次安静的散步经历。'
  const added = h.memory.addReflectedMemories([{ text, candidateIds: ['c-bbbbbbbbbbbbbbbbbb'], sourceKey: 'life-reflection:walk', importance: 0.7 }])
  assert.equal(added.added, 1)
  const row = h.facade.activeMemories().find(m => m.text === text)
  h.bridge.notifyLifeReflection([row])
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(h.bridge.status().pendingProactive, 1)
  h.advance(26 * 60_000)
  const flushed = await h.bridge.flushProactive()
  assert.equal(flushed.sent, 1)
  assert.equal(h.sent.length, 2)
  assert.match(h.sent.at(-1), /雨后的小巷/)
})
