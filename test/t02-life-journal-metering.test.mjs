// T02 计量完善：Life model-invocation-journal 的覆盖缺口 / 脱敏 / 持久化 / 权限 / 轮转 / 锁 受控离线测试。
// npm 专属辅助模块（runtime-log-retention、state、model-failure-diagnostics）用最小桩替代；
// 锁和文件系统调用为受控捕获/模拟，不代表真实 Windows ACL、真实跨进程锁竞争或真实 Host 运行。
import test from 'node:test'
import assert from 'node:assert/strict'
import fs, { mkdtempSync, rmSync, readFileSync, writeFileSync, existsSync, lstatSync, mkdirSync, symlinkSync, readdirSync, statSync, openSync, readSync, closeSync } from 'node:fs'
import { syncBuiltinESMExports, registerHooks } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const journalUrl = new URL('../overlay/dsh-dafeiyu-life/lib/model-invocation-journal.mjs', import.meta.url)
const helperStubs = new Map([
  ['./runtime-log-retention.mjs', 'export const withRuntimeLogLock=(dir,fn)=>{const hook=globalThis.__t02RuntimeLogLock; return hook?hook(dir,fn):fn()}'],
  ['./state.mjs', 'export const dayKey=date=>date.toISOString().slice(0,10)'],
  ['./model-failure-diagnostics.mjs', 'export const modelFailureEvidence=()=>({})'],
])
const hooks = registerHooks({
  resolve(spec, ctx, next) {
    if (ctx.parentURL !== journalUrl.href || !helperStubs.has(spec)) return next(spec, ctx)
    return { shortCircuit: true, url: 'data:text/javascript,' + encodeURIComponent(helperStubs.get(spec)) }
  },
})
const { createModelInvocationJournal } = await import(journalUrl.href).finally(() => hooks.deregister())

const NOW = Date.UTC(2026, 11, 29, 2, 0, 0)
const TAG = 'a'.repeat(16)
const OTHER_TAG = 'b'.repeat(16)
const uuid = n => '00000000-0000-4000-8000-' + String(n).padStart(12, '0')
const tempDir = t => {
  const dir = mkdtempSync(join(tmpdir(), 't02-life-journal-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  return dir
}
const makeJournal = (dir, { tag = () => TAG, now = () => NOW } = {}) => createModelInvocationJournal({ dataDir: dir, getAccountTag: tag, now })
const journalFile = (dir, tag = TAG) => join(dir, 'model-invocations', tag + '.jsonl')
const firstInvocationId = file => {
  const fd = openSync(file, 'r')
  try {
    const buffer = Buffer.alloc(4096)
    const read = readSync(fd, buffer, 0, buffer.length, 0)
    return JSON.parse(buffer.subarray(0, read).toString('utf8').split('\n')[0]).invocationId
  } finally { closeSync(fd) }
}
const ALLOWED_KEYS = new Set(['at', 'invocationId', 'scene', 'trigger', 'provider', 'model', 'durationMs', 'schedulerWaitMs', 'hostPreparationMs', 'timeToFirstChunkMs', 'providerStreamMs', 'result', 'errorKind', 'schemaVersion', 'tokenUsage', 'usageStatus', 'usageSource', 'coverage', 'purpose', 'admitted', 'reasoningEffort'])

test('T02 Life 覆盖缺口：未上报、失败前不可用、部分 usage 与缓存缺失保持未知；日汇总按已知字段样本累计', t => {
  const dir = tempDir(t)
  const journal = makeJournal(dir)
  const record = data => journal.record({ at: NOW, scene: 'memory', ...data })
  assert(record({ invocationId: uuid(1), scene: 'interaction', trigger: 'incoming-dm', provider: 'synthetic-provider', model: 'synthetic-model', admitted: true, tokenUsage: { inputTokens: 10, cacheReadTokens: 4, cacheWriteTokens: 2, outputTokens: 3 } }))
  assert(record({ invocationId: uuid(2), tokenUsage: { inputTokens: 7 } }))
  assert(record({ invocationId: uuid(3) }))
  assert(record({ invocationId: uuid(4), error: Error('synthetic ETIMEDOUT') }))
  const rows = journal.recent()
  assert.equal(rows.length, 4)
  assert.deepEqual(rows[0].tokenUsage, { inputTokens: 10, cacheReadTokens: 4, cacheWriteTokens: 2, outputTokens: 3, totalTokens: 19 })
  assert.equal(rows[0].usageStatus, 'reported')
  assert.equal(rows[0].usageSource, 'provider')
  assert.equal(rows[0].coverage, 'host-model-call')
  assert.equal(rows[0].schemaVersion, 3)
  assert.deepEqual(rows[1].tokenUsage, { inputTokens: 7, cacheReadTokens: null, cacheWriteTokens: null, outputTokens: null, totalTokens: null })
  assert.equal(rows[1].usageStatus, 'reported', '部分字段仍标 reported，但缺失字段为 null 而非 0')
  assert.equal(rows[2].tokenUsage, 'not-reported')
  assert.equal(rows[2].usageStatus, 'not-reported')
  assert.equal(rows[2].usageSource, null)
  assert.equal(rows[3].result, 'failed')
  assert.equal(rows[3].tokenUsage, 'not-reported')
  assert.equal(rows[3].usageStatus, 'unavailable-before-finish')
  assert.equal(rows[3].errorKind, 'timeout')
  const raw = readFileSync(journalFile(dir), 'utf8')
  for (const row of rows) assert.ok(Object.keys(row).every(key => ALLOWED_KEYS.has(key)))
  assert.equal(raw.includes('"outputTokens":0'), false, '缺失输出不得写成 0')
  const summary = journal.dailySummary()
  assert.equal(summary.available, true)
  assert.equal(summary.total, 4)
  assert.equal(summary.completed, 3)
  assert.equal(summary.failed, 1)
  assert.equal(summary.usage.reported, 2)
  assert.equal(summary.usage.missing, 2)
  assert.equal(summary.usage.coverage, 0.5)
  // journal 自身 totals 是该字段“已知样本”的合计；字段样本数少于 reported 时仍是部分和（对照工具会转成“未知”）
  assert.deepEqual(summary.usage.samples, { inputTokens: 2, cacheReadTokens: 1, cacheWriteTokens: 1, outputTokens: 1, totalTokens: 1 })
  assert.deepEqual(summary.usage.totals, { inputTokens: 17, cacheReadTokens: 4, cacheWriteTokens: 2, outputTokens: 3, totalTokens: 19 })
  assert.equal(summary.byScene.interaction.total, 1)
  assert.equal(summary.byScene.memory.total, 3)
  assert.equal(summary.byRoute['synthetic-provider/synthetic-model'].total, 1)
  assert.equal(summary.byRoute['unavailable/unavailable'].total, 3)
  assert.equal(summary.notAdmitted, 0)
  assert.equal(summary.admissionUnknown, 3)
})

test('T02 Life 缓存与零值：缓存读/写原样保留，合法全零仍 reported，非整数/负数/超界不伪造为零', t => {
  const dir = tempDir(t)
  const journal = makeJournal(dir)
  assert(journal.record({ at: NOW, invocationId: uuid(1), scene: 'interaction', tokenUsage: { inputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, outputTokens: 0, totalTokens: 0 } }))
  assert(journal.record({ at: NOW, invocationId: uuid(2), scene: 'interaction', tokenUsage: { inputTokens: 12, cacheReadTokens: 5, cacheWriteTokens: 0, outputTokens: 4 } }))
  assert(journal.record({ at: NOW, invocationId: uuid(3), scene: 'interaction', tokenUsage: { inputTokens: -1, cacheReadTokens: 2.5, cacheWriteTokens: '3', outputTokens: Number.MAX_SAFE_INTEGER + 1, totalTokens: 9 } }))
  assert(journal.record({ at: NOW, invocationId: uuid(4), scene: 'interaction', tokenUsage: ['not', 'an', 'object'] }))
  const rows = journal.recent()
  assert.deepEqual(rows[0].tokenUsage, { inputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, outputTokens: 0, totalTokens: 0 })
  assert.equal(rows[0].usageStatus, 'reported')
  assert.equal(rows[0].usageSource, 'provider')
  assert.deepEqual(rows[1].tokenUsage, { inputTokens: 12, cacheReadTokens: 5, cacheWriteTokens: 0, outputTokens: 4, totalTokens: 21 })
  assert.equal(rows[1].usageStatus, 'reported')
  assert.deepEqual(rows[2].tokenUsage, { inputTokens: null, cacheReadTokens: null, cacheWriteTokens: null, outputTokens: null, totalTokens: 9 })
  assert.equal(rows[2].usageStatus, 'reported')
  assert.equal(rows[3].tokenUsage, 'not-reported')
  assert.equal(rows[3].usageStatus, 'not-reported')
  const summary = journal.dailySummary()
  assert.equal(summary.usage.reported, 3)
  assert.equal(summary.usage.missing, 1)
  assert.equal(summary.usage.samples.cacheReadTokens, 2)
  assert.equal(summary.usage.totals.cacheReadTokens, 5)
  assert.equal(summary.usage.totals.cacheWriteTokens, 0)
  assert.equal(summary.usage.totals.inputTokens, 12)
  assert.equal(summary.usage.totals.outputTokens, 4)
  assert.equal(summary.usage.totals.totalTokens, 30)
})

test('T02 Life 失败分类只落稳定类别，不落原始错误文本', t => {
  const dir = tempDir(t)
  const journal = makeJournal(dir)
  const cases = [
    ['synthetic HTTP 503 upstream', 'gateway-or-upstream'],
    ['synthetic 429 too many requests', 'rate-limited'],
    ['synthetic 401 Unauthorized', 'authentication'],
    ['synthetic request timeout', 'timeout'],
    ['synthetic ECONNRESET socket hang up', 'network'],
    ['synthetic opaque provider explosion RAW_ERROR_CANARY', 'model-error'],
  ]
  cases.forEach(([message, kind], index) => {
    assert(journal.record({ at: NOW, invocationId: uuid(index + 1), error: Error(message) }))
  })
  const rows = journal.recent()
  assert.deepEqual(rows.map(row => row.errorKind), cases.map(([, kind]) => kind))
  assert.ok(rows.every(row => row.result === 'failed' && row.usageStatus === 'unavailable-before-finish' && row.tokenUsage === 'not-reported'))
  assert.ok(rows.every(row => Object.hasOwn(row, 'error') === false))
  assert.equal(readFileSync(journalFile(dir), 'utf8').includes('RAW_ERROR_CANARY'), false)
})

test('T02 账号作用域：仅 16 位小写十六进制 tag 可落盘；明文账号/UID/大小写变形被拒绝且不建目录', t => {
  const badTags = ['A'.repeat(16), 'a'.repeat(15), 'a'.repeat(17), 'z'.repeat(16), '900001', 'SIM_UID_CANARY_PLAINTEXT', '', 'a'.repeat(15) + 'g', ' aaaaaaaaaaaaaaaa']
  for (const tag of badTags) {
    const dir = tempDir(t)
    const journal = makeJournal(dir, { tag: () => tag })
    assert.equal(journal.record({ at: NOW, tokenUsage: { inputTokens: 1 }, expectedScope: tag }), false, 'tag 应被拒绝: ' + JSON.stringify(tag))
    assert.equal(existsSync(join(dir, 'model-invocations')), false, '非法 tag 不应创建目录')
    assert.deepEqual(journal.recent(), [])
    assert.equal(journal.dailySummary().available, false)
  }
  const dir = tempDir(t)
  let tag = TAG
  const journal = makeJournal(dir, { tag: () => tag })
  assert.equal(journal.record({ at: NOW, tokenUsage: { inputTokens: 1 }, expectedScope: OTHER_TAG }), false)
  assert.equal(existsSync(join(dir, 'model-invocations')), false, '作用域不匹配先于创建目录')
  assert.equal(journal.record({ at: NOW, tokenUsage: { inputTokens: 1 }, expectedScope: TAG }), true)
  tag = OTHER_TAG
  assert.equal(journal.record({ at: NOW, tokenUsage: { inputTokens: 2 }, expectedScope: TAG }), false)
  tag = TAG
  assert.deepEqual(readdirSync(join(dir, 'model-invocations')), [TAG + '.jsonl'])
  assert.equal(readdirSync(join(dir, 'model-invocations')).includes(OTHER_TAG + '.jsonl'), false)
  assert.throws(() => createModelInvocationJournal({ dataDir: dir }), { name: 'TypeError' })
  assert.throws(() => createModelInvocationJournal({ getAccountTag: () => TAG }), { name: 'TypeError' })
  assert.throws(() => createModelInvocationJournal({ dataDir: '', getAccountTag: () => TAG }), { name: 'TypeError' })
})

test('T02 脱敏：提示词/回复/原始错误/供应商额外字段/明文账号与 UID 不落盘，行字段白名单固定', t => {
  const dir = tempDir(t)
  const journal = makeJournal(dir)
  const canaries = ['PROMPT_CANARY_T02_A', 'REPLY_CANARY_T02_B', 'PROVIDER_EXTRA_T02_C', 'RAW_ERROR_T02_D', 'PLAINTEXT_UID_T02_E', 'SESSION_TOKEN_T02_F']
  assert(journal.record({
    at: NOW, invocationId: 'NOT-A-UUID-' + canaries[5],
    scene: 'bad scene ' + canaries[0], trigger: 'BODY ' + canaries[1], provider: 'bad/provider?token=' + canaries[5], model: 'model ' + canaries[2],
    purpose: 'other-purpose ' + canaries[0], reasoningEffort: 'not safe ' + canaries[4], admitted: true,
    durationMs: 12, prompt: '私聊正文 ' + canaries[0], reply: canaries[1], messages: [{ role: 'user', content: canaries[0] }],
    headers: { authorization: canaries[5] }, upstreamBody: canaries[2], account: canaries[4], uid: canaries[4], platformUid: canaries[4], chatId: 'private:900001',
    tokenUsage: { inputTokens: 3, cacheReadTokens: 1, cacheWriteTokens: 1, outputTokens: 2, reasoningTokens: 99, prompt: canaries[0], providerRawPayload: canaries[2], accessToken: canaries[5] },
  }))
  assert(journal.record({
    at: NOW, scene: 'interaction', provider: 'bad provider ' + canaries[2], model: 'bad/model ' + canaries[5],
    error: Object.assign(Error('provider failed near ' + canaries[3] + ' accessToken=' + canaries[5]), { code: 'EFAIL', rawBody: canaries[2] }),
    prompt: canaries[0], account: canaries[4],
  }))
  assert(journal.record({ at: NOW, scene: 'memory', reasoningEffort: null, purpose: 'social-decision', admitted: false, tokenUsage: { inputTokens: 1 } }))
  const rows = journal.recent()
  assert.equal(rows.length, 3)
  assert.equal(rows[0].scene, 'other')
  assert.equal(rows[0].trigger, 'host')
  assert.equal(rows[0].provider, 'unavailable')
  assert.equal(rows[0].model, 'unavailable')
  assert.equal(Object.hasOwn(rows[0], 'purpose'), false)
  assert.equal(Object.hasOwn(rows[0], 'reasoningEffort'), false)
  assert.match(rows[0].invocationId, /^[a-f0-9-]{36}$/i)
  assert.equal(rows[0].invocationId.includes('NOT-A-UUID'), false)
  assert.deepEqual(rows[0].tokenUsage, { inputTokens: 3, cacheReadTokens: 1, cacheWriteTokens: 1, outputTokens: 2, totalTokens: 7 })
  assert.equal(rows[1].result, 'failed')
  assert.equal(rows[1].errorKind, 'model-error')
  assert.equal(rows[1].provider, 'unavailable')
  assert.equal(rows[1].model, 'unavailable')
  assert.equal(rows[1].tokenUsage, 'not-reported')
  assert.equal(rows[2].reasoningEffort, null)
  assert.equal(rows[2].purpose, 'social-decision')
  assert.equal(rows[2].admitted, false)
  const raw = readFileSync(journalFile(dir), 'utf8')
  const view = JSON.stringify({ rows, summary: journal.dailySummary() })
  const names = readdirSync(join(dir, 'model-invocations')).join('\n')
  for (const canary of canaries) {
    assert.equal(raw.includes(canary), false, '文件泄漏 ' + canary)
    assert.equal(view.includes(canary), false, '视图泄漏 ' + canary)
    assert.equal(names.includes(canary), false, '文件名泄漏 ' + canary)
  }
  assert.doesNotMatch(raw, /reasoningTokens|providerRawPayload|accessToken|rawBody|authorization/i)
  for (const row of rows) {
    assert.ok(Object.keys(row).every(key => ALLOWED_KEYS.has(key)), '意外字段: ' + Object.keys(row).join(','))
    for (const banned of ['error', 'prompt', 'reply', 'account', 'uid', 'chatId', 'messages']) assert.equal(Object.hasOwn(row, banned), false)
  }
  assert.equal(readdirSync(join(dir, 'model-invocations')).join(','), TAG + '.jsonl')
  assert.equal(raw.includes(TAG), false, '文件内容不包含账号 tag 本身')
})

test('T02 字段边界：时长夹取、非法 invocationId 由 UUID 替代、非法 at 拒写', t => {
  const dir = tempDir(t)
  const journal = makeJournal(dir)
  assert(journal.record({ at: NOW, invocationId: uuid(1), durationMs: -5, tokenUsage: { inputTokens: 1 } }))
  assert(journal.record({ at: NOW, invocationId: uuid(2), durationMs: 1e12, tokenUsage: { inputTokens: 1 } }))
  assert(journal.record({ at: NOW, invocationId: uuid(3), durationMs: Number.NaN, tokenUsage: { inputTokens: 1 } }))
  assert.equal(journal.record({ at: 'not-a-date', invocationId: uuid(4), tokenUsage: { inputTokens: 1 } }), false)
  assert.equal(journal.record({ at: Number.NaN, invocationId: uuid(5), tokenUsage: { inputTokens: 1 } }), false)
  assert(journal.record({ at: NOW, invocationId: 'short-id', tokenUsage: { inputTokens: 1 } }))
  const rows = journal.recent()
  assert.equal(rows.length, 4, '非法 at 的记录不写入')
  assert.deepEqual(rows.map(row => row.durationMs), [0, 1_800_000, 0, 0])
  assert.match(rows[3].invocationId, /^[a-f0-9-]{36}$/i)
  assert.notEqual(rows[3].invocationId, 'short-id')
  assert.equal(rows.every(row => row.result === 'completed' && row.coverage === 'host-model-call'), true)
})

test('T02 持久化：同一 dataDir 重建 journal 可读取既有 JSONL（进程内重建，不代表跨进程重启实测）', t => {
  const dir = tempDir(t)
  const first = makeJournal(dir)
  assert(first.record({ at: NOW, invocationId: uuid(1), scene: 'interaction', provider: 'synthetic-provider', model: 'synthetic-model', tokenUsage: { inputTokens: 10, cacheReadTokens: 2, cacheWriteTokens: 1, outputTokens: 5, totalTokens: 18 } }))
  assert(first.record({ at: NOW, invocationId: uuid(2), scene: 'memory', tokenUsage: { inputTokens: 4 } }))
  const second = makeJournal(dir)
  assert.equal(second.recent().length, 2)
  const summary = second.dailySummary()
  assert.equal(summary.total, 2)
  assert.equal(summary.usage.reported, 2)
  assert.equal(summary.usage.totals.totalTokens, 18)
  const lines = readFileSync(journalFile(dir), 'utf8').trimEnd().split('\n')
  assert.equal(lines.length, 2)
  lines.forEach(line => assert.equal(JSON.parse(line).coverage, 'host-model-call'))
})

test('T02 写入权限参数：目录 0o700、文件 0o600、O_NOFOLLOW|O_APPEND 追加（参数级受控捕获）', t => {
  const dir = tempDir(t)
  const calls = []
  const original = { openSync: fs.openSync, mkdirSync: fs.mkdirSync }
  fs.openSync = function (path, flags, mode, ...rest) {
    if (String(path).endsWith('.jsonl')) calls.push({ type: 'open', path: String(path), flags, mode })
    return original.openSync.call(this, path, flags, mode, ...rest)
  }
  fs.mkdirSync = function (path, options) {
    if (String(path).includes('model-invocations')) calls.push({ type: 'mkdir', path: String(path), options })
    return original.mkdirSync.call(this, path, options)
  }
  syncBuiltinESMExports()
  try {
    const journal = makeJournal(dir)
    assert(journal.record({ at: NOW, invocationId: uuid(1), tokenUsage: { inputTokens: 1 } }))
    assert(journal.record({ at: NOW, invocationId: uuid(2), tokenUsage: { inputTokens: 2 } }))
  } finally {
    fs.openSync = original.openSync
    fs.mkdirSync = original.mkdirSync
    syncBuiltinESMExports()
  }
  const mkdirCall = calls.find(call => call.type === 'mkdir')
  assert.ok(mkdirCall, '应创建 model-invocations 目录')
  assert.equal(mkdirCall.options?.recursive, true)
  assert.equal(mkdirCall.options?.mode, 0o700)
  const opens = calls.filter(call => call.type === 'open')
  assert.equal(opens.length, 2)
  const expectedFlags = fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_APPEND | (fs.constants.O_NOFOLLOW || 0)
  for (const open of opens) {
    assert.equal(open.path, journalFile(dir))
    assert.equal(open.flags, expectedFlags)
    assert.equal(open.mode, 0o600)
  }
  const file = journalFile(dir)
  const stat = lstatSync(file)
  assert.equal(stat.isFile(), true)
  assert.equal(stat.isSymbolicLink(), false)
  assert.equal(stat.nlink, 1, '普通单链接文件')
  assert.equal(readFileSync(file, 'utf8').trimEnd().split('\n').length, 2, 'O_APPEND 两次写入保留两行')
  if (process.platform === 'win32') {
    t.diagnostic('Windows 不强制执行 POSIX mode 位；本测试只验证传给 openSync/mkdirSync 的 0o600/0o700 参数，NTFS ACL 未验证')
  } else {
    assert.equal(stat.mode & 0o777, 0o600)
    assert.equal(statSync(join(dir, 'model-invocations')).mode & 0o777, 0o700)
  }
})

test('T02 符号链接与不安全路径：拒绝跟随链接、不改变链接目标、不产生新写入', t => {
  const dir = tempDir(t)
  const invocationDir = join(dir, 'model-invocations')
  mkdirSync(invocationDir)
  const victim = join(dir, 'victim.txt')
  writeFileSync(victim, 'ORIGINAL')
  let links = true
  try { symlinkSync(victim, journalFile(dir), 'file') } catch { links = false }
  if (!links) {
    t.diagnostic('当前环境无法创建符号链接，符号链接反例未执行（不能视为已验证）')
    return
  }
  const journal = makeJournal(dir)
  assert.equal(journal.record({ at: NOW, invocationId: uuid(1), tokenUsage: { inputTokens: 9 } }), false)
  assert.equal(readFileSync(victim, 'utf8'), 'ORIGINAL', '链接目标未被写入')
  assert.equal(lstatSync(journalFile(dir)).isSymbolicLink(), true, '符号链接未被替换')
  assert.deepEqual(journal.recent(), [])
  assert.equal(journal.dailySummary().available, false)

  // .old 轮转目标为符号链接：拒绝且不写当前文件
  const dir2 = tempDir(t)
  const invocationDir2 = join(dir2, 'model-invocations')
  mkdirSync(invocationDir2)
  symlinkSync(victim, journalFile(dir2) + '.old', 'file')
  const journal2 = makeJournal(dir2)
  assert.equal(journal2.record({ at: NOW, invocationId: uuid(1), tokenUsage: { inputTokens: 9 } }), false)
  assert.equal(existsSync(journalFile(dir2)), false)
  assert.equal(readFileSync(victim, 'utf8'), 'ORIGINAL')
  assert.deepEqual(journal2.recent(), [])

  // model-invocations 目录本身为符号链接：拒绝
  const dir3 = tempDir(t)
  let dirLinks = true
  try { symlinkSync(dir2, join(dir3, 'model-invocations'), process.platform === 'win32' ? 'junction' : 'dir') } catch { dirLinks = false }
  if (dirLinks) {
    const journal3 = makeJournal(dir3)
    assert.equal(journal3.record({ at: NOW, invocationId: uuid(1), tokenUsage: { inputTokens: 9 } }), false)
    assert.equal(journal3.dailySummary().available, false)
  } else {
    t.diagnostic('当前环境无法创建目录联接/符号链接，目录链接反例未执行')
  }
})

test('T02 轮转：当前文件超过 512KB 转为 .old，只保留两代；跨轮转行不丢、更早历史丢弃', { timeout: 30000 }, t => {
  const dir = tempDir(t)
  const journal = makeJournal(dir)
  const file = journalFile(dir)
  const old = file + '.old'
  const payload = { inputTokens: 1, cacheReadTokens: 2, cacheWriteTokens: 3, outputTokens: 4, totalTokens: 10 }
  let written = 0
  const writeOne = () => {
    const id = uuid(written)
    assert.equal(journal.record({ at: NOW, invocationId: id, scene: 'interaction', provider: 'synthetic-provider', model: 'synthetic-model', durationMs: 800, schedulerWaitMs: 120, hostPreparationMs: 40, timeToFirstChunkMs: 300, providerStreamMs: 420, tokenUsage: payload }), true)
    written += 1
    return id
  }
  while (!existsSync(old)) {
    writeOne()
    assert.ok(written <= 5000, '未达到轮转阈值，可能阈值行为变化')
  }
  assert.equal(readdirSync(join(dir, 'model-invocations')).sort().join(','), [TAG + '.jsonl', TAG + '.jsonl.old'].sort().join(','))
  const oldSize1 = lstatSync(old).size
  assert.ok(oldSize1 >= 512 * 1024, '.old 应是达到 512KB 阈值的前当前文件')
  assert.ok(lstatSync(file).size < 512 * 1024, '轮转后新当前文件小于阈值')
  assert.equal(journal.dailySummary().total, written, '轮转后两代文件中的行合计等于已写行数')
  assert.equal(firstInvocationId(old), uuid(0))
  const carried = written - 1

  // 继续写入直到第二次轮转（.old 首行不再是 uuid(0)）
  while (firstInvocationId(old) === uuid(0)) {
    writeOne()
    assert.ok(written <= 10000)
  }
  const summary = journal.dailySummary()
  assert.equal(readdirSync(join(dir, 'model-invocations')).length, 2, '最多保留当前与 .old 两份')
  assert.ok(lstatSync(old).size >= 512 * 1024 && lstatSync(old).size <= 512 * 1024 + 4096, '.old 大小有界')
  assert.ok(lstatSync(file).size < 512 * 1024)
  assert.equal(firstInvocationId(old), uuid(carried), '第二次轮转后 .old 从第一次轮转后的新当前文件开始')
  assert.equal(summary.total, written - carried, '更早历史随第二次轮转丢弃；两条代际内行不丢不重')
  assert.ok(summary.total < written)
  assert.equal(summary.usage.reported, summary.total)
  assert.equal(summary.usage.totals.inputTokens, summary.total)
})

test('T02 锁：每次写入在 runtime log 锁内完成；锁失败时不抛错、不写入、不改变调用结果', t => {
  const dir = tempDir(t)
  const file = journalFile(dir)
  const calls = []
  globalThis.__t02RuntimeLogLock = (root, fn) => {
    const before = existsSync(file) ? lstatSync(file).size : -1
    const result = fn()
    const after = existsSync(file) ? lstatSync(file).size : -1
    calls.push({ root, grew: after > before, result })
    return result
  }
  try {
    const journal = makeJournal(dir)
    assert.equal(journal.record({ at: NOW, invocationId: uuid(1), tokenUsage: { inputTokens: 1 } }), true)
    assert.equal(calls.length, 1)
    assert.equal(calls[0].root, dir, '锁根目录应为 dataDir')
    assert.equal(calls[0].grew, true, '追加写入发生在锁回调内部')
    assert.equal(calls[0].result, true)

    // 锁忙：模拟 withRuntimeLogLock 抛出 LEDGER_BUSY
    const before = readFileSync(file, 'utf8')
    globalThis.__t02RuntimeLogLock = () => { const error = Error('durable_ledger_busy'); error.code = 'LEDGER_BUSY'; throw error }
    assert.equal(journal.record({ at: NOW, invocationId: uuid(2), tokenUsage: { inputTokens: 9 } }), false)
    assert.equal(readFileSync(file, 'utf8'), before, '锁失败时不得写入')
    assert.equal(journal.recent().length, 1)
    assert.equal(journal.dailySummary().total, 1)
  } finally {
    delete globalThis.__t02RuntimeLogLock
  }
})

test('T02 invocationId 不内置去重：同键重复写入会重复计入 journal 日汇总（须由下游去重，见对照工具）', t => {
  const dir = tempDir(t)
  const journal = makeJournal(dir)
  const row = { at: NOW, invocationId: uuid(1), scene: 'interaction', provider: 'synthetic-provider', model: 'synthetic-model', tokenUsage: { inputTokens: 10, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0, totalTokens: 11 } }
  assert(journal.record(row))
  assert(journal.record(row))
  assert.equal(journal.recent().length, 2)
  assert.equal(journal.dailySummary().usage.totals.inputTokens, 20, 'journal 本身不按 invocationId 去重')
  assert.equal(journal.dailySummary().total, 2)
})

test('T02 记录失败不外溢：dataDir 不可用或 tokenUsage 取值抛错时 record 返回 false 且不抛出', t => {
  const dir = tempDir(t)
  const fileAsDir = join(dir, 'not-a-directory')
  writeFileSync(fileAsDir, 'occupied')
  const badJournal = createModelInvocationJournal({ dataDir: fileAsDir, getAccountTag: () => TAG, now: () => NOW })
  assert.doesNotThrow(() => assert.equal(badJournal.record({ at: NOW, invocationId: uuid(1), tokenUsage: { inputTokens: 1 } }), false))
  assert.deepEqual(badJournal.recent(), [])
  assert.equal(badJournal.dailySummary().available, false)

  const goodDir = tempDir(t)
  const journal = makeJournal(goodDir)
  const hostile = { get inputTokens() { throw Error('hostile tokenUsage getter') } }
  assert.doesNotThrow(() => assert.equal(journal.record({ at: NOW, invocationId: uuid(1), tokenUsage: hostile }), false))
  assert.equal(existsSync(journalFile(goodDir)), false, '失败记录不得留下文件')
  assert.equal(journal.record({ at: NOW, invocationId: uuid(2), tokenUsage: { inputTokens: 2 } }), true)
  assert.equal(journal.recent().length, 1)
})
