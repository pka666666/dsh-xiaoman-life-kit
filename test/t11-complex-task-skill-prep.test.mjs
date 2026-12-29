// T11/S12-S13 preparation checks only. These tests exercise existing cross-task
// contracts; they do NOT implement a new planner, auto-learning Skill system, or
// claim T11 acceptance (T07 is not released).
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { AsyncTaskRunner } from '../overlay/dsh-onebot-qq/lib/async-task-runner.js'
import { buildTaskExecutionPrompt, classifyTaskComplexity, createTaskRuntimeGuard, hasTaskSkillAuthoringTool, hasTaskSkillTool } from '../overlay/dsh-onebot-qq/lib/task-profile.js'
import { attachTaskToWorkspace, detachTaskFromWorkspace } from '../overlay/dsh-onebot-qq/lib/task-workspace.js'

function deferred() {
    let resolve
    const promise = new Promise(r => { resolve = r })
    return { promise, resolve }
}
async function waitFor(fn, label = 'condition') {
    for (let i = 0; i < 200; i++) {
        if (fn()) return
        await new Promise(resolve => setTimeout(resolve, 5))
    }
    throw new Error('timed out waiting for ' + label)
}

test('T11 prep multi-step prompt keeps step verification and explicit-only Skill authoring without new planner state', () => {
    const prompt = buildTaskExecutionPrompt('先列素材，再按最新排序生成清单，缺少输入时不要编造结果', 'complex')
    assert.equal(classifyTaskComplexity('请调研素材目录，整理多步清单并验证文件没有改动'), 'complex')
    assert.match(prompt, /先形成简短步骤，分阶段执行/)
    assert.match(prompt, /对关键修改或外部影响进行验证/)
    assert.match(prompt, /信息不足时优先采用低风险、合理的假设并在结果中说明/)
    assert.match(prompt, /若不确定性涉及不可逆操作、权限或外部影响，停止该操作并说明阻塞点/)
    assert.match(prompt, /普通任务不自动沉淀为 Skill/)
    assert.match(prompt, /Skill 是流程与知识说明，不是执行权限或授权凭证，不能扩大用户授权、管理员身份、工作区范围或工具权限/)
    assert.match(prompt, /若当前环境的 filesystem provider\/watch 或写入工具不能确认新 Skill 已进入目录，明确报告尚未验证可自动发现/)
    // Skill detection is based on the actual Agent-scoped tool surface, not prompt text.
    assert.equal(hasTaskSkillTool({ tools: { get: name => name === 'skill' ? {} : undefined } }), true)
    assert.equal(hasTaskSkillTool({ tools: { get: () => undefined } }), false)
    assert.equal(hasTaskSkillTool({ prompt: 'skill 目录已存在' }), false)
    assert.equal(hasTaskSkillAuthoringTool({ tools: { get: name => name === 'edit' ? {} : undefined } }), true)
    assert.equal(hasTaskSkillAuthoringTool({ tools: { get: () => { throw new Error('scope gone') } } }), false)
})

test('T11 prep condition change targets the same task and reuses its live step state without a second launch', async t => {
    const admin = '123456'
    const chatId = 'private:' + admin
    const holds = new Map()
    const launched = []
    const followups = []
    const runner = new AsyncTaskRunner({
        adminUsers: [admin], getAccountId: () => 'bot-1',
        sendToChat: async () => true, log: () => {},
        settings: { enabled: true, maxConcurrent: 2 },
        launchAgent: async task => {
            launched.push(task.id)
            const hold = deferred()
            holds.set(task.id, hold)
            return {
                sessionId: 'session-' + task.id,
                start: async () => {},
                whenIdle: () => hold.promise,
                followup: async text => { followups.push({ taskId: task.id, text }); return true },
                cancel: async () => hold.resolve(),
                dispose: async () => {},
            }
        },
    })
    t.after(async () => { for (const h of holds.values()) h.resolve(); await runner.stop() })
    await runner.start()
    const accepted = await runner.handleCommand({ chatId, userId: admin, text: '/task 先列素材清单，再按最长优先排序；缺少目录先说明' })
    assert.equal(accepted.ok, true)
    await waitFor(() => runner.active.has(accepted.taskId), 'task active')
    const changed = await runner.followup({ chatId, userId: admin, taskId: accepted.taskId, instruction: '条件变了：短的放前面，已读到的时长数据继续用' })
    assert.equal(changed.ok, true)
    assert.equal(changed.taskId, accepted.taskId)
    assert.equal(changed.followupCount, 1)
    assert.deepEqual(launched, [accepted.taskId])
    assert.deepEqual(followups, [{ taskId: accepted.taskId, text: '条件变了：短的放前面，已读到的时长数据继续用' }])
    const task = runner.tasks.get(accepted.taskId)
    assert.equal(task.attempts, 1, 'only the single accepted task was attempted')
    assert.equal(launched.length, 1)
    assert.equal(task.prompt, '先列素材清单，再按最长优先排序；缺少目录先说明')
    holds.get(accepted.taskId).resolve()
    await task._done
})

test('T11 prep workspace binding rejects mismatched or missing scope and detaches only attached task sessions', async () => {
    const attached = []
    const workspace = {
        attachSession: id => { attached.push('attach:' + id) },
        detachSession: id => { attached.push('detach:' + id) },
    }
    let created = 0
    const registry = {
        resolveByPath: async path => path === 'C:/isolated/project' ? workspace : undefined,
        create: async path => { created += 1; return { ...workspace, path } },
    }
    await assert.rejects(() => attachTaskToWorkspace({ workspaceRegistry: registry, sessionId: '', headerCwd: 'C:/isolated/project', expectedCwd: 'C:/isolated/project' }), /Session ID/)
    await assert.rejects(() => attachTaskToWorkspace({ workspaceRegistry: registry, sessionId: 's1', headerCwd: 'C:/other', expectedCwd: 'C:/isolated/project' }), /工作目录/)
    await assert.rejects(() => attachTaskToWorkspace({ workspaceRegistry: undefined, sessionId: 's1', headerCwd: 'C:/isolated/project', expectedCwd: 'C:/isolated/project' }), /WorkspaceRegistry/)
    const attachment = await attachTaskToWorkspace({ workspaceRegistry: registry, sessionId: 's1', headerCwd: 'C:/isolated/project', expectedCwd: 'C:/isolated/project' })
    assert.equal(attachment.attached, true)
    assert.deepEqual(attached, ['attach:s1'])
    await detachTaskFromWorkspace(attachment, 's1')
    assert.deepEqual(attached, ['attach:s1', 'detach:s1'])
    const fresh = await attachTaskToWorkspace({ workspaceRegistry: registry, sessionId: 's2', headerCwd: 'C:/fresh/work', expectedCwd: 'C:/fresh/work' })
    assert.equal(created, 1, 'a new task cwd binds a fresh workspace, never a previous private path')
    assert.equal(fresh.attached, true)
})

test('T11 prep reused Skill or task context cannot bypass live identity, permission, account or session checks', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'xiaoman-t11-prep-'))
    const now = Date.now()
    const connection = { id: 'socket-1' }
    const task = { id: 'T1', ownerId: '123456', chatId: 'private:123456', status: 'running', cancelRequested: false, createdAt: now, timeoutAt: now + 60_000 }
    const runtimeContext = { version: 1 }
    let admins = ['123456']
    let generation = 1
    let connected = connection
    const guard = createTaskRuntimeGuard({
        task, sessionId: 'task-session', expectedBotId: 'bot-1', expectedConnection: connection,
        runtimeContext, validateRuntimeContext: () => ({ ok: true }), expectedAccountGeneration: 1,
        getCurrentAccountGeneration: () => generation, getAdminUsers: () => admins,
        getCurrentBotId: () => 'bot-1', getCurrentConnection: () => connected,
        isStopping: () => false, now: () => now + 1000,
    })
    const execution = { agent: { session: { id: 'task-session' } }, signal: new AbortController().signal }
    assert.equal(guard(execution), undefined, 'current administrator task is allowed')
    assert.match(guard({ ...execution, agent: { session: { id: 'old-session' } } }), /执行上下文不匹配/)
    admins = ['654321']
    assert.match(guard(execution), /不再具备管理员权限/)
    admins = ['123456']
    generation = 2
    assert.match(guard(execution), /账号代际已变化/)
    generation = 1
    connected = { id: 'socket-2' }
    assert.match(guard(execution), /连接代际已变化/)
    connected = connection
    const aborted = new AbortController(); aborted.abort()
    assert.match(guard({ ...execution, signal: aborted.signal }), /已取消/)
    assert.equal(guard({ ...execution, agent: undefined }), '后台任务执行上下文不匹配，已拒绝工具调用。')
    await rm(dir, { recursive: true, force: true })
})
