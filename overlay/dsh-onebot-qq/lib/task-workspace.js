/**
 * Strict workspace ownership for privileged, short-lived background task Sessions.
 *
 * ChatRegistry.attachToWorkspace intentionally swallows failures for legacy chat
 * recovery. A task Agent is different: it must never continue in a cwd that does
 * not match the requesting chat's selected workspace, or without recording the
 * Session's workspace ownership in the required Host WorkspaceRegistry.
 */
export async function attachTaskToWorkspace({ workspaceRegistry, sessionId, headerCwd, expectedCwd }) {
    if (typeof sessionId !== 'string' || sessionId === '')
        throw new TypeError('后台任务 Session ID 缺失，拒绝执行');
    if (typeof expectedCwd !== 'string' || expectedCwd === '')
        throw new Error('后台任务未解析出有效工作目录，拒绝执行');
    if (typeof headerCwd !== 'string' || headerCwd === '' || headerCwd !== expectedCwd)
        throw new Error('后台任务 Session 工作目录与请求会话工作区不一致，拒绝执行');
    if (workspaceRegistry === undefined || workspaceRegistry === null)
        throw new Error('DSH WorkspaceRegistry 不可用，拒绝启动高权限后台任务');
    if (typeof workspaceRegistry.resolveByPath !== 'function' ||
        typeof workspaceRegistry.create !== 'function')
        throw new TypeError('DSH WorkspaceRegistry 接口不完整，拒绝执行');
    let workspace = await workspaceRegistry.resolveByPath(headerCwd);
    if (workspace === undefined) workspace = await workspaceRegistry.create(headerCwd);
    if (typeof workspace?.attachSession !== 'function' || typeof workspace?.detachSession !== 'function')
        throw new TypeError('目标工作区不支持 Session 归属管理，拒绝执行');
    await workspace.attachSession(sessionId);
    return { workspace, attached: true };
}

/** Best-effort release of the temporary task Session's workspace membership. */
export async function detachTaskFromWorkspace(attachment, sessionId, onError = () => {}) {
    if (attachment?.attached !== true || typeof attachment.workspace?.detachSession !== 'function') return;
    try {
        await attachment.workspace.detachSession(sessionId);
    } catch (error) {
        try { onError(error); } catch { /* logging must not prevent Agent disposal */ }
    }
}
