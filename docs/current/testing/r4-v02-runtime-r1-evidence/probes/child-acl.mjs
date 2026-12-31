import path from 'node:path'
import fs from 'node:fs'
import { pathToFileURL } from 'node:url'

const [root, dataDir, writer = 'ac1ac1ac'] = process.argv.slice(2)
const { ForegroundUsageMeter } = await import(pathToFileURL(path.join(root, 'overlay/dsh-onebot-qq/lib/foreground-usage.js')).href)
let proj = { uncachedInputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 }
const meter = new ForegroundUsageMeter({ read: () => proj, dataDir, writer, now: () => 1700000000000 })
const scope = { account: 'synthetic-account', generation: 1, connected: true, session: { id: 's' }, agent: { id: 'a' } }
meter.observe('private:1', scope, { seq: 1, type: 'turn/start', data: { turn: 1 } })
proj = { uncachedInputTokens: 5, outputTokens: 8, cacheReadTokens: 3, cacheWriteTokens: 1 }
meter.observe('private:1', scope, { seq: 2, type: 'assistant/message', data: { turn: 1, usage: { inputTokens: 5 } } })
const t0 = performance.now()
meter.observe('private:1', scope, { seq: 3, type: 'turn/end', data: { turn: 1, reason: { kind: 'completed' } } })
const turnMs = Math.round(performance.now() - t0)
let summary = null
try { summary = meter.retainedSummary({ account: 'synthetic-account' }) } catch {}
console.log(JSON.stringify({ ok: true, memoryRows: meter.snapshot(scope).length, retainedSamples: summary?.samples ?? null, turnMs }))
