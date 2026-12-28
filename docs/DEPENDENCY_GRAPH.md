# Runtime Dependency Graph (Overlay + Upstream)

> Status: first-pass static graph, based on the PR branch `codex/architecture-boundaries-audit`.
> This document distinguishes verified source edges from runtime composition and unresolved upstream closure. It is not a claim that every transitive dependency in both npm packages has been enumerated.

## 1. Resolution model

The installed runtime is not the overlay directory by itself:

1. Life upstream baseline: `dsh-dafeiyu-life@2.8.7`.
2. QQ upstream baseline: `dsh-onebot-qq@0.12.1`.
3. `patches/*.patch` records the unified diff from the upstream baseline to the customized package.
4. `overlay/<package>/` is the authoritative source for customized/replaced files.
5. `shared/qq-bridge-channel.mjs` is installed separately under the DSH shared directory and imported by both plugins.

For a relative import inside a package, resolve against the customized overlay file when that path exists; otherwise resolve against that package's pinned upstream baseline. Node built-ins and DSH host packages are external runtime dependencies. This resolution rule is required before drawing any cross-package or cycle conclusions.

The Life upstream tree at tag `v2.8.7` was available for source inspection. The QQ repository is identified by the project README as `mario841859784/dsh-onebot`, but the GitHub ref for the exact `0.12.1` npm package could not be resolved in this pass. The existing `scripts/verify-patch-apply.mjs` is the authoritative exact-source route: it runs `npm pack dsh-onebot-qq@0.12.1`, extracts the tarball, applies the patch, and checks every overlay file. That temporary extraction is deleted at process exit, so the remaining task is to preserve or emit a machine-readable import manifest during this same verified run; no guessed GitHub tag is needed.

## 2. Scan scope

- 65 JavaScript/ESM files under both package overlays were enumerated from the PR branch tree.
- Direct static `import`, `export ... from`, and CommonJS `require()` specifiers were inspected for the core Life files, all remaining Life overlay modules, and the QQ bridge/task/transport modules.
- Core upstream Life files imported by the memory and behavior paths were inspected at `v2.8.7`, including `life-agent-read-runtime.mjs`, `life-action-protocol.mjs`, `dual-context-agency.mjs`, `owner-todos.mjs`, `recall-request.mjs`, and `active-recall-contract.mjs`.
- Dynamic imports, dependency injection, callback registration, tool registration, filesystem data access, and host-provided APIs are not represented by static import edges. They are called out separately below.

## 3. Domain graph: Life

```mermaid
flowchart TD
  INDEX["Life index.js<br/>composition root"]
  PLANNER["autonomous-planner.mjs<br/>planning + candidate orchestration"]
  WILL["life-willingness.mjs<br/>decision / willingness application service"]
  READ["life-agent-read-runtime.mjs<br/>private read execution coordinator"]
  ACTION["life-action-protocol.mjs<br/>typed action protocol"]
  LTM["long-term-memory.mjs<br/>legacy memory facade + tool wiring"]
  RETRIEVER["memory-retriever.mjs<br/>recall candidate selection"]
  GATEWAY["life-memory-gateway.mjs<br/>episode persistence + policy + projections"]
  EMOTION["emotional-state.mjs<br/>emotion state owner"]
  PERSONA["personality-evolution.mjs<br/>evidence-derived traits/style"]
  VOICE["life-voice-context.mjs<br/>read-only context composition"]
  AGENCY["dual-context-agency.mjs<br/>decision metadata / attempt history"]
  SHARED["shared/qq-bridge-channel.mjs<br/>cross-plugin contract"]

  INDEX --> PLANNER
  INDEX --> WILL
  INDEX --> LTM
  INDEX --> GATEWAY
  INDEX --> RETRIEVER
  INDEX --> EMOTION
  INDEX --> PERSONA
  INDEX --> VOICE
  INDEX --> AGENCY

  PLANNER --> WILL
  PLANNER --> READ
  PLANNER --> RETRIEVER
  PLANNER --> ACTION
  WILL --> RETRIEVER
  WILL --> ACTION
  READ --> WILL
  READ --> ACTION
  READ --> VOICE

  LTM --> WILL
  LTM --> READ
  LTM --> ACTION
  LTM --> GATEWAY
  RETRIEVER --> GATEWAY
  PERSONA -. "injected memoryGateway port" .-> GATEWAY
  VOICE --> EMOTION
  VOICE --> PERSONA
  VOICE --> AGENCY
  INDEX <--> SHARED
```

Dashed/solid arrows describe observed dependency or composition relationships, not a claim that each is a direct static import. The graph deliberately distinguishes the composition root from module-to-module imports.

### 3.1 Verified direct-import facts

- `index.js` is a very large composition root (13,823 lines in this branch). It imports the planner, willingness service, memory gateway, long-term memory facade, retriever, emotion state, personality evolution, voice context, and numerous feature adapters.
- `autonomous-planner.mjs` is 3,818 lines and imports memory retrieval, private-read runtime, willingness-related contracts, task/todo storage, opportunity sources, video exploration, action protocol, and multiple feature-specific adapters.
- `long-term-memory.mjs` is now 814 lines after extracting `identity-memory-store.mjs`. It remains a compatibility facade and Session adapter: it still imports `life-willingness.mjs`, `life-agent-read-runtime.mjs`, `life-action-protocol.mjs`, and `owner-todos.mjs`, so private-read tool registration and behavior coordination remain the next boundary to separate.
- `memory-retriever.mjs` is 1,267 lines. It imports embedding index, active-recall contracts, account memory boundary, video experience/scene evidence, recall request, and owner recall tools.
- `life-memory-gateway.mjs` is 1,588 lines. It imports episodic snapshot/authority, general experience, storage layout, hybrid search, private policy, Bili content references, video evidence, action memory, detail storage, observation groups, durable locking, and memory associations.
- `life-willingness.mjs` is 989 lines. It imports `memory-retriever.mjs`, `life-voice-context.mjs`, `life-action-protocol.mjs`, context delivery, planner atomicity, willingness admission, and message burst handling.
- `life-agent-read-runtime.mjs` imports `life-willingness.mjs`, recall request/contracts, action protocol, interaction privacy, and voice context.
- `personality-evolution.mjs` receives `memoryGateway` through dependency injection rather than importing the gateway module. This is a useful existing port seam.
- `emotional-state.mjs` owns its persisted emotion state and imports storage layout plus durable file locking. `life-voice-context.mjs` is a small read-only composition helper; it imports context-budget utilities rather than owning persona state.
- `dual-context-agency.mjs` owns decision metadata/history, not execution authorization. Treat it as a behavior-domain record store, not a permissions module.

### 3.2 Main boundary findings

1. **The memory-to-behavior dependency points in the wrong direction.** `long-term-memory.mjs` imports willingness, private-read runtime, and action protocol. The memory core should not depend on the behavior application layer. Keep private-read authorization in a use-case/application adapter; pass a verified, scoped capability to the memory port.
2. **The behavior application consumes memory directly, but through a broad module.** Planner and willingness use `memory-retriever`; the future memory application port should expose typed recall candidates and evidence, not storage handles or unrestricted history.
3. **The gateway is a persistence/domain-policy/projection bundle.** Split its responsibilities behind stable interfaces first; do not split files mechanically. A sensible internal decomposition is episode repository, access policy, decay/lifecycle, evidence projection, and association/search services.
4. **There are two distinct persistent memory owners, not one interchangeable store.** `long-term-memory.mjs` owns identity/profile memories in its own JSON store (manual/reflected/owner-DM facts, consolidation, backup/restore); `life-memory-gateway.mjs` owns episodic life evidence, private-social evidence, visual details, associations, decay and forgetting. `memory-retriever.mjs` combines their projections and embedding search. The future application API may present one recall surface, but the underlying repositories and write policies must remain distinct.
5. **The planner is a feature orchestrator, not a kernel.** Its many injected callbacks and imports show it currently coordinates candidate production, decision parsing/validation, todo lifecycle, and execution adapters. It should eventually emit typed intents and hand them to a behavior kernel.
6. **The composition root is carrying too much implementation detail.** Life `index.js` should gradually become a composition root. Migrate by replacing one dependency group at a time with application services, not by moving large blocks wholesale.

## 4. Domain graph: QQ transport and shared channel

```mermaid
flowchart TD
  QQINDEX["QQ index.js"]
  BRIDGE["QQ bridge.js"]
  INBOUND["inbound.js"]
  OUTBOUND["outbound.js"]
  TOOLS["tools.js"]
  TASK["async-task-runner.js"]
  PROFILE["task-profile.js"]
  WORKSPACE["task-workspace.js"]
  SHARED["shared/qq-bridge-channel.mjs"]
  LIFE["Life QQ owner bridge"]

  QQINDEX --> SHARED
  BRIDGE --> INBOUND
  BRIDGE --> OUTBOUND
  BRIDGE --> TOOLS
  BRIDGE --> TASK
  TASK --> PROFILE
  BRIDGE --> WORKSPACE
  BRIDGE --> SHARED
  LIFE --> SHARED
```

- The QQ `bridge.js` is a transport composition root (2,241 lines) that imports inbound/outbound processing, tools, group capabilities, recovery, task runner/workspace/profile, and the shared channel.
- `async-task-runner.js` is a 704-line isolated task lifecycle module and depends on `task-profile.js`; workspace interaction is injected/managed by the bridge path.
- Both plugin overlays import the same external `shared/qq-bridge-channel.mjs`. Keep it as a narrow protocol/identity handoff contract. It must not become a backdoor for importing Life internals into QQ or QQ internals into Life.
- The QQ plugin's unmodified upstream closure at exact npm package version 0.12.1 still needs reproducible source extraction before a complete cross-package graph or cycle scan can be claimed.

## 5. Runtime edges not visible in static imports

These are important dependencies but cannot be inferred from import statements alone:

- `createAutonomousPlanner({...})` receives a large set of callback dependencies for reading, todo mutation, opportunity execution, public interaction, video exploration, and write receipts.
- `createPersonalityEvolution({memoryGateway})` uses an injected gateway port. This is a useful seam for keeping personality derivation independent of storage implementation.
- Private main-session reads pass through tool registration and `authorizePrivateRead`, then through the current owner-turn/read-declaration/willingness checks in the execution coordinator.
- QQ/Life integration uses a separately installed shared module and process-local registration, not a normal package dependency.
- Host APIs, DSH tools, model invocation, platform adapters, and filesystem-backed state are external/runtime dependencies.

## 6. Recommended target dependency direction

```mermaid
flowchart TB
  CHANNEL["Channel adapters<br/>QQ / Bili / Main Session"]
  APP["Application services<br/>Memory use cases / Behavior planning / Persona context"]
  MEMPORT["Memory ports<br/>recall / read / write / forget / inspect"]
  BEHPORT["Behavior ports<br/>authorize / execute / cancel / receipt"]
  MEMKERNEL["Memory kernel<br/>repositories / privacy / lifecycle / index"]
  BEHKERNEL["Behavior kernel<br/>scope / permissions / scheduler / executor / receipts"]
  HOST["Host and platform adapters"]

  CHANNEL --> APP
  APP --> MEMPORT
  APP --> BEHPORT
  MEMPORT --> MEMKERNEL
  BEHPORT --> BEHKERNEL
  MEMKERNEL --> HOST
  BEHKERNEL --> HOST
```

Rules:

- Memory application may depend on memory ports; memory kernel must not import planner/willingness/QQ channel modules.
- Behavior application may request memory through a typed recall port; it must not access raw memory files or unrestricted history.
- Behavior kernel owns execution authorization and lifecycle. A model-produced intent is data, not authority.
- Persona context reads from its state owners; it does not become a new writable copy of all persona/emotion/relationship data.
- Channel adapters translate identities/protocols and call application services. Shared channel contracts remain narrow and versioned.

## 7. What is not yet proven

- No repository-wide “zero cycles” claim is made. The overlay direct imports have been inspected, but the full transitive closure of every unmodified upstream module and all dynamic/runtime edges has not yet been materialized.
- The exact QQ 0.12.1 npm source tree is already fetched and extracted transiently by `verify-patch-apply.mjs` in the Windows CI workflow. It is not yet retained as a graph artifact, so the complete unmodified transitive closure and cycle scan remain unproven. The next tooling change should emit an import manifest (or preserve the extracted tree as a CI artifact) from that exact verified package directory.
- Patch application and overlay equality still need to be run after the existing baseline coverage failure is resolved or explicitly isolated. This pass does not silently treat that CI gate as successful.

## 8. Next safe migration slice

Do not move files yet. First define contracts and boundary tests for one path:

1. `MemoryRecallPort`: typed recall request, account/domain scope, visibility, provenance, sensitivity, and candidate IDs; no raw filesystem access.
2. `PrivateReadUseCase`: checks owner-turn declaration and willingness before calling the memory port; returns only an authorized evidence projection.
3. `MemoryKernel`: persistence, access policy, decay/lifecycle, and evidence projection behind the port; keep existing file/SQLite formats.
4. Compatibility facade: retain current `long-term-memory` and gateway APIs while callers migrate.
5. Tests: reject scope widening, cross-account evidence, private read without authorization, raw-history use in model context, and unauthorized writes/forget operations.

After this seam passes Windows tests, migrate one caller (the main-session private recall tool) before touching the planner or storage layout.


## Identity-memory kernel extraction update

The first code slice is now implemented:

```mermaid
flowchart TD
  SessionTools["long-term-memory.mjs<br/>Session tools + owner-turn adapter"] --> Kernel["identity-memory-store.mjs<br/>JSON store + recall/domain kernel"]
  Kernel --> NodeFS["Node fs/path"]
  SessionTools --> SelfPolicy["self-record / private-read policy"]
  SessionTools --> Behavior["Life willingness / action protocol / owner TODO"]
```

`identity-memory-store.mjs` has no imports from Life behavior, Session, QQ or task modules. The compatibility facade injects only the existing self-record predicates/validator and emotion-imprint validator, preserving those policies without making them dependencies of the storage/recall kernel. The model-facing tool adapter remains in `long-term-memory.mjs`; that is the next separate migration.


## 运行时授权与计量补充（2026-12-29）

### QQ /task 工具授权路径

```mermaid
flowchart TD
  QQ[QQ 私聊命令] --> Runner[AsyncTaskRunner]
  Runner -->|ownerId + private chatId| Bridge[ChatBridge.launchTaskAgent]
  Bridge --> Setup[DSH Agent scoped setup]
  Setup --> Guard[agentCtx.tools.guard]
  Guard -->|exact Agent Session + live policy| Admin[policy.adminUsers]
  Guard -->|allow / deny before dispatch| Preset[DSH preset tools]
  Preset --> Signal[ToolExecution.signal]
```

- 当前任务 Agent 不调用 QQ registerTools；它使用 DSH preset 工具。Guard 绑定 exact Agent Session，并在每次 tool dispatch 时重读 adminUsers。
- Guard 只阻止后续 dispatch；已经开始的工具调用需要合作取消或 Agent cancel signal。真实宿主 staging 尚待验收。
- 具体实现与限制见 P1_SESSION_RUNTIME_CONTEXT_AUDIT.md；总体契约见 RUNTIME_CONTEXT_CONTRACT.md。

### Token 计量路径

```mermaid
flowchart TD
  Host[Life host-model-call] --> Stream[DSH LLM StreamChunk]
  Stream --> Usage[Provider usage chunk]
  Usage --> Journal[model-invocation-journal]
  Journal --> Report[按 scene/model/day 聚合]
  Report --> Price[版本化价格表]
  Price --> Cost[可核实成本]
```

- 当前 invocation journal 有调用归因但 tokenUsage 尚为 not-reported；model-usage 是 task-launch 次数，不是 token 账单。
- 成本测量先于任何自主调度优化；不改变周期性思考、情绪、兴趣或主动回忆。详见 TOKEN_COST_OBSERVABILITY_PLAN.md。
