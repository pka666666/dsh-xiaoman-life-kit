// 小满 · 同进程跨插件通道（life ↔ dsh-onebot-qq）。
//
// 取代可枚举、可被任意字符串访问的 globalThis.__xiaomanLifeQQBridge / __xiaomanQQTransport：
// - 通道只挂在 Symbol.for(...) 键上，不出现在 Object.keys / JSON / for...in 里，字符串属性名读不到；
// - 通道对象冻结，只暴露白名单方法；
// - 出口（sendOwnerPrivate）必须由 onebot 侧用主人 QQ 号显式绑定，life 只认这一条绑定的传输；
// - 绑定函数返回 release，插件卸载时只释放自己那一份，不误删新实例。
//
// 说明：同一进程内的任意 JS 代码仍可用 Symbol.for 拿到通道，这是防误用/防枚举的工程隔离，
// 不是对抗恶意进程内代码的安全沙箱；真正的权限边界仍由 DSH preset / 工具注册与入站白名单负责。
export const QQ_CHANNEL_SYMBOL_KEY = 'dsh.xiaoman.qqBridge.channel.v2'
export const qqChannelSymbol = Symbol.for(QQ_CHANNEL_SYMBOL_KEY)
const QQ_RE = /^[1-9]\d{5,15}$/

export function createQQChannel() {
  let ownerId = ''
  let transport = null
  let ownerTransportGeneration = 0
  let bridge = null

  function attachBridge(next) {
    bridge = next && typeof next === 'object' ? next : null
    return () => { if (bridge === next) bridge = null }
  }
  function bindOwnerTransport({ ownerId: id, sendOwnerPrivate } = {}) {
    const sid = String(id ?? '').trim()
    if (!QQ_RE.test(sid)) throw new TypeError('ownerId 不是合法 QQ 号')
    if (typeof sendOwnerPrivate !== 'function') throw new TypeError('sendOwnerPrivate 必须是函数')
    const record = { ownerId: sid, send: sendOwnerPrivate }
    ownerId = sid
    transport = record
    ownerTransportGeneration++
    return () => {
      if (transport === record) { transport = null; ownerId = ''; ownerTransportGeneration++ }
    }
  }
  function getOwnerId() { return ownerId }
  async function sendOwnerPrivate(input = {}) {
    if (!transport) return { ok: false, error: 'transport-unavailable' }
    return transport.send(input)
  }

  return Object.freeze({
    version: 2,
    attachBridge,
    bindOwnerTransport,
    getOwnerId,
    getOwnerTransportGeneration: () => ownerTransportGeneration,
    sendOwnerPrivate,
    getPromptContext(args) {
      try { return bridge && typeof bridge.getPromptContext === 'function' ? String(bridge.getPromptContext(args) || '') : '' }
      catch { return '' }
    },
    prepareTurn(args) {
      return bridge && typeof bridge.prepareTurn === 'function' ? bridge.prepareTurn(args) : Promise.resolve({ ok: false, reason: 'bridge-unavailable' })
    },
    recordTurn(args) {
      return bridge && typeof bridge.recordTurn === 'function' ? bridge.recordTurn(args) : Promise.resolve({ ok: false, reason: 'bridge-unavailable' })
    },
    getGroupInterestProfile() {
      try { return bridge && typeof bridge.getGroupInterestProfile === 'function' ? bridge.getGroupInterestProfile() : { source: 'life', high: [], normal: [] } }
      catch { return { source: 'life', high: [], normal: [] } }
    },
    // T04: narrow, current-turn-only owner agreement capability. The channel
    // exposes the Life-owned schema and delegates execution without accepting
    // identity fields from model arguments.
    getOwnerAgreementTool() {
      try { return bridge && typeof bridge.getOwnerAgreementTool === 'function' ? bridge.getOwnerAgreementTool() : null }
      catch { return null }
    },
    applyOwnerAgreement(args, ownerTurn) {
      try { return bridge && typeof bridge.applyOwnerAgreement === 'function'
        ? bridge.applyOwnerAgreement(args, ownerTurn) : { ok: false, reason: 'bridge-unavailable' } }
      catch { return { ok: false, reason: 'bridge-unavailable' } }
    },
    // 本机补丁 2026-12-28：QQ 群聊图片/表情包识别 → 调 Life 的视觉能力（宿主视觉模型）。
    describeQqImage(args) {
      return bridge && typeof bridge.describeQqImage === 'function' ? bridge.describeQqImage(args) : Promise.resolve({ ok: false, reason: 'bridge-unavailable' })
    },
  })
}

// Plugins can start in either order. Keep only the latest OneBot subscription
// per host. Separate ESM instances (hot reload) share the same host slot.
const ownerTransportKey = Symbol.for('dsh.xiaoman.qqBridge.ownerTransport.v2')
export function subscribeOwnerTransport(bind, host = globalThis) {
  if (typeof bind !== 'function') throw new TypeError('owner transport binder required')
  const previous = host[ownerTransportKey]
  let detach
  const refresh = channel => {
    const old = detach
    detach = undefined
    old?.()
    if (channel) detach = bind(channel)
  }
  Object.defineProperty(host, ownerTransportKey, {value:refresh, configurable:true})
  const dispose = () => {
    if (host[ownerTransportKey] !== refresh) return
    delete host[ownerTransportKey]
    refresh(null)
  }
  try {
    previous?.(null)
    refresh(readQQChannel(host))
  } catch (error) { dispose(); throw error }
  return dispose
}

export function installQQChannel(channel, host = globalThis) {
  if (!channel || channel.version !== 2) throw new TypeError('installQQChannel 需要 v2 通道')
  Object.defineProperty(host, qqChannelSymbol, { value: channel, configurable: true, enumerable: false, writable: false })
  try { host[ownerTransportKey]?.(channel) }
  catch (error) { delete host[qqChannelSymbol]; throw error }
  return () => {
    if (host[qqChannelSymbol] !== channel) return
    delete host[qqChannelSymbol]
    host[ownerTransportKey]?.(null)
  }
}

export function readQQChannel(host = globalThis) {
  try { const c = host?.[qqChannelSymbol]; return c && c.version === 2 ? c : null } catch { return null }
}
