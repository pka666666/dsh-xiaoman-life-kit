# RuntimeContext Contract — Proposed P1 Design

> Status: partially implemented. A trusted, immutable RuntimeContextV1 factory and validation/transition helpers now exist in `shared/runtime-context.mjs`; QQ `/task` constructs one per Agent and validates it at each tool dispatch. This is not yet a cross-plugin end-to-end rollout.
> Target: Windows DSH 0.3.0-rc.5 baseline first. Do not treat this document as proof of enforcement.

## 1. Purpose

RuntimeContext is the trusted, immutable correlation and authorization context for one execution unit. It prevents identity, channel, account, Session, Turn and Task ownership from being reconstructed independently at each plugin boundary.

It is not a capability by itself. It carries identity and lifecycle facts; authorization is still evaluated by the relevant policy at the execution boundary.

## 2. Identity model

Keep these identities distinct:

| Identity | Meaning | Lifetime |
|---|---|---|
| actorId | Authenticated human or trusted system initiator | Across turns, subject to identity source |
| role | Current policy-derived role (admin/member/system) | Re-evaluated when policy changes |
| channel | Entry channel, e.g. qq, bili, web, host | Execution context |
| conversationId | Exact private/group/channel conversation identity | Conversation |
| accountId | Bot/platform account identity (opaque, non-secret) | Account binding |
| accountGeneration | Monotonic generation incremented on rebind/logout/config replacement | Account binding generation |
| sessionId | Exact DSH Session ID | Session |
| turnId | Exact initiating Turn/message identity | Turn |
| taskId | Durable task identity | Async task |
| executionId | One actual tool/model/platform attempt | One attempt |
| traceId | Diagnostic correlation identity | Trace lifetime |

Never use one of these values as a substitute for another. In particular, QQ chat ID is not a Session ID; Session ID is not an account identity; task ID is not a turn ID; and a role stored at task creation is not current authorization.

## 3. Proposed immutable shape

The runtime owns construction. Model output, prompt text, user arguments and persisted task JSON must never be allowed to construct or override this object.

~~~ts
type RuntimeContextV1 = Readonly<{
  version: 1
  contextId: string
  traceId: string
  actor: Readonly<{
    id: string
    source: 'qq-private' | 'qq-group' | 'bili-owner' | 'web-user' | 'host-system'
  }>
  channel: 'qq' | 'bili' | 'web' | 'host'
  conversation: Readonly<{
    id: string
    kind: 'private' | 'group' | 'session' | 'system'
  }>
  account: Readonly<{
    id: string
    generation: number
  }> | null
  session: Readonly<{
    id: string
    generation: number
  }>
  turn: Readonly<{
    id: string
    messageId?: string
  }> | null
  task: Readonly<{
    id: string
    createdAt: number
    deadlineAt: number
  }> | null
  lifecycle: 'created' | 'queued' | 'starting' | 'running' |
             'cancelling' | 'completed' | 'failed' | 'cancelled'
}>
~~~

The schema is a design sketch, not a mandate to persist every field. Persist only stable identifiers and recovery facts. Never persist AbortSignal, live handles, credentials, access tokens, raw prompts or raw conversation content.

## 4. Trust and construction

- QQ private origin: actorId must match the numeric target in the exact private chat ID; admin status comes from the current adminUsers policy.
- QQ group origin: role is member unless a separately verified policy says otherwise; group membership must never inherit a private admin grant.
- Bilibili owner origin: identity comes from the existing verified account binding and generation.
- Web/host origin: only explicit host registration may mark a caller as trusted. Missing QQ mapping is not proof of Web/host trust.
- Async task origin: constructed from the authenticated command event and captured task metadata by the bridge/runtime, never from model prompt text.
- Child/subagent origin: inherit an explicit parent relationship and narrow capabilities; never infer parent authority from a user-supplied Session ID.

## 5. Validation boundary

One shared validator should expose a pure/read-only check such as:

~~~ts
validateRuntimeContext(context, {
  phase,
  expectedAgentSessionId,
  currentAccountGeneration,
  currentAdminUsers,
  taskState,
  signal,
  now,
})
~~~

It returns a typed decision, not a boolean, e.g. allow, actor-mismatch, session-mismatch, account-generation-changed, admin-revoked, task-terminal, cancelled, deadline-exceeded, unknown-context.

Mandatory checks:
- at inbound authentication and task creation;
- when queued work is dequeued;
- after Agent creation returns;
- after asynchronous workspace preparation;
- immediately before Agent start;
- before each privileged tool dispatch;
- before each external write/side effect;
- when consuming Session events and model usage;
- before result/notification delivery;
- on account rebind, plugin stop and cancellation.

The validator must be fail-closed for unknown task contexts. Platform API authorization remains an independent final check.

## 6. DSH integration

Pinned DSH 0.3.0-rc.5 supports:
- Agent creation with a scoped setup(agentCtx, agent) callback;
- per-Agent registration disposal with Agent lifecycle;
- agentCtx.tools.guard(guard), a monotonic denial evaluated before tool dispatch;
- ToolExecution.agent and ToolExecution.signal.

For /task, `launchTaskAgent` now constructs a trusted RuntimeContextV1 before Agent creation and installs a guard through `agentCtx.tools.guard()`. Each dispatch validates the exact actor/private conversation, channel, bot account and captured process-local accountGeneration, Agent Session, task ID/lifecycle, cancellation, current adminUsers membership and deadline. It also compares the captured OneBot socket object to detect same-self_id reverse WebSocket replacement even when `connectedFlag` stays true. Invalid non-private or owner/chat-mismatched origins are rejected before Agent creation. This remains a QQ-only adapter: durable cross-plugin accountGeneration, verified initiating turn/message identity, parent/child context inheritance and Life/Bilibili integration are still pending.

A guard blocks new dispatches; it cannot undo an already-running side effect. Existing tools must honor exec.signal. If admin policy changes can be observed reliably, cancel the Agent immediately as well; otherwise document that current in-flight tool execution may continue until cooperative cancellation or completion.

Do not install QQ plugin tools on the task Agent merely to reuse the QQ bridge. Do not change the global trusted-Web policy to accommodate task sessions.

## 7. Lifecycle and event correlation

Use one explicit state machine:

~~~text
created -> queued -> starting -> running
                              -> cancelling
running -> completed | failed | cancelled
cancelling -> cancelled | failed
~~~

Rules:
- terminal states are immutable;
- duplicate events are idempotent by executionId/event sequence;
- late events may close diagnostics but cannot mutate business state after terminalization;
- a new Session/account generation cannot inherit the prior context;
- a task is never replayed from running after process restart because external side effects may already have occurred;
- queued tasks resume only if the durable owner identity and current policy are still valid.

## 8. Diagnostic trace versus authority

A stale scope must remain unauthorized. However, the diagnostic record for the old scope must still be able to reach a terminal state such as blocked/invalidated.

Separate:
- business mutation permission: requires the live RuntimeContext and must fail closed;
- diagnostic finalization: may append a bounded terminal record to the old trace using its immutable traceId/contextId, without writing into the new Session or restoring old authority.

Typed delivery/result values should distinguish local read, platform delivery, platform rejection, and unknown outcome. A verified local read must never be labelled platform-confirmed.

## 9. Async notification delivery

Task execution status and notification delivery status are separate state machines. Do not overload one notified boolean.

Proposed delivery states:
- pending
- claimed
- sent-confirmed
- rejected-definite
- outcome-unknown
- suppressed-policy

Retry only when the transport can prove definite rejection or supports an idempotency key. For outcome-unknown, preserve the unknown state and expose operator recovery; blind retry risks duplicate messages. A confirmed send must never be resent on restart.

## 10. Compatibility and migration

- Keep the current AsyncTaskRunner task record readable as version 0; add a versioned context envelope without changing prompt content.
- Unknown/malformed context records fail closed and do not gain elevated capabilities.
- Existing task history remains readable and terminal; old running tasks remain non-replayable.
- Existing QQ private/group identity rules and adminUsers configuration remain authoritative.
- No changes to Life scheduler cadence, quotas, model route or personality are implied by this contract.

## 11. Required tests

1. Admin private task, non-admin private, group, mismatched owner/chat and two-admin isolation.
2. Runtime admin revocation while queued, while creating Session, while attaching workspace, before start, and between two tool calls.
3. Account generation change while queued/running; old task cannot call tools or deliver result.
4. Session ID mismatch, unknown context, duplicate context ID and task ID reuse.
5. Cancel/timeout/stop at every awaited boundary; no orphan Agent/workspace.
6. Late Session events and usage samples after terminal state or Session rebind.
7. Stale Life scope can close its old trace as blocked without changing new Session state.
8. Local read result never claims platform delivery.
9. Notification definite rejection vs unknown outcome vs confirmed delivery; no silent loss and no blind duplicate.
10. Restart: running tasks are not replayed; queued tasks revalidate policy before resume.

## 12. Exit criteria

RuntimeContext is not complete until:
- all privileged execution boundaries consume the same trusted context;
- current policy and generation are revalidated at dispatch;
- unknown/expired/stale contexts fail closed;
- all lifecycle and late-event tests pass;
- Windows Node 24 CI and patch/overlay verification pass;
- isolated real DSH staging confirms the installed 0.3.0-rc.5 API and actual tool path;
- no production data or accounts were modified during acceptance.


## 11. Implemented slice — 2026-12-29

The first concrete RuntimeContextV1 slice is wired to the QQ background-task path:

- `shared/runtime-context.mjs` owns the versioned immutable factory, source/channel consistency checks, identity validation and legal lifecycle transition helper. The factory is called only from trusted bridge code.
- `OneBotConnection.accountGeneration` is process-local and monotonic: it advances on forward socket bind, reverse socket attach/replacement, active socket close and transport stop. A stale close callback from a replaced socket cannot advance or invalidate the current generation.
- `ChatBridge.launchTaskAgent` captures bot ID, socket reference and account generation before asynchronous preset resolution, then constructs the RuntimeContext with QQ private actor/conversation, account generation, exact DSH Session, task ID/deadline and running lifecycle.
- `createTaskRuntimeGuard` validates the immutable context and rechecks current account generation and socket identity on every DSH tool dispatch, in addition to the existing live admin, task, Session, cancellation and deadline checks.
- `AsyncTaskRunner` correlates Session events against the in-memory context identity, transitions to `cancelling` on user cancel/timeout/stop, and transitions to a terminal context snapshot at finalization. The bridge does the same on live authority revocation. The context is not restored as authority after process restart; running tasks are still never replayed.
- `scripts/install-overlay.mjs` now installs the shared RuntimeContext module to `<DSH_HOME>/shared/`; the offline staging mirror reproduces the actual DSH path. An incremental OneBot overlay-sync patch carries the package-local changes.

Limits: accountGeneration is currently a process-local OneBot transport generation, not a durable account generation shared with Life/Bilibili. Turn identity is null because the `/task` command adapter does not yet pass a verified source message/turn ID. The RuntimeContext does not itself grant permissions; current policy checks remain at the execution boundary. Real DSH staging is still required before claiming host-runtime acceptance.


### 11.1 Offline and release-patch verification

The first QQ slice passed Windows Node 24 CI on commit `372ed003e6ca26743af477a5cb6f22a523d9e07c`: 127-file syntax check, all 4 `check-all` gates, 201/201 offline tests (0 failed / 0 skipped), privacy scan, Life 2.8.7 patch application and 50-file exact overlay comparison, OneBot 0.12.1 patch application and 28-file exact overlay comparison, native ESM memory runtime integration, and cross-session rebind integration. This proves the repository's offline and release-patch gates; it does not prove a live DSH Desktop staging run.
