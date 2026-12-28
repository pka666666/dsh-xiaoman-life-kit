// 0.3.0 群会话陈旧写句柄自愈（reload-doctor）离线回归：只清同名旧 fiber 与 onebot-* 孤儿 Agent，
// 走宿主自己的 effect disposer，不碰其它插件；日志仅元数据。真实进程内效果见 CHANGELOG 的已验证说明。
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { pathToFileURL, fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const lib = path.join(here, '..', 'overlay', 'dsh-onebot-qq', 'lib')
const { releaseStaleOnebotFibers } = await import(pathToFileURL(path.join(lib, 'reload-doctor.js')).href)
const read = rel => fs.readFileSync(path.join(lib, rel), 'utf8')

test('只 dispose 同名 dsh-onebot 的旧 fiber，不误伤伴生 OnebotSettingsRemote；只写元数据日志', async () => {
  const mediaDir = fs.mkdtempSync(path.join(os.tmpdir(), 'xiaoman-kit-reload-doctor-'))
  try {
    let currentDisposed = 0
    let staleDisposed = 0
    let settingsDisposed = 0
    const current = { uid: 10, state: 2, getEffects: () => [], dispose: async () => { currentDisposed++ } }
    const stale = { uid: 9, state: 2, getEffects: () => [], dispose: async () => { staleDisposed++ } }
    const companion = { uid: 8, state: 2, getEffects: () => [], dispose: async () => { settingsDisposed++ } }
    const ctx = {
      fiber: current,
      registry: { values: () => [
        { name: 'dsh-onebot', fibers: [stale, current] },
        { name: 'OnebotSettingsRemote', fibers: [companion] },
        { name: 'dsh-other', fibers: [{ uid: 7, dispose: async () => { settingsDisposed++ } }] },
      ] },
      agents: { list: () => [], get: () => undefined },
    }
    const logs = []
    const lines = await releaseStaleOnebotFibers(ctx, { mediaDir, log: (level, text) => logs.push({ level, text }), timeoutMs: 200 })
    assert.equal(staleDisposed, 1, '旧 dsh-onebot fiber 应被原生 dispose 一次')
    assert.equal(currentDisposed, 0, '当前 fiber 不应被自己 dispose')
    assert.equal(settingsDisposed, 0, '伴生 OnebotSettingsRemote 与其它插件绝不能被触碰')
    assert.ok(lines.some(l => l.includes('stale dsh-onebot fiber count=1')))
    assert.ok(lines.some(l => l.includes('orphan onebot agents: none')))
    assert.equal(logs.length, 1)
    const logText = fs.readFileSync(path.join(mediaDir, 'reload-doctor.log'), 'utf8')
    assert.match(logText, /hot-reload doctor begin/)
    assert.match(logText, /orphan onebot agents: none/)
  } finally {
    fs.rmSync(mediaDir, { recursive: true, force: true })
  }
})

test('孤儿 onebot-* Agent 由 agentLoop.scope(id) 原生 effect disposer 释放；只动 onebot-* 且日志无正文/密钥', async () => {
  const mediaDir = fs.mkdtempSync(path.join(os.tmpdir(), 'xiaoman-kit-reload-doctor-'))
  try {
    const EFFECT_META = Symbol.for('cordis.effect')
    const agents = new Map()
    let disposedViaHost = 0
    const loopFiber = { uid: 686, _disposables: [] }
    const wrapper = () => { disposedViaHost++; agents.delete('onebot-group-1') }
    wrapper[EFFECT_META] = { label: 'agentLoop.scope(onebot-group-1)' }
    const unrelatedWrapper = () => { throw new Error('must not dispose unrelated effect') }
    unrelatedWrapper[EFFECT_META] = { label: 'agentLoop.scope(main-gui-session)' }
    loopFiber._disposables = [wrapper, unrelatedWrapper]
    agents.set('onebot-group-1', { id: 'onebot-group-1', status: 'idle', phase: { kind: 'idle' }, loopCtx: { fiber: loopFiber }, scope: { dispose: async () => { throw new Error('fallback should not be needed') } } })
    agents.set('main-gui-session', { id: 'main-gui-session', status: 'running' })
    const current = { uid: 937, state: 2, getEffects: () => [] }
    const ctx = {
      fiber: current,
      registry: { values: () => [{ name: 'dsh-onebot', fibers: [current] }] },
      agents: { list: () => Array.from(agents.values()), get: id => agents.get(id) },
    }
    const lines = await releaseStaleOnebotFibers(ctx, { mediaDir, log: () => {}, timeoutMs: 200 })
    assert.equal(disposedViaHost, 1, '应通过宿主自己的 disposer 清理一次')
    assert.equal(agents.has('onebot-group-1'), false, '孤儿 onebot-* 已释放')
    assert.equal(agents.has('main-gui-session'), true, '主 GUI/主会话 Agent 不受影响')
    assert.ok(lines.some(l => l.includes('disposers(agentLoop.scope(onebot-group-1))=1')))
    assert.ok(lines.some(l => l.includes('wrapper invoked: settled=true stillLive=false')))
    const logText = fs.readFileSync(path.join(mediaDir, 'reload-doctor.log'), 'utf8')
    assert.ok(!/accessToken|password|PRIVATE KEY/i.test(logText))
  } finally {
    fs.rmSync(mediaDir, { recursive: true, force: true })
  }
})

test('index.js 接线：lifecycle 中 bridge.start() 之前 await releaseStaleOnebotFibers；源码只做等名匹配与原生 teardown', () => {
  const index = read('index.js')
  assert.match(index, /\{ releaseStaleOnebotFibers \} = await import\('\.\/reload-doctor\.js'\)/)
  assert.match(index, /await releaseStaleOnebotFibers\(ctx, \{ mediaDir, log \}\);/)
  const doctorAt = index.indexOf('await releaseStaleOnebotFibers(ctx')
  const startAt = index.indexOf('await bridge.start()', doctorAt)
  assert.ok(doctorAt > 0 && startAt > doctorAt, '必须先 await doctor 清理，再 bridge.start() 恢复会话映射')
  const doctor = read('reload-doctor.js')
  assert.match(doctor, /runtime\?\.name === 'dsh-onebot'/, '必须严格全名匹配，不能用 /onebot/i 误伤伴生插件')
  assert.equal(/\/onebot\/i/.test(doctor.replace(/\/\/[^\n]*/g, '')), false, '不能使用宽松 onebot 正则匹配 runtime 名')
  assert.match(doctor, /agentLoop\.scope\(/, '走宿主 agent-loop 自己的 scope effect disposer')
  assert.ok(!/delete\s+.*session|unlink|rmSync/.test(doctor), '不删除会话文件/映射')
})
