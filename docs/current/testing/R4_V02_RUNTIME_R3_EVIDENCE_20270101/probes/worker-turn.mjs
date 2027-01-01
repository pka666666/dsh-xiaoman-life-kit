// Generic turn worker for probes.
// Args: meterUrl dataDir account writer turns maxBytes [faultMode]
import { writeFileSync } from 'node:fs'
const [meterUrl, dataDir, account, writer, turnsArg, maxArg, mode] = process.argv.slice(2)
const { ForegroundUsageMeter } = await import(meterUrl)
const turns = Number(turnsArg)
const maxFileBytes = Number(maxArg || 512 * 1024)
const scope = { account, generation: 1, connected: true, session: { id: 'S-' + writer }, agent: { id: 'A-' + writer } }
let v = { uncachedInputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 }
let clock = 1000, seq = 0, turn = 0
const m = new ForegroundUsageMeter({ read: () => v, now: () => clock++, dataDir, writer, maxFileBytes })
const writeTurn = () => {
  turn++
  m.observe('private:' + writer, scope, { seq: ++seq, type: 'turn/start', data: { turn } })
  m.observe('private:' + writer, scope, { seq: ++seq, type: 'assistant/message', data: { turn, usage: { inputTokens: 1 } } })
  v = { uncachedInputTokens: v.uncachedInputTokens + 1, outputTokens: v.outputTokens + 2, cacheReadTokens: 0, cacheWriteTokens: 0 }
  m.observe('private:' + writer, scope, { seq: ++seq, type: 'turn/end', data: { turn, reason: { kind: 'completed' } } })
}
if (mode === 'loop') {
  for (;;) writeTurn()
} else {
  for (let i = 0; i < turns; i++) writeTurn()
  m.dispose()
  console.log(JSON.stringify({ writer, gaps: m.persistenceGaps({ account }) }))
}
