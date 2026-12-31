#!/usr/bin/env node
// R13-P09-CONTEXT：验证「局部 patch 提案」在 PR#54 + patch 的隔离副本上可用（不接触真实 QQ/模型/网络）。
// 用法：set R13_P09_SOURCE=D:\...\wt-54-patched && node ...\r13-p09-proposal-check.mjs
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { pathToFileURL, fileURLToPath } from 'node:url'
import { DatabaseSync } from 'node:sqlite'

const SOURCE = path.resolve(process.env.R13_P09_SOURCE || process.argv[2] || '')
if (!process.env.R13_P09_SOURCE && !process.argv[2]) { console.error('need R13_P09_SOURCE=patched tree'); process.exit(2) }
let fetchCount = 0
globalThis.fetch = async () => { fetchCount += 1; throw new Error('no network') }
const checks = []
const check = (name, fn) => { fn(); checks.push({ name, ok: true }); console.log('PASS', name) }
const tick = ms => new Promise(r => setTimeout(r, ms))

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'r13-p09-proposal-'))
try {
  // 1) patched group-topic.js
  const qqLib = path.join(tmp, 'qq', 'overlay', 'dsh-onebot-qq', 'lib')
  fs.mkdirSync(qqLib, { recursive: true })
  fs.copyFileSync(path.join(SOURCE, 'overlay/dsh-onebot-qq/lib/group-topic.js'), path.join(qqLib, 'group-topic.js'))
  fs.writeFileSync(path.join(tmp, 'qq', 'package.json'), '{"type":"module"}\n')
  fs.writeFileSync(path.join(qqLib, 'chat.js'), `export function formatClock(seconds){const d=new Date(Number(seconds)*1000);return String(d.getHours()).padStart(2,'0')+':'+String(d.getMinutes()).padStart(2,'0')}\nexport function indentPlainBody(s){return String(s)}\nexport function sanitizeNickname(n){return String(n??'').replace(/[<>&"']/g,'')}\n`)
  const topic = await import(pathToFileURL(path.join(qqLib, 'group-topic.js')).href)
  check('patch group-topic: defaults include maxRounds=20; burst 21 rounds -> 20 rounds / 100 msgs / boundary max-rounds', () => {
    assert.equal(topic.GROUP_TOPIC_DEFAULTS.maxRounds, 20)
    const buf = new topic.GroupTopicBuffer()
    const t0 = new Date(2026, 11, 31, 11, 0, 0).getTime()
    for (let r = 1; r <= 21; r++) {
      const base = t0 + (r - 1) * 120000
      for (let k = 1; k <= 3; k++) buf.remember('group:9100001', { messageId: `r${r}-u${k}`, atMs: base + k * 1000, userId: '2000001', nickname: '群友甲', text: `连发第${r}轮-${k}`, isSelf: false }, {}, base + k * 1000)
      buf.remember('group:9100001', { messageId: '', atMs: base + 10000, userId: '', nickname: '小满', text: `第${r}轮回复甲`, isSelf: true }, {}, base + 10000)
      buf.remember('group:9100001', { messageId: '', atMs: base + 15000, userId: '', nickname: '小满', text: `第${r}轮回复乙`, isSelf: true }, {}, base + 15000)
    }
    const res = buf.build('group:9100001', { nowMs: t0 + 21 * 120000 }, {})
    assert.equal(res.count, 100)
    assert.equal(res.roundCount, 20)
    assert.equal(res.boundary, 'max-rounds')
    assert.equal(res.entries.some(e => e.text.includes('连发第1轮')), false)
    assert.equal(res.entries[0].text, '连发第2轮-1')
    const legacy = buf.build('group:9100001', { nowMs: t0 + 21 * 120000 }, { maxRounds: 0 })
    assert.equal(legacy.count, 40)
    assert.equal(legacy.boundary, 'max-messages')
    // 轮内连发+多气泡归同一轮
    const assigned = topic.assignTopicRounds(buf.chats.get('group:9100001').entries, { gapMinutes: 10 })
    assert.equal(assigned.filter(e => e.round === 1).length, 5)
    assert.equal(assigned.filter(e => e.round === 21).length, 5)
  })
  check('patch group-topic: pure chatter 22 rounds -> keep rounds 3..22 (20 msgs)', () => {
    const buf = new topic.GroupTopicBuffer()
    const t0 = new Date(2026, 11, 31, 11, 0, 0).getTime()
    for (let r = 1; r <= 22; r++) buf.remember('group:9100001', { messageId: `c${r}`, atMs: t0 + (r - 1) * 120000, userId: r % 2 ? '2000001' : '2000002', nickname: r % 2 ? '群友甲' : '群友乙', text: `闲聊第${r}轮`, isSelf: false }, {}, t0 + (r - 1) * 120000)
    const res = buf.build('group:9100001', { nowMs: t0 + 22 * 120000 }, {})
    assert.equal(res.count, 20)
    assert.equal(res.roundCount, 20)
    assert.equal(res.entries[0].text, '闲聊第3轮')
    assert.equal(res.entries.at(-1).text, '闲聊第22轮')
  })

  // 2) patched qq-owner-bridge.mjs（复用上游离线 helper 加载真实字节）
  const helper = await import(pathToFileURL(path.join(SOURCE, 'test/helpers/chat-bridge-sandbox.mjs')).href)
  const lifeMod = await helper.loadLifeOwnerBridge()
  const dataDir = path.join(tmp, 'life')
  fs.mkdirSync(dataDir, { recursive: true })
  const life = lifeMod.createQQOwnerBridge({ dataDir, getConfig: () => ({ masterEnabled: true, qqOwnerShareEnabled: true }), getOwnerId: () => '1000001', logger: { warn() {} } })
  const groupId = 'group:9100001'
  const final = [
    '[群聊话题回溯] 现在有人在群里找你。下面是近期消息。',
    '<user_message qq="" nickname="群聊话题回溯">',
    '[11:14] 群友甲(2000001)：旧消息一',
    '[11:14] 小满(我)：A回复8-1',
    '</user_message>',
    '[11:16 群友甲(2000001)·成员][@我] <user_message qq="2000001" nickname="群友甲" mid="m1">',
    '[引用 小满：A回复8-1]',
    '换个话题：CANARY-TOPIC-B-09 周末去看展吗',
    '</user_message>',
  ].join('\n')
  const at = new Date(2026, 11, 31, 11, 16, 0).getTime()
  await life.recordGroupTurn({ chatId: groupId, userText: final, assistantText: 'B回复09', at })
  await tick(30)
  const db = new DatabaseSync(path.join(dataDir, 'memory-policy', 'qq-bridge.sqlite'), { readOnly: true })
  const rows = db.prepare('SELECT user_text, assistant_text FROM group_journal ORDER BY id').all()
  db.close()
  check('patch Life recordGroupTurn: strips [群聊话题回溯] block + group prefix, keeps current question (and quote)', () => {
    assert.equal(rows.length, 1)
    const t = String(rows[0].user_text)
    assert.equal(t.includes('[群聊话题回溯]'), false)
    assert.equal(t.includes('[11:16 群友甲'), false)
    assert.equal(t.includes('换个话题：CANARY-TOPIC-B-09 周末去看展吗'), true)
    assert.equal(t.includes('旧消息一'), false)
  })
  const baselineCtx = life.groupContext(groupId)
  const dedupedCtx = life.getPromptContext({ chatId: groupId, excludeBlock: baselineCtx })
  const fallbackCtx = life.getPromptContext({ chatId: groupId })
  check('patch Life groupContext/getPromptContext: dedupes rows already in QQ excludeBlock; empty excludeBlock keeps Life fallback', () => {
    assert.equal(baselineCtx.includes('换个话题：CANARY-TOPIC-B-09'), true)
    assert.equal(dedupedCtx, '')
    assert.equal(fallbackCtx.includes('换个话题：CANARY-TOPIC-B-09'), true)
    // 只传不含该行的 excludeBlock 时不误删
    assert.equal(life.getPromptContext({ chatId: groupId, excludeBlock: '别的群/别的文本' }).includes('换个话题：CANARY-TOPIC-B-09'), true)
  })
  life.close()
  console.log(`\nDONE: ${checks.length} checks passed; fetchCount=${fetchCount}`)
} finally {
  fs.rmSync(tmp, { recursive: true, force: true })
}
