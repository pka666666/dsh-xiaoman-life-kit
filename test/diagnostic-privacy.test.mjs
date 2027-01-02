import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { pathToFileURL, fileURLToPath } from 'node:url'

const lib = fileURLToPath(new URL('../overlay/dsh-onebot-qq/lib/', import.meta.url))
test('actual diagnostic writer exports fixed safe entries; local raw and rotated files are untouched', async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'xiaoman-diagnostic-test-'))
  t.after(() => fs.rm(dir, { recursive: true, force: true }))
  const modulesDir = path.join(dir, 'modules')
  const mediaDir = path.join(dir, 'media')
  await fs.mkdir(modulesDir)
  await fs.mkdir(mediaDir)
  // Use actual candidate report, config projection and ZIP writer. Only file
  // name constants from unrelated upstream runtime modules are stubbed.
  for (const name of ['health.js', 'xiaoman-qq-authority.js']) {
    await fs.copyFile(path.join(lib, name), path.join(modulesDir, name))
  }
  await fs.writeFile(path.join(modulesDir, 'package.json'), '{"type":"module"}')
  await fs.writeFile(path.join(modulesDir, 'outbound.js'), 'export const ACTION_AUDIT_FILE = "qq-actions.log"')
  await fs.writeFile(path.join(modulesDir, 'trace.js'), 'export const TRACE_FILE = "qq-trace.jsonl"; export const traceRotatedFile = n => "qq-trace." + n + ".jsonl"')
  await fs.writeFile(path.join(modulesDir, 'record.js'), 'export const INBOX_FILE = "qq-inbox.jsonl"; export const inboxRotatedFile = n => "qq-inbox." + n + ".jsonl"')
  const { exportDiagnostics, healthReport, crc32 } = await import(pathToFileURL(path.join(modulesDir, 'health.js')))
  const canaries = ['SYNTHETIC_PRIVATE_CHAT_CANARY', 'SYNTHETIC_TOKEN_CANARY', 'SYNTHETIC_PATH_CANARY', 'SYNTHETIC_ENDPOINT_CANARY', '937461528391', 'MF-PRIVATECANARY']
  const original = JSON.stringify({ ok: false, reason: canaries[0], ts: 0, traceId: canaries[4], stage: canaries[1] }) + '\n'
  for (const file of ['qq-trace.jsonl', 'qq-trace.1.jsonl', 'qq-actions.log', 'qq-inbox.jsonl', 'qq-inbox.1.jsonl']) {
    await fs.writeFile(path.join(mediaDir, file), original)
  }
  const deps = {
    mediaDir, connection: { connected: true, selfId: canaries[4] },
    transport: { mode: 'forward', host: canaries[3], port: 1234 },
    retryState: { reconnectAttempts: 2, reverseRetryAttempts: 0, selfHealing: false },
    dedup: { entries: 7, windowSeconds: 300 },
    writeGate: { minuteUsed: 1, minuteLimit: 8, dayUsed: 2, dayLimit: 20 },
    trace: { getStats: () => ({ written: 4, writeFailures: canaries[1], dropped: 1, suppressed: 0, rotated: 1 }) },
    recorder: { enabled: true, redact: false, written: 3 },
    configSnapshot: {
      mode: 'forward', botQQ: canaries[4], adminUsers: [canaries[4]],
      host: canaries[3], mediaDir: canaries[2], accessToken: canaries[1],
      sttArgs: [{ arbitraryName: canaries[1], payload: canaries[0], path: canaries[2] }],
      [canaries[0]]: canaries[1], permissions: { memberTools: 'all', private: canaries[0] },
      traceEnabled: true, logLevel: canaries[0],
    },
    failureRefs: () => [{ ref: canaries[5], detail: canaries[0], stage: canaries[1] }],
    triggerRef: canaries[5],
  }
  const report = await healthReport(deps)
  assert.match(report, /written=4/)
  assert.match(report, /writeFailures=未知/)
  assert.match(report, /指定参考号是否匹配本地近期记录：是/)
  const first = await exportDiagnostics(deps)
  const second = await exportDiagnostics(deps)
  assert.notEqual(first, second, 'same-second exports never overwrite')
  const zip = await fs.readFile(first)
  const entries = new Map()
  let offset = 0
  while (zip.readUInt32LE(offset) === 0x04034b50) {
    const size = zip.readUInt32LE(offset + 18)
    const nameLength = zip.readUInt16LE(offset + 26)
    const extraLength = zip.readUInt16LE(offset + 28)
    const name = zip.subarray(offset + 30, offset + 30 + nameLength).toString()
    const dataOffset = offset + 30 + nameLength + extraLength
    const data = zip.subarray(dataOffset, dataOffset + size)
    assert.equal(crc32(data), zip.readUInt32LE(offset + 14))
    entries.set(name, data.toString())
    offset = dataOffset + size
  }
  assert.deepEqual([...entries.keys()], ['health-report.txt', 'config-snapshot.json'])
  const snapshot = JSON.parse(entries.get('config-snapshot.json'))
  assert.equal(snapshot.mode, 'forward')
  assert.equal(snapshot.permissions.memberTools, 'all')
  assert.equal(snapshot.traceEnabled, true)
  assert.equal(snapshot.accessToken, '已配置')
  for (const marker of canaries) {
    assert.equal(zip.includes(Buffer.from(marker)), false)
    assert.equal(report.includes(marker), false)
    assert.equal(path.basename(first).includes(marker), false)
  }
  for (const file of ['qq-trace.jsonl', 'qq-trace.1.jsonl', 'qq-actions.log', 'qq-inbox.jsonl', 'qq-inbox.1.jsonl']) {
    assert.equal(await fs.readFile(path.join(mediaDir, file), 'utf8'), original)
  }
})

test('actual command router clears both stop queues and never replies with a diagnostic host path', async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'xiaoman-doctor-route-'))
  t.after(() => fs.rm(dir, { recursive: true, force: true }))
  await fs.copyFile(path.join(lib, 'commands.js'), path.join(dir, 'commands.js'))
  await fs.writeFile(path.join(dir, 'package.json'), '{"type":"module"}')
  const stubRoot = path.join(dir, 'node_modules', '@deepseek-ai', 'dsh-session')
  await fs.mkdir(stubRoot, { recursive: true })
  await fs.writeFile(path.join(stubRoot, 'package.json'), '{"type":"module","exports":"./index.js"}')
  await fs.writeFile(path.join(stubRoot, 'index.js'), 'export const SessionId = v => v')
  const stubs = {
    'chat.js': 'export const buildPlainDirectHeader=()=>"", buildPlainGroupHeader=()=>"", parsePlainEnvelope=()=>null, RESTRICTED_PREFIX="", splitChatId=()=>({}), wrapPlainMessage=()=>"", wrapUserMessage=()=>""',
    'media.js': 'export const fileToBase64=()=>""',
    'errors.js': 'export const describeError=e=>String(e)',
    'ref.js': 'export const failureRefSuffix=()=>"", isFailureRef=v=>/^(MF-|QQ-CONN-)[A-Za-z0-9]+$/.test(v)',
    'notices.js': 'export const resolveNoticeText=()=>""',
    'group-topic.js': 'export const escapeEnvelopeText=(raw,o={})=>{let t=String(raw??"").replace(/</g,"‹").replace(/>/g,"›");if(o.quotes===true)t=t.replace(/"/g,"＂").replace(/\'/g,"＇");if(o.collapse===true)t=t.replace(/[\\r\\n\\t\\u0085\\u2028\\u2029]+/g," ").replace(/\\s{2,}/g," ");return t}',
  }
  for (const [name, source] of Object.entries(stubs)) await fs.writeFile(path.join(dir, name), source)
  const { tryHandleCommand } = await import(pathToFileURL(path.join(dir, 'commands.js')))
  const sent = []
  const chat = { agent: { status: 'idle' }, pendingTurnRoles: ['admin'], pendingTurnUserIds: ['100001'] }
  const privatePath = path.join(dir, 'SYNTHETIC_PATH_CANARY', 'qq-diagnostics-test.zip')
  const ctx = {
    isAdmin: () => true, log: () => {}, getChat: () => chat,
    sendToChat: async (_chatId, text) => { sent.push(text) },
    stopDeferredTracking: () => {},
    exportDiagnostics: async () => privatePath,
  }
  await tryHandleCommand(ctx, 'private:100001', '/stop', '100001', 'tester')
  assert.deepEqual(chat.pendingTurnRoles, [])
  assert.deepEqual(chat.pendingTurnUserIds, [])
  await tryHandleCommand(ctx, 'group:30001', '/doctor export', '100001', 'tester')
  assert.match(sent.at(-1), /qq-diagnostics-test.zip/)
  assert.ok(!sent.at(-1).includes('SYNTHETIC_PATH_CANARY'))
  ctx.exportDiagnostics = async () => { throw new Error(privatePath) }
  await tryHandleCommand(ctx, 'group:30001', '/doctor export', '100001', 'tester')
  assert.match(sent.at(-1), /导出失败/)
  assert.ok(!sent.at(-1).includes('SYNTHETIC_PATH_CANARY'))
})
