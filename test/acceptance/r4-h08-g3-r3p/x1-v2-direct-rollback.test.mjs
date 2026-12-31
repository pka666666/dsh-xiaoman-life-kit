// X1 · 复现：v2 未迁移库直接回退 C08 → 已删除记忆的带依据反思被旧版发出（RED 记录）。
// 全链路：v2 生产桥 + 真实 guarded 记忆入队 → 主人删除记忆 → 关闭 v2 →
// 真实 C08 生产桥打开同一 SQLite 库并 flush。仅 RPC 替身，无真实外发。
// 本探针断言“缺口仍然存在”这一事实（与独立验收 IND-09 同语义），不是保护通过。
import test from 'node:test'
import assert from 'node:assert/strict'
import { createLab, holdSender, minute, T0, recordEvidence, outboxRows, userVersionOf } from './lab-harness.mjs'

test('X1 v2 未迁移直退 C08：已删除记忆反思仍被旧版发出（已知缺口 RED 复现）', async t => {
  const lab = await createLab(t, { version: 'v2', rootPrefix: 'r3p-x1-' })
  // 开场普通分享真实送达一次，建立额度/seen 基线。
  assert.equal(lab.bridge.queueProactive('主人，这是开场的一条普通分享。').queued, true)
  assert.equal((await lab.bridge.flushProactive()).sent, 1)
  // 真实记忆 → v2 生产反思入队（pending + basis）。持留发送器保证正文留在库内。
  const row = lab.addMemory('雨后的旧站台有一种很安静的味道，这个念头想告诉主人。', 1)
  lab.setSender(holdSender)
  await lab.queueReflection(row)
  const queued = lab.reflections()
  assert.equal(queued.length, 1)
  assert.equal(queued[0].state, 'pending', 'v2 中带依据反思存放于 pending（无 held 保护）')
  assert.notEqual(queued[0].basis, '')
  const reflectionId = queued[0].id
  // 主人删除该记忆（guarded 真实删除）。
  assert.equal(lab.memory.remove(row.id), true)
  const file = lab.storeFile()
  const versionBefore = userVersionOf(file)
  assert.equal(versionBefore, 2)
  lab.bridge.close()
  // ---- 真实 C08 生产桥打开同一个 v2 库 ----
  const old = await lab.openOther('c08')
  old.advance(20 * minute)
  const flushResults = []
  for (let i = 0; i < 3 && old.bridge.status().pendingProactive > 0; i++) {
    flushResults.push(await old.bridge.flushProactive())
    old.advance(6 * minute)
  }
  const delivered = old.sent.slice()
  const versionAfter = userVersionOf(file)
  const rowsAfter = outboxRows(file)
  old.close()
  // ---- RED 断言：缺口事实 ----
  assert.equal(versionAfter, 1, 'C08 把 user_version 盖回 1（无任何闸门阻止）')
  assert.equal(delivered.length, 1, '已知缺口：C08 会发出 v2 pending 中带依据反思')
  assert.ok(delivered[0].includes('旧站台'), '发出的正是依据记忆已被删除的那条反思')
  assert.equal(rowsAfter.some(r => r.id === reflectionId), false, 'C08 结算后行被删除')
  recordEvidence('x1-v2-direct-rollback', {
    title: 'v2 未迁移直退 C08 旧反思发送复现',
    result: 'RED-REPRODUCED（缺口存在，与 IND-09 一致）',
    reflectionId, deletedMemoryId: row.id,
    userVersion: { before: versionBefore, after: versionAfter },
    delivered, flushResults,
    note: 'C08 flushProactive 不读 basis、不复核记忆；v2 反思处于 pending，对 C08 完全可见。正式回退协议待所有者裁定。',
  })
})