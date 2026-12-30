// T12 局部修复回归：owner-private 语言风格只进入主人侧场景（chat/duty），
// 不进入公开评论、公开视频、公开动态或 B站联系人私信。
// 证据等级：L0 离线，真实 personality-evolution.mjs + 临时目录；不调用模型。
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createPersonalityEvolution } from '../overlay/dsh-dafeiyu-life/lib/personality-evolution.mjs'

function hex(n, ch) { return ch.repeat(n) }

function setup(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'xiaoman-t12-scope-'))
  t.after(() => { try { fs.rmSync(dir, { recursive: true, force: true }) } catch { /* ignore */ } })
  const episodes = new Map()
  const gateway = {
    reflectionEvidence(keys, options = {}) {
      const visibility = options.visibility || 'public-event'
      const subjectUid = options.subjectUid || ''
      return keys.map(key => episodes.get(key) || [...episodes.values()].find(row => row.id === key))
        .filter(row => row && row.visibility === visibility && (!subjectUid || row.subjectUid === subjectUid))
    },
  }
  const growth = createPersonalityEvolution({ dataDir: dir, memoryGateway: gateway, logger: { warn() {} } })
  growth.setEnabled(true)
  return { growth, episodes, dir }
}

function installPrivate(episodes) {
  const rows = [
    { id: 'priv1', day: '2026-12-20', reply: '先别急着解释，我听着' },
    { id: 'priv2', day: '2026-12-21', reply: '听起来你今天很累' },
    { id: 'priv3', day: '2026-12-22', reply: '那就慢慢来吧' },
  ]
  for (const [i, row] of rows.entries()) {
    episodes.set('priv-key-' + i, {
      id: 'e-' + hex(18, String(i + 1)), key: 'priv-key-' + i, kind: 'private-social', stage: 'clear',
      visibility: 'owner-private', subjectUid: 'owner', sensitivity: 'low',
      at: Date.parse(row.day + 'T12:00:00Z'),
      text: '主人通过QQ私聊说：“普通问题”；小满回应：“' + row.reply + '”。',
    })
  }
  return {
    proposal: {
      dimension: 'wording', description: '和主人聊天时先回应情绪再讲事情', confidence: 0.8,
      turnIds: rows.map(r => r.id), evidenceQuotes: rows.map(r => r.reply),
    },
    candidates: rows.map((r, i) => ({ id: r.id, key: 'priv-key-' + i, day: r.day, reply: r.reply, kind: 'private-social', visibility: 'owner-private', subjectUid: 'owner' })),
  }
}

function installPublic(episodes) {
  const rows = [
    { id: 'pub1', day: '2026-12-21', reply: '谢谢，那个画面我也很喜欢' },
    { id: 'pub2', day: '2026-12-22', reply: '谢谢，那个画面让我想起雨天' },
    { id: 'pub3', day: '2026-12-23', reply: '谢谢，那个画面真的很安静' },
  ]
  for (const [i, row] of rows.entries()) {
    episodes.set('pub-key-' + i, {
      id: 'e-' + hex(18, String(i + 6)), key: 'pub-key-' + i, kind: 'social', stage: 'clear',
      visibility: 'public-event', subjectUid: '', confirmedReply: true,
      at: Date.parse(row.day + 'T12:00:00Z'),
      text: '一位观众留言：“谢谢分享”；我当时回复“' + row.reply + '”。',
    })
  }
  return {
    proposal: {
      dimension: 'wording', description: '在公开回复里先点出画面细节', confidence: 0.8,
      turnIds: rows.map(r => r.id), evidenceQuotes: rows.map(() => '谢谢，那个画面'),
    },
    candidates: rows.map((r, i) => ({ id: r.id, key: 'pub-key-' + i, day: r.day, reply: r.reply, kind: 'social', visibility: 'public-event' })),
  }
}

test('T12 场景隔离：owner-private 语言风格不进入公开评论/视频/动态与联系人私信', t => {
  const { growth, episodes } = setup(t)
  const priv = installPrivate(episodes)
  const pub = installPublic(episodes)
  assert.equal(growth.applyVoiceStyleProposals([priv.proposal], priv.candidates).added, 3)
  assert.equal(growth.applyVoiceStyleProposals([pub.proposal], pub.candidates).added, 3)
  assert.equal(growth.status().voiceStyle.length, 2)

  const chat = growth.context({ scene: 'chat', maxChars: 1200 })
  assert.match(chat, /先回应情绪再讲事情/)
  assert.match(chat, /先点出画面细节/)
  const duty = growth.context({ scene: 'duty', maxChars: 1200 })
  assert.match(duty, /先回应情绪再讲事情/)

  for (const scene of ['comment', 'video', 'dm']) {
    const text = growth.context({ scene, maxChars: 1200 })
    assert.doesNotMatch(text, /先回应情绪再讲事情/, scene + ' 不得注入 owner-private 风格')
    if (scene !== 'dm') assert.match(text, /先点出画面细节/, scene + ' 仍可注入公开来源风格')
  }

  // 来源淡化后公开风格也不再注入（既有撤回语义保持不变）
  episodes.get('pub-key-0').stage = 'fuzzy'
  assert.doesNotMatch(growth.context({ scene: 'comment', maxChars: 1200 }), /先点出画面细节/)
})

test('T12 场景映射：公开分享/动态与 owner 私信使用正确的成长场景', () => {
  const source = fs.readFileSync(new URL('../overlay/dsh-dafeiyu-life/index.js', import.meta.url), 'utf8')
  assert.match(source, /\['comment','social-share','dynamic'\]\.includes\(scene\)\?'comment'/)
  assert.match(source, /\['main','planner','owner-dm'\]\.includes\(scene\)\|\|\(scene==='dm'&&isOwnerDm\)\?'chat':'dm'/)
})
