// Life 决策额度与社交注意力额度的统一策略回归。
// 运行时策略集中定义；用户实例配置、预设值与示例数据仍保持独立。
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import {fileURLToPath} from 'node:url'
import vm from 'node:vm'
import {LIFE_DECISION_QUOTA,SOCIAL_ATTENTION_QUOTA,normalizeLifeDecisionQuota,normalizeSocialAttentionQuota,validateLifeDecisionQuota} from '../overlay/dsh-dafeiyu-life/lib/life-quota-policy.mjs'
import {projectLifeSettings} from '../overlay/dsh-dafeiyu-life/lib/life-settings-projection.mjs'
import {DEFAULT_LIFE_PACE} from '../overlay/dsh-dafeiyu-life/lib/life-settings-control.mjs'

const repoRoot=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..')
const readinessSource=fs.readFileSync(path.join(repoRoot,'overlay/dsh-dafeiyu-life/lib/life-experience-readiness.mjs'),'utf8')
const readinessCode=readinessSource.split(/\\r?\\n/).filter(line=>!line.trimStart().startsWith('import ')).join('\\n').replace(/^export\\s+/gm,'')+'\\n;globalThis.lifeExperienceReadiness=lifeExperienceReadiness;'
const readinessContext=vm.createContext({normalizeLifeDecisionQuota,lifeVideoGate:()=>({limitReached:false,videoStartsPerDay:0,videoCooldownMinutes:0,cooldownUntil:0,cooling:false}),Date,Math,Number,String,Array,Object,Set})
vm.runInContext(readinessCode,readinessContext)
const lifeExperienceReadiness=readinessContext.lifeExperienceReadiness
const LIFE=path.join(repoRoot,'overlay','dsh-dafeiyu-life')
const read=rel=>fs.readFileSync(path.join(LIFE,rel),'utf8')

test('统一策略：生活决策额度 0–500，缺省回退 24，350 保留，超限钳制',()=>{
  assert.deepEqual(LIFE_DECISION_QUOTA,{min:0,max:500,default:24})
  assert.equal(normalizeLifeDecisionQuota(undefined),24)
  assert.equal(normalizeLifeDecisionQuota(350),350)
  assert.equal(normalizeLifeDecisionQuota(501),500)
  assert.equal(normalizeLifeDecisionQuota(-1),0)
  assert.equal(validateLifeDecisionQuota(500),500)
  assert.throws(()=>validateLifeDecisionQuota(501),/1～500/)
  assert.equal(DEFAULT_LIFE_PACE.dailyLimit,200,'新版自然档预设仍保持原值')
})

test('统一策略：社交注意力额度独立为 0–288，配置默认 288、Planner 回退 24',()=>{
  assert.deepEqual(SOCIAL_ATTENTION_QUOTA,{min:0,max:288,default:288,runtimeFallback:24})
  assert.equal(normalizeSocialAttentionQuota(undefined,SOCIAL_ATTENTION_QUOTA.runtimeFallback),24)
  assert.equal(normalizeSocialAttentionQuota(288),288)
  assert.equal(normalizeSocialAttentionQuota(350),288)
  assert.equal(normalizeSocialAttentionQuota(undefined,0),0,'显式配置归一化保留旧空值归零语义')
})

test('设置投影与就绪度：读取 350 不截断，并暴露管理页范围',()=>{
  const projected=projectLifeSettings({masterEnabled:true,autonomousPlannerEnabled:true,lifeAgentMode:'active',autonomousPlannerDailyLimit:350})
  assert.equal(projected.budget.decisionsPerDay,350)
  assert.equal(projected.budget.decisionQuotaMin,0)
  assert.equal(projected.budget.decisionQuotaMax,500)
  const ready=lifeExperienceReadiness({config:{masterEnabled:true,autonomousPlannerEnabled:true,lifeAgentMode:'active',autonomousPlannerDailyLimit:350},planner:{lifeRuns:0,socialDailyLimit:24},events:{ok:true},capabilities:['bilibili.video-explore']})
  assert.equal(ready.dailyDecisionLimit,350)
  assert.equal(ready.remainingDecisions,350)
})

test('入口与管理页使用统一额度来源；预设与个人配置不被写死',()=>{
  const index=read('index.js'),planner=read('lib/autonomous-planner.mjs')
  const control=read('lib/life-settings-control.mjs'),projection=read('lib/life-settings-projection.mjs')
  const readiness=read('lib/life-experience-readiness.mjs'),ui=read('lib/management-console.js')
  assert.match(index,/LIFE_DECISION_QUOTA\.max/)
  assert.match(index,/SOCIAL_ATTENTION_QUOTA\.default/)
  assert.match(planner,/normalizeLifeDecisionQuota/)
  assert.match(planner,/normalizeSocialAttentionQuota/)
  assert.match(control,/validateLifeDecisionQuota/)
  assert.match(projection,/decisionQuotaMax:LIFE_DECISION_QUOTA\.max/)
  assert.match(readiness,/normalizeLifeDecisionQuota/)
  assert.match(ui,/decisionQuotaMax/)
  assert.match(ui,/Number\(\$\('life-v2-limit'\)\.max\|\|500\)/)
  assert.match(read('lib/management-console.html'),/life-v2-limit[^>]*max="500"/)
})

test('本机实例配置（350）不进入仓库示例',()=>{
  const example=fs.readFileSync(path.join(repoRoot,'examples','config','life.qq-share.example.json'),'utf8')
  assert.equal(example.includes('"autonomousPlannerDailyLimit": 350'),false)
})
