// PREP T12（S14）离线隔离夹具：语言风格证据、撤回、场合尺度标记与群表情包边界。
// 证据等级：L0 离线合同；不调用真实模型，不证明真实表达质量或跨群体感。
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { validateOwnerVoiceStyleProposals } from '../overlay/dsh-dafeiyu-life/lib/qq-language-style.mjs'
import { createPersonalityEvolution } from '../overlay/dsh-dafeiyu-life/lib/personality-evolution.mjs'
import { GroupStickerCatalog, parseStickerMarkers } from '../overlay/dsh-onebot-qq/lib/group-sticker.js'
import { parseSharedPersona, readSharedPersona } from '../overlay/dsh-dafeiyu-life/lib/shared-persona.mjs'

const fixture = JSON.parse(readFileSync(new URL('./fixtures/prep-t12-t14/t12-expression.json', import.meta.url), 'utf8'))

function languageFixture(t) {
  const dir = mkdtempSync(join(tmpdir(), 'prep-t12-expression-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const episodes = new Map()
  const gateway = {
    reflectionEvidence(keys, options = {}) {
      const visibility = options.visibility || 'public-event'
      const subjectUid = options.subjectUid || ''
      return keys.map(key => episodes.get(key) || [...episodes.values()].find(row => row.id === key))
        .filter(row => row && row.visibility === visibility && (!subjectUid || row.subjectUid === subjectUid))
    },
  }
  let clock = Date.parse('2026-12-20T12:00:00Z')
  const growth = createPersonalityEvolution({ dataDir: dir, memoryGateway: gateway, now: () => clock, logger: { warn() {} } })
  const install = () => {
    for (const turn of fixture.voiceStyleTurns) {
      episodes.set(turn.key, {
        id: turn.episodeId, key: turn.key, kind: 'private-social', stage: 'clear',
        visibility: 'owner-private', subjectUid: 'owner', sensitivity: 'low',
        at: Date.parse(turn.day + 'T12:00:00Z'),
        text: '主人通过QQ私聊说：“普通问题”；小满回应：“' + turn.reply + '”。',
      })
    }
  }
  const candidates = () => fixture.voiceStyleTurns.map(turn => ({
    id: turn.id, key: turn.key, day: turn.day, reply: turn.reply,
    kind: 'private-social', visibility: 'owner-private', subjectUid: 'owner',
  }))
  return { dir, episodes, growth, install, candidates }
}

test('T12 S14 语言风格夹具：多日期本人回复证据通过；固定规则/隐私词/引文不符被拒绝', t => {
  const f = languageFixture(t)
  f.growth.setEnabled(true)
  f.install()
  const valid = f.growth.applyVoiceStyleProposals([fixture.voiceStyleProposal], f.candidates())
  assert.equal(valid.added, 3)
  assert.equal(f.growth.status().voiceStyle.length, 1)
  for (const bad of fixture.invalidProposals) {
    assert.equal(validateOwnerVoiceStyleProposals([bad.proposal], fixture.voiceStyleTurns).length, 0, bad.id)
    assert.equal(f.growth.applyVoiceStyleProposals([bad.proposal], f.candidates()).added, 0, bad.id)
  }
})

test('T12 S14 场合尺度夹具：owner-private 风格仅主人侧场景可见，公开/联系人私信与未知严肃场景不注入', t => {
  const f = languageFixture(t)
  f.growth.setEnabled(true)
  f.install()
  f.growth.applyVoiceStyleProposals([fixture.voiceStyleProposal], f.candidates())
  for (const row of fixture.sceneScales) {
    const text = f.growth.context({ scene: row.sceneArg ?? row.scene, maxChars: 1200 })
    assert.equal(text.includes('按层次展开说明'), row.expectedStyleVisible, row.scene)
    if (row.productionGap) assert.ok(row.productionGap.length > 0)
  }
  // 原经历淡化后不再注入；主人显式重置同样撤回。
  f.episodes.get(fixture.voiceStyleTurns[0].key).stage = 'fuzzy'
  assert.doesNotMatch(f.growth.context({ scene: 'chat', maxChars: 1200 }), /按层次展开说明/)
  f.growth.resetTrait('voice_style')
  assert.equal(f.growth.status().voiceStyle.length, 0)
  assert.doesNotMatch(f.growth.context({ scene: 'dm', maxChars: 1200 }), /按层次展开说明/)
})

test('T12 S14 群表情包夹具：只加载目录内真实文件，拒绝越界/缺失；被拒绝表达不再进入可选列表', t => {
  const dir = mkdtempSync(join(tmpdir(), 'prep-t12-sticker-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const workspace = join(dir, 'workspace')
  const stickers = join(workspace, 'stickers')
  mkdirSync(stickers, { recursive: true })
  writeFileSync(join(workspace, 'ok-warm.png'), 'prep-synthetic-image-bytes')
  writeFileSync(join(workspace, 'rel-only.png'), 'prep-synthetic-image-bytes')
  writeFileSync(join(dir, 'outside.png'), 'prep-outside-image-bytes')
  const catalogFile = join(stickers, 'catalog.json')
  writeFileSync(catalogFile, JSON.stringify(fixture.stickerCatalog))

  const catalog = new GroupStickerCatalog({ file: catalogFile }).load()
  const ids = catalog.map(item => item.id).sort()
  assert.deepEqual(ids, ['ok-warm', 'rel-only'])
  assert.equal(ids.includes('outside-path'), false)
  assert.equal(ids.includes('missing-file'), false)
  for (const item of catalog) assert.ok(item.filePath.startsWith(workspace))

  // 被拒绝的特定关系表情不进入本次可选 ID；模型即使写出标记也会被剥离且不发图。
  const rejected = new Set(fixture.rejectedExpressions.filter(row => row.withheld && row.kind === 'sticker').map(row => row.stickerId))
  const validIds = ids.filter(id => !rejected.has(id))
  const accepted = parseStickerMarkers('好的 [[表情:ok-warm]]', validIds, 1)
  assert.deepEqual(accepted, { text: '好的', ids: ['ok-warm'] })
  const withheld = parseStickerMarkers('给你 [[表情:rel-only]]', validIds, 1)
  assert.deepEqual(withheld, { text: '给你', ids: [] })
  const fabricated = parseStickerMarkers('看看 [[表情:made-up-id]]', validIds, 1)
  assert.deepEqual(fabricated, { text: '看看', ids: [] })
  const multiple = parseStickerMarkers('一 [[表情:ok-warm]] 二 [[表情:ok-warm]]', validIds, 1)
  assert.deepEqual(multiple.ids, ['ok-warm'])
  // 夹具中的被拒梗没有生产模块可执行撤回；明确保留为缺口标记而非伪通过。
  assert.ok(fixture.rejectedExpressions.some(row => row.kind === 'meme' && row.withheld === true))
})

test('T12 人格唯一来源：共享人设文件只有一份解析入口，缺失文件失败关闭', t => {
  const dir = mkdtempSync(join(tmpdir(), 'prep-t12-persona-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const markdown = '# 人设：小满\n\n核心人格段落。\n\n## 世界观与角色背景\n\n背景段落。\n'
  const parsed = parseSharedPersona(markdown)
  assert.equal(parsed.core, '核心人格段落。')
  assert.equal(parsed.lore, '背景段落。')
  assert.equal(Object.isFrozen(parsed), true)
  const file = join(dir, 'persona.md')
  writeFileSync(file, markdown)
  const read = readSharedPersona(file)
  assert.equal(read.ok, true)
  assert.equal(read.core, parsed.core)
  assert.equal(read.lore, parsed.lore)
  const missing = readSharedPersona(join(dir, 'missing.md'))
  assert.equal(missing.ok, false)
  assert.equal(missing.reason, 'ENOENT')
})
