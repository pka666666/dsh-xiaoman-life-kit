// R21-V09-CONTEXT-R4 DSH host structured-source retention probe (synthetic data only; zero network/model calls).
// Usage:
//   DSH_NODE_MODULES=<path to node_modules containing @deepseek-ai/dsh-*@0.3.0-rc.5> \
//   R21_HOST_OUT=<output dir> node r21-v09-host-source-verify.mjs
// Imports the real host packages dsh-llm / dsh-session / dsh-session-store / dsh-session-data
// and verifies createUserMessage -> Session.append('user/message') -> JSON snapshot -> checkSessionLog
// -> deriveEventMessage preserves source.qqDispatch verbatim.
import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

const MODULES = process.env.DSH_NODE_MODULES
if (!MODULES) throw new Error('DSH_NODE_MODULES is required')
const OUT = process.env.R21_HOST_OUT || path.join(process.cwd(), 'r21-host-out')
fs.mkdirSync(OUT, { recursive: true })

function pkgDir(name) { return path.join(MODULES, '@deepseek-ai', name) }
function readPkg(name) { return JSON.parse(fs.readFileSync(path.join(pkgDir(name), 'package.json'), 'utf8')) }
async function importPkg(name, entry = 'lib/index.js') {
  return import(pathToFileURL(path.join(pkgDir(name), entry)).href)
}

const results = []
function assert(cond, msg) { if (!cond) throw new Error('ASSERT: ' + String(msg ?? '')) }
function eq(a, b, msg) { if (a !== b) throw new Error(`ASSERT ${msg || ''}: expected=${JSON.stringify(b)} actual=${JSON.stringify(a)}`) }
function jdeep(a, b, msg) { const sa = JSON.stringify(a); const sb = JSON.stringify(b); if (sa !== sb) throw new Error(`ASSERT ${msg || ''}: expected=${sb} actual=${sa}`) }
async function runCase(id, title, fn) {
  try { const detail = await fn(); results.push({ id, title, status: 'PASS', detail: detail ?? null }); console.log(`PASS ${id} ${title}${detail !== undefined ? ' :: ' + JSON.stringify(detail) : ''}`) }
  catch (e) { results.push({ id, title, status: 'FAIL', detail: String(e?.message || e), stack: String(e?.stack || e) }); console.log(`FAIL ${id} ${title} :: ${String(e?.message || e)}`) }
}

const versions = {}
for (const name of ['dsh-llm', 'dsh-session', 'dsh-session-store', 'dsh-session-data', 'dsh-agent-loop']) versions[name] = readPkg(name).version

const { createUserMessage } = await importPkg('dsh-llm')
const { buildSessionHeader, checkSessionLog, deriveEventMessage, snapshotSessionEvent } = await importPkg('dsh-session')
const { ArraySessionData } = await importPkg('dsh-session-data')
const { Session } = await importPkg('dsh-session-store')

await runCase('R21-HOST-01', 'fixed host packages are all 0.3.0-rc.5', async () => {
  for (const [name, ver] of Object.entries(versions)) eq(ver, '0.3.0-rc.5', name + ' version')
  return versions
})

await runCase('R21-HOST-02', 'dsh-llm createUserMessage preserves nested source.qqDispatch verbatim and freezes it', async () => {
  const out = []
  for (const meta of [
    { journalable: false, source: 'qq-steer' },
    { journalable: true, source: 'qq-group-inbound' },
  ]) {
    const source = { kind: 'plugin:dsh-onebot', qqDispatch: meta }
    const msg = createUserMessage({ content: [{ type: 'text', text: '宿主保留探针-R21' }], source })
    jdeep(msg.source, source, 'message source deep equal')
    eq(JSON.stringify(msg.source), JSON.stringify(source), 'JSON source equal')
    assert(Object.isFrozen(msg), 'message frozen')
    assert(Object.isFrozen(msg.source), 'source frozen')
    assert(Object.isFrozen(msg.source.qqDispatch), 'qqDispatch frozen')
    out.push(msg.source.qqDispatch)
  }
  return out
})

await runCase('R21-HOST-03', 'real Session.append(user/message) + JSON snapshot + checkSessionLog restore keeps source.qqDispatch', async () => {
  const id = 'r21-host-probe-session'
  const header = buildSessionHeader(id, { createdAt: 1700000000000 })
  const log = checkSessionLog(id, header, [], 0, 'snapshot')
  const data = new ArraySessionData(log, null)
  const session = Session.fromData(data, { mode: 'create' })
  const steerMsg = createUserMessage({
    content: [{ type: 'text', text: '<user_message qq="100001" nickname="主人">\n/steer 宿主探针\n</user_message>' }],
    source: { kind: 'plugin:dsh-onebot', qqDispatch: { journalable: false, source: 'qq-steer' } },
  })
  const inboundMsg = createUserMessage({
    content: [{ type: 'text', text: '<user_message qq="200001" nickname="群友甲" mid="941001">\n宿主真实消息\n</user_message>' }],
    source: { kind: 'plugin:dsh-onebot', qqDispatch: { journalable: true, source: 'qq-group-inbound' } },
  })
  const oldMsg = createUserMessage({
    content: [{ type: 'text', text: '<user_message qq="200002" nickname="群友乙" mid="941002">\n旧事件\n</user_message>' }],
    source: { kind: 'plugin:dsh-onebot' },
  })
  const ev1 = session.append('user/message', steerMsg, { surfaceOp: 'append' })
  const ev2 = session.append('user/message', inboundMsg, { surfaceOp: 'append' })
  const ev3 = session.append('user/message', oldMsg, { surfaceOp: 'append' })
  jdeep(ev1.data.source, steerMsg.source, 'live steer event source')
  jdeep(ev2.data.source, inboundMsg.source, 'live inbound event source')
  jdeep(ev3.data.source, oldMsg.source, 'live old event source')
  eq(typeof ev1.data.source.qqDispatch.journalable, 'boolean', 'live journalable boolean')
  // Snapshot the full event log through JSON exactly as durable persistence does.
  const raw = JSON.stringify(session.snapshotEvents().map(e => ({
    type: e.type, seq: e.seq, time: e.time, data: e.data,
    ...(e.surfaceOp === undefined ? {} : { surfaceOp: e.surfaceOp }),
    ...(e.sourceEventSeqs === undefined ? {} : { sourceEventSeqs: e.sourceEventSeqs }),
  })))
  assert(raw.includes('qqDispatch'), 'persisted JSON retains qqDispatch')
  const parsed = JSON.parse(raw)
  const restored = checkSessionLog(id, header, parsed, 0, 'snapshot')
  const restoredUser = restored.events.filter(e => e.type === 'user/message')
  eq(restoredUser.length, 3, 'restored user/message count')
  jdeep(restoredUser[0].data.source, steerMsg.source, 'restored steer source')
  jdeep(restoredUser[1].data.source, inboundMsg.source, 'restored inbound source')
  jdeep(restoredUser[2].data.source, oldMsg.source, 'restored old source')
  const derived0 = deriveEventMessage(restoredUser[0])
  const derived1 = deriveEventMessage(restoredUser[1])
  jdeep(derived0.source, steerMsg.source, 'derived steer source')
  jdeep(derived1.source, inboundMsg.source, 'derived inbound source')
  if (typeof snapshotSessionEvent === 'function') {
    const snap = snapshotSessionEvent(restoredUser[0])
    jdeep(snap.data.source, steerMsg.source, 'snapshotSessionEvent source')
  }
  // Reopen a new Session from the restored log (host restart boundary).
  const data2 = new ArraySessionData(restored, null)
  const session2 = Session.fromData(data2, { mode: 'restore' })
  const reopened = session2.snapshotEvents().filter(e => e.type === 'user/message')
  jdeep(reopened[0].data.source, steerMsg.source, 'reopened Session steer source')
  jdeep(reopened[1].data.source, inboundMsg.source, 'reopened Session inbound source')
  jdeep(reopened[2].data.source, oldMsg.source, 'reopened Session old source')
  // Exact shape _lifeTrackUser consumes: data.source.kind + data.source.qqDispatch + data.content[0].text
  eq(restoredUser[0].data.source.kind, 'plugin:dsh-onebot', 'event data.source.kind')
  eq(restoredUser[0].data.source.qqDispatch.source, 'qq-steer', 'event data.source.qqDispatch.source')
  eq(restoredUser[0].data.source.qqDispatch.journalable, false, 'event data.source.qqDispatch.journalable')
  assert(String(restoredUser[0].data.content[0].text).includes('/steer'), 'event data.content text retained')
  return { events: restoredUser.length, steerPreserved: true, inboundPreserved: true, oldPreserved: true }
})

await runCase('R21-HOST-04', 'fixed host code paths append the message/inbox unchanged (static corroboration)', async () => {
  const llm = fs.readFileSync(path.join(pkgDir('dsh-llm'), 'lib/types/message.js'), 'utf8')
  const validation = fs.readFileSync(path.join(pkgDir('dsh-session'), 'lib/types/validation.js'), 'utf8')
  const loop = fs.readFileSync(path.join(pkgDir('dsh-agent-loop'), 'lib/index.js'), 'utf8')
  const store = fs.readFileSync(path.join(pkgDir('dsh-session-store'), 'lib/index.js'), 'utf8')
  const checks = {
    createUserMessageSpread: /\.\.\.input/.test(llm),
    createMessageClone: /structuredClone\(/.test(llm) && /deepFreeze\(/.test(llm),
    validationKeepsExtraMetadata: validation.includes('without rejecting unrelated metadata fields'),
    agentLoopAppendsUserMessage: loop.includes('session.append("user/message", message'),
    agentLoopInboxSplice: loop.includes('session.append("agent/inbox/spliced", splice)'),
    agentLoopSteerNextStep: loop.includes('steer(input)') && loop.includes('this.send(input, "next-step", true)'),
    sessionStoreSnapshotsData: store.includes('snapshotJsonValue(data)'),
  }
  for (const [k, v] of Object.entries(checks)) assert(v, 'static check failed: ' + k)
  return checks
})

const summary = { total: results.length, pass: results.filter(r => r.status === 'PASS').length, fail: results.filter(r => r.status === 'FAIL').length, versions }
console.log('SUMMARY ' + JSON.stringify(summary))
fs.writeFileSync(path.join(OUT, 'r21-host-results.json'), JSON.stringify({ summary, results }, null, 2) + '\n')
fs.writeFileSync(path.join(OUT, 'r21-host-results.txt'), results.map(r => `${r.status} ${r.id} ${r.title}${r.detail !== undefined ? ' :: ' + JSON.stringify(r.detail) : ''}`).join('\n') + '\nSUMMARY ' + JSON.stringify(summary) + '\n')
if (summary.fail > 0) process.exitCode = 1
