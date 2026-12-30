// PREP T08 隐私与原文边界离线夹具：明确记忆 / 普通私聊摘要 / 推断的分离，以及敏感原文不进入长期记忆/审计。
// 证据等级：L0 离线合同；真实模块字节（life-private-policy、long-term-memory 门面、保守记忆守门）+ 临时目录。
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { loadFixture, loadFacadeFactory, createFacade, tempDir, cleanupDir, importOverlayLib } from './fixtures/prep-t08-t11/load-facade.mjs'

const fixture = loadFixture('s07-privacy-boundary.json')

test('T08 隐私边界：私聊摘要必须经过审核且不得等同原文、敏感标识与原文一律拒绝', async () => {
  const policy = await importOverlayLib('life-private-policy.mjs')
  const { preparePrivateLifeEvent, preparePrivateImageObservation, canReadPrivate, sensitiveSelfText, privateInsightSafe } = policy
  const p = fixture.privateSummary

  // 原文 == 摘要：拒绝（普通私聊原文不因伪装成摘要进入生活记忆）
  assert.equal(preparePrivateLifeEvent({ source: 'owner-dm', role: 'owner', uid: '100000001', eventId: 'm1', text: p.rawText, semanticSummary: p.rawText, at: 1_800_000_000_000 }), null)
  // 摘要含手机号 / 原文含敏感标识：拒绝
  assert.equal(preparePrivateLifeEvent({ source: 'owner-dm', role: 'owner', uid: '100000001', eventId: 'm2', text: p.rawText, semanticSummary: p.sensitiveSummary, at: 1_800_000_000_000 }), null)
  assert.equal(preparePrivateLifeEvent({ source: 'owner-dm', role: 'owner', uid: '100000001', eventId: 'm3', text: p.sensitiveRaw, semanticSummary: p.safeSummary, at: 1_800_000_000_000 }), null)
  // 合法审核摘要：得到 private-social、owner-private、带审核标记，且不含原文
  const accepted = preparePrivateLifeEvent({ source: 'owner-dm', role: 'owner', uid: '100000001', eventId: 'm4', text: p.rawText, semanticSummary: p.safeSummary, at: 1_800_000_000_000 })
  assert.ok(accepted)
  assert.equal(accepted.kind, 'private-social')
  assert.equal(accepted.visibility, 'owner-private')
  assert.equal(accepted.subjectUid, 'owner')
  assert.equal(accepted.privacyReviewed, true)
  assert.equal(accepted.text, p.safeSummary)
  assert.equal(accepted.text.includes(p.rawText), false)
  assert.match(accepted.key, /^private:owner-dm:[a-f0-9]{20}$/)

  // 读取范围：owner-private 只允许 owner 在主人侧域读取；friend/群/他人 false
  assert.equal(canReadPrivate({ visibility: 'owner-private', role: 'owner', domain: 'main-session', actorUid: '100000001' }), true)
  assert.equal(canReadPrivate({ visibility: 'owner-private', role: 'friend', domain: 'bili-dm', actorUid: '100000002' }), false)
  assert.equal(canReadPrivate({ visibility: 'owner-private', role: 'owner', domain: 'group', actorUid: '100000001' }), false)

  // 图片观察：只保存模型不确定描述，不保存身份/门牌等可识别内容
  const imgOk = preparePrivateImageObservation({ source: 'owner-dm', role: 'owner', uid: '100000001', eventId: 'img1', description: p.imageSafe, at: 1_800_000_000_000 })
  assert.ok(imgOk)
  assert.match(imgOk.text, /不是已核验事实/)
  assert.equal(preparePrivateImageObservation({ source: 'owner-dm', role: 'owner', uid: '100000001', eventId: 'img2', description: p.imagePrivate, at: 1_800_000_000_000 }), null)

  // 文本分类器
  assert.equal(sensitiveSelfText('记住，我的登录密码: abcdef123456'), true)
  assert.equal(sensitiveSelfText('普通的一句聊天'), false)
  assert.equal(privateInsightSafe(p.sensitiveSummary), false)
  assert.equal(privateInsightSafe('主人最近工作较累，希望少聊工作'), true)
})

test('T08 明确记忆：owner DM 事实只保存可核验的主人原话，普通私聊不会自动写入长期记忆', async t => {
  const policy = await importOverlayLib('life-private-policy.mjs')
  const { createLongTermMemory } = await loadFacadeFactory({ sensitiveSelfText: policy.sensitiveSelfText })
  const dir = tempDir('xiaoman-prep-t08-privacy-facade-')
  t.after(() => cleanupDir(dir))
  const memory = createFacade(createLongTermMemory, dir, { mainSessionId: 'session-a', mainSessionMemoryEnabled: true })
  const f = fixture.ownerFact
  const call = (proposal, sourceText = f.sourceText, eventKey = f.eventKey) =>
    memory.rememberOwnerDmFact({ proposal, sourceText, eventKey, isCurrent: () => true })

  const saved = call({ quote: f.quote, fact_key: f.factKey, importance: 0.8, memory_category: 'stable_profile' })
  assert.equal(saved.ok, true)
  assert.equal(saved.duplicate, false)
  const rows = memory.list('', 100)
  assert.equal(rows.length, 1)
  assert.equal(rows[0].text, f.expectedStoredPrefix + f.quote)
  assert.equal(rows[0].source, 'main-session-ai')
  assert.equal(rows[0].事实键 ?? rows[0].fact_key, f.factKey)

  const dup = call({ quote: f.quote, fact_key: f.factKey, importance: 0.8, memory_category: 'stable_profile' })
  assert.equal(dup.ok, true)
  assert.equal(dup.duplicate, true)

  // 非原话 / 原文含敏感信息 / 非当前主人轮次：一律拒绝，不写入
  const notInSource = call({ quote: fixture.rejectedQuotes.notInSource, fact_key: 'x', importance: 0.7 })
  assert.equal(notInSource.ok, false)
  assert.equal(notInSource.reason, 'owner-quote-not-verified')
  const sensitive = call({ quote: '别告诉别人', fact_key: 'x', importance: 0.7 }, fixture.rejectedQuotes.sensitiveSource, 'owner-dm:0123456789abcdef:m2')
  assert.equal(sensitive.ok, false)
  const secret = call({ quote: '我的登录密码', fact_key: 'x', importance: 0.7 }, fixture.rejectedQuotes.secretSource, 'owner-dm:0123456789abcdef:m4')
  assert.equal(secret.ok, false)
  assert.equal(secret.reason, 'owner-quote-not-verified')
  const stale = memory.rememberOwnerDmFact({ proposal: { quote: f.quote, fact_key: 'x', importance: 0.7 }, sourceText: f.sourceText, eventKey: 'owner-dm:0123456789abcdef:m3', isCurrent: () => false })
  assert.equal(stale.ok, false)
  assert.equal(stale.reason, 'owner-scope-unavailable')
  assert.equal(memory.list('', 100).length, 1)

  // 未调用明确记忆入口时，私聊原文不会凭空出现在长期记忆
  assert.equal(memory.list('', 100).some(r => r.text.includes(fixture.privateSummary.rawText)), false)
})

test('T08 隐私与推断标注：敏感内容不入长期记忆/审计；推断在召回时带未核实标注；明确记忆与推断可区分', async t => {
  const policy = await importOverlayLib('life-private-policy.mjs')
  const { createLongTermMemory } = await loadFacadeFactory({ sensitiveSelfText: policy.sensitiveSelfText })
  const { createConservativeMemoryGuard } = await importOverlayLib('conservative-memory-guard.mjs')
  const dir = tempDir('xiaoman-prep-t08-privacy-guard-')
  const policyDir = tempDir('xiaoman-prep-t08-privacy-policy-')
  t.after(() => { cleanupDir(dir); cleanupDir(policyDir) })

  const facade = createFacade(createLongTermMemory, dir, { mainSessionId: 'session-a', mainSessionMemoryEnabled: true })
  const guard = createConservativeMemoryGuard({ dataDir: policyDir })
  const memory = guard.guardLongTermMemory(facade)
  const c = fixture.canaries

  // 敏感内容：明确写入、推断写入、owner 原话都拒绝，且不落库
  const manualBad = memory.addManual('主人的手机号是 ' + c.phone + '，常联系。', 0.8, ['联系方式'])
  assert.equal(manualBad.ok, false)
  assert.equal(manualBad.reason, 'memory-policy-restricted')
  const reflectedBad = memory.addReflectedMemories([{ text: '记得主人银行卡 ' + c.bank + ' 的信息。', candidateIds: ['c-aaaaaaaaaaaaaaaaaa'], sourceKey: 'life-reflection:bad' }])
  assert.equal(reflectedBad.added, 0)
  const factBad = memory.rememberOwnerDmFact({
    proposal: { quote: '我的登录密码: ' + c.secret, fact_key: 'x', importance: 0.7 },
    sourceText: '记住，我的登录密码: ' + c.secret + '。', eventKey: 'owner-dm:0123456789abcdef:m9', isCurrent: () => true,
  })
  assert.equal(factBad.ok, false)
  assert.equal(factBad.reason, 'memory-policy-restricted')
  assert.equal(memory.activeMemories().length, 0)

  // 允许的明确记忆：原文保存，无“推断”标注
  const manualOk = memory.addManual('主人喜欢在周末喝乌龙茶。', 0.8, ['偏好'])
  assert.equal(manualOk.ok, true)
  const explicit = memory.activeMemories().find(r => r.id === manualOk.id)
  assert.equal(explicit.text, '主人喜欢在周末喝乌龙茶。')
  assert.equal(explicit.memoryGovernance, undefined)

  // 允许的推断/反思记忆：落库原文，但普通召回带未核实标注与治理元数据
  const reflectedOk = memory.addReflectedMemories([{ text: '从几次周五的聊天看，主人周末似乎更喜欢安静地喝茶。', candidateIds: ['c-bbbbbbbbbbbbbbbbbb'], sourceKey: 'life-reflection:ok' }])
  assert.equal(reflectedOk.added, 1)
  const inferredId = reflectedOk.rows[0].id
  const inferred = memory.activeMemories().find(r => r.id === inferredId)
  assert.match(inferred.text, /未经独立核实/)
  assert.deepEqual(inferred.memoryGovernance, { authority: 'inferred', verified: false })

  // 审计与出处文件不得包含任何原文 canary（只含哈希/分类/长度）
  for (const file of [path.join(policyDir, 'memory-policy', 'audit.jsonl'), path.join(policyDir, 'memory-policy', 'provenance.json')]) {
    if (!fs.existsSync(file)) continue
    const text = fs.readFileSync(file, 'utf8')
    for (const canary of [c.phone, c.bank, c.secret, '主人的手机号', '银行卡', '登录密码']) {
      assert.equal(text.includes(canary), false, `${path.basename(file)} leaked ${canary}`)
    }
  }
})
