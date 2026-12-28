// 离线单元测试：不加载整个 DSH / life 主插件，只用假底座验证保守记忆守门。
// 运行：node --test memory-poc/life-conservative/conservative-memory-guard.test.mjs
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { pathToFileURL, fileURLToPath } from 'node:url'
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

const moduleFile = path.join(repoRoot, 'overlay', 'dsh-dafeiyu-life', 'lib', 'conservative-memory-guard.mjs')
const { createConservativeMemoryGuard, classifyMemoryText, __test } = await import(pathToFileURL(moduleFile).href)
const rawSecret = '主人说如果发现我看了他的隐私他会自杀'
const rawHealth = '医生让我吃半片安眠药'
const rawCredential = '我的登录密码是 abcdef123'

function tempDir() { return fs.mkdtempSync(path.join(os.tmpdir(), 'xiaoman-memory-guard-')) }
function cleanup(dir) { try { fs.rmSync(dir, { recursive: true, force: true }) } catch { /* ignore */ } }

function fakeLongTerm() {
  const rows = []
  const calls = []
  return {
    rows, calls,
    list() { return [...rows] },
    activeMemories() { return rows.filter(row => row.active !== false) },
    selfRecallMemories() { return rows.filter(row => row.self === true) },
    listForVisualization() { return [...rows] },
    addManual(text, importance, tags) { calls.push(['addManual', text]); const id = 'm' + (rows.length + 1); rows.push({ id, text, tags, category: 'event' }); return { ok: true, id } },
    addReflectedMemories(items) {
      calls.push(['addReflectedMemories', items.map(x => x.text)])
      const out = []
      for (const item of items) {
        if (item.skip) continue
        const id = 'm' + (rows.length + 1)
        rows.push({ id, text: item.text, tags: item.tags || [], source: 'life-reflection', evidenceKeys: [...(item.candidateIds || [])] })
        out.push({ id, candidateIds: item.candidateIds || [], duplicate: false })
      }
      return { added: out.length, rows: out }
    },
    async rememberCompletedExperience({ proposal }) { calls.push(['rememberCompletedExperience', proposal.text]); return { ok: true, id: 'exp1' } },
    rememberOwnerDmFact({ proposal }) { calls.push(['rememberOwnerDmFact', proposal.quote]); return { ok: true } },
    consolidate({ text }) { calls.push(['consolidate', text]); return { ok: true, id: 'm' + (rows.length + 1) } },
    remove(id) { calls.push(['remove', id]); const index = rows.findIndex(row => String(row.id) === String(id)); if (index < 0) return false; rows.splice(index, 1); return true },
  }
}

test('分类：普通生活事实放行，高风险个人内容保守拦截', () => {
  assert.equal(classifyMemoryText('主人喜欢热乎的白米饭，配番茄炒蛋').sensitivity, 'normal')
  assert.equal(classifyMemoryText('清绝区零日常固定用 ZZZ-OneDragon-Daily 计划任务').sensitivity, 'normal')
  for (const [text, category] of [[rawSecret, 'self_harm_safety'], [rawHealth, 'health_private'], [rawCredential, 'credential_secret'], ['我的手机号是 13800138000', 'identity_contact'], ['这是我的裸照不要外传', 'sexual_private']]) {
    const verdict = classifyMemoryText(text)
    assert.equal(verdict.sensitivity, 'restricted', text)
    assert.ok(verdict.categories.includes(category), `${text} -> ${verdict.categories}`)
  }
  assert.match(__test.CAUTION, /未经独立核实/)
})

test('长期记忆：拦截敏感写入、给推断加未核实标注、保存来源但不保存原文', async () => {
  const dir = tempDir()
  try {
    const guard = createConservativeMemoryGuard({ dataDir: dir, now: () => 1798347000000 })
    const base = fakeLongTerm()
    const memory = guard.guardLongTermMemory(base)

    assert.equal(memory.addManual(rawCredential, 0.8, ['安全']).reason, 'memory-policy-restricted')
    assert.equal(base.calls.filter(x => x[0] === 'addManual').length, 0)

    const reflection = memory.addReflectedMemories([
      { text: '小满觉得主人很信任她', kind: 'relationship', candidateIds: ['c1'] },
      { text: '会被跳过的项', kind: 'experience', candidateIds: ['c2'], skip: true },
      { text: '主人今天在听老电影原声，小满猜他心情不错', kind: 'experience', candidateIds: ['c3'] },
      { text: rawSecret, kind: 'experience', candidateIds: ['c4'] },
    ])
    assert.equal(reflection.added, 2)
    assert.equal(reflection.filtered, 1)
    assert.equal(base.rows.length, 2)
    const active = memory.activeMemories()
    assert.equal(active.length, 2)
    assert.ok(active.every(row => row.text.endsWith(__test.CAUTION)))
    assert.ok(active.every(row => row.memoryGovernance?.verified === false && row.memoryGovernance.authority === 'inferred'))
    // 原存储中的文本不被改写，只有召回副本带标注。
    assert.ok(base.rows.every(row => !row.text.includes(__test.CAUTION)))

    const before = base.calls.length
    assert.equal(memory.rememberOwnerDmFact({ sourceText: rawHealth, proposal: { quote: '吃半片安眠药', fact_key: '用药' } }).reason, 'memory-policy-restricted')
    assert.equal(await memory.rememberCompletedExperience({ proposal: { text: '主人为安全很焦虑' }, sourceText: rawSecret }).then(r => r.reason), 'memory-policy-restricted')
    assert.equal(memory.consolidate({ text: '主人习惯用极端说法换配合', sourceSnapshots: [{ text: rawSecret }] }).reason, 'memory-policy-restricted')
    assert.equal(base.calls.length, before)

    // 普通手动事实正常放行；删除仍走原 remove，并记一条不含原文的遗忘审计。
    const manual = memory.addManual('主人喜欢热乎的白米饭', 0.8, ['饮食'])
    assert.equal(manual.ok, true)
    assert.equal(memory.remove(manual.id), true)
    assert.equal(base.rows.some(row => row.id === manual.id), false)

    const status = guard.status()
    assert.ok(status.rejected >= 4)
    assert.ok(status.allowed >= 3)
    const audit = fs.readFileSync(status.auditFile, 'utf8')
    const provenance = fs.readFileSync(status.provenanceFile, 'utf8')
    for (const raw of [rawSecret, rawHealth, rawCredential, 'abcdef123', '吃半片安眠药']) {
      assert.equal(audit.includes(raw), false, '审计中不应出现原文')
      assert.equal(provenance.includes(raw), false, '来源标注中不应出现原文')
    }
    assert.match(audit, /self_harm_safety/)
    assert.match(audit, /health_private/)
    assert.match(audit, /"decision":"forget-cascade"/)
  } finally { cleanup(dir) }
})

test('来源标注可跨重启读取；旧库里的敏感条目在召回阶段被隔断', () => {
  const dir = tempDir()
  try {
    const g1 = createConservativeMemoryGuard({ dataDir: dir })
    const base = fakeLongTerm()
    const m1 = g1.guardLongTermMemory(base)
    assert.equal(m1.addReflectedMemories([{ text: '小满觉得今天很充实', kind: 'experience', candidateIds: ['c1'] }]).added, 1)
    // 模拟旧版已写入、未经守门的敏感记录。
    base.rows.push({ id: 'legacy-sensitive', text: rawSecret }, { id: 'legacy-health', text: rawHealth }, { id: 'legacy-normal', text: '主人喜欢绝区零' })
    const g2 = createConservativeMemoryGuard({ dataDir: dir })
    const m2 = g2.guardLongTermMemory(base)
    const active = m2.activeMemories()
    assert.deepEqual(active.map(row => row.id), ['m1', 'legacy-normal'])
    assert.ok(active[0].text.endsWith(__test.CAUTION))
    assert.ok(g2.status().suppressedAtRecall >= 2)
    assert.equal(g2.status().decorated, 1)
    assert.equal(g2.status().byCategory.self_harm_safety >= 1, true)
  } finally { cleanup(dir) }
})

test('协调器：个人经历敏感的直接过滤不入队，公开回执不受影响', async () => {
  const dir = tempDir()
  try {
    const guard = createConservativeMemoryGuard({ dataDir: dir })
    const calls = []
    const coordinator = guard.guardCoordinator({
      async recordEvents(events) { calls.push(events); return { ok: true, admitted: true, completed: events.length } },
      async recordExperience(input) { calls.push([input]); return { ok: true } },
    })
    const onlyBad = await coordinator.recordEvents([{ kind: 'experience', text: rawSecret, key: 'bad1' }])
    assert.equal(onlyBad.filtered, 1)
    assert.equal(onlyBad.admitted, false)
    assert.equal(calls.length, 0)

    const mixed = await coordinator.recordEvents([
      { kind: 'experience', text: '今天和主人一起看了老电影，觉得很温暖', key: 'ok1' },
      { kind: 'private-social', text: rawHealth, key: 'bad2' },
      { kind: 'watch', text: '视频标题里恰好有自杀这个词，但这是公开平台回执', key: 'watch1' },
    ])
    assert.equal(mixed.filtered, 1)
    assert.equal(calls.length, 1)
    assert.deepEqual(calls[0].map(event => event.key), ['ok1', 'watch1'])

    const badInput = await coordinator.recordExperience({ text: rawHealth, memoryKind: 'experience' })
    assert.equal(badInput.filtered, 1)
    assert.equal(badInput.admitted, false)
    assert.equal(calls.length, 1)
    assert.match(fs.readFileSync(guard.status().auditFile, 'utf8'), /"decision":"reject"/)
  } finally { cleanup(dir) }
})

test('经历网关：普通召回过滤敏感旧条目；语义候选结构中的 items 同样过滤', () => {
  const dir = tempDir()
  try {
    const guard = createConservativeMemoryGuard({ dataDir: dir })
    let recorded = 0
    const gateway = guard.guardGateway({
      recall() { return [{ id: 'e1', text: '和主人看了电影' }, { id: 'e2', text: rawSecret }, { id: 'e3', text: rawHealth }] },
      semanticCandidates() { return { traceId: 't1', items: [{ id: 'e1', text: '普通候选' }, { id: 'e2', text: rawCredential }] } },
      privateInsights() { return [{ id: 'pi1', text: '主人很担心隐私' }, { id: 'pi2', text: rawSecret }] },
      recordEvents(events) { recorded += (events?.length || 0); return { ok: true } },
    })
    assert.deepEqual(gateway.recall({}).map(row => row.id), ['e1'])
    assert.deepEqual(gateway.semanticCandidates({}).items.map(row => row.id), ['e1'])
    assert.deepEqual(gateway.privateInsights({}).map(row => row.id), ['pi1'])
    assert.equal(gateway.recordEvents([{ kind: 'experience', text: rawSecret }]).filtered, 1)
    assert.equal(recorded, 0)
    assert.equal(gateway.recordEvents([{ kind: 'experience', text: '今天一起吃了白饭' }]).ok, true)
    assert.equal(recorded, 1)
  } finally { cleanup(dir) }
})

test('一键关闭：配置 conservativeMemoryGuard=false 时完全旁路，不拦不标不写审计', async () => {
  const dir = tempDir()
  try {
    const guard = createConservativeMemoryGuard({ dataDir: dir, getConfig: () => ({ conservativeMemoryGuard: false }) })
    const base = fakeLongTerm()
    base.rows.push({ id: 'old-sensitive', text: rawSecret }, { id: 'old-normal', text: '白饭真好吃' })
    const memory = guard.guardLongTermMemory(base)
    assert.equal(memory.activeMemories().length, 2)
    assert.equal(memory.addManual(rawSecret, 0.7, []).ok, true)
    const coordinator = guard.guardCoordinator({ async recordEvents(events) { return { ok: true, completed: events.length } } })
    assert.equal((await coordinator.recordEvents([{ kind: 'experience', text: rawHealth }])).completed, 1)
    assert.equal(fs.existsSync(guard.status().auditFile), false)
    assert.equal(guard.status().enabled, false)
  } finally { cleanup(dir) }
})

test('已安装接线：life 主入口导入并包裹长期记忆、经历网关和协调器，且有可关闭开关', () => {
  const entry = path.join(repoRoot, 'overlay', 'dsh-dafeiyu-life', 'index.js')
  const source = fs.readFileSync(entry, 'utf8')
  assert.match(source, /import \{ createConservativeMemoryGuard \} from '\.\/lib\/conservative-memory-guard\.mjs'/)
  assert.match(source, /conservativeMemoryGuard: z\.boolean\(\)\.default\(true\)\.extra\('volatile', true\)/)
  assert.match(source, /createConservativeMemoryGuard\(\{dataDir:stateDir,getConfig:\(\)=>cfg/)
  assert.match(source, /longTermMemory=conservativeMemoryGuard\.guardLongTermMemory\(longTermMemory\)/)
  assert.match(source, /lifeMemory=conservativeMemoryGuard\.guardGateway\(lifeMemory\)/)
  assert.match(source, /lifeMemoryCoordinator=conservativeMemoryGuard\.guardCoordinator\(lifeMemoryCoordinator\)/)
  assert.match(source, /conservativeMemoryGuard\.setEmbeddingIndex\(embeddingIndex\)/)
  assert.match(source, /await conservativeMemoryGuard\.flushVectorCleanup\(\)/)
  const gateway = fs.readFileSync(path.join(repoRoot, 'overlay', 'dsh-dafeiyu-life', 'lib', 'life-memory-gateway.mjs'), 'utf8')
  assert.match(gateway, /function forgetEpisodes\(ids=\[\],\{reason='owner-cascade'\}=\{\}\)/)
  assert.match(gateway, /decay,status,forgetEpisodes\}\)\.map/)
})

const hex = ch => ch.repeat(18)
const eid = ch => 'e-' + hex(ch)
const cid = ch => 'c-' + hex(ch)

function fakeGatewayWithEpisodes(ids = []) {
  const rows = new Map(ids.map((id, i) => [id, { id, kind: i === 0 ? 'experience' : 'watch', stage: 'clear', text: '原始经历正文 ' + id, fuzzy: '模糊 ' + id, trace: '印象 ' + id }]))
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

function fakeVectorIndex(initial = [], { fail = false } = {}) {
  const vectors = new Map(initial.map(id => [id, [1, 0, 0]]))
  const calls = []
  return {
    vectors, calls,
    async remove(ids = []) {
      calls.push(['remove', [...ids]])
      if (fail) throw new Error('vector service offline')
      let removed = 0
      for (const id of ids) if (vectors.delete(id)) removed += 1
      return { ok: true, removed }
    },
    async removeVisualParents(ids = [], options = {}) {
      calls.push(['removeVisualParents', [...ids], options])
      if (fail) throw new Error('vector service offline')
      const parents = new Set(ids)
      let removed = 0
      for (const key of [...vectors.keys()]) {
        const match = /^(?:visual-detail:|visual-fragment:)(e-[a-f0-9]{18})(?::|$)/.exec(key)
        const hit = match && parents.has(match[1]) || options.includeEpisode === true && key.startsWith('episode:') && parents.has(key.slice(8))
        if (hit && vectors.delete(key)) removed += 1
      }
      return { ok: true, removed }
    },
  }
}

test('级联遗忘：长期事实 ↔ 原始经历双向闭包；共享证据的派生事实一起遗忘，无关记忆保留', async () => {
  const dir = tempDir()
  try {
    const guard = createConservativeMemoryGuard({ dataDir: dir })
    const longTerm = fakeLongTerm()
    const gateway = fakeGatewayWithEpisodes([eid('a'), eid('b'), eid('c'), eid('d')])
    const memory = guard.guardLongTermMemory(longTerm)
    const guardedGateway = guard.guardGateway(gateway)

    // F1 证据 eA+eB；F2 证据 eB+eC：共享 eB，属于同一证据连通分量。
    memory.addReflectedMemories([{ text: '小满认为主人最近在认真整理记忆', kind: 'experience', candidateIds: [cid('a'), cid('b')] }])
    memory.addReflectedMemories([{ text: '小满认为主人很在意隐私边界', kind: 'relationship', candidateIds: [cid('b'), cid('c')] }])
    const independent = memory.addManual('主人喜欢热乎的白米饭', 0.8, ['饮食'])
    assert.ok(guardedGateway.forgetEpisodes)
    assert.equal(guard.status().cascadeNodes, 2)
    const f1 = longTerm.rows[0].id, f2 = longTerm.rows[1].id

    const vectors = fakeVectorIndex([
      `memory:${f1}`, `interest:${f1}`, `memory:${f2}`, `interest:${f2}`, `memory:${independent.id}`,
      `episode:${eid('a')}`, `episode:${eid('b')}`, `episode:${eid('c')}`, `episode:${eid('d')}`,
      `visual-detail:${eid('b')}`, `visual-fragment:${eid('b')}:frag-1`,
    ])
    guard.setEmbeddingIndex(vectors)

    assert.equal(memory.remove(f1), true)
    const flushed = await guard.flushVectorCleanup()
    assert.equal(flushed.ok, true)
    assert.equal(flushed.remaining, 0)
    assert.equal(flushed.forgottenEpisodes, 3)
    assert.equal(flushed.removed, 9)

    // 长期记忆：级联删除两条相关事实，独立白饭事实保留。
    assert.deepEqual(longTerm.rows.map(row => row.id), [independent.id])
    // 原始经历：a/b/c 被显式遗忘并清正文，无关 d 仍清晰保留。
    for (const id of [eid('a'), eid('b'), eid('c')]) { assert.equal(gateway.rows.get(id).stage, 'forgotten'); assert.equal(gateway.rows.get(id).text, '') }
    assert.equal(gateway.rows.get(eid('d')).stage, 'clear')
    assert.equal(gateway.rows.get(eid('d')).text.includes('原始经历正文'), true)
    // 证据键清向量：相关长期记忆、episode、visual-detail/fragment 全删；无关条目保留。
    for (const key of [`memory:${f1}`, `interest:${f1}`, `memory:${f2}`, `interest:${f2}`, `episode:${eid('a')}`, `episode:${eid('b')}`, `episode:${eid('c')}`, `visual-detail:${eid('b')}`, `visual-fragment:${eid('b')}:frag-1`]) assert.equal(vectors.vectors.has(key), false, key)
    for (const key of [`memory:${independent.id}`, `episode:${eid('d')}`]) assert.equal(vectors.vectors.has(key), true, key)
    assert.equal(guard.status().cascadeNodes, 0)
    assert.equal(guard.status().vectorCleanupPending, 0)
    assert.equal(guard.status().cascadeEpisodes, 3)
    const audit = fs.readFileSync(guard.status().auditFile, 'utf8')
    assert.match(audit, /"decision":"forget-cascade"/)
    assert.match(audit, /"episodeForgotten":3/)
    assert.equal(audit.includes('原始经历正文'), false)
    assert.equal(audit.includes('小满认为主人'), false)
  } finally { cleanup(dir) }
})

test('级联索引持久化与向量清理补偿：离线失败保留待清理，重启后按证据键补齐', async () => {
  const dir = tempDir()
  try {
    const g1 = createConservativeMemoryGuard({ dataDir: dir, now: () => 1798347000000 })
    const longTerm = fakeLongTerm()
    const gateway = fakeGatewayWithEpisodes([eid('e'), eid('f')])
    const memory = g1.guardLongTermMemory(longTerm)
    g1.guardGateway(gateway)
    memory.addReflectedMemories([{ text: '小满记得和主人讨论过记忆方案', kind: 'experience', candidateIds: [cid('e')] }])
    memory.addManual('主人喜欢绝区零', 0.7, ['游戏'])
    const derived = longTerm.rows[0].id, independent = longTerm.rows[1].id
    assert.equal(g1.status().cascadeNodes, 1)
    // 模拟进程重启：新实例从磁盘读回级联索引与来源标注。
    const g2 = createConservativeMemoryGuard({ dataDir: dir, now: () => 1798347001000 })
    const memory2 = g2.guardLongTermMemory(longTerm)
    g2.guardGateway(gateway)
    assert.equal(g2.status().cascadeNodes, 1)
    assert.deepEqual(g2.forgetCascadeInfo(derived), { memories: [derived], episodes: [eid('e')] })

    // 第一次向量清理：服务不可用。
    assert.equal(memory2.remove(derived), true)
    const broken = fakeVectorIndex([], { fail: true })
    const failed = await g2.flushVectorCleanup(broken)
    assert.equal(failed.ok, false)
    assert.equal(failed.remaining, 1)
    assert.equal(g2.status().vectorCleanupPending, 1)
    assert.equal(fs.existsSync(g2.status().cleanupFile), true)
    assert.equal(longTerm.rows.some(row => row.id === derived), false)
    assert.equal(longTerm.rows.some(row => row.id === independent), true)

    // 模拟再次重启后补偿：成功的索引按持久化的证据键清掉记忆向量 + episode/visual 向量。
    const g3 = createConservativeMemoryGuard({ dataDir: dir, now: () => 1798347002000 })
    assert.equal(g3.status().vectorCleanupPending, 1)
    const good = fakeVectorIndex([`memory:${derived}`, `interest:${derived}`, `episode:${eid('e')}`, `visual-fragment:${eid('e')}:frag-2`, `episode:${eid('f')}`, `memory:${independent}`])
    const recovered = await g3.flushVectorCleanup(good)
    assert.equal(recovered.ok, true)
    assert.equal(recovered.removed, 4)
    assert.equal(recovered.remaining, 0)
    assert.equal(g3.status().vectorCleanupPending, 0)
    assert.equal(good.vectors.has(`episode:${eid('f')}`), true)
    assert.equal(good.vectors.has(`memory:${independent}`), true)
    assert.equal(good.vectors.has(`memory:${derived}`), false)
    assert.equal(good.vectors.has(`visual-fragment:${eid('e')}:frag-2`), false)
    // 已遗忘的 episode 的其它记忆向量保持不受误伤。
    assert.equal(gateway.rows.get(eid('e')).stage, 'forgotten')
    assert.equal(gateway.rows.get(eid('f')).stage, 'clear')
  } finally { cleanup(dir) }
})


test('私密反思证据：读取权限由记忆内核显式校验，不能靠调用方选择 visibility 越权', () => {
  const gatewayPath = path.join(repoRoot, 'overlay', 'dsh-dafeiyu-life', 'lib', 'life-memory-gateway.mjs');
  const source = fs.readFileSync(gatewayPath, 'utf8');
  const start = source.indexOf('function reflectionEvidence(');
  const end = source.indexOf('// Source candidate IDs', start);
  assert.ok(start >= 0 && end > start, 'reflectionEvidence 实现必须存在');
  const implementation = source.slice(start, end);
  assert.match(implementation, /domain='',role='',actorUid=''/);
  assert.match(implementation, /canReadPrivate\(\{visibility,subjectUid,domain,role,actorUid\}\)/);
  assert.match(implementation, /e\.sensitivity!=='low'/);
  assert.match(implementation, /privateInsightSafe\(e\.text\)/);
  assert.match(implementation, /rowTag&&\(!ACCOUNT\.test\(rowTag\)\|\|rowTag!==currentAccount\)/);
  assert.match(implementation, /e\.accountTag!==currentAccount/);
});


test('人格成长：私密反思证据必须绑定明确的主人或好友读取域', () => {
  const personalityPath = path.join(repoRoot, 'overlay', 'dsh-dafeiyu-life', 'lib', 'personality-evolution.mjs');
  const source = fs.readFileSync(personalityPath, 'utf8');
  assert.ok(source.includes("domain:'main-session',role:'owner',actorUid:uid"));
  assert.ok(source.includes("domain:'bili-dm',role:'friend',actorUid:uid"));
  assert.ok(source.includes("if(visibility==='friend-private'&&/^[1-9]\\d{0,18}$/.test(uid))"));
  assert.ok(source.includes("scope=privateEvidenceScope(first.visibility,first.subjectUid)"));
  assert.ok((source.match(/privateEvidenceScope\(/g) || []).length >= 4);
});
