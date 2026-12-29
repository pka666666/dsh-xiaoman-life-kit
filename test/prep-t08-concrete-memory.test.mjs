// T08 / S07 夹具（L0 离线）：相似两件事中明确指定一件、隔天补充变化；人物与时间归属；
// 明确记忆 vs 推断/普通摘要的边界。仅使用仓库真实模块与临时目录，不联网、不调用模型。
import test from 'node:test'
import assert from 'node:assert/strict'
import {
  loadFixture, loadIdentityKernel, loadFacadeFactory, createFacade, importOverlayLib, tempDir, cleanupDir,
} from './fixtures/prep-t08-t11/load-facade.mjs'

const fixture = loadFixture('s07-concrete-memory.json')
const { kernel } = await loadIdentityKernel()
const { verifyMemoryEvidence } = await importOverlayLib('qq-extraction-guard.mjs')
const { createConservativeMemoryGuard, __test: guardTest } = await importOverlayLib('conservative-memory-guard.mjs')

const at = name => Date.parse(fixture.clock[name] || fixture.clock.day1)
const now = () => Date.parse(fixture.clock.now)

test('S07 夹具声明：L0、simulationOnly，无真实账号/Host/模型', () => {
  assert.equal(fixture.evidenceLevel, 'L0')
  assert.equal(fixture.simulationOnly, true)
  assert.deepEqual(Object.keys(fixture.clock).sort(), ['day1', 'day2', 'now'])
})

test('S07 相似两件事：明确分别记住后不合并，人物与时间归属各自保留', () => {
  const data = kernel.blank()
  const ids = new Map()
  for (const event of fixture.explicitEvents) {
    const result = kernel.addSemanticMemoryToStore(data, {
      text: event.text,
      category: 'event',
      importance: 0.72,
      tags: event.tags,
      at: at(event.at),
      source: 'owner-manual',
    })
    assert.equal(result.ok, true, event.key + ' 应可写入明确记忆')
    assert.equal(result.duplicate, undefined, event.key + ' 相似但不同的事不应被判重')
    ids.set(event.key, result.id)
  }
  assert.notEqual(ids.get('mother-boat'), ids.get('colleague-boat'))
  const rows = data.memories
  assert.equal(rows.length, 2)
  assert.equal(rows.find(r => r.id === ids.get('mother-boat')).at, fixture.clock.day1)
  assert.equal(rows.find(r => r.id === ids.get('colleague-boat')).at, fixture.clock.day2)
  // 两条相似经历不能被压成一条或互相覆盖文本
  assert.match(rows.find(r => r.id === ids.get('mother-boat')).text, /妈妈/)
  assert.doesNotMatch(rows.find(r => r.id === ids.get('mother-boat')).text, /同事/)
  assert.match(rows.find(r => r.id === ids.get('colleague-boat')).text, /同事/)
  assert.doesNotMatch(rows.find(r => r.id === ids.get('colleague-boat')).text, /妈妈/)

  // 直接问、换说法问：各自能检索到指定的人与时间归属，不串人物
  for (const check of fixture.recall) {
    const found = kernel.recall(data, check.query, now())
    assert.equal(found.gate, null, check.name + ' 查询不应被 queryGate 拦截')
    const foundIds = found.selected.map(row => row.m.id)
    for (const key of check.mustInclude) assert.ok(foundIds.includes(ids.get(key)), `${check.name} 缺少 ${key}`)
    if (check.mustRankFirst) assert.equal(foundIds[0], ids.get(check.mustRankFirst), `${check.name} 首位应为指定归属`)
    for (const row of found.selected) {
      const owner = [...ids.entries()].find(([, id]) => id === row.m.id)[0]
      const expectedPerson = fixture.explicitEvents.find(e => e.key === owner).person
      assert.match(row.m.text, new RegExp(expectedPerson), '检索行文本必须保留原人物归属')
    }
  }

  // 相对时间呈现：隔天补充变化（昨天 / 2 天前），不把两件事的时间说反
  const rendered = kernel.renderRecall(kernel.recall(data, '主人最近和谁去西湖划船', now()).selected, now())
  for (const event of fixture.explicitEvents) {
    assert.ok(rendered.includes(`- ${event.timeLabel}：${event.text}`), `缺少时间归属行: ${event.timeLabel} ${event.text}`)
  }
})

test('S07 隔天补充变化：同一事实键只取代旧值，另一件相似经历不被误伤', () => {
  const data = kernel.blank()
  const { factKey, before, after, unrelatedSimilar } = fixture.factUpdate
  const first = kernel.addSemanticMemoryToStore(data, { text: before.text, category: 'stable_profile', fact_key: factKey, at: at(before.at), source: 'owner-manual' })
  const other = kernel.addSemanticMemoryToStore(data, { text: unrelatedSimilar.text, category: 'event', at: at(unrelatedSimilar.at), source: 'owner-manual' })
  const updated = kernel.addSemanticMemoryToStore(data, { text: after.text, category: 'stable_profile', fact_key: factKey, at: at(after.at), source: 'owner-manual' })
  assert.equal(first.ok && other.ok && updated.ok, true)
  assert.notEqual(updated.id, first.id)
  const old = data.memories.find(row => row.id === first.id)
  const current = data.memories.find(row => row.id === updated.id)
  const untouched = data.memories.find(row => row.id === other.id)
  assert.equal(old['已被取代'].by, updated.id, '旧事实必须标记被新值取代')
  assert.equal(current['已被取代'], undefined)
  assert.equal(untouched['已被取代'], undefined, '不同事实键的相似经历不能被一起取代')

  const recalled = kernel.recall(data, '主人周六西湖划船 姐姐', now())
  const texts = recalled.selected.map(row => row.m.text)
  assert.ok(texts.includes(after.text))
  assert.equal(texts.includes(before.text), false, '已被取代的旧事实不应再进入召回')
})

test('S07 明确记忆 vs 推断：模型推测与纯查询不能写成长期事实', () => {
  for (const item of fixture.rejectedInference) {
    const result = kernel.validateSemanticMemoryProposal(item.proposal, item.sourceText || '')
    assert.equal(result.ok, false, item.name + ' 应被拒绝')
    assert.ok(String(result.message).includes(item.expectReasonPart), `${item.name} 拒绝原因不符: ${result.message}`)
  }
})

test('S07 原文证据闸门：只认主人原话连续子串，小满回复或改写不算依据', () => {
  for (const item of fixture.evidenceGate) {
    const checked = verifyMemoryEvidence(item.item, item.ownerText)
    assert.equal(checked.ok, item.expectOk, item.name)
    if (item.expectOk) {
      assert.equal(checked.importance, item.expectImportance, item.name + ' 重要度应封顶')
      assert.deepEqual(checked.tags, item.expectTags, item.name + ' 标签应截断')
      assert.equal(checked.evidence, item.item.evidence)
    }
  }
})

test('S07 明确记忆与推断的召回标注：手动明确事实不加“未核实”，反思推断加标注且不改写原存储', async () => {
  const dir = tempDir('xiaoman-prep-s07-')
  const policyDir = tempDir('xiaoman-prep-s07-policy-')
  const createLongTermMemory = await loadFacadeFactory().then(m => m.createLongTermMemory)
  try {
    const facade = createFacade(createLongTermMemory, dir)
    const guard = createConservativeMemoryGuard({ dataDir: policyDir, now: () => 1798347000000 })
    const memory = guard.guardLongTermMemory(facade)
    try {
      const manual = memory.addManual(fixture.explicitEvents[0].text, 0.8, fixture.explicitEvents[0].tags)
      assert.equal(manual.ok, true)
      const reflected = memory.addReflectedMemories([{
        text: '小满猜主人周六玩得很开心',
        kind: 'experience',
        candidateIds: ['c-' + 'a'.repeat(18)],
      }])
      assert.equal(reflected.added, 1)

      const active = memory.activeMemories()
      const explicitRow = active.find(row => row.id === manual.id)
      const inferredRow = active.find(row => row.id === reflected.rows[0].id)
      assert.ok(explicitRow && inferredRow)
      assert.equal(explicitRow.text, fixture.explicitEvents[0].text, '明确记忆不应被追加推断标注')
      assert.equal(explicitRow.memoryGovernance, undefined)
      assert.equal(inferredRow.text, '小满猜主人周六玩得很开心' + guardTest.CAUTION)
      assert.deepEqual(inferredRow.memoryGovernance, { authority: 'inferred', verified: false })
      // 原存储只保留原文；标注仅出现在召回副本
      const rawPersisted = facade.list().find(row => row.id === reflected.rows[0].id)
      assert.equal(rawPersisted.text, '小满猜主人周六玩得很开心')
      assert.equal(rawPersisted.text.includes(guardTest.CAUTION), false)
      assert.deepEqual(guard.status().byAuthority.owner_explicit, 1)
    } finally {
      facade.stop()
    }
  } finally {
    cleanupDir(dir)
    cleanupDir(policyDir)
  }
})
