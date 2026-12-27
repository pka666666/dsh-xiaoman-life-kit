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
  assert.match(src, /import \{ createQQChannel, installQQChannel \} from '\.\/lib\/qq-bridge-channel\.mjs'/)
  assert.match(src, /createQQChannel\(\)/)
  assert.match(src, /installQQChannel\(qqChannel\)/)
  assert.match(src, /getTransport:\(\)=>qqChannel,getOwnerId:\(\)=>qqChannel\.getOwnerId\(\)/)
  assert.equal(src.includes('__xiaomanLifeQQBridge'), false)
})

test('onebot 入口与 bridge：走 Symbol 通道 + 本地纠正取消，不写字符串全局', () => {
  const index = read('overlay/dsh-onebot-qq/lib/index.js')
  assert.match(index, /import \{ readQQChannel \} from '\.\/qq-bridge-channel\.mjs'/)
  assert.match(index, /bindOwnerTransport\(\{ ownerId: lifeOwnerQQ, sendOwnerPrivate: qqSendOwnerPrivate \}\)/)
  assert.match(index, /releaseLifeChannel\?\.\(\)/)
  assert.equal(index.includes('__xiaomanQQTransport'), false)
  const bridge = read('overlay/dsh-onebot-qq/lib/bridge.js')
  assert.match(bridge, /import \{ readQQChannel \} from '\.\/qq-bridge-channel\.mjs'/)
  assert.match(bridge, /import \{ applyExplicitCorrectionCancel \} from '\.\/correction-cancel\.js'/)
  assert.match(bridge, /_maybeCancelByCorrection\(event\)/)
  assert.match(bridge, /this\._maybeCancelByCorrection\(event\)/)
  assert.equal(bridge.includes('__xiaomanLifeQQBridge'), false)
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

test('两份 qq-bridge-channel.mjs 字节一致（跨包 Symbol 约定同源）', () => {
  const a = fs.readFileSync(path.join(repoRoot, 'overlay/dsh-dafeiyu-life/lib/qq-bridge-channel.mjs'))
  const b = fs.readFileSync(path.join(repoRoot, 'overlay/dsh-onebot-qq/lib/qq-bridge-channel.mjs'))
  assert.equal(Buffer.compare(a, b), 0)
})
