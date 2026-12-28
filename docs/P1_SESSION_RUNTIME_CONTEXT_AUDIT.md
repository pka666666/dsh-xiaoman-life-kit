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


## 9. Additional high-priority finding: task Session bypasses QQ turn-role mapping

A deeper cross-check of `bridge.js` and `tools.js` identified a concrete authorization-boundary mismatch:

- `launchTaskAgent()` creates a dedicated Agent Session and returns its Session ID to `AsyncTaskRunner`.
- `AsyncTaskRunner` indexes that Session only in its own `bySession` map. It does not register the task Session in `ChatBridge.registry.bySession`, which backs `chatForSession()`, `canEditFiles()` and `memberToolTier()`.
- `tools.js` wraps every QQ tool with `toolTier(bridge, exec)`, which calls `bridge.memberToolTier(exec.agent.session.id)`.
- `ChatBridge.memberToolTier()` returns `'all'` when the Session has no QQ chat mapping (the intentional trusted non-QQ behavior).
- Therefore a background task Session is classified as an unmapped non-QQ caller by the QQ tool gate. The gate does not re-evaluate the originating task owner's current `adminUsers` membership for each QQ tool call.

The task is initially admitted only from an admin's own private chat, and the runner rechecks admin membership before launch and before `handle.start()`. Those checks are valuable, but they do not close the running-task window: if the admin is removed from `adminUsers` after the Agent starts, the task Session's QQ tool gate still resolves to `'all'` because it has no origin mapping. This is a **confirmed source-level authorization gap**; no live exploitation or production impact is claimed.

**Severity: P0/P1 security blocker for the unified high-privilege execution boundary.** Do not expose the background-task pathway to production configurations where runtime admin revocation is expected to take effect immediately until this is fixed and verified.

### Required remediation

1. Give every task Session a trusted origin binding owned by the bridge/runtime, not by model prompt or tool arguments: task ID, originating private chat, actor ID, channel/account identity and context generation.
2. Ensure `memberToolTier()`, `canEditFiles()`, media-root resolution and every other QQ privileged capability resolve task Sessions through that binding.
3. For task Sessions, derive the role from the current `adminUsers` policy at each privileged tool invocation (and recheck context generation/cancellation), rather than freezing the role only at task admission.
4. Fail closed for an unknown task Session. Preserve the deliberate trusted non-QQ behavior only for positively identified host/web sessions; “not found in QQ map” must not be treated as proof that a caller is a trusted non-QQ session.
5. Revoke or cancel the active task when the originating admin is removed; tool-level checks remain necessary as defence in depth.
6. Add tests proving: active admin task gets expected tools; admin removal mid-task blocks the next privileged QQ tool call; an unrelated unmapped/forged Session cannot inherit task privileges; two admin tasks remain isolated; normal trusted Web sessions retain their existing intended policy.

### Existing test coverage found

The branch already contains `test/async-task-admin.test.mjs`, which verifies all configured admins can use the command channel, non-admin/mismatched/group callers are denied, revocation during workspace preparation prevents Agent start, and plugin stop during workspace preparation prevents a late start. These tests are useful and must remain. They do **not** currently exercise revocation after task Agent start at the `tools.js → memberToolTier()` boundary, nor the special classification of a task Session absent from `ChatBridge.registry.bySession`.

The existing `test/task-receipt.test.mjs` covers receipt/stream-first-reply behavior, not task-session authorization. Add the new regression coverage in the existing focused test suite or a dedicated bridge/tool gate suite before changing the mapping contract.


## 10. Implementation gate and repository consistency

A narrow code fix was prototyped in the overlay to make `canEditFiles()` and `memberToolTier()` consult the task runner's live owner/admin state. The focused source edits were then reverted before delivery because the repository's required release invariant is that `patches/dsh-onebot-qq.patch` must reproduce the overlay against the pinned upstream package. The GitHub Actions runs for the overlay-only prototype passed the syntax/offline-test step but failed the subsequent pinned-upstream patch-apply/overlay comparison. Leaving an overlay-only fix would make the branch internally inconsistent and would ship an un-installable or unverifiable package patch.

The branch therefore contains the **audit and remediation requirement, not the code fix**. The current working tree/branch has been restored to overlay/patch consistency for those files. The proper next implementation must be performed in a Windows Node 24 environment with the pinned `dsh-onebot-qq@0.12.1` package available, followed by the official patch generator, focused regression tests, full CI and patch-apply verification. Do not mark P1-QQ-07 fixed until all those gates pass.

The first implementation attempt also exposed a workflow issue: each GitHub Contents API file update triggers a separate PR CI run, which can create redundant concurrent runs and intermediate failing commits. For the next code change, prepare the complete code + tests + regenerated patch as one atomic Git tree/commit, then update the branch once.

## 11. Cross-layer P1 observations from the R3 real-host evidence

The R3 staging report adds two runtime-context/observability findings on the Life side. They do not invalidate the R3 security PASS, but they should be included in the shared lifecycle contract:

- **P1-LIFE-01 — stale-scope trace cannot reach a terminal diagnostic state.** During real Session switch and Session revision invalidation, the private-read result correctly returned unavailable, with no execution plan/result and no deliverable proof. However, the trace writer's scope guard also rejected the terminal diagnostic write, leaving the persisted trace at state="running" after the request had ended. Authorization must continue to reject writes against stale scopes; the fix is to separate immutable diagnostic correlation/finalization from permission to continue business work, so the old trace can be closed as blocked without writing into the new Session or reviving the old scope.
- **P1-LIFE-02 — local memory receipt label is semantically misleading.** The successful local private-read path reports source="local" and does not create an external admission or perform a platform action, but its generic trace delivery label still says platform-confirmed. This can mislead operators and downstream reflection/analytics. Introduce typed receipt/delivery semantics such as local-read-verified, platform-delivered, platform-rejected, and outcome-unknown; do not infer platform execution from a generic verified result.

Required tests: stale Session switch and revision must close the old diagnostic trace exactly once as blocked; the new Session must remain untouched; local-read traces must never claim platform delivery; actual platform actions must retain their existing receipt verification.
