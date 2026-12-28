// 离线测试：Symbol 跨插件通道（life ↔ dsh-onebot-qq）——非枚举、主人 QQ 绑定、传输释放、与旧 global 字符串解耦。
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { pathToFileURL, fileURLToPath } from 'node:url'
import { mirrorOverlay } from './helpers/overlay-mirror.mjs'
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const mirror = mirrorOverlay('xiaoman-qq-channel-mirror-')
const lifeLib = mirror.lifeLib
const onebotLib = mirror.onebotLib
const lifeCh = await import(pathToFileURL(path.join(lifeLib, 'qq-bridge-channel.mjs')).href)
const obCh = await import(pathToFileURL(path.join(onebotLib, 'qq-bridge-channel.mjs')).href)
const sharedCh = await import(pathToFileURL(mirror.sharedFile).href)
const { createQQOwnerBridge } = await import(pathToFileURL(path.join(lifeLib, 'qq-owner-bridge.mjs')).href)
const dir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'xiaoman-qq-channel-'))
const cleanup = d => { try { fs.rmSync(d, { recursive: true, force: true }) } catch { /* ignore */ } }

test('两份包里的通道用同一个 Symbol.for 键，且不产生任何可枚举字符串属性', () => {
  assert.strictEqual(lifeCh.createQQChannel, sharedCh.createQQChannel)
  assert.strictEqual(obCh.createQQChannel, sharedCh.createQQChannel)
  assert.equal(lifeCh.qqChannelSymbol, obCh.qqChannelSymbol)
  assert.equal(lifeCh.QQ_CHANNEL_SYMBOL_KEY, obCh.QQ_CHANNEL_SYMBOL_KEY)
  const host = {}
  const channel = lifeCh.createQQChannel()
  const uninstall = lifeCh.installQQChannel(channel, host)
  assert.equal(Object.keys(host).length, 0)
  assert.equal(JSON.stringify(host), '{}')
  assert.equal(Object.getOwnPropertySymbols(host).length, 1)
  assert.equal(obCh.readQQChannel(host), channel) // 另一个包按同一 symbol 能读
  assert.equal(host.__xiaomanLifeQQBridge, undefined)
  uninstall()
  assert.equal(obCh.readQQChannel(host), null)
})

test('传输绑定：只认合法主人 QQ；重绑后旧 release 不会误删新传输', async () => {
  const channel = lifeCh.createQQChannel()
  assert.throws(() => channel.bindOwnerTransport({ ownerId: 'abc', sendOwnerPrivate: async () => ({ ok: true }) }), TypeError)
  assert.throws(() => channel.bindOwnerTransport({ ownerId: '100010001', sendOwnerPrivate: 'nope' }), TypeError)
  const sent = []
  const rel1 = channel.bindOwnerTransport({ ownerId: '100010001', sendOwnerPrivate: async input => { sent.push(['one', input]); return { ok: true } } })
  assert.equal(channel.getOwnerId(), '100010001')
  assert.deepEqual(await channel.sendOwnerPrivate({ text: 'hi' }), { ok: true })
  const rel2 = channel.bindOwnerTransport({ ownerId: '100010002', sendOwnerPrivate: async input => { sent.push(['two', input]); return { ok: true } } })
  rel1() // 旧实例卸载：不得清掉新绑定
  assert.equal(channel.getOwnerId(), '100010002')
  await channel.sendOwnerPrivate({ text: 'hello' })
  assert.deepEqual(sent, [['one', { text: 'hi' }], ['two', { text: 'hello' }]])
  rel2()
  assert.equal(channel.getOwnerId(), '')
  assert.equal((await channel.sendOwnerPrivate({ text: 'x' })).error, 'transport-unavailable')
})

test('绑定主人 QQ 后：非主人私聊被拒，主人 private:<qq> 可读写，主动分享只走已绑定传输', async () => {
  const d = dir()
  const channel = lifeCh.createQQChannel()
  const uninstall = lifeCh.installQQChannel(channel)
  const sent = []
  let releaseTransport = null
  let bridge = null
  try {
    releaseTransport = channel.bindOwnerTransport({ ownerId: '100010001', sendOwnerPrivate: async input => { sent.push(input); return { ok: true } } })
    let t = 1798347000000
    const f = {
      getConfig: () => ({ masterEnabled: true, qqOwnerProactiveEnabled: true, qqOwnerProactiveCooldownMinutes: 5, qqOwnerProactiveDailyLimit: 2 }),
      getMemoryGuard: () => ({ classify: () => ({ sensitivity: 'normal', categories: [] }) }),
      getVoice: () => 'voice', logger: { warn() {} }, now: () => t,
    }
    bridge = createQQOwnerBridge({ dataDir: d, ...f })
    channel.attachBridge(bridge)
    // onebot 侧传的 chatId 是 private:<qq>；非主人私聊不读不写
    assert.equal((await bridge.prepareOwnerTurn({ chatId: 'private:100010002', text: '在吗' })).reason, 'not-owner-qq-dm')
    assert.equal((await bridge.recordOwnerTurn({ chatId: 'private:100010002', userText: '你好', assistantText: '嗯' })).ok, false)
    const owner = await bridge.recordOwnerTurn({ chatId: 'private:100010001', messageId: 'o1', userText: '今天天气不错', assistantText: '是呀' })
    assert.equal(owner.ok, true); assert.equal(owner.journaled, true)
    assert.match(channel.getPromptContext({ chatId: 'private:100010001' }), /life 共享角色与生活状态/)
    assert.equal(channel.getPromptContext({ chatId: 'private:100010002' }), '')
    assert.match(bridge.lifeContext(), /今天天气不错/)
    assert.match(channel.getPromptContext({ chatId: 'dm:100010001' }), /life 共享角色与生活状态/)
    // 群聊仍按群号隔离
    const g = await bridge.recordTurn({ chatId: 'group:123456789', userText: '群里说话', assistantText: '嗯' })
    assert.equal(g.group, true)
    assert.equal(channel.getPromptContext({ chatId: 'dm:100010002' }), '')
    // 主动分享：qq-owner-bridge 默认从 Symbol 通道解析传输
    const q = bridge.queueProactive('主人，小满今天在 life 里看到一件开心的小事。', { reason: 'life-share' })
    assert.equal(q.queued, true)
    const fl = await bridge.flushProactive()
    assert.equal(fl.sent, 1); assert.equal(sent.length, 1); assert.match(sent[0].text, /^主人，小满/)
    assert.equal(sent[0].reason, 'life-share')
  } finally {
    try { channel.attachBridge(null) } catch { /* ignore */ }
    try { bridge?.close() } catch { /* ignore */ }
    try { releaseTransport?.() } catch { /* ignore */ }
    uninstall()
    cleanup(d)
  }
})
