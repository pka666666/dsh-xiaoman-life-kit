// 接线静态断言：两个 overlay 入口确实接上了新模块，且不再使用可枚举字符串全局桥。
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const read = rel => fs.readFileSync(path.join(repoRoot, rel), 'utf8')

test('life 主入口：导入并安装 Symbol 通道，不再挂 globalThis.__xiaomanLifeQQBridge', () => {
  const src = read('overlay/dsh-dafeiyu-life/index.js')
  // 0.3.0：通道唯一实现在 <DSH_HOME>/shared/qq-bridge-channel.mjs，插件旧路径只留 re-export 垫片。
  assert.match(src, /import \{ createQQChannel, installQQChannel, readQQChannel \} from '\.\.\/\.\.\/\.\.\/\.\.\/shared\/qq-bridge-channel\.mjs'/)
  assert.match(src, /createQQChannel\(\)/)
  assert.match(src, /installQQChannel\(qqChannel\)/)
  assert.match(src, /getTransport:\(\)=>qqChannel,getOwnerId:\(\)=>qqChannel\.getOwnerId\(\)/)
  assert.equal(src.includes('__xiaomanLifeQQBridge'), false)
  const owner = read('overlay/dsh-dafeiyu-life/lib/qq-owner-bridge.mjs')
  assert.match(owner, /import \{ readQQChannel \} from '\.\.\/\.\.\/\.\.\/\.\.\/\.\.\/shared\/qq-bridge-channel\.mjs'/)
  assert.match(owner, /describeQqImage: describeQqImageImpl/)
})

test('onebot 入口与 bridge：走 Symbol 通道 + 本地纠正取消，不写字符串全局', () => {
  const index = read('overlay/dsh-onebot-qq/lib/index.js')
  assert.match(index, /import \{ subscribeOwnerTransport \} from '\.\.\/\.\.\/\.\.\/\.\.\/\.\.\/shared\/qq-bridge-channel\.mjs'/)
  assert.match(index, /bindOwnerTransport\(\{ ownerId: lifeOwnerQQ, sendOwnerPrivate: qqSendOwnerPrivate \}\)/)
  assert.match(index, /releaseLifeChannel\?\.\(\)/)
  assert.equal(index.includes('__xiaomanQQTransport'), false)
  const bridge = read('overlay/dsh-onebot-qq/lib/bridge.js')
  assert.match(bridge, /import \{ readQQChannel \} from '\.\.\/\.\.\/\.\.\/\.\.\/\.\.\/shared\/qq-bridge-channel\.mjs'/)
  assert.match(bridge, /import \{ applyExplicitCorrectionCancel \} from '\.\/correction-cancel\.js'/)
  assert.match(bridge, /_maybeCancelByCorrection\(event\)/)
  assert.match(bridge, /this\._maybeCancelByCorrection\(event\)/)
  assert.equal(bridge.includes('__xiaomanLifeQQBridge'), false)
  const vision = read('overlay/dsh-onebot-qq/lib/group-vision.js')
  assert.match(vision, /import \{ readQQChannel \} from '\.\.\/\.\.\/\.\.\/\.\.\/\.\.\/shared\/qq-bridge-channel\.mjs'/)
})

test('备份校验白名单：沿用 2.8.7 的 main-session 修复，并放行自定义 qq-owner 情绪来源', () => {
  const backup = read('overlay/dsh-dafeiyu-life/lib/data-backup.mjs')
  const m = backup.match(/sources=\[([^\]]+)\]/)
  assert.ok(m, '找不到情绪来源白名单')
  for (const source of ['main-session', 'qq-owner', 'dm', 'comment', 'life-reflection', 'social-reflection', 'owner-reset']) {
    assert.ok(m[1].includes("'" + source + "'"), '缺少来源: ' + source)
  }
  assert.equal(backup.includes('情绪状态备份无效'), true)
  const emo = read('overlay/dsh-dafeiyu-life/lib/emotional-state.mjs')
  assert.match(emo, /'qq-owner'/)
})

test('共享通道单一真源：两份包内只留字节一致的 re-export 垫片，唯一实现在 shared/', () => {
  const a = fs.readFileSync(path.join(repoRoot, 'overlay/dsh-dafeiyu-life/lib/qq-bridge-channel.mjs'))
  const b = fs.readFileSync(path.join(repoRoot, 'overlay/dsh-onebot-qq/lib/qq-bridge-channel.mjs'))
  assert.equal(Buffer.compare(a, b), 0)
  const shim = a.toString('utf8')
  assert.match(shim, /export \* from '\.\.\/\.\.\/\.\.\/\.\.\/\.\.\/shared\/qq-bridge-channel\.mjs'/)
  assert.equal(shim.includes('function createQQChannel'), false, '包内垫片不再保存实现副本')
  const shared = read('shared/qq-bridge-channel.mjs')
  for (const fn of ['export function createQQChannel', 'export function installQQChannel', 'export function readQQChannel', 'getGroupInterestProfile()', 'describeQqImage(args)']) {
    assert.ok(shared.includes(fn), '共享实现缺少: ' + fn)
  }
})

test('T06 task follow-up uses admin turn trust independently of Life owner-channel binding', () => {
  const bridge = read('overlay/dsh-onebot-qq/lib/bridge.js')
  const tools = read('overlay/dsh-onebot-qq/lib/tools.js')
  assert.match(tools, /bridge\.captureTrustedAdminTurn\(exec\?\.agent\)/)
  assert.match(bridge, /captureTrustedAdminTurn\(agent\)/)
  const dispatch = bridge.slice(bridge.indexOf('if (source && tracker) {'), bridge.indexOf('tracker.prepare(source, hostMessage, current);'))
  assert.ok(dispatch.includes('adminUsers'), 'generic proof must recheck current admin membership')
  assert.ok(dispatch.includes('accountGeneration'), 'generic proof must recheck transport generation')
  assert.equal(dispatch.includes('readQQChannel'), false, 'generic task proof must not depend on Life channel')
  assert.equal(dispatch.includes('_isOwnerLifePrivateChat'), false, 'generic task proof must not require Life owner')
  assert.ok(bridge.includes('const configuredOwner = String(this.deps.policy?.lifeOwnerQQ ?? \'\').trim()'))
  assert.ok(bridge.includes('channel.getOwnerId() !== configuredOwner'), 'Life agreement retains its separate owner binding')
})


test('QQ settings panel accepts host primitives only as a complete compatible surface', () => {
  const client = read('overlay/dsh-onebot-qq/lib/client.js')
  const required = ['Switch', 'Checkbox', 'Tag', 'Button', 'SegmentedControl', 'SegmentedTabs', 'Input']
  assert.match(client, /requiredPrimitiveNames\.every\(function \(name\)/)
  assert.match(client, /hasCompletePrimitiveSurface\(primitiveModule\) \? primitiveModule/)
  assert.match(client, /hasCompletePrimitiveSurface\(primitiveModule != null \? primitiveModule\.default : null\)/)
  for (const name of required) {
    assert.ok(client.includes('"'+name+'"'), 'host primitive contract missing: '+name)
    assert.ok(client.includes(name+': hostPrimitives.'+name), 'host UI mapping missing: '+name)
  }
  assert.match(client, /: fallbackUi\(React\)/, 'partial or absent host seed must use the complete local fallback')
})

test('T04 owner agreement AbortSignal reaches the Life gate without being dropped',()=>{
  const tool=read('overlay/dsh-onebot-qq/lib/qq-owner-agreement-tool.js')
  const tools=read('overlay/dsh-onebot-qq/lib/tools.js')
  const bridge=read('overlay/dsh-onebot-qq/lib/bridge.js')
  const channel=read('shared/qq-bridge-channel.mjs')
  const owner=read('overlay/dsh-dafeiyu-life/lib/qq-owner-bridge.mjs')
  const gate=read('overlay/dsh-dafeiyu-life/lib/qq-owner-agreement-gate.mjs')
  assert.match(tool,/invoke\(args, exec\?\.agent, \{ signal: exec\?\.signal \}\)/)
  assert.match(tools,/invoke: \(args, agent, options\) => bridge\.invokeOwnerAgreement\(args, agent, channel, options\)/)
  assert.match(bridge,/channel\.applyOwnerAgreement\(args, ownerTurn, \{ signal \}\)/)
  assert.match(channel,/bridge\.applyOwnerAgreement\(args, ownerTurn, options\)/)
  assert.match(owner,/apply: \(args, ownerTurn, options\) => ownerAgreement\(args, ownerTurn, options\)/)
  assert.match(gate,/apply\(args, ownerTurn, \{signal\}\)/)
})

test('T06 busy-turn task proof is minted before routing and survives queue/steer turn boundaries',()=>{
  const inbound=read('overlay/dsh-onebot-qq/lib/inbound.js')
  const bridge=read('overlay/dsh-onebot-qq/lib/bridge.js')
  const tracker=read('overlay/dsh-onebot-qq/lib/qq-agreement-owner-turn.js')
  const mark=inbound.indexOf('markDirectOwnerDispatch(inbound, message, final)')
  const busy=inbound.indexOf('interceptBusyTurn({')
  assert.ok(mark>=0 && busy>mark)
  assert.match(inbound,/plain: inbound\.media\.length === 0/)
  assert.match(bridge,/takeDirectAdminDispatch\(options\.message, text/)
  assert.match(bridge,/tracker\.prepareSteer\(source, hostMessage, current, chat\.turnSequence\)/)
  assert.match(bridge,/\.endTurn\(\)/)
  assert.match(tracker,/taskDispatched/)
  assert.match(tracker,/export function takeDirectAdminDispatch/)
  assert.match(tracker,/function prepareSteer/)
  assert.match(tracker,/function endTurn/)
})

test('T06 follow-up tool uses the exact trusted source message and no model-authored instruction field',()=>{
  const tools=read('overlay/dsh-onebot-qq/lib/tools.js')
  assert.match(tools,/当前经过验证的 QQ 私聊原文/)
  assert.doesNotMatch(tools,/instruction: \{ type: 'string', required: true/)
  assert.match(tools,/instruction: request/)
  assert.match(tools,/把\|将\|对\|给\|任务/)
})
