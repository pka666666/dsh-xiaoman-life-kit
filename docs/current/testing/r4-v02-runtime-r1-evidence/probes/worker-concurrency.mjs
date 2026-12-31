// Independent synthetic concurrency worker.
import { pathToFileURL } from 'node:url'
import path from 'node:path'
import fs from 'node:fs'

const [root, dataDir, account, chat, writer, turnsRaw, maxBytesRaw, outFile] = process.argv.slice(2)
const { ForegroundUsageMeter } = await import(pathToFileURL(path.join(root, 'overlay/dsh-onebot-qq/lib/foreground-usage.js')).href)
const meter = new ForegroundUsageMeter({ read: () => null, dataDir, writer, maxFileBytes: Number(maxBytesRaw) })
const session = { id: 'synthetic-session-' + writer }
const agent = { id: 'synthetic-agent-' + writer }
const scope = { account, generation: 1, connected: true, session, agent }
const turns = Number(turnsRaw)
const durations = []
for (let i = 1; i <= turns; i++) {
  meter.observe(chat, scope, { seq: i * 3 - 2, type: 'turn/start', data: { turn: i } })
  meter.observe(chat, scope, { seq: i * 3 - 1, type: 'assistant/message', data: { turn: i, usage: { inputTokens: 1, outputTokens: 2 } } })
  const t0 = performance.now()
  meter.observe(chat, scope, { seq: i * 3, type: 'turn/end', data: { turn: i, reason: { kind: 'completed' } } })
  durations.push(Math.round(performance.now() - t0))
}
const result = { writer, turns, memoryRows: meter.snapshot(scope).length, durations }
if (outFile) fs.writeFileSync(outFile, JSON.stringify(result))
