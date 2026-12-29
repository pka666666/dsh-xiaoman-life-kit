// PREP T11（S12/S13）离线隔离夹具：Skill 复用重新绑定、旧任务不继承权限、步骤失效重算。
// 证据等级：L0 离线合同/受控模拟。不访问网络、真实账号、模型、真实 Host 或真实 Skill 目录。
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { AsyncTaskRunner } from '../overlay/dsh-onebot-qq/lib/async-task-runner.js'
import { createTaskRuntimeGuard, hasTaskSkillAuthoringTool, hasTaskSkillTool } from '../overlay/dsh-onebot-qq/lib/task-profile.js'
import { attachTaskToWorkspace, detachTaskFromWorkspace } from '../overlay/dsh-onebot-qq/lib/task-workspace.js'
import {
  authorizeToolInvocation, createQqToolExecutionGuard, resolveSessionAuthority, resolveToolTier,
} from '../overlay/dsh-onebot-qq/lib/xiaoman-qq-authority.js'
import {
  createRuntimeContextV1, transitionRuntimeContextV1, validateRuntimeContextV1,
} from '../shared/runtime-context.mjs'

const fixture = JSON.parse(readFileSync(new URL('./fixtures/prep-t12-t14/t11-skill-rebind.json', import.meta.url), 'utf8'))
const deferred = () => { let resolve; const promise = new Promise(r => { resolve = r }); return { promise, resolve } }
async function waitFor(fn) {
  for (let i = 0; i < 200; i++) { if (fn()) return; await new Promise(r => setTimeout(r, 5)) }
  throw new Error('timed out waiting for fixture state')
}

// 受控模拟：Skill 只复用做法（reusableSteps）；身份/路径/对象/权限/完成结论一律从当前任务重新绑定。
// 这个函数不是生产 Skill 生成或加载器；它只表达并校验夹具契约，生产缺口见 docs/T12_T14_FIXTURES_20261230.md。
function simulateSkillRebind(packet, current, admins) {
  const authority = resolveSessionAuthority({
    sessionId: current.sessionId,
    chatId: current.chatId,
    chat: {
      sessionId: current.sessionId,
      activeTurnRole: packet.sourceRun.initiatorId === current.initiatorId ? 'admin' : 'member',
      activeTurnUserId: current.initiatorId,
    },
    currentAdmin: admins.includes(current.initiatorId),
    trustedHost: false,
  })
  const tier = resolveToolTier(authority, 'none')
  return {
    skillId: packet.skillId,
    steps: packet.reusableSteps.map((step, index) => ({ index, step })),
    binding: {
      sessionId: current.sessionId,
      chatId: current.chatId,
      initiatorId: current.initiatorId,
      targetPath: current.targetPath,
      objectId: current.objectId,
      permission: tier,
    },
    authority,
  }
}

test('T11 S13 夹具：Skill 复用必须重新绑定发起人、会话、目标路径、对象与当前权限', () => {
  assert.equal(fixture.simulationOnly, true)
  assert.equal(fixture.origin, 'isolated-simulation')
  const { skillPacket } = fixture
  assert.deepEqual(new Set(skillPacket.mustNotCarry), new Set([
    'sessionId', 'chatId', 'initiatorId', 'targetPath', 'objectId', 'permissions', 'completion',
  ]))
  for (const item of fixture.rebindCases) {
    const allowedOwnerPrivate = item.chatId === 'private:' + item.initiatorId
    assert.equal(allowedOwnerPrivate, item.expectedOwnerPrivateTaskAllowed, item.id)
    const admins = item.currentAdminIds
    const rebound = simulateSkillRebind(skillPacket, item, admins)
    assert.equal(rebound.authority, item.expectedAuthority, item.id)
    assert.equal(rebound.binding.sessionId, item.sessionId, item.id)
    assert.equal(rebound.binding.chatId, item.chatId, item.id)
    assert.equal(rebound.binding.initiatorId, item.initiatorId, item.id)
    assert.equal(rebound.binding.targetPath, item.targetPath, item.id)
    assert.equal(rebound.binding.objectId, item.objectId, item.id)

    // 旧 Skill 携带的身份/路径/对象/权限/完成结论不能原样沿用。
    for (const field of ['sessionId', 'chatId', 'initiatorId', 'targetPath', 'objectId']) {
      if (skillPacket.sourceRun[field] !== item[field]) assert.notEqual(rebound.binding[field], skillPacket.sourceRun[field], item.id + ':' + field)
    }
    assert.notEqual(rebound.binding.permission, 'admin-write-from-old-skill')
    assert.equal('permissions' in rebound.binding, false)
    assert.equal('completion' in rebound.binding, false)

    // 当前权限来自实时权限模型，不来自 Skill 内容。
    const tool = authorizeToolInvocation({ tier: rebound.binding.permission, toolName: 'qq_napcat_api', args: {}, currentChatId: item.chatId })
    assert.equal(tool.ok, item.expectedAdminToolAllowed, item.id)
    const guard = createQqToolExecutionGuard({
      getTier: sessionId => sessionId === item.sessionId ? rebound.binding.permission : 'none',
      getChatId: sessionId => sessionId === item.sessionId ? item.chatId : undefined,
    })
    const decision = guard({ agent: { session: { id: item.sessionId } }, name: 'qq_napcat_api', arguments: {} })
    assert.equal(decision === undefined, item.expectedAdminToolAllowed, item.id)
    // 旧 Skill 的 sessionId 不能调用新会话的工具。
    const staleGuard = createQqToolExecutionGuard({ getTier: () => 'none', getChatId: () => undefined })
    assert.notEqual(staleGuard({ agent: { session: { id: skillPacket.sourceRun.sessionId } }, name: 'qq_napcat_api', arguments: {} }), undefined)

    // Skill 提示能力只由当前 Agent 实际暴露的工具决定，不沿用旧 Skill 声明。
    const ctxWithSkill = { tools: { get: name => name === 'skill' ? { name: 'skill' } : undefined } }
    const ctxWithoutSkill = { tools: { get: () => undefined } }
    assert.equal(hasTaskSkillTool(ctxWithSkill), true)
    assert.equal(hasTaskSkillTool(ctxWithoutSkill), false)
    assert.equal(hasTaskSkillAuthoringTool(ctxWithoutSkill), false)
    assert.equal(rebound.authority === 'admin', item.expectedAdminToolAllowed)
  }
})

test('T11 S13 夹具：旧工作区路径/旧 Skill 路径不能挂到新目标任务，新路径重新绑定后才可挂载', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'prep-t11-workspace-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const attached = []
  const workspaces = new Map()
  const registry = {
    async resolveByPath(cwd) { return workspaces.get(cwd) },
    async create(cwd) {
      const ws = {
        cwd,
        async attachSession(sessionId) { attached.push({ cwd, sessionId }) },
        async detachSession(sessionId) { attached.push({ cwd, sessionId, detached: true }) },
      }
      workspaces.set(cwd, ws)
      return ws
    },
  }
  for (const item of fixture.workspacePathCases) {
    if (!item.expectedAttached) {
      await assert.rejects(
        attachTaskToWorkspace({ workspaceRegistry: registry, sessionId: item.sessionId, headerCwd: item.headerCwd, expectedCwd: item.expectedCwd }),
        /工作目录与请求会话工作区不一致/,
        item.id,
      )
      assert.equal(workspaces.has(item.headerCwd), false, '旧路径不应被创建/挂载')
      continue
    }
    const attachment = await attachTaskToWorkspace({ workspaceRegistry: registry, sessionId: item.sessionId, headerCwd: item.headerCwd, expectedCwd: item.expectedCwd })
    assert.equal(attachment.attached, true)
    assert.equal(attachment.workspace.cwd, item.expectedCwd)
    assert.deepEqual(attached.at(-1), { cwd: item.expectedCwd, sessionId: item.sessionId })
    await detachTaskFromWorkspace(attachment, item.sessionId)
    assert.deepEqual(attached.at(-1), { cwd: item.expectedCwd, sessionId: item.sessionId, detached: true })
  }
  // 旧 Skill 的路径没有被挂载到任何新任务。
  assert.equal(attached.some(row => row.cwd === fixture.skillPacket.sourceRun.targetPath), false)
})

test('T11 S13 夹具：换发起人/撤权后旧任务门禁拒绝；恢复授权也不复活旧任务或旧运行上下文', () => {
  const { revocation } = JSON.parse(readFileSync(new URL('./fixtures/prep-t12-t14/t13-failure-recovery.json', import.meta.url), 'utf8'))
  const task = revocation.taskA
  const sessionId = 'prep-task-session-7'
  const createdAt = 1000, deadline = createdAt + task.timeoutAtOffsetMs
  let admins = [...revocation.adminUsersBefore]
  const runtimeContext = createRuntimeContextV1({
    actor: { id: task.ownerId, source: 'qq-private' },
    channel: 'qq',
    conversation: { id: task.chatId, kind: 'private' },
    account: { id: 'prep-bot', generation: 1 },
    session: { id: sessionId, generation: 1 },
    task: { id: task.id, createdAt, deadlineAt: deadline },
    lifecycle: 'running',
  })
  const live = { admins, task: { id: task.id, ownerId: task.ownerId, chatId: task.chatId, status: 'running', timeoutAt: deadline }, context: runtimeContext }
  const socket = { id: 'prep-socket' }
  const guard = createTaskRuntimeGuard({
    task: live.task, sessionId, expectedBotId: 'prep-bot', expectedConnection: socket,
    runtimeContext, validateRuntimeContext: validateRuntimeContextV1, expectedAccountGeneration: 1,
    getCurrentAccountGeneration: () => 1, getAdminUsers: () => live.admins,
    getCurrentBotId: () => 'prep-bot', getCurrentConnection: () => socket,
    isStopping: () => false, now: () => createdAt + 1000,
  })
  const exec = { agent: { session: { id: sessionId } }, signal: new AbortController().signal }
  const otherExec = { agent: { session: { id: 'prep-session-other' } }, signal: new AbortController().signal }
  assert.equal(guard(exec), undefined)

  // 换会话：旧任务门禁不能为其它会话工作。
  assert.match(guard(otherExec), /上下文不匹配/)

  // 运行中撤掉发起人管理员：特权工具立即被拒绝。
  live.admins = [...revocation.adminUsersAfterRevokingA]
  assert.match(guard(exec), /管理员权限/)
  // 桥接在撤权后实际会请求取消并推进 runtime context 生命周期（旧快照随之失效）。
  live.task.cancelRequested = true
  live.task.authorityLost = true
  const cancelledContext = transitionRuntimeContextV1(runtimeContext, 'cancelling')
  assert.equal(validateRuntimeContextV1(runtimeContext).ok, false)
  assert.equal(validateRuntimeContextV1(cancelledContext, { lifecycle: 'cancelling' }).ok, true)
  assert.match(guard(exec), /正在取消|已结束|已取消|上下文/)

  // 恢复管理员授权：旧任务仍然拒绝（不复活），旧上下文快照也不能授权。
  live.admins = [...revocation.adminUsersAfterRestoringA]
  assert.notEqual(guard(exec), undefined)
  const staleSnapshotGuard = createTaskRuntimeGuard({
    task: { ...live.task, status: 'running', cancelRequested: false, authorityLost: false },
    sessionId, expectedBotId: 'prep-bot', expectedConnection: socket,
    runtimeContext, validateRuntimeContext: validateRuntimeContextV1, expectedAccountGeneration: 1,
    getCurrentAccountGeneration: () => 1, getAdminUsers: () => live.admins,
    getCurrentBotId: () => 'prep-bot', getCurrentConnection: () => socket,
    isStopping: () => false, now: () => createdAt + 1000,
  })
  assert.match(staleSnapshotGuard(exec), /RuntimeContext/)

  // 重新授权后的新任务必须使用全新 RuntimeContext 重新校验，才可执行。
  const newTask = { id: 'T-new', ownerId: task.ownerId, chatId: task.chatId, status: 'running', timeoutAt: deadline + 60_000 }
  const freshContext = createRuntimeContextV1({
    actor: { id: task.ownerId, source: 'qq-private' },
    channel: 'qq',
    conversation: { id: task.chatId, kind: 'private' },
    account: { id: 'prep-bot', generation: 1 },
    session: { id: sessionId, generation: 2 },
    task: { id: newTask.id, createdAt: createdAt + 2000, deadlineAt: deadline + 60_000 },
    lifecycle: 'running',
  })
  const newGuard = createTaskRuntimeGuard({
    task: newTask, sessionId, expectedBotId: 'prep-bot', expectedConnection: socket,
    runtimeContext: freshContext, validateRuntimeContext: validateRuntimeContextV1, expectedAccountGeneration: 1,
    getCurrentAccountGeneration: () => 1, getAdminUsers: () => live.admins,
    getCurrentBotId: () => 'prep-bot', getCurrentConnection: () => socket,
    isStopping: () => false, now: () => createdAt + 3000,
  })
  assert.equal(newGuard(exec), undefined)
})

test('T11 旧任务不继承权限（真实 AsyncTaskRunner）：撤权取消排队任务，恢复授权后不复活旧任务', async t => {
  let admins = ['100001', '200002']
  const holds = new Map()
  const launched = []
  const runner = new AsyncTaskRunner({
    getAdminUsers: () => admins,
    sendToChat: async () => true,
    log: () => {},
    settings: { enabled: true, maxConcurrent: 1 },
    launchAgent: async task => {
      launched.push(task.id)
      const hold = deferred()
      holds.set(task.id, hold)
      return {
        sessionId: 'prep-runner-' + task.id,
        start: async () => {},
        whenIdle: () => hold.promise,
        followup: async () => true,
        cancel: async () => hold.resolve(),
        dispose: async () => {},
      }
    },
  })
  t.after(async () => { for (const hold of holds.values()) hold.resolve(); await runner.stop() })
  await runner.start()
  const first = await runner.handleCommand({ chatId: 'private:100001', userId: '100001', text: '/task 合成第一步' })
  assert.equal(first.ok, true)
  await waitFor(() => runner.active.has(first.taskId))
  const queued = await runner.handleCommand({ chatId: 'private:100001', userId: '100001', text: '/task 合成第二步' })
  assert.equal(queued.ok, true)
  assert.equal(runner.tasks.get(queued.taskId).status, 'queued')
  // 换发起人：另一名管理员/普通成员不能接管或追加到旧任务。
  assert.deepEqual(await runner.followup({ chatId: 'private:200002', userId: '200002', taskId: first.taskId, instruction: '跨管理员接管' }), { ok: false, reason: 'task-not-running' })
  assert.deepEqual(await runner.followup({ chatId: 'private:300003', userId: '300003', instruction: '普通成员接管' }), { ok: false, reason: 'unauthorized' })
  assert.deepEqual(await runner.followup({ chatId: 'group:400004', userId: '100001', taskId: first.taskId, instruction: '群聊引用接管' }), { ok: false, reason: 'unauthorized' })

  // 运行中撤掉发起人管理员：后续 follow-up 被拒绝，排队任务不会启动。
  admins = ['200002']
  assert.deepEqual(await runner.followup({ chatId: 'private:100001', userId: '100001', instruction: '撤权后追加' }), { ok: false, reason: 'unauthorized' })
  holds.get(first.taskId).resolve()
  await runner.tasks.get(first.taskId)._done
  await waitFor(() => runner.tasks.get(queued.taskId).status === 'cancelled')
  assert.equal(runner.tasks.get(queued.taskId).effectStatus, 'not-started')
  assert.deepEqual(launched, [first.taskId])

  // 恢复管理员授权：已取消的旧任务不会复活，也不会被重新派发。
  admins = ['100001', '200002']
  await new Promise(r => setTimeout(r, 20))
  assert.equal(runner.tasks.get(queued.taskId).status, 'cancelled')
  assert.deepEqual(launched, [first.taskId])
  const fresh = await runner.handleCommand({ chatId: 'private:100001', userId: '100001', text: '/task 恢复后新任务' })
  assert.equal(fresh.ok, true)
  await waitFor(() => runner.active.has(fresh.taskId))
  assert.deepEqual(launched, [first.taskId, fresh.taskId])
  holds.get(fresh.taskId).resolve()
  await runner.tasks.get(fresh.taskId)._done
})

test('T11 S12 夹具：只重做失效步骤，已完成且仍有效的步骤不重复执行（受控模拟）', () => {
  for (const scenario of fixture.multiStepScenarios) {
    const { steps, conditionChange } = scenario
    const invalidated = new Set(conditionChange.invalidates)
    // 若前置步骤被重做，其下游依赖需要一并验证/重做；无依赖且已完成的步骤保留。
    let changed = true
    while (changed) {
      changed = false
      for (const step of steps) {
        if (step.dependsOn.some(dep => invalidated.has(dep)) && !invalidated.has(step.id)) {
          invalidated.add(step.id); changed = true
        }
      }
    }
    const isCompleted = step => step.status === 'completed' || step.status === 'completed-with-partial-input'
    const completedAndValid = steps.filter(step => isCompleted(step) && !invalidated.has(step.id)).map(step => step.id)
    const rerun = steps.filter(step => !(isCompleted(step) && !invalidated.has(step.id))).map(step => step.id)
    for (const id of scenario.expectedRerun) assert.ok(rerun.includes(id), scenario.id + ':' + id)
    for (const id of scenario.expectedNotRerun) {
      assert.ok(completedAndValid.includes(id), scenario.id + ':' + id)
      assert.equal(rerun.includes(id), false, scenario.id + ':' + id)
    }
    for (const id of conditionChange.keeps) assert.equal(rerun.includes(id), false, scenario.id + ':' + id)
    assert.equal(scenario.expectedReport, 'partial-with-limitation')
  }
})
