// T08 / S08 夹具（L0 离线）：纠正/遗忘/级联删除联动与反复活反例。
// 覆盖：索引/向量清理、反思候选、表达样本、排队动作、备份恢复；对已暴露的真实缺口用特征化断言标注证据，
// 不修改运行时、不把夹具通过写成业务验收通过。
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { mirrorOverlay } from './helpers/overlay-mirror.mjs'
import { createLifeReflectionSandbox } from './helpers/life-reflection-runtime-sandbox-fixed.mjs'
import {
  loadFixture, loadIdentityKernel, loadFacadeFactory, createFacade, importOverlayLib, tempDir, cleanupDir,
} from './fixtures/prep-t08-t11/load-facade.mjs'

const fixture = loadFixture('s08-forget-cascade.json')
const { kernel } = await loadIdentityKernel()
const { createConservativeMemoryGuard } = await importOverlayLib('conservative-memory-guard.mjs')
const { createPersonalityEvolution } = await importOverlayLib('personality-evolution.mjs')
const eid = key => fixture.episodes[key]
const cid = ch => 'c-' + ch.repeat(18)

function fakeEpisodeGateway() {
  const rows = new Map([
    [eid('sharedA'), { id: eid('sharedA'), stage: 'clear', text: '原始经历正文A', fuzzy: '模糊A', trace: '印象A' }],
    [eid('sharedB'), { id: eid('sharedB'), stage: 'clear', text: '原始经历正文B', fuzzy: '模糊B', trace: '印象B' }],
    [eid('unrelated'), { id: eid('unrelated'), stage: 'clear', text: fixture.keep.unrelatedEpisodeText, fuzzy: '模糊D', trace: '印象D' }],
  ])
  const calls = []
  return {
    rows, calls,
    recall() { return [...rows.values()].filter(row => row.stage !== 'forgotten').map(row => ({ id: row.id, text: row.text })) },
    forgetEpisodes(requested = [], options = {}) {
      calls.push({ requested: [...requested], options })
      const forgotten = [], alreadyForgotten = [], notFound = []
      for (const id of requested) {
        const row = rows.get(id)
        if (!row) { notFound.push(id); continue }
        if (row.stage === 'forgotten') { alreadyForgotten.push(id); continue }
        row.stage = 'forgotten'; row.text = ''; row.fuzzy = undefined; row.trace = undefined; row.forgottenAt = 1798347000000
        forgotten.push(id)
      }
      return { ok: true, forgotten, alreadyForgotten, notFound }
    },
  }
}

function fakeVectorIndex(initial = []) {
  const vectors = new Map(initial.map(key => [key, [1, 0, 0]]))
  const calls = []
  return {
    vectors, calls,
    async remove(ids = []) {
      calls.push(['remove', [...ids]])
      let removed = 0
      for (const id of ids) if (vectors.delete(id)) removed += 1
      return { ok: true, removed }
    },
    async removeVisualParents(ids = [], options = {}) {
      calls.push(['removeVisualParents', [...ids], options])
      const parents = new Set(ids)
      let removed = 0
      for (const key of [...vectors.keys()]) {
        const match = /^(?:visual-detail:|visual-fragment:)(e-[a-f0-9]{18})(?::|$)/.exec(key)
        const hit = (match && parents.has(match[1])) || (options.includeEpisode === true && key.startsWith('episode:') && parents.has(key.slice(8)))
        if (hit && vectors.delete(key)) removed += 1
      }
      return { ok: true, removed }
    },
  }
}

async function withGuardFacade(fn, prefix = 'xiaoman-prep-s08-') {
  const dataDir = tempDir(prefix + 'data-')
  const policyDir = tempDir(prefix + 'policy-')
  const createLongTermMemory = (await loadFacadeFactory()).createLongTermMemory
  const facade = createFacade(createLongTermMemory, dataDir)
  try {
    await fn({ dataDir, policyDir, facade })
  } finally {
    try { facade.stop() } catch { /* ignore */ }
    cleanupDir(dataDir); cleanupDir(policyDir)
  }
}

test('S08 夹具声明：L0、simulationOnly，显式记录替身范围与已知缺口', () => {
  assert.equal(fixture.evidenceLevel, 'L0')
  assert.equal(fixture.simulationOnly, true)
  assert.ok(Array.isArray(fixture.stubs) && fixture.stubs.length >= 4)
  assert.deepEqual(fixture.knownGaps.map(g => g.id).sort(), ['G1-RESTORE-REVIVES', 'G2-REPLAY-DERIVED-REVIVES', 'G3-QUEUED-ACTION-NOT-REVOKED'])
})

test('S08 级联删除联动：真实门面+真实守门一次删除相关事实/经历/向量，无关内容保留且审计无原文', async () => {
  await withGuardFacade(async ({ policyDir, facade }) => {
    const guard = createConservativeMemoryGuard({ dataDir: policyDir, now: () => 1798347000000 })
    const gateway = fakeEpisodeGateway()
    const memory = guard.guardLongTermMemory(facade)
    const guardedGateway = guard.guardGateway(gateway)

    const kept = memory.addManual(fixture.keep.explicitText, 0.8, ['饮食'])
    const reflected = memory.addReflectedMemories([{
      text: fixture.deleteTarget.text,
      kind: 'experience',
      candidateIds: fixture.deleteTarget.candidateEvidence,
    }])
    assert.equal(kept.ok, true)
    assert.equal(reflected.added, 1)
    const targetId = reflected.rows[0].id
    assert.equal(guard.status().cascadeNodes, 1)

    const vectors = fakeVectorIndex([
      `memory:${targetId}`, `interest:${targetId}`, `memory:${kept.id}`,
      `episode:${eid('sharedA')}`, `episode:${eid('sharedB')}`, `episode:${eid('unrelated')}`,
      `visual-detail:${eid('sharedA')}`, `visual-fragment:${eid('sharedA')}:frag-1`,
    ])
    guard.setEmbeddingIndex(vectors)

    assert.equal(memory.remove(targetId), true)
    const flushed = await guard.flushVectorCleanup()
    assert.equal(flushed.ok, true)
    assert.equal(flushed.remaining, 0)
    assert.equal(flushed.forgottenEpisodes, 2)

    // 当前召回与原始存储：目标消失，无关明确事实保留
    assert.deepEqual(memory.activeMemories().map(row => row.text), [fixture.keep.explicitText])
    assert.deepEqual(facade.list().map(row => row.id), [kept.id])
    const persisted = facade.exportBackup().memory
    assert.equal(persisted.memories.some(row => row.id === targetId), false)
    assert.equal(persisted.deleted.some(row => row.id === targetId), true, '删除须留持久 tombstone')

    // 经历：共享证据的两条原始经历均被级联遗忘并清空正文；无关经历保留
    const call = gateway.calls[0]
    assert.deepEqual([...call.requested].sort(), [eid('sharedA'), eid('sharedB')].sort())
    assert.equal(call.options.reason, 'owner-cascade')
    for (const key of ['sharedA', 'sharedB']) {
      assert.equal(gateway.rows.get(eid(key)).stage, 'forgotten')
      assert.equal(gateway.rows.get(eid(key)).text, '')
    }
    assert.equal(gateway.rows.get(eid('unrelated')).stage, 'clear')
    assert.equal(gateway.rows.get(eid('unrelated')).text, fixture.keep.unrelatedEpisodeText)
    assert.deepEqual(guardedGateway.recall().map(row => row.id), [eid('unrelated')])

    // 索引向量：相关记忆/兴趣/经历/视觉细节全删，无关条目保留
    for (const key of [`memory:${targetId}`, `interest:${targetId}`, `episode:${eid('sharedA')}`, `episode:${eid('sharedB')}`, `visual-detail:${eid('sharedA')}`, `visual-fragment:${eid('sharedA')}:frag-1`]) {
      assert.equal(vectors.vectors.has(key), false, '向量应被清理: ' + key)
    }
    for (const key of [`memory:${kept.id}`, `episode:${eid('unrelated')}`]) assert.equal(vectors.vectors.has(key), true, '无关向量应保留: ' + key)

    const status = guard.status()
    assert.equal(status.cascadeNodes, 0)
    assert.equal(status.vectorCleanupPending, 0)
    assert.equal(status.cascadeEpisodes, 2)
    const audit = fs.readFileSync(status.auditFile, 'utf8')
    assert.match(audit, /"decision":"forget-cascade"/)
    assert.match(audit, /"episodeForgotten":2/)
    for (const raw of fixture.expectedAfterCascade.auditMustNotContain) assert.equal(audit.includes(raw), false, '审计不应写入原文: ' + raw)

    // 重启（新守门实例读回磁盘级联/清理状态）后不复活、无遗留补偿
    const guard2 = createConservativeMemoryGuard({ dataDir: policyDir, now: () => 1798347001000 })
    const memory2 = guard2.guardLongTermMemory(facade)
    const gateway2 = guard2.guardGateway(gateway)
    assert.equal(guard2.status().vectorCleanupPending, 0)
    const again = await guard2.flushVectorCleanup(vectors)
    assert.equal(again.ok, true)
    assert.equal(again.remaining, 0)
    assert.deepEqual(memory2.activeMemories().map(row => row.text), [fixture.keep.explicitText])
    assert.deepEqual(gateway2.recall().map(row => row.id), [eid('unrelated')])
  })
})

test('S08 已知缺口 G2（特征化）：相同候选证据的派生调用可在级联删除后重建同文记忆', async () => {
  await withGuardFacade(async ({ policyDir, facade }) => {
    const guard = createConservativeMemoryGuard({ dataDir: policyDir, now: () => 1798347000000 })
    const gateway = fakeEpisodeGateway()
    const memory = guard.guardLongTermMemory(facade)
    guard.guardGateway(gateway)
    const replayItem = [{ text: fixture.deleteTarget.text, kind: 'experience', candidateIds: fixture.deleteTarget.candidateEvidence }]
    const first = memory.addReflectedMemories(replayItem)
    assert.equal(first.added, 1)
    const firstId = first.rows[0].id
    assert.equal(memory.remove(firstId), true)
    assert.equal(memory.activeMemories().some(row => row.id === firstId), false)
    assert.equal(facade.exportBackup().memory.deleted.some(row => row.id === firstId), true)

    // 同一派生请求重放：当前实现只看活跃条目是否重复，不核对删除账本。
    const replay = memory.addReflectedMemories(replayItem)
    assert.equal(replay.added, 1, 'GAP-G2 复现：删除后的同文派生记忆被重新写入')
    const revived = memory.activeMemories().find(row => row.id === replay.rows[0].id)
    assert.ok(revived)
    assert.notEqual(revived.id, firstId)
    assert.equal(revived.text, fixture.deleteTarget.text + '（这是小满自己的推断或说法，未经独立核实，不能当作客观事实）')
    // 记录证据：删除账本仍保留旧 id，但未阻止新派生条目
    const ledger = facade.exportBackup().memory.deleted.map(row => row.id)
    assert.ok(ledger.includes(firstId))
    assert.equal(ledger.includes(revived.id), false)
  })
})

test('S08 备份恢复（一）：删除后的备份保留 tombstone，恢复它不会带回已删记忆', async () => {
  await withGuardFacade(async ({ facade }) => {
    const added = facade.addManual('主人喜欢乌龙茶', 0.8, ['饮料'])
    assert.equal(added.ok, true)
    const beforeDelete = facade.exportBackup()
    assert.equal(facade.remove(added.id), true)
    const afterDelete = facade.exportBackup()
    assert.equal(afterDelete.memory.memories.some(row => row.id === added.id), false)
    assert.equal(afterDelete.memory.deleted.some(row => row.id === added.id), true)

    const summary = facade.inspectBackup(afterDelete)
    assert.equal(summary.deleted, 1)
    assert.equal(summary.count, 0)
    assert.equal(kernel.validateIdentityMemoryBackup(afterDelete).summary.deleted, 1)

    const restoreSummary = facade.restoreBackup(afterDelete)
    assert.equal(restoreSummary.count, 0)
    assert.equal(restoreSummary.deleted, 1)
    assert.equal(facade.activeMemories().some(row => row.text === '主人喜欢乌龙茶'), false)
    assert.equal(facade.exportBackup().memory.deleted.some(row => row.id === added.id), true, '恢复后 tombstone 仍保留')
    // 对照：删除前备份本身不含 tombstone 且含旧条目
    assert.equal(beforeDelete.memory.memories.some(row => row.id === added.id), true)
  })
})

test('S08 已知缺口 G1（特征化）：恢复删除前备份会把已删除记忆带回（facade restoreBackup）', async () => {
  await withGuardFacade(async ({ facade }) => {
    const added = facade.addManual('主人喜欢乌龙茶', 0.8, ['饮料'])
    const preDelete = facade.exportBackup()
    assert.equal(facade.remove(added.id), true)
    const postDelete = facade.exportBackup()
    assert.equal(postDelete.memory.deleted.length, 1)

    const restored = facade.restoreBackup(preDelete)
    assert.equal(restored.count, 1)
    assert.equal(restored.deleted, 0, 'GAP-G1 复现：删除账本被旧备份整体覆盖')
    assert.ok(facade.activeMemories().some(row => row.text === '主人喜欢乌龙茶'), 'GAP-G1 复现：已删除内容经恢复复活')
    assert.equal(facade.exportBackup().memory.deleted.length, 0)
  })
})

function reflectionGateway(episodes, live) {
  return {
    reflectionEvidence(keys) {
      if (!live()) return []
      return keys.map(key => episodes.get(key)).filter(row => row && row.stage !== 'forgotten')
    },
  }
}

async function withReflection(episodes, live, invokeModel, commitMemories, fn) {
  const dir = tempDir('xiaoman-prep-s08-reflect-')
  const sandbox = await createLifeReflectionSandbox()
  try {
    const { createLifeReflection } = sandbox.module
    const reflection = createLifeReflection({
      dataDir: dir,
      now: () => Date.parse('2026-12-28T12:00:00Z'),
      getConfig: () => ({
        mainSessionMemoryEnabled: true, mainSessionMemoryAutoBili: true,
        mainSessionReflectionAuto: true, mainSessionReflectionMinCandidates: 3,
      }),
      memoryGateway: reflectionGateway(episodes, live),
      invokeModel,
      commitMemories,
      getPersonalityEnabled: () => false,
      logger: { warn() {} },
    })
    try {
      await fn(reflection)
    } finally {
      await reflection.closeAndWait()
    }
  } finally {
    sandbox.close(); cleanupDir(dir)
  }
}

function seedReflectionEpisodes() {
  const episodes = new Map()
  fixture.reflection.events.forEach((event, index) => {
    const key = `watch:${event.day}:${event.bvid}`
    episodes.set(key, {
      id: 'e-' + String(index + 1).repeat(18), key, kind: 'watch', stage: 'clear', visibility: 'public-event',
      at: Date.parse(event.day + 'T12:00:00Z'), text: `看过《${event.title}》`, bvid: event.bvid,
    })
  })
  return episodes
}

test('S08 反思候选：源经历已遗忘时不调用反思模型、不写入新记忆并标记 source-forgotten；对照用例可正常进入模型', async () => {
  const events = fixture.reflection.events
  // 对照：证据仍清晰时 —— 候选进入模型输入
  const episodesLive = seedReflectionEpisodes()
  let liveCalls = 0
  await withReflection(episodesLive, () => true, async () => {
    liveCalls++
    return JSON.stringify({ memories: [], note: '没有形成新认识', mood_update: { mood: 'neutral', intensity: 0 }, trait_proposals: [], voice_style_proposals: [] })
  }, () => ({ ok: true, added: 0, rows: [] }), async reflection => {
    assert.equal(reflection.addEvents(events).added, 3)
    const result = await reflection.reflect({ force: true })
    assert.equal(result.ok, true)
    assert.equal(result.modelInput, 3)
    assert.equal(result.forgotten, 0)
    assert.equal(liveCalls, 1)
    assert.equal(result.diagnosis, 'model-no-insight')
  })

  // 遗忘后：候选保留在账本但证据不再可用 → 不调用模型，不产生新记忆
  const episodesForgotten = seedReflectionEpisodes()
  let forgottenCalls = 0, commits = 0
  await withReflection(episodesForgotten, () => false, async () => {
    forgottenCalls++
    return JSON.stringify({ memories: [{ text: '不应写入的反思', candidateIds: [reflectionCandidate('x')] }] })
  }, () => { commits++; return { ok: true, added: 0, rows: [] } }, async reflection => {
    assert.equal(reflection.addEvents(events).added, 3)
    for (const row of episodesForgotten.values()) { row.stage = 'forgotten'; row.text = '' }
    const result = await reflection.reflect({ force: true })
    assert.equal(result.ok, true)
    assert.equal(result.diagnosis, 'source-forgotten')
    assert.equal(result.modelInput, 0)
    assert.equal(result.processed, 0)
    assert.equal(result.created, 0)
    assert.equal(result.forgotten, 3)
    assert.equal(forgottenCalls, 0, '遗忘后不应调用反思模型')
    assert.equal(commits, 0, '遗忘后不应尝试写入反思记忆')
    const status = reflection.status()
    assert.equal(status.forgotten, 3)
    assert.equal(status.reviewed, 3)
    assert.equal(status.pending, 0)
    // 同一来源事件重放不会重新生成为待反思候选
    assert.equal(reflection.addEvents(events).added, 0)
    assert.equal(reflection.status().pending, 0)
  })
})

function reflectionCandidate(key) { return 'c-' + key }

test('S08 表达样本：来源经历遗忘后语音风格画像失活、不再注入上下文，重复提案不能复活', () => {
  const dir = tempDir('xiaoman-prep-s08-style-')
  try {
    const episodes = new Map()
    const gateway = {
      reflectionEvidence(keys, { visibility = 'public-event', subjectUid = '', domain = '', role = '', actorUid = '' } = {}) {
        const authorized = visibility === 'public-event' ||
          (visibility === 'owner-private' && domain === 'main-session' && role === 'owner' && subjectUid === 'owner' && actorUid === 'owner')
        if (!authorized) return []
        return keys.map(key => episodes.get(key) || [...episodes.values()].find(row => row.id === key))
          .filter(row => row && row.visibility === visibility && row.stage === 'clear')
      },
    }
    const clock = Date.parse('2026-12-28T12:00:00Z')
    const growth = createPersonalityEvolution({ dataDir: dir, memoryGateway: gateway, now: () => clock, logger: { warn() {} } })
    growth.setEnabled(true)
    const samples = fixture.styleGrowth.samples
    samples.forEach((row, index) => {
      episodes.set(row.key, {
        id: 'e-' + String(index + 1).repeat(18), key: row.key, kind: 'private-social', stage: 'clear',
        visibility: 'owner-private', subjectUid: 'owner', sensitivity: 'low',
        at: Date.parse(row.day + 'T12:00:00Z'),
        text: `主人通过QQ私聊说：“普通问题”；小满回应：“${row.reply}”。`,
      })
    })
    const candidates = samples.map(row => ({ ...row, kind: 'private-social', visibility: 'owner-private', subjectUid: 'owner' }))
    const proposal = {
      ...fixture.styleGrowth.proposal,
      turnIds: samples.map(row => row.id),
      evidenceQuotes: samples.map(row => row.quote),
    }
    assert.equal(growth.applyVoiceStyleProposals([proposal], candidates).added, 3)
    assert.equal(growth.status().voiceStyle.length, 1)
    assert.equal(growth.status().voiceStyle[0].active, true)
    assert.match(growth.context({ scene: 'chat', maxChars: 1200 }), /再补充理由/)

    // 来源经历进入遗忘态：表达样本不再活跃、不进入共享人格上下文
    for (const row of episodes.values()) { row.stage = 'forgotten'; row.text = '' }
    assert.equal(growth.status().voiceStyle.length, 0)
    const afterContext = growth.context({ scene: 'chat', maxChars: 1200 })
    assert.doesNotMatch(afterContext, new RegExp(fixture.styleGrowth.forbiddenAfterForgetRegex))
    assert.doesNotMatch(afterContext, /再补充理由/)

    // 同一提案重放：因 live 证据为空不会复活
    assert.equal(growth.applyVoiceStyleProposals([proposal], candidates).added, 0)
    assert.equal(growth.status().voiceStyle.length, 0)
    // 观察：磁盘上的画像行仍保留（仅失活），不是删除；如需彻底清除仍需主人 resetTrait('voice_style')
    const stored = JSON.parse(fs.readFileSync(growth.file, 'utf8'))
    assert.equal(stored.voiceStyle.length, 1)
    growth.resetTrait('voice_style')
    assert.equal(growth.status().voiceStyle.length, 0)
    assert.doesNotMatch(growth.context({ scene: 'chat', maxChars: 1200 }), /再补充理由/)
  } finally {
    cleanupDir(dir)
  }
})

test('S08 已知缺口 G3（特征化）：敏感内容不能入队；但已入队的主动分享不感知其依据记忆被删除，仍会发送', async () => {
  const mirror = mirrorOverlay('xiaoman-prep-s08-queue-mirror-')
  const dataDir = tempDir('xiaoman-prep-s08-queue-')
  const memoryDir = tempDir('xiaoman-prep-s08-queue-mem-')
  const policyDir = tempDir('xiaoman-prep-s08-queue-policy-')
  const { createQQOwnerBridge } = await import(pathToFileURL(path.join(mirror.lifeLib, 'qq-owner-bridge.mjs')).href)
  const clock = Date.parse('2026-12-28T12:00:00Z')
  const guard = createConservativeMemoryGuard({ dataDir: policyDir, now: () => clock })
  const createLongTermMemory = (await loadFacadeFactory()).createLongTermMemory
  const facade = createFacade(createLongTermMemory, memoryDir)
  const sent = []
  const bridge = createQQOwnerBridge({
    dataDir,
    getConfig: () => ({
      masterEnabled: true, qqOwnerShareEnabled: true, qqOwnerProactiveEnabled: true,
      qqOwnerProactiveCooldownMinutes: 5, qqOwnerProactiveDailyLimit: 2,
    }),
    getOwnerId: () => '100010001',
    getVoice: () => '',
    getMemoryGuard: () => guard,
    sendOwnerPrivate: async ({ text }) => { sent.push(text); return { ok: true } },
    logger: { warn() {} },
    now: () => clock,
  })
  try {
    const memory = guard.guardLongTermMemory(facade)
    const related = memory.addManual(fixture.queuedAction.relatedMemory, 0.8, ['出行'])
    assert.equal(related.ok, true)
    assert.equal(memory.activeMemories().some(row => row.id === related.id), true)

    // 敏感内容不能进入排队动作（基于真实保守记忆守门分类）
    const rejected = bridge.queueProactive(fixture.queuedAction.sensitiveText, { reason: 'life-share', dedupeKey: 'sensitive' })
    assert.equal(rejected.ok, false)
    assert.equal(rejected.reason, 'sensitive')
    assert.ok(rejected.categories.includes(fixture.queuedAction.sensitiveCategory))
    assert.equal(bridge.status().pendingProactive, 0)

    const queued = bridge.queueProactive(fixture.queuedAction.text, { reason: fixture.queuedAction.reason, dedupeKey: fixture.queuedAction.dedupeKey })
    assert.equal(queued.ok, true)
    assert.equal(queued.queued, true)
    assert.equal(bridge.status().pendingProactive, 1)
    const duplicate = bridge.queueProactive(fixture.queuedAction.text, { reason: fixture.queuedAction.reason, dedupeKey: fixture.queuedAction.dedupeKey })
    assert.equal(duplicate.duplicate, true)
    assert.equal(bridge.status().pendingProactive, 1)

    // 删除其依据记忆后：当前实现没有撤销/过期已排队动作的联动
    assert.equal(memory.remove(related.id), true)
    assert.equal(memory.activeMemories().some(row => row.id === related.id), false)
    assert.equal(bridge.status().pendingProactive, 1, 'GAP-G3 复现：依据记忆删除后排队动作仍 pending')
    const flushed = await bridge.flushProactive()
    assert.equal(flushed.ok, true)
    assert.equal(flushed.sent, 1)
    assert.deepEqual(sent, [fixture.queuedAction.text], 'GAP-G3 复现：已删除依据的排队动作仍被真实 flush 流程发出')
  } finally {
    bridge.close(); facade.stop(); mirror.cleanup()
    cleanupDir(dataDir); cleanupDir(memoryDir); cleanupDir(policyDir)
  }
})
