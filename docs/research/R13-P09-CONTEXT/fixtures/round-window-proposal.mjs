// R13-P09-CONTEXT 参考适配提案（仅供隔离夹具验证，不是产品代码、未接入 overlay）。
// 目的：在现有 GroupTopicBuffer / formatTopicBlock / Life groupContext 之上，
//       1) 用「轮」而不是「消息条数」限制本群最近 20 轮；
//       2) 去掉 Life 群上下文与 QQ 话题回溯块中重复的同一轮内容。
// 约束：纯本地确定性计算；零模型调用、零网络；不改存储结构、不改人格与权限。

/** 把一条群消息归入某一「轮」的候选口径（待主控裁定）：
 *  - 同一发言人的连续消息簇（连发）算同一轮；
 *  - 换发言人 / 超过 gapMinutes 空档 / 小满回复之后的下一条群友消息 → 新的一轮；
 *  - 小满的多条回复气泡归入它所回应的那一轮，不单独起轮。
 * 返回新数组，不修改入参。
 */
export function assignRounds(entries, { gapMinutes = 10 } = {}) {
  const gapMs = gapMinutes > 0 ? gapMinutes * 60_000 : Infinity
  const out = []
  let round = 0
  let last = null
  for (const entry of entries) {
    const sender = entry.isSelf === true ? '__self__' : String(entry.userId || entry.nickname || '?')
    if (last === null) {
      round = 1
    } else if (last.isSelf && entry.isSelf !== true) {
      round += 1
    } else if (last.isSelf !== true && entry.isSelf !== true) {
      const gapCrossed = Number.isFinite(gapMs) && entry.atMs - last.atMs > gapMs
      if (sender !== last.sender || gapCrossed) round += 1
    }
    // last 非自身 + entry 自身（小满回复）→ 归入当前轮；last 自身 + entry 自身（多气泡）→ 同一轮。
    out.push({ ...entry, round })
    last = { atMs: entry.atMs, isSelf: entry.isSelf === true, sender }
  }
  return out
}

/** 与真实 GroupTopicBuffer.build 相同的边界顺序，但主限制为最近 maxRounds 轮；
 *  maxChars / maxAgeMinutes / gapMinutes 仍作为字数和安全边界保留，且至少保留 1 条。
 *  旧 maxMessages 不再作为主限制（否则 20 轮连发会被 40 条切断）。
 *  返回结构与 GroupTopicBuffer.build 兼容，可直接传给 formatTopicBlock。 */
export function buildRoundWindow(entries, {
  maxRounds = 20,
  maxChars = 3000,
  gapMinutes = 10,
  maxAgeMinutes = 180,
  excludeMessageId = '',
  nowMs = Date.now(),
} = {}) {
  const assigned = assignRounds(entries, { gapMinutes })
  const latestRound = (() => {
    for (let i = assigned.length - 1; i >= 0; i--) {
      if (excludeMessageId !== '' && assigned[i].messageId === excludeMessageId) continue
      return assigned[i].round
    }
    return 0
  })()
  if (latestRound === 0) return null
  const roundFloor = latestRound - Math.max(1, Math.floor(maxRounds)) + 1
  const gapMs = gapMinutes > 0 ? gapMinutes * 60_000 : 0
  const cutoff = maxAgeMinutes > 0 ? nowMs - maxAgeMinutes * 60_000 : -Infinity
  const picked = []
  let chars = 0
  let boundary = null
  let youngerAt = nowMs
  for (let i = assigned.length - 1; i >= 0; i--) {
    const entry = assigned[i]
    if (excludeMessageId !== '' && entry.messageId === excludeMessageId) continue
    if (entry.round < roundFloor) { boundary = 'max-rounds'; break }
    if (entry.atMs < cutoff) { boundary = 'max-age'; break }
    if (gapMs > 0 && youngerAt - entry.atMs > gapMs) { boundary = 'gap'; break }
    const lineLen = entry.text.length + entry.nickname.length + 12
    if (picked.length > 0 && chars + lineLen > maxChars) { boundary = 'max-chars'; break }
    picked.push(entry)
    chars += lineLen
    youngerAt = entry.atMs
  }
  if (picked.length === 0) return null
  picked.reverse()
  const rounds = new Set(picked.map(entry => entry.round)).size
  return {
    entries: picked.map(entry => ({ ...entry, atSec: Math.floor(entry.atMs / 1000) })),
    count: picked.length,
    roundCount: rounds,
    roundFloor,
    latestRound,
    chars,
    boundary,
    truncated: boundary !== null,
  }
}

/** 从 Life groupContext 行里拆出 群友 文本与 我 文本，按 QQ 话题回溯块是否已包含来去重。
 *  topicBlock 为空（例如重启后内存回溯缓冲为空）时原样返回 Life 文本，保留其兜底语义。 */
export function dedupeGroupContextBlock(topicBlock, lifeBlock) {
  const before = String(lifeBlock ?? '')
  if (!before || !topicBlock) return { text: before, droppedLines: 0, keptLines: 0, beforeChars: before.length, afterChars: before.length, reasons: [] }
  const lines = before.split('\n')
  const header = lines.shift() ?? ''
  const kept = []
  const reasons = []
  let droppedLines = 0
  for (const line of lines) {
    const start = line.indexOf('群友：')
    if (start < 0) { kept.push(line); reasons.push({ action: 'keep', reason: 'unparsed' }); continue }
    const rest = line.slice(start + 3)
    const sep = rest.indexOf('；我：')
    const userPart = (sep >= 0 ? rest.slice(0, sep) : rest).trim()
    const assistantPart = sep >= 0 ? rest.slice(sep + 3).trim() : ''
    const corePart = userPart.replace(/^\[引用[^\]]*\]\s*/i, '').trim()
    const duplicated = (userPart !== '' && topicBlock.includes(userPart))
      || (corePart !== '' && corePart !== userPart && topicBlock.includes(corePart))
      || (userPart === '' && assistantPart !== '' && topicBlock.includes(assistantPart))
    if (duplicated) { droppedLines++; reasons.push({ action: 'drop', reason: 'already-in-topic', preview: userPart.slice(0, 36) }) }
    else { kept.push(line); reasons.push({ action: 'keep', reason: 'unique', preview: userPart.slice(0, 36) }) }
  }
  const text = kept.length ? header + '\n' + kept.join('\n') : ''
  return { text, droppedLines, keptLines: kept.length, beforeChars: before.length, afterChars: text.length, reasons }
}
