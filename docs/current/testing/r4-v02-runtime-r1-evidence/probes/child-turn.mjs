// Independent synthetic worker: all paths/data come from CLI args; no real user data.
import { pathToFileURL } from 'node:url'
import path from 'node:path'

const [root, dataDir, account, chat, writer, turnsRaw] = process.argv.slice(2)
const { ForegroundUsageMeter } = await import(pathToFileURL(path.join(root, 'overlay/dsh-onebot-qq/lib/foreground-usage.js')).href)
const meter = new ForegroundUsageMeter({ read: () => null, dataDir, writer })
const session = { id: 'synthetic-session' }
const agent = { id: 'synthetic-agent' }
const scope = { account, generation: 1, connected: true, session, agent }
const turns = Number(turnsRaw)
for (let i = 1; i <= turns; i++) {
  meter.observe(chat, scope, { seq: i * 3 - 2, type: 'turn/start', data: { turn: i } })
  meter.observe(chat, scope, { seq: i * 3 - 1, type: 'assistant/message', data: { turn: i, usage: { inputTokens: 1, outputTokens: 2 } } })
  meter.observe(chat, scope, { seq: i * 3, type: 'turn/end', data: { turn: i, reason: { kind: 'completed' } } })
}
process.stdout.write(JSON.stringify({ ok: true, turns, snapshots: meter.snapshot(scope).length }))
