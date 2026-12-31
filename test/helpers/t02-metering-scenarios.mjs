// T02 固定对照夹具生成器（仅测试/脚本使用）。
// 所有场景均为离线受控模拟：不调用真实模型、不访问网络、不读取真实 Host 投影或真实账号。
// QQ 侧使用真实 ForegroundUsageMeter，Life 侧使用真实 createModelInvocationJournal（其 npm 专属辅助模块以桩替代，与既有测试一致）。
import { mkdtempSync, rmSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { registerHooks } from 'node:module'
import { ForegroundUsageMeter } from '../../overlay/dsh-onebot-qq/lib/foreground-usage.js'

export const QQ_ACCOUNT = 'sim-account-a'
export const LIFE_ACCOUNT_TAG = 'a'.repeat(16)
export const LIFE_FIXED_NOW = Date.UTC(2026, 11, 29, 2, 0, 0)
export const FIXTURE_NOTE = '受控离线模拟夹具：不调用模型、不发网络；不是真实 Host、真实供应商或真实账单数据。'

const projection = (uncachedInputTokens, outputTokens, cacheReadTokens, cacheWriteTokens) =>
  ({ uncachedInputTokens, outputTokens, cacheReadTokens, cacheWriteTokens })

/**
 * 固定 QQ 前台场景集。基线（baseline）与候选（candidate）使用同一脚本、同一时钟起点，
 * 仅按变体注入受控差异，用于验证对照工具能否识别覆盖/未知/失败/重试/缓存/重置/总计变化。
 * @param {'baseline'|'candidate'} variant
 */
export function buildQqForegroundFixture(variant = 'baseline') {
  if (!['baseline', 'candidate'].includes(variant)) throw Error('unknown QQ fixture variant: ' + variant)
  const candidate = variant === 'candidate'
  let clock = 1000
  const readings = new Map()
  const meter = new ForegroundUsageMeter({
    read: ({ session }) => {
      const value = readings.get(session.id)
      if (value && value.throw) throw Error('synthetic projection read failure')
      return value
    },
    now: () => clock++,
  })
  const open = name => {
    const session = { id: 'sim-session-' + name }
    const agent = { id: 'sim-agent-' + name }
    const scope = { account: QQ_ACCOUNT, generation: 1, connected: true, session, agent }
    const chat = 'private:sim-' + name
    const emit = (seq, type, turn, extra = {}, binding = scope) =>
      meter.observe(chat, binding, { seq, type, data: { turn, ...extra } })
    const set = value => readings.set(session.id, value)
    return { name, session, agent, scope, chat, emit, set }
  }

  // 01 正常回合：attempt + message + 重复同 seq 事件；投影增加四类计数（含缓存读/写）。
  {
    const c = open('01-normal')
    c.set(projection(1000, 200, 300, 50))
    c.emit(1, 'turn/start', 1)
    c.emit(2, 'assistant/attempt', 1, { usage: { inputTokens: 10, cacheReadTokens: 3 }, error: 'synthetic error text omitted' })
    c.emit(2, 'assistant/attempt', 1, { usage: { inputTokens: 10, cacheReadTokens: 3 } })
    c.emit(3, 'assistant/message', 1, { usage: { outputTokens: 5 }, message: { content: 'synthetic body omitted' } })
    c.emit(3, 'assistant/message', 1, { usage: { outputTokens: 5 }, message: { content: 'synthetic body omitted' } })
    c.set(projection(1100, 220, 330, 62))
    c.emit(4, 'turn/end', 1, { reason: { kind: 'completed' } })
    c.emit(4, 'turn/end', 1, { reason: { kind: 'completed' } })
    c.emit(1, 'turn/start', 1)
  }
  // 02 未上报 usage：基线投影增加但无回执；候选回执已上报（受控差异）。
  {
    const c = open('02-unreported')
    c.set(projection(200, 40, 10, 5))
    c.emit(1, 'turn/start', 1)
    if (candidate) c.emit(2, 'assistant/message', 1, { usage: { outputTokens: 3 } })
    c.set(projection(210, 43, 10, 5))
    c.emit(3, 'turn/end', 1, { reason: { kind: 'completed' } })
  }
  // 03 投影读取抛错：基线/候选均不可用，保持未知。
  {
    const c = open('03-read-throws')
    c.set({ throw: true })
    c.emit(1, 'turn/start', 1)
    c.emit(2, 'assistant/attempt', 1, { usage: { inputTokens: 1 } })
    c.emit(3, 'turn/end', 1, { reason: { kind: 'completed' } })
  }
  // 04 投影回退（重置）：基线计数下降保持未知；候选正常增加（受控差异）。
  {
    const c = open('04-reset')
    c.set(projection(500, 80, 60, 20))
    c.emit(1, 'turn/start', 1)
    c.emit(2, 'assistant/attempt', 1, { usage: { inputTokens: 4 } })
    c.set(candidate ? projection(560, 90, 66, 22) : projection(100, 20, 10, 5))
    c.emit(3, 'turn/end', 1, { reason: { kind: 'completed' } })
  }
  // 05 正回执但投影零增量：不完整，不估算。
  {
    const c = open('05-incomplete')
    c.set(projection(100, 10, 5, 2))
    c.emit(1, 'turn/start', 1)
    c.emit(2, 'assistant/attempt', 1, { usage: { inputTokens: 2 } })
    c.emit(3, 'turn/end', 1, { reason: { kind: 'completed' } })
  }
  // 06 turn/end 缺少 turn：时序不明。
  {
    const c = open('06-ambiguous')
    c.set(projection(10, 5, 1, 1))
    c.emit(1, 'turn/start', 1)
    c.emit(2, 'assistant/attempt', 1, { usage: { outputTokens: 1 } })
    c.set(projection(20, 9, 2, 1))
    c.emit(3, 'turn/end', undefined, { reason: { kind: 'completed' } })
  }
  // 07 连接代际改变：基线在结束时跨代际；候选同代际正常完成（受控差异）。
  {
    const c = open('07-scope')
    c.set(projection(300, 50, 20, 8))
    c.emit(1, 'turn/start', 1)
    c.emit(2, 'assistant/attempt', 1, { usage: { inputTokens: 2 } })
    c.set(projection(330, 60, 22, 9))
    if (candidate) c.emit(3, 'turn/end', 1, { reason: { kind: 'completed' } })
    else c.emit(3, 'turn/end', 1, { reason: { kind: 'cancelled' } }, { ...c.scope, generation: 2 })
  }
  // 08 会话移除（forget）中断进行中的回合。
  {
    const c = open('08-forget')
    c.set(projection(10, 2, 1, 0))
    c.emit(1, 'turn/start', 1)
    c.emit(2, 'assistant/attempt', 1, { usage: { outputTokens: 1 } })
    meter.forget(c.chat)
  }
  // 09 失败结果：基线保留已观测差值（outcome=error）；候选被新回合打断后第二轮错误且无回执（受控差异）。
  {
    const c = open('09-error-outcome')
    c.set(projection(400, 60, 20, 10))
    c.emit(1, 'turn/start', 1)
    c.emit(2, 'assistant/attempt', 1, { usage: { inputTokens: 20 } })
    if (candidate) {
      c.set(projection(420, 64, 22, 11))
      c.emit(3, 'turn/start', 2)
      c.emit(4, 'turn/end', 2, { reason: { kind: 'error' } })
    } else {
      c.set(projection(440, 66, 28, 12))
      c.emit(3, 'turn/end', 1, { reason: { kind: 'error' } })
    }
  }
  // 10 取消结果：基线保留已观测差值（outcome=cancelled）；候选中途被移除（interrupted，受控差异）。
  {
    const c = open('10-cancelled-outcome')
    c.set(projection(700, 90, 40, 15))
    c.emit(1, 'turn/start', 1)
    c.emit(2, 'assistant/attempt', 1, { usage: { cacheReadTokens: 4 } })
    c.set(projection(715, 94, 44, 16))
    if (candidate) meter.forget(c.chat)
    else c.emit(3, 'turn/end', 1, { reason: { kind: 'cancelled' } })
  }
  // 11 重置后新回合以重置后的投影重建基线，不产生负值或虚假差值。
  {
    const c = open('11-reset-rebuild')
    c.set(projection(100, 20, 10, 5))
    c.emit(1, 'turn/start', 1)
    c.emit(2, 'assistant/attempt', 1, { usage: { inputTokens: 3 } })
    c.set(projection(50, 10, 5, 2))
    c.emit(3, 'turn/end', 1, { reason: { kind: 'completed' } })
    c.emit(4, 'turn/start', 2)
    c.emit(5, 'assistant/attempt', 2, { usage: { inputTokens: 2 } })
    c.set(projection(60, 14, 8, 3))
    c.emit(6, 'turn/end', 2, { reason: { kind: 'completed' } })
  }
  // 12 重试重复事件（同 seq / 乱序重放）只产生一条记录、不重复计数。
  {
    const c = open('12-retry-duplicates')
    c.set(projection(0, 0, 0, 0))
    c.emit(1, 'turn/start', 1)
    c.emit(1, 'turn/start', 1)
    c.emit(2, 'assistant/attempt', 1, { usage: { inputTokens: 6 } })
    c.emit(2, 'assistant/attempt', 1, { usage: { inputTokens: 6 } })
    c.emit(3, 'assistant/message', 1, { usage: { outputTokens: 2 } })
    c.emit(3, 'assistant/message', 1, { usage: { outputTokens: 2 } })
    c.set(projection(12, 5, 3, 1))
    c.emit(4, 'turn/end', 1, { reason: { kind: 'completed' } })
    c.emit(4, 'turn/end', 1, { reason: { kind: 'completed' } })
    c.emit(5, 'turn/end', 1, { reason: { kind: 'completed' } })
    c.emit(1, 'turn/start', 1)
  }
  // 13 缓存计数为零：零值是合法已知值；候选缓存写增加（受控差异）。
  {
    const c = open('13-cache-zero')
    c.set(projection(40, 5, 10, 4))
    c.emit(1, 'turn/start', 1)
    c.emit(2, 'assistant/attempt', 1, { usage: { cacheReadTokens: 0, cacheWriteTokens: 0 } })
    c.set(candidate ? projection(47, 8, 10, 6) : projection(47, 8, 10, 4))
    c.emit(3, 'turn/end', 1, { reason: { kind: 'completed' } })
  }
  // 导出层为固定夹具附加模拟代际 scope（generation=1），用于测试“来源+代际范围”去重；
  // 仅测试/夹具层标注，不修改 ForegroundUsageMeter 运行时快照字段。
  return {
    kind: 'qq-foreground-usage',
    schema: 1,
    evidence: 'controlled-simulation',
    note: FIXTURE_NOTE,
    variant,
    exportScope: { source: 'qq-foreground', generation: 1 },
    rows: meter.snapshot().map(row => ({ ...row, generation: 1 })),
  }
}

const journalUrl = new URL('../../overlay/dsh-dafeiyu-life/lib/model-invocation-journal.mjs', import.meta.url)
// npm 专属辅助模块不随 overlay 分发；用最小桩替代以便离线加载真实 journal 实现。
const helperStubs = new Map([
  ['./runtime-log-retention.mjs', 'export const withRuntimeLogLock = (_dir, fn) => fn()'],
  ['./state.mjs', 'export const dayKey = date => date.toISOString().slice(0, 10)'],
  ['./model-failure-diagnostics.mjs', 'export const modelFailureEvidence = () => ({})'],
])
const journalHooks = registerHooks({
  resolve(spec, context, next) {
    if (context.parentURL !== journalUrl.href || !helperStubs.has(spec)) return next(spec, context)
    return { shortCircuit: true, url: 'data:text/javascript,' + encodeURIComponent(helperStubs.get(spec)) }
  },
})
const { createModelInvocationJournal } = await import(journalUrl.href).finally(() => journalHooks.deregister())

const INVOCATION_IDS = Object.freeze(Array.from({ length: 10 }, (_, index) => '00000000-0000-4000-8000-' + String(index + 1).padStart(12, '0')))
const FULL = Object.freeze({ inputTokens: 100, cacheReadTokens: 30, cacheWriteTokens: 12, outputTokens: 20, totalTokens: 162 })

/**
 * 固定 Life 调用日志场景集（JSONL）。基线 vs 候选的受控差异：
 *  - 候选重复投递一条相同 invocationId 的记录（重试重复，应去重不计数）
 *  - 候选 L2 由未上报变为已上报（覆盖 +1）
 *  - 候选 L5 补齐 cacheReadTokens（缓存读由“不完整未知”变为已知合计）
 *  - 候选 L8 缺少 cacheWriteTokens（缓存写合计应保持未知）
 *  - 候选追加一条失败且无 usage 的记录（失败 +1、结束前不可用 +1）
 * @param {'baseline'|'candidate'} variant
 */
export function buildLifeJournalFixture(variant = 'baseline') {
  if (!['baseline', 'candidate'].includes(variant)) throw Error('unknown Life fixture variant: ' + variant)
  const candidate = variant === 'candidate'
  const dataDir = mkdtempSync(join(tmpdir(), 't02-life-fixture-'))
  try {
    const journal = createModelInvocationJournal({ dataDir, getAccountTag: () => LIFE_ACCOUNT_TAG, now: () => LIFE_FIXED_NOW })
    const at = LIFE_FIXED_NOW
    const base = { at, durationMs: 800 }
    // L1 完整 usage，已完成，带阶段耗时
    journal.record({ ...base, invocationId: INVOCATION_IDS[0], scene: 'interaction', trigger: 'incoming-dm', provider: 'synthetic-provider', model: 'synthetic-model', purpose: 'social-decision', admitted: true, tokenUsage: { ...FULL }, schedulerWaitMs: 120, hostPreparationMs: 40, timeToFirstChunkMs: 300, providerStreamMs: 420, reasoningEffort: 'low' })
    // L2 未上报（候选变为已上报）
    journal.record({ ...base, invocationId: INVOCATION_IDS[1], scene: 'interaction', trigger: 'incoming-comment', provider: 'synthetic-provider', model: 'synthetic-model', admitted: true, ...(candidate ? { tokenUsage: { inputTokens: 12, cacheReadTokens: 0, cacheWriteTokens: 0, outputTokens: 3, totalTokens: 15 } } : {}) })
    // L3 失败且结束前不可用（无 usage）
    journal.record({ ...base, invocationId: INVOCATION_IDS[2], scene: 'interaction', trigger: 'incoming-dm', provider: 'synthetic-provider', model: 'synthetic-model', admitted: true, error: Error('synthetic timeout ETIMEDOUT') })
    // L4 上报 usage 后失败
    journal.record({ ...base, invocationId: INVOCATION_IDS[3], scene: 'interaction', trigger: 'incoming-dm', provider: 'synthetic-provider', model: 'synthetic-model', admitted: true, tokenUsage: { inputTokens: 40, cacheReadTokens: 0, cacheWriteTokens: 2, outputTokens: 8, totalTokens: 50 }, error: Error('synthetic HTTP 429 rate limit') })
    // L5 部分 usage（基线只有输入与缓存写；候选补齐缓存读）
    journal.record({ ...base, invocationId: INVOCATION_IDS[4], scene: 'memory', trigger: 'memory', provider: 'synthetic-provider', model: 'synthetic-model', tokenUsage: candidate ? { inputTokens: 5, cacheReadTokens: 4, cacheWriteTokens: 2 } : { inputTokens: 5, cacheWriteTokens: 2 } })
    // L6 合法全零
    journal.record({ ...base, invocationId: INVOCATION_IDS[5], scene: 'memory', trigger: 'memory', provider: 'synthetic-provider', model: 'synthetic-model', tokenUsage: { inputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, outputTokens: 0, totalTokens: 0 } })
    // L7 权威 total 与四分量之和不一致：原样保留，由对照工具标记
    journal.record({ ...base, invocationId: INVOCATION_IDS[6], scene: 'memory', trigger: 'memory', provider: 'synthetic-provider', model: 'synthetic-model', tokenUsage: { inputTokens: 10, cacheReadTokens: 1, cacheWriteTokens: 1, outputTokens: 2, totalTokens: 99 } })
    // L8 未给 total，四分量齐全时由 journal 重建（候选缺少 cacheWriteTokens）
    journal.record({ ...base, invocationId: INVOCATION_IDS[7], scene: 'dailyDynamic', trigger: 'scheduled', provider: 'synthetic-provider', model: 'synthetic-model', tokenUsage: candidate ? { inputTokens: 20, cacheReadTokens: 5, outputTokens: 4 } : { inputTokens: 20, cacheReadTokens: 5, cacheWriteTokens: 3, outputTokens: 4 } })
    if (candidate) {
      // L9 追加失败且无 usage
      journal.record({ ...base, invocationId: INVOCATION_IDS[8], scene: 'reflection', trigger: 'scheduled', provider: 'synthetic-provider', model: 'synthetic-model', error: Error('synthetic upstream 503 bad gateway') })
      // 重试重复：同一 invocationId 再次写入完全相同的一行
      journal.record({ ...base, invocationId: INVOCATION_IDS[0], scene: 'interaction', trigger: 'incoming-dm', provider: 'synthetic-provider', model: 'synthetic-model', purpose: 'social-decision', admitted: true, tokenUsage: { ...FULL }, schedulerWaitMs: 120, hostPreparationMs: 40, timeToFirstChunkMs: 300, providerStreamMs: 420, reasoningEffort: 'low' })
    }
    const file = join(dataDir, 'model-invocations', LIFE_ACCOUNT_TAG + '.jsonl')
    const rawText = readFileSync(file, 'utf8')
    // 导出层为固定夹具的每一行附加模拟账号 scope（accountTag），用于测试“来源+作用域”去重；
    // 仅测试/夹具层标注，不修改 model-invocation-journal 运行时落盘格式。
    const rows = rawText.split(/\r?\n/).filter(Boolean).map(line => ({ ...JSON.parse(line), accountTag: LIFE_ACCOUNT_TAG }))
    const text = rows.map(row => JSON.stringify(row)).join('\n') + '\n'
    return { tag: LIFE_ACCOUNT_TAG, rows, text }
  } finally {
    rmSync(dataDir, { recursive: true, force: true })
  }
}
