// Life 决策额度 288→500 本机补丁的离线静态回归（2026-12-27，0.3.0 首次进入开源套件）：
// 只放宽 autonomousPlannerDailyLimit（生活决策额度）的运行时硬上限；默认值、活跃度预设与
// 社交注意力 autonomousSocialAttentionDailyLimit 的 288 一律不动。实例配置 350 属本机数据，不进仓库。
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const LIFE = path.join(repoRoot, 'overlay', 'dsh-dafeiyu-life')
const read = rel => fs.readFileSync(path.join(LIFE, rel), 'utf8')
const count = (text, needle) => text.split(needle).length - 1

test('index.js：生活额度运行时钳制上限 288→500；schema 默认与社交 288 保持原样', () => {
  const src = read('index.js')
  assert.equal(count(src, "['autonomousPlannerDailyLimit',0,500,24]"), 1, 'clampPatch 生活额度上限应为 500')
  assert.equal(src.includes("['autonomousPlannerDailyLimit',0,288,24]"), false, '生活额度不应还钳在 288')
  // 只改了上限这一处；默认值、预设、schema 未动
  assert.match(src, /autonomousPlannerDailyLimit: z\.natural\(\)\.default\(DEFAULT_LIFE_PACE\.dailyLimit\)/)
  assert.match(src, /autonomousPlannerDailyLimit: 24,/)
  // 社交注意力额度独立，仍默认/钳制在 288
  assert.match(src, /autonomousSocialAttentionDailyLimit: z\.natural\(\)\.default\(288\)/)
  assert.match(src, /autonomousSocialAttentionDailyLimit: 288,/)
  assert.match(src, /Math\.min\(288,Math\.floor\(Number\(p\.autonomousSocialAttentionDailyLimit\)\|\|0\)\)/)
  assert.equal(/Math\.min\(500,Math\.floor\(Number\(p\.autonomousSocialAttentionDailyLimit\)\|\|0\)\)/.test(src), false, '不得误放宽社交注意力额度')
})

test('autonomous-planner.mjs：13 处生活额度 bounds 上限全部为 500；社交仍 0–288', () => {
  const src = read('lib/autonomous-planner.mjs')
  assert.equal(count(src, 'autonomousPlannerDailyLimit,0,500,24'), 13, '13 处生活额度钳制点应全部同步')
  assert.equal(count(src, 'autonomousPlannerDailyLimit,0,288,24'), 0, '不应残留生活额度 288 钳制')
  assert.match(src, /const socialDailyLimit=\(\)=>bounds\(getConfig\(\)\?\.autonomousSocialAttentionDailyLimit,0,288,DEFAULT_SOCIAL_DAILY_LIMIT\)/)
  assert.equal(src.includes('autonomousSocialAttentionDailyLimit,0,500'), false)
  // 历史合计上限 288 的注释/旧描述不属于运行时钳制，保留无妨；这里确认没有隐藏的 288 合计常量生效于生活上限。
  assert.ok(src.includes('hidden aggregate cap of 288'), '仅历史注释保留 social 独立后的说明')
})

test('就绪度/设置控制/设置投影：接受并展示 350，不再被 288 截断', () => {
  const readiness = read('lib/life-experience-readiness.mjs')
  assert.match(readiness, /Math\.min\(500,Number\.isFinite\(Number\(config\.autonomousPlannerDailyLimit\)\)/)
  assert.equal(/Math\.min\(288,Number\.isFinite\(Number\(config\.autonomousPlannerDailyLimit\)\)/.test(readiness), false)

  const control = read('lib/life-settings-control.mjs')
  assert.equal(count(control, "safeInt(input.advanced.dailyLimit,1,500,'每日模型额度')"), 1)
  assert.equal(count(control, "safeInt(saved.autonomousPlannerDailyLimit,1,500,'每日模型额度')"), 1)
  assert.equal(/safeInt\((?:input\.advanced\.dailyLimit|saved\.autonomousPlannerDailyLimit),1,288,/.test(control), false)
  assert.match(control, /budget:\{minutes:toInt\(c\.autonomousPlannerMinutes,30\),dailyLimit:toInt\(c\.autonomousPlannerDailyLimit,24\),/, '投影读取默认值不变')

  const projection = read('lib/life-settings-projection.mjs')
  assert.match(projection, /asInt\(c\.autonomousPlannerDailyLimit,24,0,500\)/)
  assert.equal(projection.includes('asInt(c.autonomousPlannerDailyLimit,24,0,288)'), false)
})

test('管理页 JS/HTML：输入框与显示/保存校验上限 500', () => {
  const js = read('lib/management-console.js')
  assert.equal(count(js, "Math.min(500,Number(v2.settings?.budget?.dailyLimit)||0)"), 1)
  assert.equal(count(js, "boundedInt('life-v2-limit',1,500,'每日模型额度')"), 1)
  assert.equal(js.includes("Math.min(288,Number(v2.settings?.budget?.dailyLimit)||0)"), false)
  assert.equal(js.includes("boundedInt('life-v2-limit',1,288,'每日模型额度')"), false)

  const html = read('lib/management-console.html')
  assert.ok(html.includes('<label for="life-v2-limit">每日最多模型决策（1～500）</label><input type="number" id="life-v2-limit" min="1" max="500" value="200">'))
  assert.equal(html.includes('<label for="life-v2-limit">每日最多模型决策（1～288）</label>'), false)
})

test('上游现行说明文档同步：生活额度 1～500 / 0–500，社交保持 0–288', () => {
  const dev53 = read('docs/architecture/2.7.1-dev53-semantic-recall-comment-health.md')
  assert.ok(dev53.includes('`autonomousPlannerDailyLimit`（1～500）'))
  const dev70 = read('docs/architecture/2.7.1-dev70-dynamic-verification-and-visible-life-quotas.md')
  assert.ok(dev70.includes('生活 0–500、社交 0–288'))
  assert.equal(dev70.includes('仍各有 0–288 的用户配置范围'), false)
  const dev73 = read('docs/architecture/2.7.1-dev73-life-pace-and-decision-clarity.md')
  assert.ok(dev73.includes('1–500 次范围约束'))
})

test('本机实例配置（350）与个人数据不进入仓库 overlay/示例', () => {
  const examples = path.join(repoRoot, 'examples', 'config', 'life.qq-share.example.json')
  const ex = fs.readFileSync(examples, 'utf8')
  assert.equal(ex.includes('"autonomousPlannerDailyLimit": 350'), false, '示例不应内置本机额度值；算法上限与实例配置分开')
})
