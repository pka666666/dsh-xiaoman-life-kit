#!/usr/bin/env node
// R21-V02 focused probe: seq gap semantics and diagnostics privacy on a contiguous
// realistic DSH rc.5 session log (ignored non-metering events between metered events).
// Read-only against the fixed PR #92 candidate; uses the installed rc.5 token meter client.
import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

const repo = process.env.R21_CANDIDATE_ROOT
const runtime = process.env.DSH_RUNTIME_ROOT
if (!repo || !runtime) throw new Error('R21_CANDIDATE_ROOT and DSH_RUNTIME_ROOT are required')
const mod = await import(pathToFileURL(path.join(repo, 'overlay/dsh-onebot-qq/lib/native-metering-shadow.js')).href)
const { loadNativeTokenMeterClient } = mod
const client = loadNativeTokenMeterClient({ runtimeRoot: runtime })

const E = (seq, type, data = {}) => ({ seq, type, data })
const usage = { inputTokens: 50, outputTokens: 5, totalTokens: 55 }

function runForeground() {
  const shadow = new mod.NativeMeteringShadow({ enabled: true, deriveTurnTokenUsage: client.deriveTurnTokenUsage })
  const session = { id: 'r21-gap-parent-secret', header: { id: 'r21-gap-parent-secret' } }
  const scope = { account: 'bot-01', generation: 1, connected: true, session, agent: {}, role: 'foreground', chat: 'private:100001' }
  // Fully contiguous real event sequence 0..12; seq 0/4/5/8 are normal non-metering
  // DSH events (user/message, tool/call, tool/result, next user/message).
  const events = [
    E(0, 'user/message', { id: 'u1', role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: 'hi' }] }),
    E(1, 'turn/start', { turn: 1 }),
    E(2, 'step/start', { turn: 1, step: 1 }),
    E(3, 'assistant/message', { turn: 1, step: 1, usage, message: { id: 'a1', role: 'assistant', source: { kind: 'model', provider: 'deepseek', model: 'chat' }, content: [] } }),
    E(4, 'tool/call', { callId: 'c1', name: 'read' }),
    E(5, 'tool/result', { callId: 'c1', message: { id: 't1', role: 'tool', content: [] } }),
    E(6, 'step/end', { turn: 1, step: 1 }),
    E(7, 'turn/end', { turn: 1, reason: { kind: 'completed' } }),
    E(8, 'user/message', { id: 'u2', role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: 'again' }] }),
    E(9, 'turn/start', { turn: 2 }),
    E(10, 'step/start', { turn: 2, step: 1 }),
    E(11, 'assistant/message', { turn: 2, step: 1, usage, message: { id: 'a2', role: 'assistant', source: { kind: 'model', provider: 'deepseek', model: 'chat' }, content: [] } }),
    E(12, 'step/end', { turn: 2, step: 1 }),
    E(13, 'turn/end', { turn: 2, reason: { kind: 'completed' } }),
  ]
  for (const event of events) shadow.observe('private:100001', scope, event)
  const summary = shadow.summary({ account: 'bot-01', generation: 1, chat: 'private:100001' })
  const diagnostics = shadow.diagnostics()
  const serialized = JSON.stringify(diagnostics)
  return {
    contiguousRawSeqRange: [events[0].seq, events.at(-1).seq],
    requestedRawEventCount: events.length,
    meteredTurnSamples: summary.samples,
    meteredTotalTokens: summary.turns.provableSubtotal.totalTokens,
    diagnostics,
    expectedGapsForFullyContiguousLog: 0,
    falseGapCount: diagnostics.sequenceGaps,
    diagnosticsExposesRawChatId: serialized.includes('private:100001'),
  }
}

function runSubagent() {
  const shadow = new mod.NativeMeteringShadow({ enabled: true, deriveTurnTokenUsage: client.deriveTurnTokenUsage })
  const secretId = 'r21-gap-child-session-secret'
  const session = { id: secretId, header: { id: secretId, origin: 'subagent', parentSession: 'r21-gap-parent-secret', delegationDepth: 1 } }
  const streamKey = 'subagent:' + secretId
  const scope = { account: 'bot-01', generation: 1, connected: true, session, agent: { subagent: true }, role: 'subagent', key: streamKey, chat: 'private:100001' }
  const events = [
    E(0, 'turn/start', { turn: 1 }),
    E(1, 'step/start', { turn: 1, step: 1 }),
    E(2, 'assistant/message', { turn: 1, step: 1, usage, message: { id: 'ca1', role: 'assistant', source: { kind: 'model', provider: 'deepseek', model: 'chat' }, content: [] } }),
    E(3, 'step/end', { turn: 1, step: 1 }),
    E(4, 'turn/end', { turn: 1, reason: { kind: 'completed' } }),
    E(5, 'tool/call', { callId: 'cc1', name: 'read' }),
    E(6, 'turn/start', { turn: 2 }),
  ]
  for (const event of events) shadow.observe(streamKey, scope, event)
  const diagnostics = shadow.diagnostics()
  const serialized = JSON.stringify(diagnostics)
  const rowsSerialized = JSON.stringify(shadow.snapshot({ account: 'bot-01', generation: 1, chat: 'private:100001' }))
  return {
    childRawSessionId: secretId,
    childStreamContiguousRawSeqRange: [0, 6],
    diagnostics,
    diagnosticsExposesRawChildSessionId: serialized.includes(secretId),
    snapshotExposesRawChildSessionId: rowsSerialized.includes(secretId),
  }
}

const result = { foreground: runForeground(), subagent: runSubagent() }
console.log(JSON.stringify(result, null, 2))
if (process.env.R21_PROBE_OUT) fs.writeFileSync(process.env.R21_PROBE_OUT, JSON.stringify(result, null, 2))
