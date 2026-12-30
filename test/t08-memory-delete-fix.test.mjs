// T08 局部修复回归：删除账本阻止反思派生复活；恢复旧备份不复活已删记忆。
// 证据等级：L0 离线，真实门面 + 保守记忆守门 + 临时目录。
import test from 'node:test'
import assert from 'node:assert/strict'
import { loadFacadeFactory, createFacade, tempDir, cleanupDir, importOverlayLib } from './fixtures/prep-t08-t11/load-facade.mjs'

async function setup(t) {
  const policy = await importOverlayLib('life-private-policy.mjs')
  const { createLongTermMemory } = await loadFacadeFactory({ sensitiveSelfText: policy.sensitiveSelfText })
  const { createConservativeMemoryGuard } = await importOverlayLib('conservative-memory-guard.mjs')
  const dir = tempDir('xiaoman-t08-fix-memory-')
  const policyDir = tempDir('xiaoman-t08-fix-policy-')
  t.after(() => { cleanupDir(dir); cleanupDir(policyDir) })
  const facade = createFacade(createLongTermMemory, dir, { mainSessionId: 'session-a', mainSessionMemoryEnabled: true })
  const guard = createConservativeMemoryGuard({ dataDir: policyDir })
  const memory = guard.guardLongTermMemory(facade)
  return { facade, guard, memory }
}

test('T08 修复 G2：删除后的反思记忆不会因同文本/同候选证据重放而复活', async t => {
  const { memory } = await setup(t)
  const text = '从几次周末聊天看，主人似乎更喜欢安静地喝乌龙茶。'
  const first = memory.addReflectedMemories([{ text, candidateIds: ['c-aaaaaaaaaaaaaaaaaa'], sourceKey: 'life-reflection:tea', importance: 0.7 }])
  assert.equal(first.added, 1)
  const id = first.rows[0].id
  assert.equal(memory.activeMemories().some(r => r.id === id), true)

  assert.equal(memory.remove(id), true)
  assert.equal(memory.activeMemories().some(r => r.id === id), false)

  // 同一文本、同一候选、或仅换文案但候选证据与已删推断重合：都拒绝重建
  const sameText = memory.addReflectedMemories([{ text, candidateIds: ['c-aaaaaaaaaaaaaaaaaa'], sourceKey: 'life-reflection:tea', importance: 0.7 }])
  assert.equal(sameText.added, 0)
  const rephrased = memory.addReflectedMemories([{ text: '主人周末更愿意安静地喝茶。', candidateIds: ['c-aaaaaaaaaaaaaaaaaa'], sourceKey: 'life-reflection:tea-2', importance: 0.7 }])
  assert.equal(rephrased.added, 0)
  const sameKey = memory.addReflectedMemories([{ text: '另一段完全不同的推断描述。', candidateIds: ['c-cccccccccccccccccc'], sourceKey: 'life-reflection:tea', importance: 0.6 }])
  assert.equal(sameKey.added, 0)
  assert.equal(memory.activeMemories().length, 0)

  // 无关新证据仍可正常写入
  const unrelated = memory.addReflectedMemories([{ text: '从新经历看，主人最近开始喜欢散步。', candidateIds: ['c-bbbbbbbbbbbbbbbbbb'], sourceKey: 'life-reflection:walk', importance: 0.6 }])
  assert.equal(unrelated.added, 1)
})

test('T08 修复 G1：恢复删除前的旧备份不会复活已删记忆，且保留当前删除账本', async t => {
  const { facade, memory } = await setup(t)
  const a = memory.addManual('主人喜欢在周末喝乌龙茶。', 0.8, ['偏好'])
  const b = memory.addManual('主人长期住在杭州。', 0.8, ['居住'])
  assert.equal(a.ok, true)
  assert.equal(b.ok, true)
  const backup = facade.exportBackup()
  assert.equal(backup.memory.memories.length, 2)

  assert.equal(memory.remove(b.id), true)
  // 备份之后新增再删除的记忆，其删除账本也不应被旧备份清除
  const c = memory.addManual('主人的旧昵称是阿澈。', 0.7, ['称呼'])
  assert.equal(memory.remove(c.id), true)

  const summary = facade.restoreBackup(JSON.parse(JSON.stringify(backup)))
  assert.equal(summary.count, 1)
  assert.equal(summary.deleted, 2)
  const active = facade.activeMemories()
  assert.deepEqual(active.map(r => r.text), ['主人喜欢在周末喝乌龙茶。'])
  assert.equal(active.some(r => r.text.includes('杭州')), false)
  const status = facade.status()
  assert.ok(status.deleted >= 2)
  const after = facade.exportBackup()
  assert.ok(after.memory.deleted.some(r => r.text.includes('杭州')))
  assert.ok(after.memory.deleted.some(r => r.text.includes('阿澈')))

  // 恢复后新的反思派生也不能借旧备份中的已删文本复活
  const replay = memory.addReflectedMemories([{ text: '主人长期住在杭州。', candidateIds: ['c-dddddddddddddddddd'], sourceKey: 'life-reflection:city', importance: 0.6 }])
  assert.equal(replay.added, 0)
  assert.equal(facade.activeMemories().some(r => r.text.includes('杭州')), false)
})
