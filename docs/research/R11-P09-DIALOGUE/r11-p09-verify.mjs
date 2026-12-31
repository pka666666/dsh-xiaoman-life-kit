// R11-P09-DIALOGUE 隔离合成验证（离线 / 不联网 / 不调用模型 / 不改生产代码）
// 目的：只验证本报告中的三条关键结论，不替代 T09/T12 锁定验收。
//   A. 群聊「本群最近 20 轮」在两条上下文路径上的口径不一致（group-topic 回溯 vs qq-owner-bridge 20 轮库）
//   B. 梗库匹配的范围隔离必须由调用方限定候选集（上游 interaction-meme-memory 本身不做范围判断）
//   C. 表达偏好校验器无状态：可撤回/被拒绝的表达没有持久化落点
//   D. QQ 平台提示词已宣传 search_meme_wiki，但工具集中不存在该工具
// 被测对象均为仓库/上游真实字节的只读副本，运行在临时目录。
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import assert from 'node:assert/strict'
import { pathToFileURL } from 'node:url'

const REPO = process.env.REPO ?? 'D:/WB/Temp/2026-12-31-21-04-06/repo'
const UPSTREAM = process.env.UPSTREAM ?? 'D:/AI/r4-vh07-r2-acceptance-20261231/upstream/pkg/package'

let networkCalls = 0
globalThis.fetch = async () => { networkCalls++; throw new Error('禁止联网') }

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'r11-p09-'))
const results = []
const record = (name, detail) => { results.push({ name, detail }); console.log('✔ ' + name + ' — ' + detail) }

// ── 装载真实 overlay 模块（配最小 chat.js 契约桩，与仓库 test 既有惯例一致）──
fs.writeFileSync(path.join(tmp, 'package.json'), '{"type":"module"}')
for (const name of ['group-topic.js', 'bystander.js']) {
  fs.copyFileSync(path.join(REPO, 'overlay/dsh-onebot-qq/lib', name), path.join(tmp, name))
}
fs.writeFileSync(path.join(tmp, 'chat.js'), [
  'export function sanitizeNickname(n) {',
  '  const p = String(n ?? "").replace(/[\\u0000-\\u001f\\u007f-\\u009f<>&"\']/g, "");',
  '  const c = p.replace(/\\s+/g, " ").trim(); const ch = [...c];',
  '  return ch.length <= 32 ? c : ch.slice(0, 32).join("");',
  '}',
  'export function formatClock(sec) {',
  '  const d = new Date(Number(sec) * 1000);',
  '  return String(d.getHours()).padStart(2, "0") + ":" + String(d.getMinutes()).padStart(2, "0");',
  '}',
  'export const indentPlainBody = s => String(s).split("\\n").map(l => "　　" + l).join("\\n");',
].join('\n'))
const { GroupTopicBuffer, formatTopicBlock, GROUP_TOPIC_DEFAULTS } = await import(pathToFileURL(path.join(tmp, 'group-topic.js')).href)
const { BystanderTracker } = await import(pathToFileURL(path.join(tmp, 'bystander.js')).href)

// ── A. 20 轮口径 ───────────────────────────────────────────────
{
  const now = Date.now()
  const canary = 'CANARY-ROUND1-OUT-OF-WINDOW'
  const buf = new GroupTopicBuffer()
  // 场景 1：30 条纯群友消息、机器人未插话（= 30 个「轮次」），默认参数
  for (let i = 1; i <= 30; i++) {
    buf.remember('group:A', {
      messageId: 'm' + i, atMs: now - (30 - i) * 60_000, userId: '1000' + (i % 3),
      nickname: '群友' + (i % 3), text: i === 1 ? canary : 'A群闲聊第' + i + '条',
    }, {}, now)
  }
  const dflt = buf.build('group:A', { nowMs: now }, {})
  const block = formatTopicBlock(dflt, 'tag')
  assert.equal(dflt.count, 30, '缓冲内 30 条全部被回溯（未触及默认上限 40）')
  assert.equal(dflt.boundary, null, '未触发任何截断边界')
  assert.equal(block.includes(canary), true, '默认参数下第 1 轮 canary 仍进入回溯块')
  record('A1 群话题回溯默认超窗', `默认 maxMessages=${GROUP_TOPIC_DEFAULTS.maxMessages}、maxAgeMinutes=${GROUP_TOPIC_DEFAULTS.maxAgeMinutes}；30 条纯群友消息时第 1 轮 canary 仍被拼进模型上下文（count=${dflt.count}）`)

  // 场景 2：同一缓冲把 maxMessages 收到 20
  const capped = buf.build('group:A', { nowMs: now }, { maxMessages: 20 })
  const cappedBlock = formatTopicBlock(capped, 'tag')
  assert.equal(capped.count, 20)
  assert.equal(cappedBlock.includes(canary), false, '收到 20 条后第 1 轮 canary 不再出现')
  record('A2 收到 20 条即出窗', `maxMessages=20 时 count=${capped.count}，第 1 轮 canary 消失；即「条」与「轮」口径需显式对齐（群友消息 + 小满回复 = 1 轮时 20 轮 ≈ 40 条）`)

  // 场景 3：小满自己也发言时，20 轮 ≈ 40 条
  const buf2 = new GroupTopicBuffer()
  for (let i = 1; i <= 20; i++) {
    const at = now - (20 - i) * 120_000
    buf2.remember('group:B', { messageId: 'u' + i, atMs: at, userId: '20001', nickname: '群友', text: i === 1 ? canary : 'B群第' + i + '轮提问' }, {}, now)
    buf2.remember('group:B', { messageId: 'a' + i, atMs: at + 30_000, userId: '', nickname: '小满', text: '小满第' + i + '轮回复', isSelf: true }, {}, now)
  }
  const turns = buf2.build('group:B', { nowMs: now }, {})
  assert.equal(turns.count, 40)
  record('A3 轮/条换算', `20 轮（20 条群友 + 20 条小满）= ${turns.count} 条；说明「20 轮」不能直接等于「20 条」，需要按轮次计数或按条数上限 + 是否含自身发言分别定义`)
}

// ── B. 旁观缓冲的群隔离 ─────────────────────────────────────────
{
  const t = new BystanderTracker()
  const now = Date.now()
  const settings = { capacity: 50, topics: [], highTopics: [], interestOnly: false, cooldownMinutes: 0, dailyLimit: 0, hourlyHighLimit: 0, hourlyNormalLimit: 0 }
  t.feed('group:A', { text: 'A群独有线索-ALPHA', nickname: '甲', userId: '1', time: Math.floor(now / 1000) }, settings, { wakeNames: ['小满'], nowMs: now })
  t.feed('group:B', { text: 'B群普通消息', nickname: '乙', userId: '2', time: Math.floor(now / 1000) }, settings, { wakeNames: ['小满'], nowMs: now })
  const reviewB = t.buildReviewText('group:B', 'tag')
  assert.equal(reviewB.includes('ALPHA'), false, 'B 群回顾不得含 A 群线索')
  const reviewA = t.buildReviewText('group:A', 'tag')
  assert.equal(reviewA.includes('ALPHA'), true)
  t.clearBuffer('group:A')
  assert.equal(t.buildReviewText('group:A', 'tag'), null, '消费后清空，不复读')
  record('B 旁观缓冲隔离', '每群独立缓冲、B 群回顾不含 A 群线索、消费后清空不复读（真实 BystanderTracker，默认零模型调用）')
}

// ── C. 梗库匹配范围 ─────────────────────────────────────────────
{
  const meme = await import(pathToFileURL(path.join(UPSTREAM, 'lib/interaction-meme-memory.mjs')).href)
  const entries = [
    { name: '蓝风筝', aliases: '风筝梗', meaning: '群A内部暗号', kind: '群内', review_status: 'approved', confidence: '有文字依据', scope: 'group:A' },
    { name: '私聊专属梗', aliases: '', meaning: '主人私聊约定', kind: '私聊', review_status: 'approved', confidence: '有文字依据', scope: 'private:owner' },
    { name: '未审核梗', aliases: '', meaning: '尚未审核', kind: '群内', review_status: 'pending', confidence: '待核实', scope: 'group:A' },
  ]
  const text = '这个蓝风筝是不是那个私聊专属梗'
  const all = meme.findReplyMemeMatches({ text }, entries)
  const names = all.map(h => h.name)
  assert.equal(names.includes('蓝风筝'), true)
  assert.equal(names.includes('私聊专属梗'), true, '未限定候选集时私聊梗会被命中')
  assert.equal(names.includes('未审核梗'), false, '未审核条目不得命中')
  const scoped = meme.findReplyMemeMatches({ text }, entries.filter(e => e.scope === 'group:A'))
  assert.equal(scoped.some(h => h.name === '私聊专属梗'), false, '限定候选集后私聊梗不命中')
  record('C 梗库范围', `上游 findReplyMemeMatches 只做精确名/别名匹配 + approved 门（未审核条目不命中，命中 ${all.length} 条）；范围隔离完全依赖调用方传入的候选集——不限定时私聊梗会被命中，限定 group:A 后不命中`)
}

// ── D. 表达偏好可撤回性 ─────────────────────────────────────────
{
  const style = await import(pathToFileURL(path.join(REPO, 'overlay/dsh-dafeiyu-life/lib/qq-language-style.mjs')).href)
  const candidates = [
    { id: 'a', day: '2026-12-29', reply: '今天也先把话说明白再开玩笑' },
    { id: 'b', day: '2026-12-30', reply: '先讲清事实再接一句玩笑' },
    { id: 'c', day: '2026-12-31', reply: '报错时先把发生了什么讲清楚' },
  ]
  const ok = style.validateOwnerVoiceStyleProposals([{ dimension: 'clarity', description: '讲清事实之后再接轻松的一句', confidence: 0.8, turn_ids: ['a', 'b', 'c'], evidence_quotes: ['先把话说明白再开玩笑', '先讲清事实再接一句玩笑', '先把发生了什么讲清楚'] }], candidates)
  assert.equal(ok.length, 1)
  const absolute = style.validateOwnerVoiceStyleProposals([{ dimension: 'humor', description: '每次都必须先开玩笑再讲正事', confidence: 0.9, turn_ids: ['a', 'b', 'c'], evidence_quotes: ['先把话说明白再开玩笑', '先讲清事实再接一句玩笑', '先把发生了什么讲清楚'] }], candidates)
  assert.equal(absolute.length, 0, '绝对化表述必须被拒')
  const exported = Object.keys(style)
  record('D 表达偏好', `校验器通过 1 条、拒掉绝对化表述 1 条；模块导出仅 ${JSON.stringify(exported)}，无任何写入/撤回接口——「被拒绝的表达不反复出现」目前没有持久化落点（与仓库 S14 测试注释「持久化拒收闭环仍为缺口」一致）`)
}

// ── E. 提示词与工具集不一致 ─────────────────────────────────────
{
  const promptSrc = fs.readFileSync(path.join(REPO, 'overlay/dsh-onebot-qq/lib/prompt.js'), 'utf8')
  const toolsSrc = fs.readFileSync(path.join(REPO, 'overlay/dsh-onebot-qq/lib/tools.js'), 'utf8')
  const advertised = /search_meme_wiki/.test(promptSrc)
  const registered = /search_meme_wiki/.test(toolsSrc)
  assert.equal(advertised, true)
  assert.equal(registered, false)
  record('E 梗工具缺口', 'prompt.js 已向模型宣传「如果 search_meme_wiki 工具可用」，但 tools.js 未注册该工具 → QQ 侧梗理解只有提示词、没有实现')
}

assert.equal(networkCalls, 0, '本次验证不得产生任何网络调用')
console.log('\n全部隔离合成验证通过；网络调用次数 = ' + networkCalls + '，模型调用次数 = 0')
console.log('临时目录：' + tmp)
