// 可扩展 emotion-recall 离线测试夹具：真实 emotion-recall.mjs（经 prep-t10 loader），
// 通过 onDecisionModel 钩子模拟模型思考期间发生的遗忘、配置/时段/账号/会话变化。
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { loadEmotionRecall } from '../prep-t10/load-emotion-recall.mjs'

export async function createRecallHarness(t, { fixture, decision, onDecisionModel = null, automaticSession = null, configOverrides = {} } = {}) {
  const loaded = await loadEmotionRecall()
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ext-t10-data-'))
  t.after(() => {
    loaded.cleanup()
    try { fs.rmSync(dataDir, { recursive: true, force: true }) } catch { /* ignore */ }
  })
  const lifeMemoryDir = path.join(dataDir, 'life-memory')
  fs.mkdirSync(lifeMemoryDir, { recursive: true })
  fs.writeFileSync(path.join(lifeMemoryDir, 'candidates.json'), JSON.stringify({ candidates: fixture.evidenceRows }))

  let clock = Date.parse(fixture.clock.day1)
  let config = { ...fixture.config, ...configOverrides }
  let emotion = { enabled: true, mood: 'calm', intensity: 60, updatedAt: new Date(clock).toISOString() }
  let events = fixture.events.day1Related
  let memories = fixture.memories.map(m => ({ ...m }))
  const calls = []
  const sent = []
  let sessionCurrent = true
  let evidenceFilter = rows => rows
  const scope = automaticSession || {
    capture: () => ({ epoch: 1 }),
    current: () => sessionCurrent ? { epoch: 1 } : null,
    isCurrent: policy => Boolean(policy && sessionCurrent),
    run: async (_policy, fn) => fn(),
  }
  const recall = loaded.mod.createEmotionRecall({
    dataDir,
    ...(automaticSession ? { automaticSession: scope } : {}),
    getConfig: () => config,
    getEmotion: () => emotion,
    getRecentEvents: () => events,
    getMemories: () => memories,
    getEvidenceRows: rows => evidenceFilter(rows),
    invokeModel: async prompt => {
      const isDecision = prompt.includes('<verified_candidates>')
      calls.push(isDecision ? 'decision' : 'inner')
      if (!isDecision) return fixture.decisions.innerSkip
      if (onDecisionModel) onDecisionModel(api)
      return typeof decision === 'function' ? decision(api) : decision
    },
    sendDm: async ({ uid, text }) => { sent.push({ channel: 'dm', uid, text }); return { ok: true } },
    sendMain: async ({ text }) => { sent.push({ channel: 'main', text }); return { ok: true } },
    canMain: () => true,
    now: () => clock,
    logger: { warn() {} },
  })
  const api = {
    mod: loaded.mod, recall, calls, sent, dataDir,
    advance: ms => { clock += ms },
    setClock: ms => { clock = ms; emotion = { ...emotion, updatedAt: new Date(clock).toISOString() } },
    mutateConfig: patch => { config = { ...config, ...patch } },
    setMemories: m => { memories = m },
    setEvents: e => { events = e },
    setSessionCurrent: v => { sessionCurrent = Boolean(v) },
    setEvidenceFilter: fn => { evidenceFilter = fn },
  }
  return api
}
