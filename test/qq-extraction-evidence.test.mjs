// 离线回放测试：语义提炼的原文证据守门（纯函数 + 假模型响应，不联网、不连真实 QQ）。
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { pathToFileURL, fileURLToPath } from 'node:url'
import { mirrorOverlay } from './helpers/overlay-mirror.mjs'
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const mirror = mirrorOverlay('xiaoman-qq-extract-mirror-')
const lifeLib = mirror.lifeLib
const { verifyMemoryEvidence, validateMood, validateEpisodeSummary, parseExtractionResponse, OWNER_MOODS } = await import(pathToFileURL(path.join(lifeLib, 'qq-extraction-guard.mjs')).href)
const { createQQOwnerBridge } = await import(pathToFileURL(path.join(lifeLib, 'qq-owner-bridge.mjs')).href)
const dir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'xiaoman-qq-extract-'))
const cleanup = d => { try { fs.rmSync(d, { recursive: true, force: true }) } catch { /* ignore */ } }
const OWNER_CHAT = 'dm:100010001'

test('证据校验：只认主人原话的连续子串；改写、只出现在小满回复里、缺失、问句都拒绝', () => {
  const owner = '记住，我最喜欢吃热乎的白米饭，明天想去看海'
  const ok = verifyMemoryEvidence({ text: '主人最喜欢吃热乎的白米饭', evidence: '我最喜欢吃热乎的白米饭', importance: 0.99, tags: ['喜好', '白饭', '多余1', '多余2'] }, owner)
  assert.equal(ok.ok, true); assert.equal(ok.evidence, '我最喜欢吃热乎的白米饭'); assert.equal(ok.importance, 0.8); assert.deepEqual(ok.tags, ['喜好', '白饭'])
  // 证据来自原话，但模型把“明天”改写成“今天”不行
  assert.equal(verifyMemoryEvidence({ text: '主人明天想去看海', evidence: '今天想去看海' }, owner).reason, 'evidence-not-in-owner-text')
  // 证据只能出现在小满的回复里不算数（第二个参数只传主人原话）
  assert.equal(verifyMemoryEvidence({ text: '主人喜欢散步', evidence: '散散步挺好' }, '今天天气不错，我去散步了').ok, false)
  // 缺失/过短证据、问句正文、非对象
  assert.equal(verifyMemoryEvidence({ text: '主人最喜欢吃热乎的白米饭' }, owner).reason, 'missing-or-bad-evidence')
  assert.equal(verifyMemoryEvidence({ text: '主人喜欢吃白米饭', evidence: '白米' }, owner).reason, 'missing-or-bad-evidence')
  assert.equal(verifyMemoryEvidence({ text: '主人喜欢吃白米饭吗？', evidence: '喜欢吃热乎的白米饭' }, owner).reason, 'bad-memory-text')
  assert.equal(verifyMemoryEvidence(null, owner).ok, false)
  // 引号/多行空白归一化后仍按连续子串匹配
  assert.equal(verifyMemoryEvidence({ text: '主人平时喜欢喝热茶', evidence: '“我喜欢 喝热茶”' }, '记住：\n我喜欢\n喝热茶').ok, true)
})

test('响应形状与情绪校验：非法 JSON / 数组 / 未知情绪 / 越界强度一律拒绝', () => {
  assert.equal(parseExtractionResponse('not json').ok, false)
  assert.equal(parseExtractionResponse('[1,2]').reason, 'bad-shape')
  assert.equal(parseExtractionResponse('```json\n{"memories":[]}\n```').value.memories.length, 0)
  assert.deepEqual(validateMood({ mood: 'warm', intensity: 2, reason: '被关心' }), { mood: 'warm', intensity: 2, reason: '被关心' })
  assert.equal(validateMood({ mood: 'hacked', intensity: 2 }), null)
  assert.equal(validateMood({ mood: 'warm', intensity: 99 }), null)
  assert.equal(validateMood({ mood: 'warm', intensity: 'abc' }), null)
  assert.equal(validateMood(null), null)
  assert.ok(OWNER_MOODS.has('neutral'))
  assert.equal(validateEpisodeSummary('完全无关的编造摘要内容啊啊啊', '今天天气不错，我去散步了', '嗯，散散步挺好。'), '')
  assert.equal(validateEpisodeSummary('主人在QQ私聊里说今天天气不错去散步了。', '今天天气不错，我去散步了', '嗯，散散步挺好。').length > 0, true)
})

/** 假模型回放：一批典型回复，断言只有带主人原文证据的那条落库。 */
test('离线回放：混合用例只落有原文证据的记忆，其余计入 semanticRejected', async () => {
  const d = dir()
  try {
    const calls = { manuals: [], models: 0 }
    const f = {
      getConfig: () => ({ masterEnabled: true }), getOwnerId: () => '100010001', getVoice: () => 'voice', logger: { warn() {} },
      getLongTermMemory: () => ({ addManual(text, importance, tags) { calls.manuals.push({ text, importance, tags }); return { ok: true, id: 'm' + calls.manuals.length } } }),
      invokeModel: async prompt => {
        calls.models++
        assert.match(prompt, /evidence/)
        assert.match(prompt, /逐字/)
        return JSON.stringify({
          episodeSummary: '主人在QQ私聊里说自己最喜欢吃热乎的白米饭，小满回应会记住。',
          memories: [
            { text: '主人最喜欢吃热乎的白米饭', evidence: '我最喜欢吃热乎的白米饭', importance: 0.7, tags: ['喜好'] }, // 有效
            { text: '主人喜欢散步', evidence: '散散步挺好', importance: 0.5, tags: ['来自回复'] }, // 证据只在回复里
            { text: '主人其实住在火星上', evidence: '我住在火星上', importance: 0.8, tags: ['编造'] }, // 超出 2 条上限被截断
            { text: '主人明天想去看海', importance: 0.5, tags: ['缺证据'] }, // 超出 2 条上限被截断
          ],
          mood: { mood: 'hacked', intensity: 99 },
        })
      },
    }
    const b = createQQOwnerBridge({ dataDir: d, ...f })
    const res = await b.recordOwnerTurn({ chatId: OWNER_CHAT, messageId: 'ev-1', userText: '记住，我最喜欢吃热乎的白米饭，今天天气不错，我去散步了', assistantText: '好呀，散散步挺好，我会记住的。' })
    assert.equal(res.ok, true); assert.equal(res.analysis.ok, true)
    assert.equal(res.analysis.memoriesSaved, 1); assert.equal(res.analysis.semanticRejected, 1)
    // 第 1 条是规则触发词的“主人原话”显式事实，第 2 条才是通过证据校验的语义提炼记忆。
    assert.equal(calls.manuals.length, 2)
    assert.match(calls.manuals[0].text, /^主人在 QQ 私聊里说：/)
    assert.equal(calls.manuals[1].text, '主人最喜欢吃热乎的白米饭')
    assert.ok(calls.manuals[1].tags.includes('语义提炼'))
    assert.equal(res.analysis.mood, null)
    assert.equal(b.status().semanticRejected, 1)
    assert.match(res.analysis.episodeSummary ?? '', /白米饭/)
    b.close()
  } finally { cleanup(d) }
})

test('离线回放：模型全部编造证据 / 返回非 JSON / 抛错时，不写记忆、不崩、不影响日志', async () => {
  const d = dir()
  try {
    for (const [name, reply] of [
      ['all-hallucinated', JSON.stringify({ memories: [{ text: '主人其实住在火星上养猫', evidence: '我住在火星上', importance: 0.8 }], mood: null })],
      ['prose-not-json', '好的，我来帮你总结一下：主人喜欢白米饭。'],
      ['throws', null],
      ['missing-evidence', JSON.stringify({ memories: [{ text: '主人最喜欢吃热乎的白米饭', importance: 0.7 }] })],
    ]) {
      const calls = { manuals: 0 }
      const f = {
        getConfig: () => ({ masterEnabled: true }), getOwnerId: () => '100010001', getVoice: () => 'voice', logger: { warn() {} },
        getLongTermMemory: () => ({ addManual() { calls.manuals++; return { ok: true } } }),
        invokeModel: async () => { if (reply === null) throw new Error('model down'); return reply },
      }
      const b = createQQOwnerBridge({ dataDir: d + '-' + name, ...f })
      const res = await b.recordOwnerTurn({ chatId: OWNER_CHAT, messageId: name, userText: '今天天气不错，我去散步了', assistantText: '嗯，散散步挺好。' })
      assert.equal(res.ok, true, name); assert.equal(res.journaled, true, name)
      assert.equal(calls.manuals, 0, name)
      assert.equal(res.analysis?.memoriesSaved || 0, 0, name)
      assert.equal(b.status().journalTurns, 1, name)
      b.close(); cleanup(d + '-' + name)
    }
  } finally { cleanup(d) }
})
