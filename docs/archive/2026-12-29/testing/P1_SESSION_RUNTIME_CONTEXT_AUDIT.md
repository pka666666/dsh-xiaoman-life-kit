# P1 Session / Runtime Context — First-Pass Audit

> Status: source-level audit in progress; no runtime PASS is claimed.
> Audited branch: `codex/architecture-boundaries-audit`
> Baseline inspected: `681ef484215926384641904e43286ef8bce1f3bf`
> Scope: QQ `AsyncTaskRunner` and `ChatBridge` task-session lifecycle.
> This document records observed facts and verification questions; it does not authorize production changes.

## 1. Executive result

The QQ background-task path already has several useful safety controls: the command entry is restricted to an admin's own private chat; the owner/admin membership is rechecked when dequeuing and immediately before agent launch/start; each task gets an independent Agent Session; host shutdown requests cancellation and bounded disposal; restored `running` tasks are not replayed.

However, the task's durable identity is currently narrower than the runtime context required by the architecture roadmap. The persisted task records `chatId` and `ownerId`, while the execution Session is created later and associated in-memory through `bySession`. The inspected path does not persist an explicit immutable runtime-context snapshot containing channel/account identity, Session/turn identity, account generation, or a cancellation signal identity. This is a boundary gap to verify and design for, not evidence by itself of a currently exploitable cross-account path.

## 2. Verified source observations

### 2.1 Admission and owner boundary

In `overlay/dsh-onebot-qq/lib/async-task-runner.js`:

- `handleCommand()` parses the command and calls `isAdminPrivate(chatId, userId)` before task operations.
- `isAdminPrivate()` requires the chat to match `private:<numeric id>`, requires the caller ID to equal that chat target, and checks the current `getAdminUsers()` list.
- `_pump()` rechecks current admin membership before moving a queued task to running.
- `_run()` checks stop/cancel/admin status before invoking `launchAgent(task)`, then checks again after the handle is returned.
- After workspace preparation and token inspection, the execution closure rechecks admission immediately before `handle.start()`.

These are meaningful fail-closed checks and must be preserved. The P1 work should centralize their semantics rather than remove or weaken them.

### 2.2 Task and Session identity

- A task is initially created with `id`, `chatId`, `ownerId`, prompt, mode, state and timestamps.
- `launchTaskAgent(task)` creates a random independent Session ID using a `onebot-task-...` prefix.
- Once the handle is returned, `_run()` stores the Session ID on the task and indexes it in `bySession`.
- `ChatBridge.onSessionEvent()` forwards events to `asyncTasks.onSessionEvent(session.id, event)`; the runner resolves the task from the in-memory Session index.
- The task state persistence serializes task metadata, including `chatId`, `ownerId` and eventually `sessionId`, but the inspected task schema does not carry a versioned RuntimeContext contract or account-generation token.

The independent Session design is valuable and should remain. The missing question is whether its creation, event handling and every privileged tool invocation are bound to one immutable, validated context identity.

### 2.3 Cancellation, timeout and shutdown

- User cancellation sets `cancelRequested`, persists it, then calls the active handle's `cancel()`.
- The execution path checks cancellation/admin status before starting the Agent.
- Timeout requests cancellation, waits a bounded grace period, then attempts bounded disposal.
- `stop()` cancels active handles, resolves stop signals, waits for a bounded period, disposes handles, marks non-terminal tasks failed/cancelled and persists terminal state.
- A restored task with status `running` is converted to failed instead of being replayed, because external side effects may already have occurred.

These are important lifecycle safeguards. The remaining P1 verification is whether late callbacks and asynchronous continuations after timeout/disposal are rejected by a shared context-validity check, not merely by local task-state checks.

### 2.4 Event correlation

- Session events are correlated by the in-memory `bySession` map.
- Event sequence numbers are deduplicated when supplied by the host.
- The runner collects turn/step/tool counters, latest visible assistant text, usage indications and the last turn-end reason.
- `_run()` uses the latest visible assistant text as the completion result after the Agent becomes idle.

This gives useful observability, but correlation is currently Session-index based. P1 should add explicit task/turn correlation and ensure a late event cannot mutate a new task after an index is reused or a lifecycle has ended.

## 3. Findings and risk classification

| ID | Finding | Severity | Evidence status |
|---|---|---|---|
| P1-QQ-01 | Runtime context is implicit across `chatId`, `ownerId`, generated Session ID and current admin lookup; there is no single immutable context contract on the task. | High architectural priority | Confirmed source shape |
| P1-QQ-02 | Account/channel identity and account generation are not explicit in the inspected persisted task record or `bySession` correlation contract. | High architectural priority | Confirmed absence in inspected path; cross-account exploit not established |
| P1-QQ-03 | Cancellation is represented by task flags plus Agent handle cancellation; there is no shared AbortSignal/context token visible at the task boundary. | Medium-high | Confirmed source shape |
| P1-QQ-04 | Event correlation relies on a runtime Session-to-task map; late-event behavior after finalization/disposal needs dedicated tests. | Medium-high | Test gap; no failure demonstrated |
| P1-QQ-05 | `_deliverNotification()` persists `notified=true` before sending. A definite send failure records `delivery='failed'`, but subsequent `notifyPending()` skips it because `notified` is already true. This is an at-most-once delivery choice that can lose a completion notice. | Medium | Confirmed source behavior |
| P1-QQ-06 | A task receipt send is awaited before `_pump()`; a slow/hung transport can delay task dispatch even though the task was already persisted. | Medium | Confirmed source ordering; transport deadline behavior needs verification |

P1-QQ-05 is not automatically to be changed to blind retries: a send failure can be ambiguous (transport may have accepted the message before the error). The delivery contract must distinguish definite rejection, unknown outcome and confirmed delivery, with idempotency or operator-visible recovery where supported.

## 4. Required P1 design

Introduce a read-only, versioned RuntimeContext contract constructed only by trusted bridge/host code. At minimum it should bind:

- `contextVersion`
- `taskId` and correlation/trace ID
- trusted actor ID and resolved role
- channel and conversation identity
- account/bot identity plus monotonically changing account generation
- source chat/session identity and dedicated execution Session identity
- initiating turn/message identity where available
- creation time, expiry/deadline and lifecycle state
- cancellation signal/token owned by the runtime coordinator

The context must not be constructible from arbitrary prompt text or user-supplied task fields. Persist only the minimum stable identifiers needed for recovery; do not serialize live AbortSignals, credentials, tokens or transient host objects.

Provide one `isCurrent(context, phase)` / admission port that checks lifecycle, current account generation, actor/role, channel/session binding, cancellation and deadline. Call it at task creation, dequeue, Session creation completion, workspace attach completion, immediately before Agent start, before each privileged tool/action, on event ingestion and before result delivery. Keep platform-specific authorization as a second independent check.

## 5. Test plan before implementation

1. Two admins, each with separate private chats: both can create tasks; neither can inspect, cancel or receive the other's task.
2. Non-admin private user and every group-chat shape: cannot create, inspect, cancel, or receive privileged task results.
3. Admin removed while queued, while Session is being created, while workspace attachment is pending, immediately before start, and while a privileged tool is executing.
4. Account/bot identity changes while queued and while running: old generation cannot start or continue privileged work.
5. Session switches or is rebound while task is running: old task cannot write into or receive events from the new Session.
6. Duplicate, out-of-order and late `session/event` callbacks after cancellation, timeout, finalization and plugin stop.
7. Cancellation at every awaited boundary: launch, workspace attach, token read, Agent start, tool wait, idle wait and disposal.
8. Hung launch/attach/transport: all deadlines remain bounded; queue capacity is recovered; no orphan Agent or workspace attachment remains.
9. Notification outcomes: definite rejection, ambiguous timeout, confirmed delivery, process crash between claim/send/receipt persistence, and recovery without silent loss or duplicate spam.
10. Windows hot reload and process restart: no running task replay; queued task resumes only if its immutable owner/context is still valid; terminal task recovery is deterministic.

Tests must use deterministic fake clocks, deferred promises and host ports. Add real Windows + DSH staging verification after unit/integration gates; never count a fixture as real-host PASS.

## 6. Safe implementation sequence

1. Add tests for the current invariants and the identified gaps; do not refactor first.
2. Define the RuntimeContext schema and trusted constructor in a small shared runtime module, with no dependency on QQ or Life internals.
3. Adapt `AsyncTaskRunner` to receive a context factory/validator and retain the existing admin checks until parity is proven.
4. Bind the generated execution Session and event callbacks to the immutable task context.
5. Thread cancellation/deadline through launch, workspace preparation and privileged action boundaries.
6. Define delivery outcome semantics separately from task execution state.
7. Run focused tests, full `node scripts/check-all.mjs`, patch-apply verification, Windows Node 24 CI, and isolated DSH staging tests.
8. Update dependency graph and architecture roadmap only after the implementation and evidence exist.

## 7. Explicit non-goals

- Do not move Life's periodic autonomous thinking to event-driven scheduling solely to reduce calls.
- Do not reduce model quality, personality richness or necessary reasoning to save tokens.
- Do not expand the no-model executor.
- Do not make cross-platform compatibility a requirement; Windows is the target.
- Do not weaken `adminUsers` policy or grant privileged computer-control capabilities to ordinary users or group members.
- Do not alter production profiles, user memory, credentials or real platform accounts during staging tests.
- Do not merge to `main` or deploy based on this source audit.

## 8. Current status

This is a first-pass source audit only. No code change, focused regression test, Windows CI or real-host acceptance is claimed by this document. P1 remains in progress until the contract is implemented and each applicable gate has evidence.


## 9. Dedicated task Session and privilege boundary — corrected interpretation

A deeper cross-check of bridge.js, tools.js and launchTaskAgent() requires an important qualification:

- launchTaskAgent() creates a dedicated Agent Session and mounts the resolved DSH preset, installs model selection, and checks Skill/filesystem authoring tool availability.
- The task Agent setup shown in the inspected source does **not** call registerTools(agentCtx), which is the code path that registers the QQ plugin's qq_* tools and wraps them with toolTier()/memberToolTier().
- Therefore the unknown-Session fallback in memberToolTier() is **not, by itself, evidence that the current /task Agent receives QQ plugin tools**. The prior source-only interpretation that the task Session definitely bypasses the QQ tool gate was too strong; no such exploit is claimed here.
- The task Agent does receive the DSH preset's own tools. The task object and launch metadata currently carry chatId/ownerId and cwd/preset, but the inspected overlay does not pass a versioned immutable RuntimeContext or an admin-revocation validator into the DSH host-tool execution boundary.
- AsyncTaskRunner rechecks admin membership before launch and immediately before Agent start. The inspected code does not show a per-tool admin recheck after the task Agent has started. Whether this permits continued high-privilege computer/file actions after admin revocation depends on the actual DSH preset/tool wiring and must be verified in isolated real-host staging.

**Classification: high-priority P1/P2 runtime-context and authorization verification gap; not a confirmed QQ-tool exploit.** The requirement that only current adminUsers members can use high-privilege computer control remains unchanged.

### Required remediation and verification

1. Do not add QQ plugin tools to the task Agent unless the task design explicitly needs them.
2. Pass trusted immutable task-origin metadata into the DSH Agent context through a host-supported mechanism: task ID, actor ID, originating private chat, channel/account identity and generation, dedicated Session ID, lifecycle and cancellation state.
3. Identify the exact DSH tool adapter(s) that expose shell, filesystem editing, desktop/computer control or other high-privilege capabilities to the task preset.
4. Verify in the real DSH host whether those adapters support an authorization callback or trusted context lookup. If so, require a live adminUsers check immediately before each privileged action; do not trust prompt text or a role frozen at task admission.
5. If the host tool boundary cannot perform a live check, cancel/stop the Agent when admin policy changes and fail closed for high-privilege tools until the host integration can enforce it.
6. Preserve trusted non-QQ/Web behavior only for positively identified host sessions. An absent QQ chat mapping is not sufficient proof of a trusted caller, but the current /task setup must first be checked for which tool surfaces it actually exposes.
7. Add tests proving: admin removal before start blocks the task; admin removal after start blocks the next privileged host action; task Session cannot borrow another admin's context; ordinary non-admin callers remain blocked; normal trusted Web sessions retain their intended policy.

### Existing test coverage found

The branch already contains test/async-task-admin.test.mjs, which verifies all configured admins can use the command channel, non-admin/mismatched/group callers are denied, revocation during workspace preparation prevents Agent start, and plugin stop during workspace preparation prevents a late start. These tests are useful and must remain. They do **not** currently exercise revocation after task Agent start at the DSH host privileged-tool boundary.

The existing test/task-receipt.test.mjs covers receipt/stream-first-reply behavior, not task-session authorization. Add the new regression coverage in the existing focused test suite or a dedicated DSH host-tool gate suite before changing the runtime-context contract.

## 10. P1 first enforcement adapter and remaining acceptance gates

The first concrete P1 code change is now present in the branch:

- Added createTaskRuntimeGuard() to overlay/dsh-onebot-qq/lib/task-profile.js.
- ChatBridge.launchTaskAgent() registers it through the pinned DSH Agent-scoped agentCtx.tools.guard() inside setup(agentCtx, agent).
- The guard binds the exact task Agent Session and re-reads the live adminUsers list on every tool dispatch. It also validates the exact private:<ownerId> origin, current QQ bot selfId, task running/cancelled state, timeout deadline and DSH execution signal.
- If the DSH Agent-scoped guard API is missing or the Agent Session differs from the requested Session, setup fails closed before task execution.
- The guard covers the DSH preset tools exposed to the dedicated task Agent. The current task setup does not register QQ plugin qq_* tools; this change does not expand the task Agent's tool surface.
- Tests cover valid admin task Session, live admin revocation between dispatches, private/group/owner mismatch, wrong Agent Session, aborted signal, terminal/cancelled/stopping/expired task, bot identity change and unavailable policy; bridge wiring is statically checked.

### CI acceptance

The GitHub Actions run for commit 15f13b0e completed successfully on Windows Node 24.24.0:
- 150/150 offline tests passed across 22 test files.
- Patch coverage and privacy scan passed.
- dsh-dafeiyu-life@2.8.7: 45 files patch/overlay LF-normalized byte-for-byte identical.
- dsh-onebot-qq@0.12.1: 28 files patch/overlay LF-normalized byte-for-byte identical.
- Native ESM memory runtime integration passed.

### Remaining limitations — do not mark P1 complete

- No isolated real DSH staging run has yet exercised this new task guard. CI proves the pinned package patch applies and matches the overlay; it does not prove runtime authorization behavior.
- The guard prevents subsequent tool dispatch after admin revocation. It does not retroactively stop a tool already executing. Agent cancellation still depends on task cancel, timeout, plugin stop, or a reliable policy-change event; real-host staging must establish the actual behavior.
- The guard is the first enforcement adapter, not the complete RuntimeContext contract. Account generation, parent/child Agent inheritance, event correlation, late usage attribution, notification delivery semantics and stale-scope trace finalization remain to be implemented or validated.
- Do not merge main or deploy production until isolated staging verifies admin revocation between two tool calls, two-admin isolation, non-admin/group denial, account identity change, cancellation and no orphan Agent/workspace.

The previous overlay-only prototype failure is resolved: the current bridge/profile code and patches/dsh-onebot-qq.patch were updated together and the latest CI patch/overlay comparison passes. Future code changes must remain atomic across overlay, tests and generated package patch.

## 11. Cross-layer P1 observations from the R3 real-host evidence

The R3 staging report adds two runtime-context/observability findings on the Life side. They do not invalidate the R3 security PASS, but they should be included in the shared lifecycle contract:

- **P1-LIFE-01 — stale-scope trace cannot reach a terminal diagnostic state.** During real Session switch and Session revision invalidation, the private-read result correctly returned unavailable, with no execution plan/result and no deliverable proof. However, the trace writer's scope guard also rejected the terminal diagnostic write, leaving the persisted trace at state="running" after the request had ended. Authorization must continue to reject writes against stale scopes; the fix is to separate immutable diagnostic correlation/finalization from permission to continue business work, so the old trace can be closed as blocked without writing into the new Session or reviving the old scope.
- **P1-LIFE-02 — local memory receipt label is semantically misleading.** The successful local private-read path reports source="local" and does not create an external admission or perform a platform action, but its generic trace delivery label still says platform-confirmed. This can mislead operators and downstream reflection/analytics. Introduce typed receipt/delivery semantics such as local-read-verified, platform-delivered, platform-rejected, and outcome-unknown; do not infer platform execution from a generic verified result.

Required tests: stale Session switch and revision must close the old diagnostic trace exactly once as blocked; the new Session must remain untouched; local-read traces must never claim platform delivery; actual platform actions must retain their existing receipt verification.


## 12. Pinned DSH API verification: per-Agent tool guard is available

The DSH dependency used by the R3 staging environment is @deepseek-ai/dsh 0.3.0-rc.5. Its matching upstream source tag was checked directly: deepseek-ai/deepseek-harness tag dsh-v0.3.0-rc.5, commit 42235f1263a2e7bd2e07617d27f498dcbb77a261.

The pinned source confirms a concrete implementation path; this is stronger than relying on current-master documentation:

- Agent creation accepts a scoped setup callback. The callback receives the unpublished Agent's agentCtx and explicit Agent object; registrations made through agentCtx are scoped to that Agent and are disposed with it.
- The same pinned source exposes agent-scoped ctx.tools.guard(guard). The guard runs after extensible tools/pre-execute policy and approval, before dispatch, and is monotonic: a later listener cannot turn a denial back into permission.
- ToolExecution exposes exec.agent and exec.signal. The guard can therefore verify the exact calling Agent/Session and current task lifecycle; the tool body receives the cancellation signal for cooperative cancellation.

### Recommended implementation shape

In launchTaskAgent(task), after the independent Session ID is fixed and inside setup(agentCtx, agent):

1. Capture an immutable task-origin record in trusted closure state: task ID, owner ID, exact private chat ID, generated Session ID, creation time and account/bot generation when available.
2. Register an agent-scoped guard through agentCtx.tools.guard(...).
3. The guard must deny unless exec.agent.session.id exactly equals the captured Session ID; the task is still running; cancellation/shutdown has not been requested; the current policy still lists ownerId in adminUsers; and chatId is exactly private:ownerId.
4. Return a structured, non-secret denial reason. Do not echo private prompt content, credentials or arbitrary task fields.
5. Preserve handle.cancel()/dispose() and ensure long-running tool bodies honor exec.signal. A guard prevents new tool dispatch; it does not retroactively stop an already-running side effect.
6. Add a policy-change cancellation path if DSH config updates expose a reliable event. If no reliable event exists, document the revocation latency and keep the per-call guard as the mandatory dispatch boundary; do not claim instantaneous cancellation of an already-running action.
7. Do not rely on prompt instructions, QQ chat mapping, model-visible tool descriptions or the task's initial admission as authorization.

This design can cover DSH preset tools without registering QQ plugin tools on the task Agent. It also avoids changing global tool policy or weakening trusted Web sessions. Before implementing, inspect the exact installed 0.3.0-rc.5 package tree in the Windows staging profile to confirm its resolved ctx.tools.guard API matches the pinned source tag and add an integration test that revokes adminUsers between two tool calls.

### DSH source references

- Agent API: packages/core/agent/README.md and packages/core/agent/src/index.ts at dsh-v0.3.0-rc.5.
- Tool guard contract and execution fields: packages/core/tools/README.md and packages/core/tools/src/index.ts / contracts.ts at dsh-v0.3.0-rc.5.
- Guard semantics: scoped monotonic denial after extensible pre-execute/approval and before dispatch; ToolExecution carries the calling Agent and AbortSignal.



## 10. R3 snapshot follow-up — 2026-12-29

This addendum supersedes only the affected observations above; the original first-pass audit remains as historical evidence.

### 10.1 Transport/account generation

The first-pass concern P1-QQ-02 remains valid at the full RuntimeContext level: the durable task record still has no versioned cross-plugin account-generation envelope. However, the QQ /task dispatch path now has a narrower in-memory fence:

- `ChatBridge.launchTaskAgent` captures the active `connection.socket` object before awaiting preset resolution.
- The per-Agent guard compares the current socket object by reference on every DSH tool dispatch, in addition to checking `selfId`.
- The periodic authority watcher uses the same guard and requests Agent cancellation when the socket reference changes.
- A same-self_id reverse WebSocket replacement is therefore rejected even if the connection's boolean connected state never transitions through false.
- This is not a durable numeric accountGeneration, does not yet cover Life/Bilibili/host sessions, and cannot revoke an already-dispatched side effect.

The guard and integration regression are covered by passing Windows Node 24 CI for commit `4a4340814fcb5ac4c141cdb705d4b42b70868ef1`.

### 10.2 Notification delivery state correction

The old P1-QQ-05 wording described a generic `delivery='failed'` path and is obsolete for the current R3 snapshot. Current `AsyncTaskRunner` uses explicit states:

- `pending`: not attempted;
- `claimed`: durable claim before transport call;
- `rejected-definite`: pre-dispatch persistence/online failure, safe to retry;
- `sent-confirmed`: transport returned a non-empty message ID;
- `outcome-unknown`: transport returned no verifiable ID or threw after possible partial delivery; do not blindly retry;
- `suppressed-policy`: owner/admin authority is no longer valid.

This intentionally favors at-most-once notification where transport outcome is ambiguous. The remaining tradeoff is that an unknown outcome can leave the user without a confirmed completion notice; operator-visible recovery is a future improvement, not grounds for blind resend.

### 10.3 Remaining P1 scope

- Introduce a trusted RuntimeContext factory and immutable context envelope shared across Life and QQ; do not persist live handles or AbortSignal.
- Define a proper account-generation source at the OneBot connection owner and Life/Bilibili account binding boundaries, then adapt it into RuntimeContext. Socket object identity remains a temporary QQ-specific fence.
- Bind task/turn/execution IDs through Agent events and usage telemetry; ensure late events can only close diagnostics, never mutate a newer task/session.
- Audit every preset-exposed privileged tool's cooperative cancellation and final side-effect commit point. The DSH dispatch guard cannot undo an already-running tool.
- Measure whether the synchronous /task receipt send materially delays the task pump under a slow transport before changing ordering; preserve the deterministic acceptance receipt.
- Complete isolated DSH staging for same-account socket replacement, account rebind, admin hot reload, in-flight tool cancellation and notification reconnect/crash cases.


## 11. RuntimeContextV1 implementation follow-up — 2026-12-29

The earlier source audit described the context as implicit. A first QQ-only implementation now exists; this supersedes only the relevant gap status, not the remaining cross-plugin findings.

- New `shared/runtime-context.mjs` provides a trusted immutable version-1 context factory, structural/source-channel validation, expected identity checks and legal lifecycle snapshots.
- `OneBotConnection.accountGeneration` advances on socket bind/attach, replacement, active close and stop. It is process-local; it is not yet a durable account binding generation shared with Life/Bilibili.
- `ChatBridge.launchTaskAgent` captures the current bot ID, socket reference and generation before awaiting preset selection, then constructs a QQ-private RuntimeContext bound to the exact generated DSH Session and task deadline.
- The per-Agent dispatch guard validates this context and compares the captured generation to the current OneBot generation. Socket object identity remains an additional replacement fence.
- `AsyncTaskRunner` rejects Session events that do not match the live task context, moves context to `cancelling` on user cancel/timeout/stop, and moves it to a terminal lifecycle at finalization. The bridge transitions it on live authority revocation. The context is not restored as authority; restored running tasks remain non-replayable.
- Installer and staging scripts now copy/mirror the shared module at the real `<DSH_HOME>/shared/` path. A OneBot overlay-sync patch carries the updated package files.

Still open: verified inbound `turnId/messageId` propagation; durable or cross-plugin account generation; Life/Bilibili account binding adapters; parent/child context narrowing; cancellation at external side-effect commit points; event/usage correlation by execution ID; and isolated real DSH staging. CI success is not a substitute for those runtime tests.


### 11.1 Verification evidence

Windows Node 24 CI passed on the RuntimeContext overlay-sync commit: 127 source files syntax-checked; `check-all` 4/4; 201/201 offline tests with zero failures/skips; privacy scan; both pinned release patches applied and matched all 50 Life and 28 OneBot overlay files exactly; native ESM memory runtime integration and cross-session rebind integration passed. The run did not start a real DSH Desktop instance or use production credentials. The remaining staging and in-flight side-effect tests remain open.
