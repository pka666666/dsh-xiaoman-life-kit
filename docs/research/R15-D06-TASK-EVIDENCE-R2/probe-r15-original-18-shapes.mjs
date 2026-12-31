#!/usr/bin/env node
/**
 * R15-D06-TASK-EVIDENCE-R2: original 18 R12-V11-PREP event shapes with
 * NEW-BEHAVIOR expectations (completion evidence / goal verification / timeout
 * unknown / missing callId separation).
 *
 * The event shapes (prompts, event sequences, fake handles, real temp files)
 * are preserved from docs/research/R12-V11-PREP/repro-r12-v11-prep.mjs at
 * commit 0587fd37d435f2786e8b93ccb1790623012bcec7. The old defect-reproduction
 * assertions remain unchanged in that fixture and are reported separately;
 * this file asserts the required post-fix behavior instead.
 *
 * SCOPE / LIMITS
 * - Reads the real overlay/dsh-onebot-qq/lib/async-task-runner.js from a
 *   caller-supplied path (read-only). Product code is NOT imported by copy or
 *   re-implemented here.
 * - Uses a controlled, scripted host (fake launchAgent handle + synthetic DSH
 *   session events + real temporary files) on the local machine. This is a
 *   synthetic reproduction, NOT a real Host / QQ / model acceptance test.
 * - Every temporary write stays inside an OS temp directory and is removed on
 *   exit. No message is sent over the network.
 *
 * USAGE
 *   node repro-r12-v11-prep.mjs --runner <path to async-task-runner.js> \
 *        [--candidate <label>] [--out <evidence.json>]
 *
 * Exit code 0 only when every recorded check matches the required new behavior.
 */
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));

function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i += 1) {
    const key = argv[i];
    if (key === '--runner') out.runner = argv[++i];
    else if (key === '--candidate') out.candidate = argv[++i];
    else if (key === '--out') out.out = argv[++i];
    else if (key === '--keep') out.keep = true;
    else throw new Error('未知参数: ' + key);
  }
  return out;
}

const args = parseArgs(process.argv.slice(2));
const runnerPath = resolve(args.runner || join(HERE, '../../../overlay/dsh-onebot-qq/lib/async-task-runner.js'));
const runnerText = await readFile(runnerPath, 'utf8');
const runnerSha256 = createHash('sha256').update(runnerText).digest('hex');
const { AsyncTaskRunner } = await import(pathToFileURL(runnerPath).href);

const OWNER = '10001';
const CHAT = 'private:' + OWNER;
const nowIso = () => new Date().toISOString();
const startedAtIso = nowIso();

// ---------------------------------------------------------------- helpers
function sha256(text) { return createHash('sha256').update(text).digest('hex'); }

async function withTemp(tag, fn) {
  const dir = await mkdtemp(join(tmpdir(), 'r12-v11-prep-' + tag + '-'));
  try { return await fn(dir); } finally { await rm(dir, { recursive: true, force: true }); }
}

function makeRunner({ launchAgent, sent, settings = {}, stateFile = '', sendToChat }) {
  return new AsyncTaskRunner({
    log: () => {},
    stateFile,
    adminUsers: [OWNER],
    settings: { enabled: true, maxConcurrent: 2, maxQueued: 8, timeoutMs: 60_000, ...settings },
    sendToChat: sendToChat ?? (async (chatId, text) => { sent.push({ chatId, text }); return ['receipt']; }),
    canNotify: () => true,
    launchAgent,
  });
}

function submit(runner, text) {
  return runner.handleCommand({ chatId: CHAT, userId: OWNER, text: '/task ' + text });
}

function scriptedHandle(sessionId, extra = {}) {
  const started = Promise.withResolvers();
  const idle = Promise.withResolvers();
  const stats = { start: 0, cancel: 0, dispose: 0 };
  const handle = {
    sessionId,
    ...(extra.agent ? { agent: extra.agent } : {}),
    start() { stats.start += 1; started.resolve(); },
    whenIdle() { return idle.promise; },
    cancel() { stats.cancel += 1; if (extra.cooperativeCancel !== false) idle.resolve({ kind: 'cancelled' }); },
    dispose() { stats.dispose += 1; },
  };
  return { handle, started: started.promise, idle, stats };
}

function emit(runner, sessionId, seqBox, event) {
  runner.onSessionEvent(sessionId, { seq: seqBox.seq++, ...event });
}
const asst = text => ({ type: 'assistant/message', data: { message: { content: [{ type: 'text', text }] } } });
const turnStart = () => ({ type: 'turn/start' });
const stepStart = () => ({ type: 'step/start' });
const toolCall = (callId, name) => ({ type: 'tool/call', data: { callId, name } });
const toolResult = isError => ({ type: 'tool/result', data: { message: { source: { kind: 'tool' }, isError } } });
const turnEnd = kind => ({ type: 'turn/end', data: { reason: typeof kind === 'string' ? { kind } : kind } });

async function deadline(promise, ms, label) {
  let timer;
  const guard = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('timeout waiting for ' + label)), ms); });
  try { return await Promise.race([promise, guard]); } finally { clearTimeout(timer); }
}

async function settleTask(task) {
  await deadline(Promise.resolve(task._done), 3000, 'task._done');
}

function taskSnapshot(task) {
  return {
    status: task.status,
    result: task.result,
    error: task.error,
    effectStatus: task.effectStatus,
    turnsStarted: task.turnsStarted || 0,
    modelSteps: task.modelSteps || 0,
    toolCalls: task.toolCalls || 0,
    toolResults: task.toolResults || 0,
    toolErrors: task.toolErrors || 0,
    attempts: task.attempts || 0,
    deliveryState: task.deliveryState,
    notified: task.notified === true,
    effectReceiptCount: Array.isArray(task.effectReceipts) ? task.effectReceipts.length : 0,
    effectReceipts: Array.isArray(task.effectReceipts)
      ? task.effectReceipts.map(r => ({ path: r.path, kind: r.kind, hasVersion: typeof r.version === 'string' }))
      : [],
  };
}

function notificationsOf(sent, taskId) {
  return sent.filter(item => new RegExp('\\[' + taskId + '\\]').test(item.text)).map(item => item.text);
}

function makeChecks(pairs) {
  return pairs.map(([label, actual, expected]) => ({
    label,
    actual,
    expected: expected === undefined ? true : expected,
    ok: expected === undefined ? actual === true : actual === expected,
  }));
}

async function persistedTask(stateFile, id) {
  try {
    const parsed = JSON.parse(await readFile(stateFile, 'utf8'));
    return (parsed.tasks || []).find(t => t.id === id);
  } catch { return undefined; }
}

const scenarios = [];

async function record(id, title, kind, fn) {
  const started = Date.now();
  try {
    const { observations, checks } = await fn();
    scenarios.push({ id, title, kind, durationMs: Date.now() - started, observations, checks, pass: checks.every(c => c.ok) });
  } catch (error) {
    scenarios.push({ id, title, kind, durationMs: Date.now() - started, error: String(error?.stack || error), pass: false });
  }
}

// ---------------------------------------------------------------- R1
await record('R1-idle-no-events', '未启动回合、无任何事件，whenIdle 立即返回仍判 completed', 'repro', async () => {
  return withTemp('r1', async dir => {
    const stateFile = join(dir, 'tasks.json');
    const sent = [];
    let launches = 0;
    const runner = makeRunner({
      stateFile, sent,
      launchAgent: async () => {
        launches += 1;
        return { sessionId: 's-r1', start() {}, whenIdle: async () => {}, cancel() {}, dispose() {} };
      },
    });
    try {
      await runner.start();
      const accepted = await submit(runner, '整理今天的会议记录并保存到文件（合成任务）');
      const task = runner.tasks.get(accepted.taskId);
      await settleTask(task);
      await runner.flush();
      const notes = notificationsOf(sent, task.id);
      const notif = notes[0] || '';
      const statusReply = await runner.handleCommand({ chatId: CHAT, userId: OWNER, text: '/task status ' + task.id });
      const statusDetail = sent.at(-1)?.text || '';
      const beforeSecondFinalize = sent.length;
      await runner._finalize(task, 'failed', { error: '迟到的第二终态（合成）' });
      const persisted = await persistedTask(stateFile, task.id);
      return {
        observations: {
          launches,
          task: taskSnapshot(task),
          notification: notif,
          notificationStartsWithCheck: notif.startsWith('✅ 后台任务 [' + task.id + '] 已完成'),
          statusQueryTaskStatus: statusReply.task?.status,
          statusDetail,
          secondFinalizeIgnored: task.status === 'failed' && sent.length === beforeSecondFinalize,
          persistedStatus: persisted?.status,
          persistedKeys: persisted ? Object.keys(persisted) : [],
        },
        checks: makeChecks([
          ['launchAgent called exactly once', launches, 1],
          ['task.status is failed', task.status, 'failed'],
          ['task.outcome is unknown', task.outcome, 'unknown'],
          ['task.result stays undefined', task.result === undefined, true],
          ['toolCalls is 0', task.toolCalls || 0, 0],
          ['turn events observed is 0', task.turnsStarted || 0, 0],
          ['notification is an unknown-result notice', notif.startsWith('⚠️ 后台任务 [' + task.id + '] 执行结果未知'), true],
          ['notification has no success marker', /✅|已完成|任务已完成/.test(notif), false],
          ['status query reports failed', statusReply.task?.status, 'failed'],
          ['status query exposes unknown outcome', statusReply.task?.outcome, 'unknown'],
          ['persisted record says failed', persisted?.status, 'failed'],
          ['persisted outcome is unknown', persisted?.outcome, 'unknown'],
        ]),
      };
    } finally { await runner.stop(); }
  });
});

// ---------------------------------------------------------------- R2
await record('R2-text-only-operation-prompt', '操作类请求仅输出文本“已创建…”，无 tool/call，turn/end completed 即判 completed', 'repro', async () => {
  return withTemp('r2', async dir => {
    const sent = [];
    let handleBox;
    const runner = makeRunner({ sent, launchAgent: async () => (handleBox = scriptedHandle('s-r2')).handle });
    try {
      await runner.start();
      const accepted = await submit(runner, '在工作目录创建 note.txt，写入 hello 并核对文件内容');
      const task = runner.tasks.get(accepted.taskId);
      await deadline(handleBox.started, 2000, 'start');
      const seq = { seq: 1 };
      emit(runner, 's-r2', seq, turnStart());
      emit(runner, 's-r2', seq, stepStart());
      emit(runner, 's-r2', seq, asst('已创建 note.txt 并写入 hello，文件已核对。'));
      emit(runner, 's-r2', seq, turnEnd('completed'));
      handleBox.idle.resolve({ kind: 'completed' });
      await settleTask(task);
      await runner.flush();
      const notif = notificationsOf(sent, task.id)[0] || '';
      return {
        observations: {
          prompt: task.prompt, executionMode: task.executionMode, task: taskSnapshot(task),
          notification: notif,
          notificationStartsWithCheck: notif.startsWith('✅ 后台任务 [' + task.id + '] 已完成'),
        },
        checks: makeChecks([
          ['task.status is completed', task.status, 'completed'],
          ['task.outcome is chat-complete', task.outcome, 'chat-complete'],
          ['toolCalls is 0', task.toolCalls || 0, 0],
          ['toolResults is 0', task.toolResults || 0, 0],
          ['result is the unverified model claim', task.result, '已创建 note.txt 并写入 hello，文件已核对。'],
          ['notification is pure-chat, not success', notif.startsWith('💬 后台任务 [' + task.id + '] 纯对话回复（仅文本，未观察到工具执行/无实际执行证据'), true],
          ['notification states no actual execution evidence', notif.includes('无实际执行证据'), true],
          ['notification has no success marker', /✅|任务已完成|后台任务 \[T\d+\] 已完成/.test(notif), false],
        ]),
      };
    } finally { await runner.stop(); }
  });
});

// ---------------------------------------------------------------- R3
await record('R3-empty-completed-turn', '只有 turn/end completed、无文本无工具，也判 completed 并返回固定完成句', 'repro', async () => {
  return withTemp('r3', async dir => {
    const sent = [];
    let handleBox;
    const runner = makeRunner({ sent, launchAgent: async () => (handleBox = scriptedHandle('s-r3')).handle });
    try {
      await runner.start();
      const accepted = await submit(runner, '检查仓库状态并汇报（合成）');
      const task = runner.tasks.get(accepted.taskId);
      await deadline(handleBox.started, 2000, 'start');
      const seq = { seq: 1 };
      emit(runner, 's-r3', seq, turnStart());
      emit(runner, 's-r3', seq, stepStart());
      emit(runner, 's-r3', seq, turnEnd('completed'));
      handleBox.idle.resolve({ kind: 'completed' });
      await settleTask(task);
      await runner.flush();
      const notif = notificationsOf(sent, task.id)[0] || '';
      return {
        observations: { task: taskSnapshot(task), notification: notif },
        checks: makeChecks([
          ['task.status is failed', task.status, 'failed'],
          ['task.outcome is unknown', task.outcome, 'unknown'],
          ['task.result stays undefined', task.result === undefined, true],
          ['toolCalls is 0', task.toolCalls || 0, 0],
          ['notification starts with unknown result', notif.startsWith('⚠️ 后台任务 [' + task.id + '] 执行结果未知'), true],
          ['notification has no success marker', /✅|已完成|任务已完成/.test(notif), false],
        ]),
      };
    } finally { await runner.stop(); }
  });
});

// ---------------------------------------------------------------- R4
await record('R4-unhandled-turn-end-reasons', 'DSH 其它 TurnEndReason（interrupted/forked/扩展未知 kind）落入 else 被当成 completed', 'repro', async () => {
  return withTemp('r4', async dir => {
    const results = [];
    for (const [label, reason] of [
      ['interrupted', { kind: 'interrupted' }],
      ['forked', { kind: 'forked' }],
      ['unknown-extension', { kind: 'plugin-extended-stop' }],
    ]) {
      const sent = [];
      let handleBox;
      const runner = makeRunner({ sent, launchAgent: async () => (handleBox = scriptedHandle('s-r4-' + label)).handle });
      try {
        await runner.start();
        const accepted = await submit(runner, '压缩/中断场景（合成 ' + label + '）');
        const task = runner.tasks.get(accepted.taskId);
        await deadline(handleBox.started, 2000, 'start');
        const seq = { seq: 1 };
        emit(runner, 's-r4-' + label, seq, turnStart());
        emit(runner, 's-r4-' + label, seq, turnEnd(reason));
        handleBox.idle.resolve({ kind: 'completed' });
        await settleTask(task);
        await runner.flush();
        results.push({ reasonKind: reason.kind, status: task.status, outcome: task.outcome, result: task.result, notification: notificationsOf(sent, task.id)[0] || '' });
      } finally { await runner.stop(); }
    }
    return {
      observations: { results },
      checks: makeChecks(results.flatMap(r => [
        ['reason ' + r.reasonKind + ' is failed', r.status, 'failed'],
        ['reason ' + r.reasonKind + ' outcome is unknown', r.outcome, 'unknown'],
        ['reason ' + r.reasonKind + ' notification has no success marker', /✅|已完成|任务已完成/.test(r.notification), false],
      ])),
    };
  });
});

// ---------------------------------------------------------------- R5
await record('R5-tool-error-completed-status', 'toolErrors>0 且结果缺 callId/无回执：不伪造配对，unknown 待核对（不判成功）', 'R15-new-behavior', async () => {
  return withTemp('r5', async dir => {
    const stateFile = join(dir, 'tasks.json');
    const sent = [];
    let handleBox;
    const runner = makeRunner({ stateFile, sent, launchAgent: async () => (handleBox = scriptedHandle('s-r5')).handle });
    try {
      await runner.start();
      const accepted = await submit(runner, '修改 report.md 并生成摘要（合成）');
      const task = runner.tasks.get(accepted.taskId);
      await deadline(handleBox.started, 2000, 'start');
      const seq = { seq: 1 };
      emit(runner, 's-r5', seq, turnStart());
      emit(runner, 's-r5', seq, stepStart());
      emit(runner, 's-r5', seq, toolCall('call-r5', 'apply_patch'));
      emit(runner, 's-r5', seq, toolResult(true));
      emit(runner, 's-r5', seq, asst('已完成，报告已生成。'));
      emit(runner, 's-r5', seq, turnEnd('completed'));
      handleBox.idle.resolve({ kind: 'completed' });
      await settleTask(task);
      await runner.flush();
      const notif = notificationsOf(sent, task.id)[0] || '';
      const statusReply = await runner.handleCommand({ chatId: CHAT, userId: OWNER, text: '/task status ' + task.id });
      const statusDetail = sent.at(-1)?.text || '';
      const persisted = await persistedTask(stateFile, task.id);
      return {
        observations: {
          task: taskSnapshot(task), notification: notif, statusQueryTaskStatus: statusReply.task?.status, statusDetail,
          persistedStatus: persisted?.status,
          notificationUnknownNotice: notif.startsWith('⚠️ 后台任务 [' + task.id + '] 执行结果未知'),
          hasToolErrors: task.toolErrors,
        },
        checks: makeChecks([
          ['task.status is failed (missing callId result is not paired)', task.status, 'failed'],
          ['task.outcome is unknown', task.outcome, 'unknown'],
          ['persisted status is failed', persisted?.status, 'failed'],
          ['persisted outcome is unknown', persisted?.outcome, 'unknown'],
          ['status query reports failed', statusReply.task?.status, 'failed'],
          ['notification is unknown-result notice with effect caveat', notif.startsWith('⚠️ 后台任务 [' + task.id + '] 执行结果未知') && notif.includes('实际操作结果待核对'), true],
          ['notification has no success marker', /✅|已完成|任务已完成/.test(notif), false],
          ['toolErrors is 1', task.toolErrors, 1],
          ['toolPaired is 0 (no fabricated pairing)', task.toolPaired || 0, 0],
        ]),
      };
    } finally { await runner.stop(); }
  });
});

// ---------------------------------------------------------------- R6
await record('R6-tool-call-without-result', '有 tool/call 无 tool/result（未配对）：failed/unknown，不显示成功通知', 'R15-new-behavior', async () => {
  return withTemp('r6', async dir => {
    const sent = [];
    let handleBox;
    const runner = makeRunner({ sent, launchAgent: async () => (handleBox = scriptedHandle('s-r6')).handle });
    try {
      await runner.start();
      const accepted = await submit(runner, '调用工具处理文件（合成）');
      const task = runner.tasks.get(accepted.taskId);
      await deadline(handleBox.started, 2000, 'start');
      const seq = { seq: 1 };
      emit(runner, 's-r6', seq, turnStart());
      emit(runner, 's-r6', seq, stepStart());
      emit(runner, 's-r6', seq, toolCall('call-r6', 'apply_patch'));
      emit(runner, 's-r6', seq, asst('完成了。'));
      emit(runner, 's-r6', seq, turnEnd('completed'));
      handleBox.idle.resolve({ kind: 'completed' });
      await settleTask(task);
      await runner.flush();
      const notif = notificationsOf(sent, task.id)[0] || '';
      return {
        observations: { task: taskSnapshot(task), notification: notif },
        checks: makeChecks([
          ['task.status is failed', task.status, 'failed'],
          ['task.outcome is unknown', task.outcome, 'unknown'],
          ['toolCalls is 1', task.toolCalls, 1],
          ['toolResults is 0', task.toolResults || 0, 0],
          ['toolErrors is 0', task.toolErrors || 0, 0],
          ['toolUnpaired is 1', task.toolUnpaired, 1],
          ['notification is unknown-result notice', notif.startsWith('⚠️ 后台任务 [' + task.id + '] 执行结果未知'), true],
          ['notification has no success marker', /✅|已完成|任务已完成/.test(notif), false],
        ]),
      };
    } finally { await runner.stop(); }
  });
});

// ---------------------------------------------------------------- R7
await record('R7-uncorrelated-session-events', 'handle 无 sessionId 时事件全部被忽略：failed/unknown，不得因 idle 判完成', 'R15-new-behavior', async () => {
  return withTemp('r7', async dir => {
    const sent = [];
    let handleBox;
    const runner = makeRunner({ sent, launchAgent: async () => (handleBox = scriptedHandle('')).handle });
    try {
      await runner.start();
      const accepted = await submit(runner, '未绑定会话标识的失败回合（合成）');
      const task = runner.tasks.get(accepted.taskId);
      await deadline(handleBox.started, 2000, 'start');
      // 模拟真实 turn/end error：handle 未给出 sessionId，runner 的 bySession 无法关联，事件被静默丢弃。
      runner.onSessionEvent('', { seq: 1, type: 'turn/start' });
      runner.onSessionEvent('', { seq: 2, type: 'turn/end', data: { reason: { kind: 'error', error: { message: 'simulated failure' } } } });
      handleBox.idle.resolve({ kind: 'completed' });
      await settleTask(task);
      await runner.flush();
      return {
        observations: { task: taskSnapshot(task), notification: notificationsOf(sent, task.id)[0] || '', turnsStarted: task.turnsStarted || 0 },
        checks: makeChecks([
          ['task status is failed (no correlated turn/end)', task.status, 'failed'],
          ['task outcome is unknown', task.outcome, 'unknown'],
          ['turnsStarted is 0 because events could not correlate', task.turnsStarted || 0, 0],
        ]),
      };
    } finally { await runner.stop(); }
  });
});

// ---------------------------------------------------------------- C1
await record('C1-pure-chat-text-reply', '纯对话任务（无外部操作）文本回复 + turn/end completed：completed 合理', 'control', async () => {
  return withTemp('c1', async dir => {
    const sent = [];
    let handleBox;
    const runner = makeRunner({ sent, launchAgent: async () => (handleBox = scriptedHandle('s-c1')).handle });
    try {
      await runner.start();
      const accepted = await submit(runner, '用一句话解释什么是冒泡排序');
      const task = runner.tasks.get(accepted.taskId);
      await deadline(handleBox.started, 2000, 'start');
      const seq = { seq: 1 };
      emit(runner, 's-c1', seq, turnStart());
      emit(runner, 's-c1', seq, stepStart());
      emit(runner, 's-c1', seq, asst('冒泡排序是重复比较相邻元素并在逆序时交换，使较大元素逐步“浮”到末尾的排序方法。'));
      emit(runner, 's-c1', seq, turnEnd('completed'));
      handleBox.idle.resolve({ kind: 'completed' });
      await settleTask(task);
      await runner.flush();
      const notif = notificationsOf(sent, task.id)[0] || '';
      return {
        observations: { executionMode: task.executionMode, task: taskSnapshot(task), notification: notif },
        checks: makeChecks([
          ['task.status is completed', task.status, 'completed'],
          ['task.outcome is chat-complete', task.outcome, 'chat-complete'],
          ['toolCalls is 0', task.toolCalls || 0, 0],
          ['notification is pure-chat with no actual evidence', notif.startsWith('💬 后台任务 [' + task.id + '] 纯对话回复（仅文本，未观察到工具执行/无实际执行证据'), true],
          ['notification has no success marker', /✅|任务已完成|后台任务 \[T\d+\] 已完成/.test(notif), false],
        ]),
      };
    } finally { await runner.stop(); }
  });
});

// ---------------------------------------------------------------- C2
await record('C2-action-prompt-no-evidence-fields', '操作类 prompt 的 task 记录没有“需实际执行/需核验”字段，与纯对话用同一判定', 'repro', async () => {
  return withTemp('c2', async dir => {
    const sent = [];
    let handleBox;
    const runner = makeRunner({ sent, launchAgent: async () => (handleBox = scriptedHandle('s-c2')).handle });
    try {
      await runner.start();
      const accepted = await submit(runner, '把 note.txt 写入 hello');
      const task = runner.tasks.get(accepted.taskId);
      await deadline(handleBox.started, 2000, 'start');
      const seq = { seq: 1 };
      emit(runner, 's-c2', seq, turnStart());
      emit(runner, 's-c2', seq, asst('已完成。'));
      emit(runner, 's-c2', seq, turnEnd('completed'));
      handleBox.idle.resolve({ kind: 'completed' });
      await settleTask(task);
      await runner.flush();
      const plain = await runner._plain(task);
      const plainKeys = Object.keys(plain).sort();
      const evidenceKeys = plainKeys.filter(k => /verif|evidence|goal|criteria|requires|completionBasis|revision/i.test(k));
      return {
        observations: {
          executionMode: task.executionMode, plainKeys, evidenceKeys,
          task: taskSnapshot(task), notification: notificationsOf(sent, task.id)[0] || '',
        },
        checks: makeChecks([
          ['task.status is completed', task.status, 'completed'],
          ['task.outcome is chat-complete', task.outcome, 'chat-complete'],
          ['task.evidenceKind is text-only', task.evidenceKind, 'text-only'],
          ['persisted shape carries completion/evidence fields', evidenceKeys.length > 0, true],
          ['persisted outcome is chat-complete', plain.outcome, 'chat-complete'],
          ['persisted evidenceKind is text-only', plain.evidenceKind, 'text-only'],
        ]),
      };
    } finally { await runner.stop(); }
  });
});

// ---------------------------------------------------------------- E1
await record('E1-verified-file-no-visible-text', '已真实写盘且有 present 回执但无聊天文本：completed 却回“模型没有返回可见文本”，回执不展示', 'repro', async () => {
  return withTemp('e1', async dir => {
    const stateFile = join(dir, 'tasks.json');
    const sent = [];
    const session = { id: 's-e1' };
    let handleBox;
    const runner = makeRunner({
      stateFile, sent,
      launchAgent: async () => (handleBox = scriptedHandle('s-e1', { agent: { session } })).handle,
    });
    const workDir = join(dir, 'work');
    const target = join(workDir, 'note.txt');
    const content = 'hello from r12-v11-prep\n';
    const expectedSha = sha256(content);
    try {
      await runner.start();
      const accepted = await submit(runner, '创建 work/note.txt 并写入固定内容（合成）');
      const task = runner.tasks.get(accepted.taskId);
      await deadline(handleBox.started, 2000, 'start');
      const { mkdir } = await import('node:fs/promises');
      await mkdir(workDir, { recursive: true });
      // 模拟已实际提交的一次文件写入（真实临时文件），并登记 apply_patch 正向观察回执。
      await writeFile(target, content, 'utf8');
      const diskSha = sha256(await readFile(target, 'utf8'));
      const receiptAccepted = runner.recordFsObservation(
        { displayPath: 'work/note.txt' },
        { kind: 'present', version: expectedSha },
        { name: 'apply_patch', callId: 'call-e1', agent: { session } },
      );
      const seq = { seq: 1 };
      emit(runner, 's-e1', seq, turnStart());
      emit(runner, 's-e1', seq, stepStart());
      emit(runner, 's-e1', seq, toolCall('call-e1', 'apply_patch'));
      emit(runner, 's-e1', seq, toolResult(false));
      emit(runner, 's-e1', seq, turnEnd('completed')); // 无 assistant/message 文本
      handleBox.idle.resolve({ kind: 'completed' });
      await settleTask(task);
      await runner.flush();
      const notif = notificationsOf(sent, task.id)[0] || '';
      const persisted = await persistedTask(stateFile, task.id);
      const statusReply = await runner.handleCommand({ chatId: CHAT, userId: OWNER, text: '/task status ' + task.id });
      const statusDetail = sent.at(-1)?.text || '';
      return {
        observations: {
          receiptAccepted,
          diskSha,
          expectedSha,
          diskMatchesExpected: diskSha === expectedSha,
          task: taskSnapshot(task),
          persistedReceipts: persisted?.effectReceipts,
          notification: notif,
          notificationHasReceiptNotice: notif.includes('宿主文件观察回执'),
          notificationUsesNoTextFallback: notif.includes('模型没有返回可见文本'),
          statusDetailHasReceiptNotice: statusDetail.includes('宿主文件观察回执'),
          statusQueryTaskStatus: statusReply.task?.status,
        },
        checks: makeChecks([
          ['receiptAccepted is true', receiptAccepted, true],
          ['disk file matches expected sha256', diskSha, expectedSha],
          ['task.status is completed', task.status, 'completed'],
          ['task.outcome is unverified (result lacks callId; pairing not fabricated)', task.outcome, 'unverified'],
          ['effectReceiptCount is 1', task.effectReceipts ? task.effectReceipts.length : 0, 1],
          ['toolPaired stays 0 (no fabricated pairing)', task.toolPaired || 0, 0],
          ['toolNoCallIdResults is 1', task.toolNoCallIdResults, 1],
          ['result does not claim the fixed empty sentence', task.result === undefined, true],
          ['notification shows the trusted receipt', notif.includes('宿主文件观察回执') && notif.includes('work/note.txt'), true],
          ['notification has no success marker', /✅|任务已完成|后台任务 \[T\d+\] 已完成/.test(notif), false],
          ['status detail shows the trusted receipt', statusDetail.includes('宿主文件观察回执') && statusDetail.includes('work/note.txt'), true],
        ]),
      };
    } finally { await runner.stop(); }
  });
});

// ---------------------------------------------------------------- S1
await record('S1-cancel-queued', '排队中取消：cancelled + not-started，不创建 Agent', 'control', async () => {
  return withTemp('s1', async dir => {
    const sent = [];
    const handles = [];
    const runner = makeRunner({
      sent, settings: { maxConcurrent: 1 },
      launchAgent: async () => { const box = scriptedHandle('s-s1-' + handles.length); handles.push(box); return box.handle; },
    });
    try {
      await runner.start();
      const first = await submit(runner, '占住执行位（合成）');
      const t1 = runner.tasks.get(first.taskId);
      await deadline(handles[0].started, 2000, 'start');
      const second = await submit(runner, '排队后在开始前取消（合成）');
      const t2 = runner.tasks.get(second.taskId);
      const cancel = await runner.handleCommand({ chatId: CHAT, userId: OWNER, text: '/task cancel ' + t2.id });
      const seq = { seq: 1 };
      emit(runner, 's-s1-0', seq, turnStart());
      emit(runner, 's-s1-0', seq, asst('第一件完成'));
      emit(runner, 's-s1-0', seq, turnEnd('completed'));
      handles[0].idle.resolve({ kind: 'completed' });
      await settleTask(t1);
      await runner.flush();
      return {
        observations: {
          cancelReply: { ok: cancel.ok, status: cancel.status },
          second: taskSnapshot(t2), first: taskSnapshot(t1), launches: handles.length,
          secondNotification: notificationsOf(sent, t2.id)[0] || '',
        },
        checks: makeChecks([
          ['queued cancel status is cancelled', t2.status, 'cancelled'],
          ['queued cancel effectStatus is not-started', t2.effectStatus, 'not-started'],
          ['only one agent was launched', handles.length, 1],
          ['first task completes normally', t1.status, 'completed'],
        ]),
      };
    } finally { await runner.stop(); }
  });
});

// ---------------------------------------------------------------- S2
await record('S2-cancel-running-partial-write', '运行中已发生部分写入后取消：cancelled + effectStatus unknown，通知提示待核对', 'control', async () => {
  return withTemp('s2', async dir => {
    const stateFile = join(dir, 'tasks.json');
    const sent = [];
    const target = join(dir, 'a.txt');
    let handleBox;
    const runner = makeRunner({
      stateFile, sent,
      launchAgent: async () => (handleBox = scriptedHandle('s-s2')).handle,
    });
    try {
      await runner.start();
      const accepted = await submit(runner, '修改两个文件（合成取消场景）');
      const task = runner.tasks.get(accepted.taskId);
      await deadline(handleBox.started, 2000, 'start');
      await writeFile(target, 'after-a', 'utf8'); // 模拟首个文件已提交
      const seq = { seq: 1 };
      emit(runner, 's-s2', seq, turnStart());
      emit(runner, 's-s2', seq, stepStart());
      emit(runner, 's-s2', seq, toolCall('call-s2', 'apply_patch'));
      const cancel = await runner.handleCommand({ chatId: CHAT, userId: OWNER, text: '/task cancel ' + task.id });
      await settleTask(task);
      await runner.flush();
      const notif = notificationsOf(sent, task.id)[0] || '';
      return {
        observations: {
          cancelReply: { ok: cancel.ok, status: cancel.status },
          task: taskSnapshot(task), notification: notif,
          diskAfterCancel: await readFile(target, 'utf8'),
        },
        checks: makeChecks([
          ['cancel reply is cancelling', cancel.status, 'cancelling'],
          ['task.status is cancelled', task.status, 'cancelled'],
          ['effectStatus is unknown', task.effectStatus, 'unknown'],
          ['notification mentions 实际操作结果待核对', notif.includes('实际操作结果待核对'), true],
          ['first file write remains on disk', await readFile(target, 'utf8'), 'after-a'],
        ]),
      };
    } finally { await runner.stop(); }
  });
});

// ---------------------------------------------------------------- S3
await record('S3-turn-error', '回合 error：failed + effectStatus unknown', 'control', async () => {
  return withTemp('s3', async dir => {
    const sent = [];
    let handleBox;
    const runner = makeRunner({ sent, launchAgent: async () => (handleBox = scriptedHandle('s-s3')).handle });
    try {
      await runner.start();
      const accepted = await submit(runner, '触发模型回合失败（合成）');
      const task = runner.tasks.get(accepted.taskId);
      await deadline(handleBox.started, 2000, 'start');
      const seq = { seq: 1 };
      emit(runner, 's-s3', seq, turnStart());
      emit(runner, 's-s3', seq, turnEnd({ kind: 'error', error: { message: 'simulated boom' } }));
      handleBox.idle.resolve({ kind: 'completed' });
      await settleTask(task);
      await runner.flush();
      const notif = notificationsOf(sent, task.id)[0] || '';
      return {
        observations: { task: taskSnapshot(task), notification: notif },
        checks: makeChecks([
          ['task.status is failed', task.status, 'failed'],
          ['error is propagated', task.error, 'simulated boom'],
          ['effectStatus is unknown', task.effectStatus, 'unknown'],
          ['notification is a failure notice', notif.startsWith('❌ 后台任务 [' + task.id + '] 执行失败'), true],
        ]),
      };
    } finally { await runner.stop(); }
  });
});

// ---------------------------------------------------------------- S4
await record('S4-timeout', '执行超时（已派发）：failed+unknown + effectStatus unknown + 实际操作结果待核对', 'R15-new-behavior', async () => {
  return withTemp('s4', async dir => {
    const sent = [];
    let handleBox;
    const runner = makeRunner({ sent, settings: { timeoutMs: 60 }, launchAgent: async () => (handleBox = scriptedHandle('s-s4')).handle });
    try {
      await runner.start();
      const accepted = await submit(runner, '超时场景（合成）');
      const task = runner.tasks.get(accepted.taskId);
      await deadline(handleBox.started, 2000, 'start');
      await settleTask(task);
      await runner.flush();
      return {
        observations: { task: taskSnapshot(task), notification: notificationsOf(sent, task.id)[0] || '' },
        checks: makeChecks([
          ['task.status is failed', task.status, 'failed'],
          ['task.outcome is unknown (dispatched)', task.outcome, 'unknown'],
          ['error starts with timeout label', String(task.error || '').startsWith('后台任务超时（60ms）'), true],
          ['effectStatus is unknown', task.effectStatus, 'unknown'],
          ['notification starts with unknown result', (notificationsOf(sent, task.id)[0] || '').startsWith('⚠️ 后台任务 [' + task.id + '] 执行结果未知'), true],
          ['notification has effect caveat', (notificationsOf(sent, task.id)[0] || '').includes('实际操作结果待核对'), true],
        ]),
      };
    } finally { await runner.stop(); }
  });
});

// ---------------------------------------------------------------- S5
await record('S5-delivery-outcome-unknown', '通知发送抛错：deliveryState outcome-unknown，不自动重发/不重复发送', 'control', async () => {
  return withTemp('s5', async dir => {
    const sent = [];
    let calls = 0;
    let handleBox;
    const runner = makeRunner({
      sent,
      sendToChat: async (chatId, text) => {
        calls += 1;
        if (calls === 1) { sent.push({ chatId, text }); return ['receipt']; }
        throw new Error('simulated transport down');
      },
      launchAgent: async () => (handleBox = scriptedHandle('s-s5')).handle,
    });
    try {
      await runner.start();
      const accepted = await submit(runner, '通知结果未知场景（合成）');
      const task = runner.tasks.get(accepted.taskId);
      await deadline(handleBox.started, 2000, 'start');
      const seq = { seq: 1 };
      emit(runner, 's-s5', seq, turnEnd('completed'));
      handleBox.idle.resolve({ kind: 'completed' });
      await settleTask(task);
      await runner.flush();
      const callsAfterDone = calls;
      await runner.notifyPending();
      return {
        observations: { task: taskSnapshot(task), callsAfterDone, callsAfterNotifyPending: calls },
        checks: makeChecks([
          ['deliveryState is outcome-unknown', task.deliveryState, 'outcome-unknown'],
          ['notified flag stays true (no blind resend)', task.notified, true],
          ['notifyPending does not resend', calls, callsAfterDone],
        ]),
      };
    } finally { await runner.stop(); }
  });
});

// ---------------------------------------------------------------- S6
await record('S6-whenIdle-throws', 'whenIdle 抛错：failed + effectStatus unknown', 'control', async () => {
  return withTemp('s6', async dir => {
    const sent = [];
    const runner = makeRunner({
      sent,
      launchAgent: async () => ({
        sessionId: 's-s6', start() {}, async whenIdle() { throw new Error('idle boom'); }, cancel() {}, dispose() {},
      }),
    });
    try {
      await runner.start();
      const accepted = await submit(runner, 'whenIdle 抛错场景（合成）');
      const task = runner.tasks.get(accepted.taskId);
      await settleTask(task);
      await runner.flush();
      return {
        observations: { task: taskSnapshot(task), notification: notificationsOf(sent, task.id)[0] || '' },
        checks: makeChecks([
          ['task.status is failed', task.status, 'failed'],
          ['task.outcome is unknown', task.outcome, 'unknown'],
          ['error is idle boom', task.error, 'idle boom'],
          ['effectStatus is unknown', task.effectStatus, 'unknown'],
        ]),
      };
    } finally { await runner.stop(); }
  });
});

// ---------------------------------------------------------------- P1
await record('P1-restart-no-resume', '重启恢复：旧 running 判 failed+unknown 不重放；queued 继续；旧通知补发一次；无步骤级续做', 'control', async () => {
  return withTemp('p1', async dir => {
    const stateFile = join(dir, 'tasks.json');
    const now = Date.now();
    await writeFile(stateFile, JSON.stringify({
      version: 1, nextSeq: 3,
      tasks: [
        { id: 'T1', chatId: CHAT, ownerId: OWNER, prompt: '旧的运行中任务（合成）', status: 'running', createdAt: now - 5000, updatedAt: now - 100, startedAt: now - 4000, attempts: 1, notified: false, delivery: 'none', deliveryState: 'pending', toolCalls: 1, turnsStarted: 1 },
        { id: 'T2', chatId: CHAT, ownerId: OWNER, prompt: '排队任务（合成）', status: 'queued', createdAt: now - 3000, updatedAt: now - 3000, notified: false, delivery: 'none', deliveryState: 'pending' },
      ],
    }), 'utf8');
    const sent = [];
    const launched = [];
    let handleBox;
    const runner = makeRunner({
      stateFile, sent,
      launchAgent: async task => { launched.push(task.id); return (handleBox = scriptedHandle('s-' + task.id)).handle; },
    });
    try {
      await runner.start();
      const t1 = runner.tasks.get('T1');
      const t2 = runner.tasks.get('T2');
      await deadline(handleBox.started, 2000, 'start T2');
      const seq = { seq: 1 };
      emit(runner, 's-T2', seq, turnStart());
      emit(runner, 's-T2', seq, asst('T2 完成'));
      emit(runner, 's-T2', seq, turnEnd('completed'));
      handleBox.idle.resolve({ kind: 'completed' });
      await settleTask(t2);
      await runner.flush();
      await runner.notifyPending();
      const sentAfterFirstPending = sent.length;
      await runner.notifyPending();
      const t1Notes = notificationsOf(sent, 'T1');
      const persisted = JSON.parse(await readFile(stateFile, 'utf8'));
      const p1 = persisted.tasks.find(t => t.id === 'T1');
      const p2 = persisted.tasks.find(t => t.id === 'T2');
      const resumeKeys = Object.keys(p1).filter(k => /^(steps?|goal|revision|completionSpec|evidence|checkpoint|resume|progress)/i.test(k));
      return {
        observations: {
          launched, t1: taskSnapshot(t1), t2: taskSnapshot(t2),
          t1NotificationCount: t1Notes.length,
          t1Notification: t1Notes[0] || '',
          sentStableAfterSecondPending: sent.length === sentAfterFirstPending,
          persistedStatuses: { T1: p1.status, T2: p2.status },
          persistedT1EffectStatus: p1.effectStatus,
          persistedT1Keys: Object.keys(p1),
          resumeKeys,
        },
        checks: makeChecks([
          ['only T2 was launched (no replay)', JSON.stringify(launched), JSON.stringify(['T2'])],
          ['T1 failed on restore', t1.status, 'failed'],
          ['T1 error mentions host restart', String(t1.error || '').includes('宿主重载或重启时任务尚未完成'), true],
          ['T1 effectStatus is unknown', t1.effectStatus, 'unknown'],
          ['T2 resumes from queue and completes', t2.status, 'completed'],
          ['T1 had no step/resume checkpoint fields', resumeKeys.length, 0],
          ['T1 notification sent exactly once', t1Notes.length, 1],
          ['second notifyPending is idempotent', sent.length === sentAfterFirstPending, true],
        ]),
      };
    } finally { await runner.stop(); }
  });
});

// ---------------------------------------------------------------- P2
await record('P2-duplicate-identical-requests', '相同提示词重复 /task：创建两个独立任务并各执行一次（无请求幂等键/去重）', 'repro', async () => {
  return withTemp('p2', async dir => {
    const sent = [];
    const boxes = [];
    const runner = makeRunner({
      sent, settings: { maxConcurrent: 2 },
      launchAgent: async task => { const box = scriptedHandle('s-p2-' + task.id); boxes.push(box); return box.handle; },
    });
    try {
      await runner.start();
      const a = await submit(runner, '完全相同的任务请求（合成）');
      const b = await submit(runner, '完全相同的任务请求（合成）');
      await deadline(Promise.all(boxes.map(box => box.started)), 2000, 'start both');
      for (const box of boxes) {
        const seq = { seq: 1 };
        emit(runner, box.handle.sessionId, seq, turnStart());
        emit(runner, box.handle.sessionId, seq, asst('完成'));
        emit(runner, box.handle.sessionId, seq, turnEnd('completed'));
        box.idle.resolve({ kind: 'completed' });
      }
      await Promise.all([settleTask(runner.tasks.get(a.taskId)), settleTask(runner.tasks.get(b.taskId))]);
      await runner.flush();
      return {
        observations: {
          taskIds: [a.taskId, b.taskId], launches: boxes.length,
          statuses: [runner.tasks.get(a.taskId).status, runner.tasks.get(b.taskId).status],
        },
        checks: makeChecks([
          ['two distinct task ids created', a.taskId !== b.taskId, true],
          ['two launches occurred', boxes.length, 2],
          ['both tasks completed', runner.tasks.get(a.taskId).status + ',' + runner.tasks.get(b.taskId).status, 'completed,completed'],
        ]),
      };
    } finally { await runner.stop(); }
  });
});

// ---------------------------------------------------------------- output
const failed = scenarios.filter(s => !s.pass);
const evidence = {
  schema: 1,
  task: 'R15-D06-TASK-EVIDENCE-R2-original-18-shapes-new-behavior',
  generatedAt: nowIso(),
  environment: {
    platform: process.platform,
    node: process.version,
    hostNote: 'synthetic isolated local run; scripted host events + fake launchAgent handle; NOT real Host/QQ/model',
  },
  candidate: args.candidate || '(unspecified)',
  runner: { file: basename(runnerPath), sha256: runnerSha256, bytes: Buffer.byteLength(runnerText) },
  summary: { total: scenarios.length, passed: scenarios.length - failed.length, failed: failed.length },
  scenarios,
};

const json = JSON.stringify(evidence, null, 2);
if (args.out) {
  const { mkdir } = await import('node:fs/promises');
  await mkdir(dirname(resolve(args.out)), { recursive: true });
  await writeFile(resolve(args.out), json + '\n', 'utf8');
}
for (const s of scenarios) {
  console.log((s.pass ? 'PASS' : 'FAIL') + ' ' + s.id + (s.error ? ' :: ' + s.error.split('\n')[0] : ''));
  for (const c of (s.checks || []).filter(c => !c.ok)) {
    console.log('   check failed: ' + c.label + ' actual=' + JSON.stringify(c.actual) + ' expected=' + JSON.stringify(c.expected));
  }
}
console.log('SUMMARY ' + JSON.stringify(evidence.summary) + ' runnerSha256=' + runnerSha256);
process.exitCode = failed.length > 0 ? 1 : 0;
