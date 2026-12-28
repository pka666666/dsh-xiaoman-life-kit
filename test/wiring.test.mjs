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
  assert.match(src, /import \{ createQQChannel, installQQChannel \} from '\.\.\/\.\.\/\.\.\/\.\.\/shared\/qq-bridge-channel\.mjs'/)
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
  assert.match(index, /import \{ readQQChannel \} from '\.\.\/\.\.\/\.\.\/\.\.\/\.\.\/shared\/qq-bridge-channel\.mjs'/)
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


test('总开关启用必须在本地持久化验证后解除外部门禁，关闭则先暂停', () => {
  const src = read('overlay/dsh-dafeiyu-life/index.js')
  const start = src.indexOf('const hasMasterChange=Object.hasOwn(clean,\'masterEnabled\')')
  const end = src.indexOf('if(onlineRestoreFiles===null)', start)
  assert.ok(start >= 0 && end > start, '找不到 persistCfg 总开关门禁编排')
  const gate = src.slice(start, end)
  assert.match(gate, /clean\.masterEnabled===false[\s\S]*?cfg\.masterEnabled=false[\s\S]*?syncPauseState\(true\)[\s\S]*?cancelActiveDuty\(\)/)
  assert.match(gate, /const persistWithMasterGate=async persist=>[\s\S]*?const result=await persist\(\)[\s\S]*?syncPauseState\(true\)/)
  assert.match(gate, /Opening is the opposite ordering/)
  assert.doesNotMatch(gate, /cfg\.masterEnabled=clean\.masterEnabled/)
  const restore = src.slice(src.indexOf('let saved=null', end), src.indexOf('catch(error){', src.indexOf('let saved=null', end)))
  assert.ok(restore.indexOf('saved.transaction.finalize()') < restore.indexOf('restoreFinalized=true'))
})
