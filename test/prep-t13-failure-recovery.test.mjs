// PREP T13（S15/S16）离线故障恢复夹具：模型/记忆/渠道分别不可用、运行中撤权、回退与删除 tombstone。
// 证据等级：L0 离线合同/受控模拟；不含真实 Host、真实 QQ 外发、真实模型或真实 Windows 恢复。
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { registerHooks } from 'node:module'
import {
  agreementScope, createLifeAgreementKernel,
} from '../overlay/dsh-dafeiyu-life/lib/life-agreement-kernel.mjs'
import { createOwnerAgreementApplication } from '../overlay/dsh-dafeiyu-life/lib/life-agreement-application.mjs'
import { createIdentityMemoryStoreKernel, IDENTITY_FILE, MEMORY_BACKUP_FORMAT, MEMORY_BACKUP_SCHEMA } from '../overlay/dsh-dafeiyu-life/lib/identity-memory-store.mjs'
import { resolveConfigPrecedence } from '../overlay/dsh-dafeiyu-life/lib/config-precedence.mjs'
import { createQQChannel } from '../shared/qq-bridge-channel.mjs'
import { createTaskRuntimeGuard } from '../overlay/dsh-onebot-qq/lib/task-profile.js'
import {
  createRuntimeContextV1, transitionRuntimeContextV1, validateRuntimeContextV1,
} from '../shared/runtime-context.mjs'

const fixture = JSON.parse(readFileSync(new URL('./fixtures/prep-t12-t14/t13-failure-recovery.json', import.meta.url), 'utf8'))

// Overlay doesn't ship the npm-only model-catalog helper; stub only that named surface.
const modelCallUrl = new URL('../overlay/dsh-dafeiyu-life/lib/host-model-call.mjs', import.meta.url)
const modelCatalogStub = 'export let modelIds,modelReasoningEfforts,resolveHostModelInfo,hostProviderRegistered'
const modelHook = registerHooks({
  resolve(specifier, context, next) {
    if (specifier !== './model-catalog.mjs' || context.parentURL !== modelCallUrl.href) return next(specifier, context)
    return { shortCircuit: true, url: 'data:text/javascript,' + encodeURIComponent(modelCatalogStub) }
  },
})
const { runHostModelText } = await import(modelCallUrl.href).finally(() => modelHook.deregister())

const identityKernel = createIdentityMemoryStoreKernel({
  hasSelfMarker: () => false,
  isSelfRecord: () => false,
  validateSelfRecordRows: () => {},
  validEmotionImprint: () => true,
})

function agreementFixture(dir) {
  let now = new Date(2026, 11, 29, 21).getTime()
  const binding = { ...fixture.binding }
  const make = () => createLifeAgreementKernel({
    dataDir: dir,
    mode: 'isolated-simulation',
    now: () => now,
    withLock: fn => fn(),
    validateDataPath: () => dir,
  })
  let kernel = make()
  const context = { scope: agreementScope(binding), isCurrent: () => true }
  const apply = (args, turn) => createOwnerAgreementApplication({ kernel, getBinding: () => binding, now: () => now })(args, turn)
  const turn = (messageId, request) => Object.assign(() => true, { mode: 'life', channel: 'main', messageId, request, ownerId: fixture.binding.ownerQQ })
  return {
    dir, context, apply, turn,
    restart() { kernel = make(); return kernel },
    get kernel() { return kernel },
  }
}

test('T13 S15 模型不可用：调用失败关闭，已保存约定/事实仍可读；恢复后重新校验可用', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'prep-t13-model-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const a = agreementFixture(dir)
  const { agreement } = fixture.rollback
  const accepted = await a.apply({
    action: 'accept', expectedRevision: 0, subject: '空站台', sound: '风声', music: 'exclude',
    quietChange: 'pause-tonight', evidence: agreement.initialRequest,
  }, a.turn('prep-t13-model-1', agreement.initialRequest))
  assert.equal(accepted.ok, true)

  // 模型不可用：不存在 llm 服务、流中断或缺少完成标记都必须抛错，不伪装成功。
  const selection = { provider: 'prep-provider', model: 'prep-model' }
  await assert.rejects(runHostModelText({ llm: null, selection, prompt: '合成请求' }), /宿主模型服务尚未就绪/)
  await assert.rejects(runHostModelText({
    llm: { stream() { throw new Error('prep model transport unavailable') } },
    selection, prompt: '合成请求',
  }), /prep model transport unavailable/)
  // 上游能力失败不影响已有事实读取（约定仍在，旧版本校验仍生效）。
  const statusWhileDown = a.apply({ action: 'status' }, a.turn('prep-t13-model-2', '现在约定是什么'))
  assert.equal(statusWhileDown.ok, true)
  assert.equal(statusWhileDown.agreement.revision, 1)
  assert.equal(statusWhileDown.agreement.sound, '风声')

  // 模型恢复：真实 host-model-call 包装器只接受 stop/max-tokens 完成标记，这里用受控替身流。
  const recovered = await runHostModelText({
    llm: {
      stream: async function* () {
        yield { type: 'text-delta', text: '恢复后的合成回答' }
        yield { type: 'finish', reason: { kind: 'stop' } }
      },
    },
    selection, prompt: '恢复校验',
  })
  assert.equal(recovered, '恢复后的合成回答')
  assert.equal(a.kernel.current(a.context).agreement.revision, 1)
})

test('T13 S15 记忆不可用：损坏存储失败关闭且不覆盖原文件；独立约定能力继续可用', t => {
  const memoryDir = mkdtempSync(join(tmpdir(), 'prep-t13-memory-'))
  const agreementDir = mkdtempSync(join(tmpdir(), 'prep-t13-agree-'))
  t.after(() => {
    rmSync(memoryDir, { recursive: true, force: true })
    rmSync(agreementDir, { recursive: true, force: true })
  })
  const corrupted = '{"version":3,"scope":"dafeiyu-identity","memories":['
  writeFileSync(join(memoryDir, IDENTITY_FILE), corrupted, 'utf8')
  assert.throws(() => identityKernel.readStore(memoryDir, identityKernel.policyOf({})), /格式损坏|损坏|Unexpected end|JSON/)
  assert.equal(readFileSync(join(memoryDir, IDENTITY_FILE), 'utf8'), corrupted, '损坏文件必须保留，不能被空存储覆盖')

  // 记忆能力故障不应拖垮独立的约定存储。
  const a = agreementFixture(agreementDir)
  const { agreement } = fixture.rollback
  const accepted = a.apply({
    action: 'accept', expectedRevision: 0, subject: '空站台', sound: '风声', music: 'exclude',
    evidence: agreement.initialRequest,
  }, a.turn('prep-t13-memory-1', agreement.initialRequest))
  assert.equal(accepted.ok, true)
  assert.equal(a.apply({ action: 'status' }, a.turn('prep-t13-memory-2', '查看约定')).agreement.revision, 1)
})

test('T13 S15 渠道不可用：共享 QQ 通道未绑定/释放后失败关闭，重新绑定后恢复，不影响约定事实', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'prep-t13-channel-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const qqChannel = createQQChannel()
  assert.deepEqual(await qqChannel.sendOwnerPrivate({ text: '应失败' }), { ok: false, error: 'transport-unavailable' })
  const sent = []
  let release = qqChannel.bindOwnerTransport({
    ownerId: fixture.binding.ownerQQ,
    sendOwnerPrivate: async input => { sent.push(input); return { ok: true, id: 'prep-sent-1' } },
  })
  assert.equal(qqChannel.getOwnerId(), fixture.binding.ownerQQ)
  assert.equal((await qqChannel.sendOwnerPrivate({ text: '渠道恢复' })).ok, true)
  release()
  assert.equal(qqChannel.getOwnerId(), '')
  assert.deepEqual(await qqChannel.sendOwnerPrivate({ text: '释放后应失败' }), { ok: false, error: 'transport-unavailable' })
  release = qqChannel.bindOwnerTransport({
    ownerId: fixture.binding.ownerQQ,
    sendOwnerPrivate: async input => { sent.push(input); return { ok: true, id: 'prep-sent-2' } },
  })
  assert.equal((await qqChannel.sendOwnerPrivate({ text: '重新绑定' })).id, 'prep-sent-2')
  release()
  assert.equal(sent.length, 2)

  // 渠道不可用期间，本地约定事实仍可读。
  const a = agreementFixture(dir)
  const { agreement } = fixture.rollback
  assert.equal(a.apply({
    action: 'accept', expectedRevision: 0, subject: '空站台', sound: '风声', music: 'exclude',
    evidence: agreement.initialRequest,
  }, a.turn('prep-t13-channel-1', agreement.initialRequest)).ok, true)
  assert.equal(a.apply({ action: 'status' }, a.turn('prep-t13-channel-2', '查看')).agreement.status, 'active')
})

test('T13 S15 运行中撤权：特权动作立即拒绝且不影响其他管理员；恢复授权后旧任务不复活，新任务重新校验', () => {
  const { revocation } = fixture
  const socket = { id: 'prep-socket' }
  const now = 10_000
  const makeGuard = (taskCfg, sessionId, adminsRef, context) => createTaskRuntimeGuard({
    task: taskCfg, sessionId, expectedBotId: 'prep-bot', expectedConnection: socket,
    runtimeContext: context, validateRuntimeContext: validateRuntimeContextV1, expectedAccountGeneration: 1,
    getCurrentAccountGeneration: () => 1, getAdminUsers: () => adminsRef.admins,
    getCurrentBotId: () => 'prep-bot', getCurrentConnection: () => socket,
    isStopping: () => false, now: () => now + 1000,
  })
  const contextFor = (ownerId, chatId, taskId, sessionId, deadlineOffset) => createRuntimeContextV1({
    actor: { id: ownerId, source: 'qq-private' },
    channel: 'qq',
    conversation: { id: chatId, kind: 'private' },
    account: { id: 'prep-bot', generation: 1 },
    session: { id: sessionId, generation: 1 },
    task: { id: taskId, createdAt: now, deadlineAt: now + deadlineOffset },
    lifecycle: 'running',
  })
  const adminsRef = { admins: [...revocation.adminUsersBefore] }
  const taskA = { id: revocation.taskA.id, ownerId: revocation.taskA.ownerId, chatId: revocation.taskA.chatId, status: 'running', timeoutAt: now + revocation.taskA.timeoutAtOffsetMs }
  const taskB = { id: revocation.taskB.id, ownerId: revocation.taskB.ownerId, chatId: revocation.taskB.chatId, status: 'running', timeoutAt: now + revocation.taskB.timeoutAtOffsetMs }
  const ctxA = contextFor(taskA.ownerId, taskA.chatId, taskA.id, 'prep-sess-a', revocation.taskA.timeoutAtOffsetMs)
  const ctxB = contextFor(taskB.ownerId, taskB.chatId, taskB.id, 'prep-sess-b', revocation.taskB.timeoutAtOffsetMs)
  const guardA = makeGuard(taskA, 'prep-sess-a', adminsRef, ctxA)
  const guardB = makeGuard(taskB, 'prep-sess-b', adminsRef, ctxB)
  const execA = { agent: { session: { id: 'prep-sess-a' } }, signal: new AbortController().signal }
  const execB = { agent: { session: { id: 'prep-sess-b' } }, signal: new AbortController().signal }
  assert.equal(guardA(execA), undefined)
  assert.equal(guardB(execB), undefined)

  // 仅撤掉测试管理员 A：A 的特权动作立即拒绝；管理员 B 的任务不受影响（失败范围可控）。
  adminsRef.admins = [...revocation.adminUsersAfterRevokingA]
  assert.match(guardA(execA), /管理员权限/)
  assert.equal(guardB(execB), undefined)
  // 桥接在撤权后请求取消并推进生命周期，旧上下文快照随之失效。
  taskA.cancelRequested = true
  taskA.authorityLost = true
  const cancelled = transitionRuntimeContextV1(ctxA, 'cancelling')
  assert.equal(validateRuntimeContextV1(ctxA).ok, false)
  assert.equal(validateRuntimeContextV1(cancelled).ok, true)

  // 恢复 A 授权：旧任务和旧上下文都不复活；不会继续执行特权动作。
  adminsRef.admins = [...revocation.adminUsersAfterRestoringA]
  assert.notEqual(guardA(execA), undefined)
  assert.equal(guardB(execB), undefined)
  const resurrectAttempt = makeGuard({ ...taskA, status: 'running', cancelRequested: false, authorityLost: false }, 'prep-sess-a', adminsRef, ctxA)
  assert.match(resurrectAttempt(execA), /RuntimeContext/)

  // 新任务必须用新的 RuntimeContext/会话代次重新校验。
  const newTask = { id: 'T-new-a', ownerId: taskA.ownerId, chatId: taskA.chatId, status: 'running', timeoutAt: now + revocation.taskA.timeoutAtOffsetMs + 60_000 }
  const freshCtx = createRuntimeContextV1({
    actor: { id: newTask.ownerId, source: 'qq-private' }, channel: 'qq',
    conversation: { id: newTask.chatId, kind: 'private' },
    account: { id: 'prep-bot', generation: 1 },
    session: { id: 'prep-sess-a', generation: 2 },
    task: { id: newTask.id, createdAt: now + 2000, deadlineAt: now + revocation.taskA.timeoutAtOffsetMs + 60_000 },
    lifecycle: 'running',
  })
  const freshGuard = makeGuard(newTask, 'prep-sess-a', adminsRef, freshCtx)
  assert.equal(freshGuard(execA), undefined)
})

test('T13 S16 升级回退：在途约定保留，旧版本/旧事件不能回滚或复活已撤回约定；参数只有一处生效', t => {
  const dir = mkdtempSync(join(tmpdir(), 'prep-t13-rollback-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const a = agreementFixture(dir)
  const { agreement } = fixture.rollback
  const first = a.apply({
    action: 'accept', expectedRevision: 0, subject: '空站台', sound: '风声', music: 'exclude',
    quietChange: 'pause-tonight', evidence: agreement.initialRequest,
  }, a.turn('prep-t13-rollback-1', agreement.initialRequest))
  assert.equal(first.ok, true)
  assert.equal(first.revision, agreement.expectedInitialRevision)

  // 版本切换（重新实例化内核）后同一约定仍在，旧 expectedRevision=0 不能覆盖。
  const reopened = a.restart()
  assert.equal(reopened.current(a.context).agreement.revision, agreement.expectedRestartRevision)
  const stale = a.apply({
    action: 'revise', expectedRevision: agreement.staleRevisionAttempt, sound: '雨声', evidence: '改成雨声',
  }, a.turn('prep-t13-rollback-2', '改成雨声'))
  assert.equal(stale.ok, false)
  assert.equal(stale.reason, agreement.expectedStaleReason)

  // 撤回后再次切换版本：撤回状态和 quiet 约束仍保留，旧候选不可再用。
  const revoked = a.apply({
    action: 'revoke', expectedRevision: agreement.expectedInitialRevision, evidence: agreement.revokeRequest,
  }, a.turn('prep-t13-rollback-3', agreement.revokeRequest))
  assert.equal(revoked.revision, agreement.expectedRevokedRevision)
  assert.equal(revoked.status, 'revoked')
  const afterRollback = a.restart()
  const status = afterRollback.current(a.context).agreement
  assert.equal(status.status, agreement.expectedAfterRestartStatus)
  assert.equal(status.revision, agreement.expectedRevokedRevision)
  assert.equal(afterRollback.checkOpportunity(a.context, {
    id: first.id, revision: agreement.expectedInitialRevision, observationId: 'prep-obs', source: 'passive-encounter', verified: true, matched: true,
  }).reason, 'agreement-not-current')

  // 同一参数只在当前配置层生效：宿主 safety-off 保持，仅主人触碰过的键覆盖。
  const cfg = fixture.rollback.config
  const resolved = resolveConfigPrecedence({
    keys: cfg.keys, host: cfg.hostSafetyOff, saved: cfg.savedAfterOwnerEdit,
    touchedKeys: new Set(cfg.touchedAfterOwnerEdit), user: cfg.userLayer,
  })
  assert.deepEqual(resolved, cfg.expectedResolved)
  const bootstrap = resolveConfigPrecedence({
    keys: cfg.keys, host: cfg.hostSafetyOff, saved: cfg.savedSameAsDefaults,
    touchedKeys: new Set(), user: cfg.userLayer,
  })
  assert.deepEqual(bootstrap, cfg.hostSafetyOff)
})

test('T13 S16 删除 tombstone：删除记录经重启保留，旧备份直接恢复会带回已删除内容（已记录缺口）', t => {
  const dir = mkdtempSync(join(tmpdir(), 'prep-t13-tombstone-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const policy = identityKernel.policyOf({})
  const data = identityKernel.blank(policy)
  const added = identityKernel.addSemanticMemoryToStore(data, {
    text: fixture.rollback.deletedMemory.activeText, category: 'event', importance: 0.7, tags: ['prep'],
  })
  assert.equal(added.ok, true)
  identityKernel.writeStore(dir, data)
  const oldBackup = {
    format: MEMORY_BACKUP_FORMAT, schema: MEMORY_BACKUP_SCHEMA, createdAt: '2026-12-20T00:00:00.000Z',
    memory: JSON.parse(JSON.stringify(identityKernel.readStore(dir, policy))),
  }
  assert.equal(identityKernel.validateIdentityMemoryBackup(oldBackup, policy).summary.total, 1)

  // 删除：从活跃记忆移入 deleted 并持久化，重启后 tombstone 仍在、活跃记忆不可召回。
  const current = identityKernel.readStore(dir, policy)
  const [removed] = current.memories.splice(0, 1)
  current.deleted.push({ ...removed, deletedAt: '2026-12-21T00:00:00.000Z' })
  identityKernel.writeStore(dir, current)
  const afterDelete = identityKernel.readStore(dir, policy)
  assert.equal(afterDelete.memories.length, 0)
  assert.equal(afterDelete.deleted.length, 1)
  assert.equal(afterDelete.deleted[0].text, fixture.rollback.deletedMemory.activeText)
  assert.equal(identityKernel.recall(afterDelete, '温热白水', Date.parse('2026-12-22T00:00:00Z')).selected
    .some(row => row.m.text === fixture.rollback.deletedMemory.activeText), false)

  // 现有 validate 只做结构检查：旧备份本身仍含已删除文本；本地夹具模拟的恢复闸门必须让 tombstone 优先。
  const validatedOld = identityKernel.validateIdentityMemoryBackup(oldBackup, policy).data
  assert.equal(validatedOld.memories.some(row => row.text === fixture.rollback.deletedMemory.activeText), true)
  const restoredGuard = (currentState, backupState) => {
    const tombstones = new Set(currentState.deleted.map(row => row.text))
    return {
      ...backupState,
      memories: backupState.memories.filter(row => !tombstones.has(row.text)),
      deleted: [...backupState.deleted, ...currentState.deleted.filter(row => !backupState.deleted.some(x => x.text === row.text))],
    }
  }
  const safeRestored = restoredGuard(afterDelete, validatedOld)
  assert.equal(safeRestored.memories.some(row => row.text === fixture.rollback.deletedMemory.activeText), false)
  assert.equal(safeRestored.deleted.some(row => row.text === fixture.rollback.deletedMemory.activeText), true)
  // 记录的缺口：生产 long-term-memory.restoreBackup 只校验并覆盖，未合并当前 tombstone；真实备份恢复未验证。
  assert.match(fixture.rollback.deletedMemory.productionGap, /restoreBackup/)
})
