/**
 * 本机补丁 2026-12-28：QQ 群会话写句柄占用自检/自愈（hot reload 后遗留的旧实例/孤儿 Agent）。
 *
 * 背景：dsh-onebot 为每个 QQ 会话持有一个宿主 Agent（agents.resume/create 返回的
 * handle，底层是 DSH session-persistence 的写句柄）。正常热重载时 Cordis 会先
 * dispose 旧插件 fiber，旧 bridge.stop()/registry.stop() 逐个 await chat.dispose()
 * 释放 Agent 和写句柄。如果某个旧实例在恢复群会话的过程中被卸载，或某个旧 fiber
 * 没被完整卸载，它名下的 Agent 会留在宿主全局 ctx.agents 里（status=idle）并继续
 * 占着 session 写句柄；新实例 resume 同一 session 就得到 SessionAlreadyOwnedError
 * （用户可见文案见 bridge.js WRITE_HANDLE_OWNED_NOTICE）。
 *
 * 这里只做进程内、限定范围的收尾，在新实例恢复会话之前执行：
 *  1) 只针对 Cordis runtime 名严格等于 'dsh-onebot' 的其它 fiber（!= 当前 fiber），
 *     调用它们自己的 dispose() 并等待 inertia 落定（有超时）。不碰名字里含 onebot
 *     的其它插件（例如 OnebotSettingsRemote）。
 *  2) 处理仍登记在宿主 ctx.agents 的 onebot-* 孤儿 Agent（当前实例的 bridge 尚未
 *     start，所以此刻存在的 onebot-* Agent 全是旧实例遗留）。不伪造句柄、不删会话
 *     文件：调用宿主 agent-loop 自己登记在 loopCtx 上的 `agentLoop.scope(<id>)`
 *     effect disposer，由它执行原生 teardown（cancel → whenIdle → scope.dispose →
 *     data.close() 释放写锁 → 从 agents registry detach）。这就是正常 dispose 走的
 *     同一条清理链，只是旧 handle 的引用已丢、由本插件帮忙触发。
 * 只往 media/onebot/reload-doctor.log 追加会话 id / 状态 / effect 标签等元数据
 * （不含消息正文、配置密钥）。全程 try/catch，自愈失败也不阻塞挂载。
 */
import { appendFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';

const EFFECT_META = Symbol.for('cordis.effect');

function stamp() {
    return new Date().toISOString();
}
function describeValue(v) {
    if (v === undefined) return 'undefined';
    if (v === null) return 'null';
    try { return String(v); } catch { return '?'; }
}
function withTimeout(promise, ms) {
    let timer;
    try {
        return Promise.race([
            Promise.resolve(promise).then(() => true, () => false),
            new Promise((resolve) => { timer = setTimeout(() => resolve(false), ms); }),
        ]);
    }
    finally {
        if (timer !== undefined) timer.unref?.();
    }
}

function snapshotAgents(ctx) {
    try {
        const agents = ctx?.agents;
        if (agents === undefined || typeof agents.list !== 'function') return { error: 'ctx.agents.list unavailable' };
        return agents.list().map((a) => {
            let phaseKind;
            try { phaseKind = a?.phase?.kind; } catch { phaseKind = '?'; }
            let ctxFiber;
            try { ctxFiber = a?.ctx?.fiber; } catch { ctxFiber = undefined; }
            return {
                id: describeValue(a?.id),
                status: describeValue(a?.status),
                phaseKind: describeValue(phaseKind),
                scopeCtxFiberUid: describeValue(ctxFiber?.uid),
                scopeCtxFiberState: describeValue(ctxFiber?.state),
            };
        });
    }
    catch (error) {
        return { error: describeValue(error?.message ?? error) };
    }
}

function onebotRuntimes(ctx) {
    const out = [];
    try {
        const registry = ctx?.registry;
        if (registry === undefined || typeof registry.values !== 'function') return out;
        for (const runtime of registry.values()) {
            // 严格全名：本插件 export const name = 'dsh-onebot'。不能用 /onebot/i，
            // 否则会误伤同一安装包里的 OnebotSettingsRemote 等伴生插件。
            if (runtime?.name === 'dsh-onebot') out.push(runtime);
        }
    }
    catch { /* registry inspect is best effort */ }
    return out;
}

function snapshotFibers(ctx) {
    const out = [];
    for (const runtime of onebotRuntimes(ctx)) {
        const fibers = Array.from(runtime?.fibers ?? []);
        out.push({ runtime: 'dsh-onebot', callback: describeValue(runtime?.callback?.name), fiberCount: fibers.length });
        for (const fiber of fibers) {
            let effects;
            try { effects = fiber?.getEffects?.()?.map((m) => describeValue(m?.label)); } catch { effects = undefined; }
            out.push({ isCurrent: fiber === ctx.fiber, uid: describeValue(fiber?.uid), state: describeValue(fiber?.state), hasInertia: fiber?.inertia !== undefined, effects });
        }
    }
    return out;
}

async function waitSettled(fiber, timeoutMs) {
    const deadline = Date.now() + timeoutMs;
    while (fiber?.inertia !== undefined && Date.now() < deadline) {
        await withTimeout(Promise.resolve(fiber.inertia).catch(() => undefined), Math.max(1, deadline - Date.now()));
    }
    return fiber?.inertia === undefined;
}

/** 找宿主 agent-loop 登记在 loopCtx 上的 effect disposer（按 label 精确匹配）。 */
function findEffectDisposers(fiber, exactLabel) {
    const found = [];
    let list;
    try { list = Array.from(fiber?._disposables ?? []); } catch { return found; }
    for (const wrapper of list) {
        try {
            if (typeof wrapper !== 'function') continue;
            const meta = wrapper[EFFECT_META];
            if (meta?.label === exactLabel) found.push(wrapper);
        }
        catch { /* skip */ }
    }
    return found;
}

/** 清掉旧实例遗留的 onebot-* Agent：走 agent-loop 原生 teardown 释放写句柄。 */
async function releaseOrphanOnebotAgents(ctx, note, timeoutMs) {
    let agents = [];
    try { agents = ctx.agents.list().filter((a) => /^onebot-/.test(describeValue(a?.id))); }
    catch (error) { note('list onebot agents failed: ' + describeValue(error?.message ?? error)); return; }
    if (agents.length === 0) { note('orphan onebot agents: none'); return; }
    for (const agent of agents) {
        const id = describeValue(agent.id);
        const loopFiber = agent?.loopCtx?.fiber;
        let labels = [];
        try { labels = Array.from(loopFiber?._disposables ?? []).map((d) => d?.[EFFECT_META]?.label).filter((l) => typeof l === 'string'); } catch { /* metadata only */ }
        note('orphan agent id=' + id + ' status=' + describeValue(agent?.status) + ' phase=' + describeValue(agent?.phase?.kind) + ' loopFiberUid=' + describeValue(loopFiber?.uid) + ' matchingEffects=' + JSON.stringify(labels.filter((l) => l.includes(id))));
        const label = 'agentLoop.scope(' + id + ')';
        const wrappers = findEffectDisposers(loopFiber, label);
        note('  disposers(' + label + ')=' + wrappers.length);
        for (const wrapper of wrappers) {
            let result;
            try { result = wrapper(); }
            catch (error) { note('  wrapper threw: ' + describeValue(error?.message ?? error)); continue; }
            const settled = await withTimeout(result, timeoutMs);
            note('  wrapper invoked: settled=' + settled + ' stillLive=' + (ctx.agents.get(id) !== undefined));
        }
        if (ctx.agents.get(id) !== undefined) {
            // 兜底：仅该 Agent 自己的 scope 清理（不触碰其它 Agent / 根 fiber）。正常不会走到这里。
            try {
                const r = agent?.scope?.dispose?.();
                if (r !== undefined) await withTimeout(r, timeoutMs);
            }
            catch (error) { note('  scope.dispose fallback error: ' + describeValue(error?.message ?? error)); }
        }
        note('  after release id=' + id + ' stillLive=' + (ctx.agents.get(id) !== undefined));
    }
}

/**
 * 释放同名旧插件 fiber + onebot-* 孤儿 Agent，等待其正常卸载。返回纯元数据行。
 * 绝不抛出到调用方。
 */
export async function releaseStaleOnebotFibers(ctx, options = {}) {
    const mediaDir = options.mediaDir;
    const log = typeof options.log === 'function' ? options.log : () => {};
    const timeoutMs = Number.isFinite(options.timeoutMs) ? options.timeoutMs : 5000;
    const lines = [];
    const note = (text) => { lines.push('[' + stamp() + '] ' + text); };
    try {
        note('--- hot-reload doctor begin: current uid=' + describeValue(ctx?.fiber?.uid) + ' state=' + describeValue(ctx?.fiber?.state));
        note('agents before: ' + JSON.stringify(snapshotAgents(ctx)));
        const before = snapshotFibers(ctx);
        note('dsh-onebot fibers before: ' + JSON.stringify(before));
        let stale = [];
        try {
            for (const runtime of onebotRuntimes(ctx)) {
                for (const fiber of Array.from(runtime?.fibers ?? [])) {
                    if (fiber !== ctx.fiber) stale.push(fiber);
                }
            }
        }
        catch (error) {
            note('enumerate stale fibers failed: ' + describeValue(error?.message ?? error));
        }
        note('stale dsh-onebot fiber count=' + stale.length);
        for (const fiber of stale) {
            const label = 'stale fiber uid=' + describeValue(fiber?.uid) + ' state=' + describeValue(fiber?.state) + ' inertia=' + (fiber?.inertia !== undefined);
            let disposeResult;
            try { disposeResult = fiber.dispose(); }
            catch (error) { note(label + ' dispose threw: ' + describeValue(error?.message ?? error)); continue; }
            let settled = await withTimeout(disposeResult, timeoutMs);
            if (settled !== true) settled = await waitSettled(fiber, timeoutMs);
            note(label + ' after dispose: returned=' + describeValue(disposeResult === undefined ? 'undefined' : 'thenable') + ' settled=' + settled + ' uid=' + describeValue(fiber?.uid) + ' state=' + describeValue(fiber?.state) + ' inertia=' + (fiber?.inertia !== undefined));
        }
        await releaseOrphanOnebotAgents(ctx, note, timeoutMs);
        note('agents after: ' + JSON.stringify(snapshotAgents(ctx)));
        const after = snapshotFibers(ctx);
        note('dsh-onebot fibers after: ' + JSON.stringify(after));
        log('info', 'reload doctor: staleFibers=' + stale.length + ' summary=' + JSON.stringify(after));
    }
    catch (error) {
        note('doctor unexpected error: ' + describeValue(error?.stack ?? error));
    }
    finally {
        try {
            if (typeof mediaDir === 'string' && mediaDir !== '') {
                mkdirSync(mediaDir, { recursive: true });
                appendFileSync(join(mediaDir, 'reload-doctor.log'), lines.join('\n') + '\n', 'utf8');
            }
        }
        catch { /* diagnostic append never breaks startup */ }
    }
    return lines;
}
