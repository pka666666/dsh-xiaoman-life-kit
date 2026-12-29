/**
 * Advisory task sizing only. The model, not this classifier, chooses tools,
 * Skills, and any available executor after understanding the actual request.
 */
const COMPLEX_SCOPE = /(?:全面|深入|详细|研究|调研|分析|比较|评估|审查|审计|排查|设计|规划|实现|修复|重构|迁移|部署|发布|安装|卸载|删除|清空|覆盖|修改|编辑|写入|创建|生成|备份|恢复|权限|管理员|账号|密码|密钥|数据库|代码|仓库|项目|配置|注册表|转账|付款|购买|法律|医疗|投资|财务|隐私|安全)/;

export function classifyTaskComplexity(prompt) {
    const value = String(prompt ?? '').trim();
    if (value.length <= 260 && !COMPLEX_SCOPE.test(value)) return 'standard';
    return 'complex';
}

export function buildTaskExecutionPrompt(prompt, mode = 'standard') {
    const common = '保持小满与 QQ 主会话一致的身份，并自然沿用 LifeVoiceContext 中由真实经历沉淀的表达习惯；任务场景可以更简洁，但不要把个人风格压成固定话术。当前是任务执行场景，不要把执行过程演成角色扮演，也不要寒暄或输出过程旁白。首次规划允许投入足够思考时间，先把目标、验收条件、约束、风险及可用能力理解清楚，并完成一次聚焦的全局判断；不必为了追求首轮极短而仓促选择。进入执行后，以真实结果驱动局部调整，不反复从头做全局规划。随后检查当前 Agent 实际可见的工具与 Skill 目录；是否调用 Skill、使用哪个 Skill 或执行器，由你根据任务目标、能力匹配和风险自行决定，不由关键词分级替你决定。若当前会话提供了 Skill 目录，把它只当作索引：任务明确匹配一个或多个技能时，先用精确名称调用 skill 工具加载完整说明，不得只凭目录摘要猜测技能流程；加载后再按技能说明执行。DSH 的 Skill 目录由 agent/pre-step 自动注入，目录摘要不是正文；不要要求用户手动粘贴已有 Skill。若用户明确要求创建或修改 Skill，才进入轻量 Skill 编写流程：先确认当前 Agent 有实际可用的文件写入/编辑工具和可发现的 Skill 根目录，优先使用项目 .dsh/skills，其次 .agents/skills；按 <name>/SKILL.md 目录包格式编写，YAML frontmatter 至少包含合法的 name 和 description，正文只写可复用的操作步骤、判断条件和验证方法；写入后重新读取文件并检查 frontmatter、路径和正文。若当前环境的 filesystem provider/watch 或写入工具不能确认新 Skill 已进入目录，明确报告尚未验证可自动发现，不得假称已可调用。普通任务不自动沉淀为 Skill，不覆盖已有 Skill，也不自行创建或发布 Skill。Skill 是流程与知识说明，不是执行权限或授权凭证，不能扩大用户授权、管理员身份、工作区范围或工具权限，也不能覆盖系统约束和用户目标；实际文件、命令、网络及外部操作仍必须通过当前真实可用且已授权的工具完成，必要时再由你调用合适的执行器。若没有 Skill 目录/skill 工具或没有匹配技能，不要猜名称、不要声称已加载，直接根据实际工具选择执行路径。选定路径后直接推进，依据真实工具结果决定下一步，避免每一步都重新长篇规划或重复确认。信息不足时优先采用低风险、合理的假设并在结果中说明；若不确定性涉及不可逆操作、权限或外部影响，停止该操作并说明阻塞点。完成后只给适合发回 QQ 的结果；不得假装完成未执行的操作。'
    const guidance = mode === 'complex'
        ? '这是一个复杂任务：先形成简短步骤，分阶段执行；对关键修改或外部影响进行验证，遇到不确定性明确说明，不要为了速度跳过安全检查。'
            : '这是一个普通任务：只规划完成目标所需的步骤，执行后核对关键结果，不要扩展用户没有要求的工作。';
    return common + '\n' + guidance + '\n\n任务内容：\n' + String(prompt ?? '').trim();
}

/**
 * Check the actual Agent-scoped DSH tool view after its preset has mounted.
 * A Skill catalog is useful only when the model-facing loader is visible.
 */
export function hasTaskSkillTool(agentCtx) {
    try {
        return typeof agentCtx?.tools?.get === 'function' && agentCtx.tools.get('skill') !== undefined;
    } catch {
        return false;
    }
}

/** Check whether the Agent exposes a real filesystem authoring tool for explicit Skill creation. */
export function hasTaskSkillAuthoringTool(agentCtx) {
    try {
        return typeof agentCtx?.tools?.get === 'function' &&
            (agentCtx.tools.get('write') !== undefined || agentCtx.tools.get('edit') !== undefined);
    } catch {
        return false;
    }
}

export async function resolveTaskAgentPreset(presets, { taskPreset, chatPreset } = {}) {
    const explicitTaskPreset = typeof taskPreset === 'string' ? taskPreset.trim() : '';
    const configuredChatPreset = typeof chatPreset === 'string' ? chatPreset.trim() : '';
    if (presets === undefined || presets === null) {
        if (explicitTaskPreset !== '') throw new Error('已配置后台任务专用预设，但 DSH agentPresets 服务不可用');
        return undefined;
    }
    const wanted = explicitTaskPreset || configuredChatPreset || presets.defaultId;
    const resolved = await presets.resolve(wanted);
    if (resolved?.broken) throw new Error('后台任务预设不可用：' + resolved.broken);
    if (typeof resolved?.id !== 'string' || resolved.id === '') throw new Error('后台任务预设解析结果无效');
    return resolved.id;
}

/**
 * Per-Agent DSH tool guard for explicit QQ /task sessions.
 * Revalidates the authenticated origin on every tool dispatch.
 */
export function createTaskRuntimeGuard({
    task, sessionId, expectedBotId, expectedConnection, runtimeContext, validateRuntimeContext, expectedAccountGeneration, getCurrentAccountGeneration, getAdminUsers, getCurrentBotId, getCurrentConnection, isStopping,
    now = () => Date.now(), origin = task,
} = {}) {
    // Capture identity once. Lifecycle and administrator policy remain live.
    const taskId = origin?.id;
    const ownerId = String(origin?.ownerId ?? '').trim();
    const chatId = String(origin?.chatId ?? '');
    const initialDeadline = origin?.timeoutAt;
    return execution => {
        const actualSessionId = String(execution?.agent?.session?.id ?? '');
        if (!sessionId || actualSessionId !== String(sessionId))
            return '后台任务执行上下文不匹配，已拒绝工具调用。';
        if (execution?.signal?.aborted === true)
            return '后台任务已取消，已拒绝新的工具调用。';
        try { if (typeof isStopping === 'function' && isStopping()) return '宿主正在停止，已拒绝后台任务工具调用。'; }
        catch { return '无法确认后台任务生命周期，已拒绝工具调用。'; }
        if (task?.status !== 'running' || task.cancelRequested === true)
            return '后台任务已结束或正在取消，已拒绝工具调用。';
        // The validator is policy code: if it throws or returns a malformed
        // decision, deny the dispatch instead of propagating an exception
        // into DSH's guard loop or the 500ms authority watcher.
        let context;
        try {
            context = typeof validateRuntimeContext === 'function' ? validateRuntimeContext(runtimeContext, {
                channel: 'qq', actorId: ownerId, conversationId: chatId, sessionId,
                accountId: expectedBotId, accountGeneration: expectedAccountGeneration,
                taskId, lifecycle: 'running',
            }) : { ok: false, reason: 'validator-unavailable' };
        } catch {
            return '后台任务权限校验异常，已拒绝工具调用。';
        }
        if (context?.ok !== true) return '后台任务 RuntimeContext 校验失败（' + (context?.reason ?? 'invalid-result') + '），已拒绝工具调用。';
        if (!taskId || task.id !== taskId || String(task.ownerId ?? '').trim() !== ownerId ||
            task.chatId !== chatId || !/^\d+$/.test(ownerId) || chatId !== 'private:' + ownerId)
            return '后台任务来源身份不匹配，已拒绝工具调用。';
        let admins;
        try { admins = typeof getAdminUsers === 'function' ? getAdminUsers() : undefined; }
        catch { return '无法确认当前管理员名单，已拒绝工具调用。'; }
        if (!Array.isArray(admins) || !admins.map(String).includes(ownerId))
            return '任务发起人已不再具备管理员权限，已拒绝工具调用。';
        const expected = String(expectedBotId ?? '').trim();
        let current;
        try { current = String(typeof getCurrentBotId === 'function' ? getCurrentBotId() ?? '' : '').trim(); }
        catch { return '无法确认当前 QQ 账号，已拒绝工具调用。'; }
        if (!expected || current !== expected)
            return 'QQ 账号身份已变化，已拒绝后台任务工具调用。';
        let activeConnection;
        try { activeConnection = typeof getCurrentConnection === 'function' ? getCurrentConnection() : undefined; }
        catch { return '无法确认 QQ 连接代际，已拒绝后台任务工具调用。'; }
        if (!expectedConnection || activeConnection !== expectedConnection)
            return 'QQ 连接代际已变化，已拒绝后台任务工具调用。';
        let activeGeneration;
        try { activeGeneration = typeof getCurrentAccountGeneration === 'function' ? getCurrentAccountGeneration() : undefined; }
        catch { return '无法确认 QQ 账号代际，已拒绝后台任务工具调用。'; }
        if (!Number.isSafeInteger(expectedAccountGeneration) || expectedAccountGeneration < 1 || activeGeneration !== expectedAccountGeneration)
            return 'QQ 账号代际已变化，已拒绝后台任务工具调用。';
        const deadline = task.timeoutAt;
        let timestamp;
        try { timestamp = Number(now()); } catch { return '无法确认后台任务期限，已拒绝工具调用。'; }
        if (!Number.isFinite(initialDeadline) || !Number.isFinite(deadline) ||
            !Number.isFinite(timestamp) || deadline <= 0 || deadline > initialDeadline)
            return '无法确认后台任务期限，已拒绝工具调用。';
        if (timestamp >= deadline)
            return '后台任务已超过执行期限，已拒绝工具调用。';
        return undefined;
    };
}
