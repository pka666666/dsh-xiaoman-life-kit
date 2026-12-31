const shanghaiDay = t => new Date(t).toLocaleDateString('en-CA', { timeZone: 'Asia/Shanghai' })

// One queue per owner bridge. Store lifetime and configuration stay with the caller.
export function createProactiveOutbox({
  store, stats, isClosed, getConfig, classify, clean, digest, now, warn,
  resolveSender, captureBasis, checkBasis,
}) {
  let flushing = false

  function readPolicy() {
    try {
      const cfg = getConfig()
      if (!cfg || typeof cfg !== 'object' || Array.isArray(cfg) || typeof cfg.then === 'function') return null
      const { masterEnabled, qqOwnerProactiveEnabled, qqOwnerProactiveCooldownMinutes, qqOwnerProactiveDailyLimit } = cfg
      if ([masterEnabled, qqOwnerProactiveEnabled].some(v => v !== undefined && typeof v !== 'boolean')) return null
      return { masterEnabled, qqOwnerProactiveEnabled, qqOwnerProactiveCooldownMinutes, qqOwnerProactiveDailyLimit }
    } catch { return null }
  }

  function queueProactive(text, { reason = 'life-share', dedupeKey = '', basis = '' } = {}) {
    if (isClosed()) return { ok: false, reason: 'closed' }
    const c = readPolicy()
    if (!c) return { ok: false, reason: 'config-unavailable' }
    if (c.masterEnabled === false || c.qqOwnerProactiveEnabled === false) return { ok: false, reason: 'disabled' }
    const body = clean(text, 360)
    if (body.length < 4) return { ok: false, reason: 'empty' }
    // Classifier exceptions may contain the message. Never log or persist them.
    try {
      const { categories, sensitivity } = classify(body)
      if (!Array.isArray(categories) || !categories.every(v => typeof v === 'string' && v.trim()) ||
          ![undefined, 'normal', 'restricted'].includes(sensitivity)) {
        return { ok: false, reason: 'classification-unavailable' }
      }
      if (categories.length || sensitivity === 'restricted') return { ok: false, reason: 'sensitive', categories }
    } catch { return { ok: false, reason: 'classification-unavailable' } }
    if (reason === 'life-reflection' && !basis) return { ok: false, reason: 'basis-unbound' }
    const id = digest(reason === 'life-reflection' ? 'reflection:' + basis : (dedupeKey || '') + ':' + body, 24)
    const r = store.enqueueOutbox({ id, text: body, reason: clean(reason, 40), at: now(), basis })
    if (r.duplicate) return { ok: true, duplicate: true, pending: store.outboxPendingCount() }
    stats.proactiveQueued++
    return { ok: true, queued: true, pending: store.outboxPendingCount() }
  }
  function notifyLifeReflection(items = []) {
    if (!Array.isArray(items)) return { ok: false }
    for (const item of items.slice(0, 2)) {
      const basis = captureBasis(item)
      if (!basis) continue
      const text = clean(item?.text, 240)
      if (text.length < 8) continue
      const message = '主人，小满刚才在 life 里有了个新念头，想告诉你：' + text
      const r = queueProactive(message, { reason: 'life-reflection', basis })
      if (r.reason === 'classification-unavailable' || r.reason === 'config-unavailable') return r
      if (r?.ok && !r.duplicate) { void flushProactive(); break }
    }
    return { ok: true }
  }
  async function flushProactive() {
    if (isClosed() || flushing) return { ok: false, reason: flushing ? 'busy' : 'closed' }
    const c = readPolicy()
    if (!c) return { ok: false, reason: 'config-unavailable' }
    if (c.masterEnabled === false || c.qqOwnerProactiveEnabled === false) return { ok: false, reason: 'disabled' }
    const pendingNow = store.outboxPendingCount()
    if (!pendingNow) return { ok: true, sent: 0, pending: 0 }
    const t = now(), send = resolveSender()
    if (typeof send !== 'function') return { ok: false, reason: 'transport-unavailable', pending: pendingNow }
    const cooldown = Math.max(5, Number(c.qqOwnerProactiveCooldownMinutes) || 180) * 60000, daily = Math.max(1, Math.min(5, Number(c.qqOwnerProactiveDailyLimit) || 2))
    if (t - store.getMetaNumber('outbox.lastAttemptAt', 0) < 60000) return { ok: false, reason: 'retry-wait', pending: pendingNow }
    const today = shanghaiDay(t); let day = store.getMeta('outbox.day', ''), dayCount = store.getMetaNumber('outbox.dayCount', 0)
    if (day !== today) { day = today; dayCount = 0; store.setMeta('outbox.day', day); store.setMeta('outbox.dayCount', '0') }
    const lastSentAt = store.getMetaNumber('outbox.lastSentAt', 0)
    if (lastSentAt && t - lastSentAt < cooldown) return { ok: true, sent: 0, pending: pendingNow, skipped: 'cooldown' }
    if (dayCount >= daily) return { ok: true, sent: 0, pending: pendingNow, skipped: 'daily-limit' }
    const item = store.claimNextOutbox({ at: t })
    if (!item) return { ok: false, reason: 'retry-wait', pending: pendingNow }
    flushing = true
    try {
      const reflection = item.reason === 'life-reflection'
      const basisStatus = () => reflection ? checkBasis(item.basis) : 'valid'
      const deferOrRetire = status => {
        if (status === 'invalid' || status === 'malformed') {
          store.completeOutbox(item.id, { at: now(), outcome: status === 'malformed' ? 'basis-malformed' : 'basis-invalid' })
          return { ok: true, sent: 0, skipped: 'basis-no-longer-valid', pending: store.outboxPendingCount() }
        }
        store.failOutbox(item.id, { at: now(), error: 'basis-unavailable' })
        return { ok: false, reason: 'basis-unavailable', pending: store.outboxPendingCount() }
      }
      const before = basisStatus()
      if (before !== 'valid') return deferOrRetire(before)
      const r = await send({
        text: item.text, reason: item.reason,
        ...(reflection ? { checkBasis: basisStatus } : {}),
        // Synchronously persist the "RPC is being submitted" fact just before the
        // wire call. If this write fails the transport must not start any RPC.
        onDispatched: () => store.markOutboxDispatched(item.id, { at: now() }),
      })
      // Only the actual transport can certify that no external write was started.
      if (reflection && r?.ok === false && r.notDispatched === true && ['invalid', 'unavailable', 'malformed'].includes(r.basisStatus)) return deferOrRetire(r.basisStatus)
      if (r?.ok === true) {
        const after = basisStatus()
        const outcome = after === 'valid' ? 'sent' : (after === 'invalid' || after === 'malformed') ? 'sent-basis-invalidated' : 'sent-basis-unavailable'
        // A receipt is a delivery fact only while this attempt still owns the row.
        // If recovery/late settlement already quarantined it, never rewrite state,
        // write seen or charge quota from a stale callback.
        if (!store.completeOutbox(item.id, { at: now(), outcome })) {
          warn('主动分享已收到回执，但队列项已按其他结果结算；保留原结算，不重复计入额度')
          return { ok: false, reason: 'outcome-unknown', pending: store.outboxPendingCount() }
        }
        if (after !== 'valid') warn('Reflection basis changed or unavailable after confirmed delivery; delivery cannot be undone')
        try {
          store.setMeta('outbox.lastSentAt', String(now()))
          store.setMeta('outbox.day', day); store.setMeta('outbox.dayCount', String(dayCount + 1))
        } catch {
          // Delivery is already recorded in seen; a quota/cooldown metadata write
          // failure must not turn a confirmed delivery into "unknown" or resend it.
          warn('主动分享已确认送达，但额度/冷却记录写入失败；保持送达事实、不重发')
        }
        stats.proactiveSent++
        return { ok: true, sent: 1, pending: store.outboxPendingCount(), ...(after !== 'valid' ? { basisAfterSend: after } : {}) }
      }
      stats.errors++
      if (r?.uncertain === true || typeof r?.ok !== 'boolean') {
        store.failOutbox(item.id, { at: now(), uncertain: true })
        return { ok: false, reason: 'outcome-unknown', pending: store.outboxPendingCount() }
      }
      // notDispatched (no RPC was started) is a certain non-delivery: keep the body
      // and retry with backoff instead of quarantining it as outcome-unknown.
      store.failOutbox(item.id, { at: now(), error: r?.error || 'unknown' })
      if (r?.notDispatched === true) return { ok: false, reason: 'not-dispatched', error: clean(r?.error || 'not-dispatched', 100), pending: store.outboxPendingCount() }
      return { ok: false, reason: 'send-failed', error: clean(r?.error || 'unknown', 100), pending: store.outboxPendingCount() }
    } catch {
      stats.errors++
      store.failOutbox(item.id, { at: now(), uncertain: true })
      warn('主动分享回执未知，已停止自动重试')
      return { ok: false, reason: 'outcome-unknown', pending: store.outboxPendingCount() }
    } finally { flushing = false }
  }

  return { queueProactive, notifyLifeReflection, flushProactive }
}
