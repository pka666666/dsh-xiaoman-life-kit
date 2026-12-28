# Memory Boundaries and Port Contract

> **Status:** Phase 1 is implemented: the identity-memory persistence/recall kernel now lives in `lib/identity-memory-store.mjs`; `long-term-memory.mjs` remains the compatibility facade and Session adapter. No persisted data format or runtime policy was intentionally changed.

## 1. Current data ownership

The current runtime has two distinct persistent memory owners.

| Owner | Current module | Data domain | Main responsibilities |
|---|---|---|---|
| Identity memory | lib/identity-memory-store.mjs (kernel) + lib/long-term-memory.mjs (compatibility facade) | Owner-approved identity/profile facts and reflected long-term memories | JSON persistence, semantic validation, fact-key dedupe, consolidation, backup/restore, legacy Session mount |
| Episodic memory | lib/life-memory-gateway.mjs | Bili/Life events, private-social evidence, action evidence, video details and associations | Episode persistence, access policy, decay, archive/forget, evidence projections, visual detail lifecycle |
| Recall application | lib/memory-retriever.mjs | Cross-source retrieval | Combines identity memories and episodic evidence, ranking, embedding search, owner contextual recall |
| Memory reflection application | lib/life-reflection.mjs and related services | Candidate-to-memory transformation | Selects evidence, reflects/consolidates, writes approved results through the owning service |

These stores must not be merged merely to simplify the API. They have different provenance, retention, authorization and write semantics. A unified recall surface can compose them while keeping repositories separate.

## 2. Current coupling to remove

The `long-term-memory.mjs` compatibility facade still mounts DSH tools and imports behavior services:

- life-willingness.mjs
- life-agent-read-runtime.mjs
- life-action-protocol.mjs
- owner-todos.mjs

This means a memory module currently knows about current owner turns, willingness decisions, action protocol and task state. Those are application/behavior concerns, not persistence concerns.

The desired direction is:

1. A main-session tool adapter receives the model tool call.
2. A private-read use case validates the live owner turn, declared read scope and willingness decision.
3. The behavior authorization layer issues a narrow, short-lived read capability.
4. The memory application translates the request into typed recall criteria.
5. The memory kernel independently enforces account/domain/role/actor/visibility policy and returns a safe evidence projection.

The memory kernel must not trust model-supplied identity, visibility, account tags or role strings as authorization. A request field is a selector; authority must come from the trusted host/session context and a verified capability.

## 3. Proposed contracts

The following is conceptual JavaScript contract shape, not code to paste verbatim.

### 3.1 MemoryRecallRequest

- requestId: stable trace/correlation ID
- caller: trusted caller identity resolved by the host, not model arguments
- purpose: one of owner-session, friend-dm, public-context, reflection, management
- query: normalized text and/or structured temporal/topic filters
- limits: maxItems and maxChars, bounded by the application
- accountScope: current account generation/tag supplied by the trusted runtime
- readCapability: opaque, short-lived capability for non-public scopes; absent for ordinary public reads

Do not expose a general visibility parameter as a grant. The memory kernel derives the allowed visibility set from the verified capability and its own policy.

### 3.2 MemoryEvidence

A returned evidence item should be a bounded projection:

- id: opaque source ID
- source: identity-memory, life-episode, video-detail, or association
- kind: typed evidence category
- summary: sanitized text suitable for the requesting purpose
- occurredAt: normalized timestamp/date precision
- sensitivity: explicit sensitivity level
- provenance: source reference and verification state
- scope: internal scope label; do not forward raw account secrets or storage paths

Raw source text, private conversation excerpts, full detail blobs and administrative fields are not part of the ordinary recall projection.

### 3.3 Read ports

Separate the application-facing read operations by purpose:

- recallCandidates(request) -> ranked, bounded MemoryEvidence[]
- readEvidence(id, capability) -> one authorized evidence projection or not-found
- readEvidenceBatch(ids, capability) -> authorized projections only; missing/denied IDs are not distinguishable to an untrusted caller
- inspectAll(capability) -> privileged administrative view, unavailable to model tools and ordinary application services

The existing list() operation in long-term-memory returns full historical rows, including records outside the normal active recall projection. It must remain behind an authenticated management/maintenance adapter; do not alias it to recallCandidates.

### 3.4 Write and lifecycle ports

Do not introduce one generic write() method. Preserve distinct commands because each has different provenance and authorization:

- recordTrustedEpisode(input, trustedSource): platform adapter records a verified event.
- addOwnerManualMemory(input, ownerApproval): explicit owner-authored memory.
- addReflectedMemory(input, evidenceProof): reflection output tied to live candidate IDs.
- rememberOwnerDmFact(input, ownerTurnProof): quote must be present in the trusted source text and current owner turn.
- updateEvidence(input, sourceProof): update an existing evidence record only after revalidation.
- forgetEvidence(ids, scope, reason): explicit cascade forget with source-owner validation.
- consolidateIdentityMemories(input, sourceSnapshots): preserve current source-snapshot and capacity constraints.
- backup/restore: privileged maintenance port with schema validation and atomic replacement.

The existing source IDs and storage schemas remain unchanged during the first migration.

## 4. Proposed module responsibilities

| Target module/port | Owns | Must not own |
|---|---|---|
| Memory application | Query normalization, recall composition, candidate ranking, reflection workflow, use-case orchestration | Raw file/SQLite writes, permission grants |
| IdentityMemoryRepository | Identity-memory JSON persistence, dedupe, backup schema, identity memory lifecycle | Session tool mounting, willingness decisions |
| EpisodeRepository | Episode persistence, archive, decay and forgetting mechanics | Model prompts, QQ tools, planner orchestration |
| MemoryAccessPolicy | Account/domain/role/actor checks, sensitivity rules, capability validation | Deciding whether an autonomous action is desirable |
| EvidenceProjection | Safe summaries and provenance projections for each caller purpose | Returning unrestricted source rows |
| PrivateReadUseCase | Owner-turn and willingness orchestration before a private recall | Direct storage implementation |
| MainSessionMemoryTools | DSH tool schema/registration and argument parsing | Owning memory data or bypassing use-case authorization |
| MemoryManagementAdapter | Authenticated inspect/export/restore/maintenance operations | Model-facing recall |

The memory application can expose a single recall interface while delegating to IdentityMemoryRepository and EpisodeRepository. Their data ownership remains separate.

## 5. Migration sequence

### Step 1 — characterize current contracts

Implemented in `test/memory-kernel-characterization.test.mjs`: semantic dedupe, stable fact-key replacement, recall gates/budgets, proposal validation, legacy/wrapped backup validation, deterministic fact repair, JSON round-trip, legacy per-Session migration, and fail-closed handling of malformed stores. Additional runtime characterization now exercises the compatibility facade against the extracted kernel, JSON reopen/persistence, Session/revision rebind and disposer cleanup, owner-turn capability delivery, willingness denial, and abort suppression. The runtime harness stubs host-only upstream services; it does not claim full DSH production-host validation.

Remaining coverage to add before the Session adapter extraction:
- ordinary recall excludes superseded, forgotten and sensitive rows;
- public reads cannot select private visibility;
- private reads without a verified capability return no private evidence;
- cross-account evidence is rejected;
- owner-DM fact capture requires a current owner turn and an exact source quote;
- reflected memories require live evidence IDs;
- full-history list/inspect is reachable only through authenticated management routes;
- forget and consolidation preserve cascade and source-snapshot invariants.

### Step 2 — extract the main-session tool adapter (boundary established)

`lib/main-session-memory-tools.mjs` now owns the allowlist and schemas for the three stable model-facing tools, ASCII parameter-key validation, host output renderers, neutral optional-argument normalization, DSH `tools.register` calls, and disposer collection. The adapter has no storage imports and cannot issue read capabilities. The compatibility facade still supplies the execution callbacks and retains the `chosenTool` wrapper that checks current turn/session/scope and delegates private reads to the existing authorization coordinator. This keeps application behavior and authority outside the DSH presentation adapter.

Windows CI now exercises both the isolated characterization harness and a native ESM integration against the exact patched `dsh-dafeiyu-life@2.8.7` package. Coverage includes identity/self memory writes, dedupe, JSON schema and reopen, backup restore, legacy migration, corrupt-store preservation, three tool schemas/output renderers, Session/revision rebinding, disposer cleanup, real registered-read/willingness authorization, denial, stale scope and abort suppression.

Remaining cleanup: make the execution callbacks an explicit injected application-service port rather than inline compatibility-facade closures. Do not move private-read authorization into the adapter or change tool names, parameter schemas, return formats, storage ownership, or permissions.

### Step 3 — define repository ports

Wrap the current JSON identity store and episodic gateway behind interfaces. The first implementation delegates to existing functions. No storage migration, file rename or SQLite schema change.

### Step 4 — move one caller at a time

Start with the main-session private recall tool. Then migrate ordinary owner recall. Only after both are covered should reflection and cross-channel callers move.

### Step 5 — retire compatibility methods

Only after all callers are migrated and Windows CI passes, restrict or remove direct access to legacy list/CRUD methods. Management tools retain a separate privileged interface.

## 6. Explicit non-goals for this migration

- Do not merge identity memory and episodic memory into one store.
- Do not change memory ranking, decay constants, quotas or retention behavior.
- Do not change existing JSON/SQLite formats or backup compatibility.
- Do not make the model a source of account identity or authorization scope.
- Do not move large files wholesale before the port contract and tests exist.
- Do not combine memory privacy authorization with behavior desirability into one boolean gate.


## 7. Verified first extraction seam (current implementation)

The current seam is narrower than the whole `long-term-memory.mjs` file, but it is not yet a clean standalone adapter:

- `createLongTermMemory(...)` constructs both the identity-memory facade and the Session mount lifecycle.
- Its nested `mountFor(agent, ...)` owns mutable owner-turn state (`recallTurn`, `claimedOwner`, private-read claims, recall guards, association offers and delivery evidence).
- Three model-facing memory tools are mounted there: `dafeiyu_remember`, `dafeiyu_memory_recall`, and `dafeiyu_life_recall`. The first two are conditional on identity-memory settings; life recall remains available to the selected main Session.
- The same mount also registers chat-burst, TODO, observation, attachment-sharing and emotion tools. Those are behavior/session capabilities and must not be swept into a memory adapter merely because they share the file.
- Every memory tool is wrapped by `chosenTool`, which checks the live Session, turn, abort signal and captured account scope. Private reads then pass through the injected `authorizePrivateRead` callback.
- The Life composition root adds a second wrapper around `defineTool`: it tracks plugin shutdown, obtains a bound private-read turn for private-disclosure tools, checks integration/platform readiness and projects the result through the role privacy boundary.

This means a mechanical move of the three tool blocks would either break their session-state closures or drag behavior state into the new memory module. The first extraction must therefore introduce an explicit, read-only Session context port for the adapter (current-session predicate, current owner-turn snapshot, account-generation snapshot, and private-read coordinator), while leaving turn-state ownership in the Session/behavior layer.

A lower-risk kernel seam exists earlier in the same file: the identity-memory domain/persistence helper block (`clean` through `selfRecordContext`, currently around lines 101–461) is independent of the Session behavior imports. It depends on Node filesystem/path primitives plus the private-text policy and general-experience vocabulary. The following Session parsing helpers (`rawOwnerText`, `textOfMessage`, `lastUserTextOf`, `sessionIdOf`, `eventMemory`) should stay with the adapter. This gives us a safer first extraction boundary than moving the deeply nested tool registrations immediately.

### 7.1 First migration acceptance criteria

Before moving implementation code, add characterization coverage for:

- existing model tool names and argument schemas;
- mount/unmount and selected-main-Session scope;
- stale turn, changed account generation and aborted execution;
- private-read claim/settle and willingness denial;
- no alternate-tool retry after a private-read denial;
- identity-memory-disabled behavior (life recall remains mounted; identity recall/write do not);
- outer Life wrapper behavior during shutdown and platform unavailability.

The initial characterization test is intentionally structural and only pins the wiring. It is not a substitute for the runtime tests above. The current suite has memory backup and privacy tests, but no dedicated runtime suite for `createLongTermMemory` tool mounting. Add a small runtime harness before extraction rather than treating source-pattern assertions as proof of authorization behavior.

### 7.2 First code slice — identity-memory kernel extraction

First move the identity-memory domain and persistence helper block into `identity-memory-store.mjs` (or an equivalently named module) with no behavior-layer imports. Keep `long-term-memory.mjs` as the compatibility facade and re-export/import the same helper behavior. The new module owns the current JSON serialization, validation, dedupe, recall scoring, consolidation primitives and backup schema; it does not own Session mounting, owner-turn state or willingness.

Before the move, add characterization tests for serialization/normalization, backup validation, fact-key dedupe/replacement, recall ranking and consolidation snapshots. After the move, run the same tests against the new module and verify byte-for-byte unchanged fixture output. Keep the current JSON filename, schema version, IDs, quotas, ranking constants and backup format.

### 7.3 Second code slice — main-session memory tools

Only after the store kernel is isolated and the runtime harness exists, extract the three memory tool definitions/registration behind a `MainSessionMemoryTools` adapter. It receives the Session context port and typed memory operations. Keep the owner-turn coordinator and all TODO/observation/emotion/chat-burst tools where they are for this slice.

Do not change tool names, parameter schemas, output rendering, persistence, recall ranking, quotas, memory lifecycle, privacy rules or the order in which the current authorization callbacks execute.


## 8. Phase 1 implementation record

Implemented in the overlay:

- New `lib/identity-memory-store.mjs` owns identity JSON store serialization, read/write safety checks, legacy per-Session migration, normalization, fact-key reconciliation, deterministic fact repair, recall scoring, semantic proposal validation, and backup validation.
- The kernel imports only Node filesystem/path primitives. It receives the self-report marker/predicate/validator and emotion-imprint validator as explicit dependencies from the compatibility facade. It does not import Life willingness, action protocol, Session tools, or task services.
- `long-term-memory.mjs` constructs the kernel after defining its existing self-record validator, then delegates to the returned operations. It preserves the existing exported `DEFAULT_MEMORY_POLICY`, backup constants, `IDENTITY_MEMORY_MAX_FILE_BYTES`, and `validateIdentityMemoryBackup` names for callers.
- The JSON filename remains `dafeiyu.json`; store version remains 3; backup schema remains 1. No ranking weights, decay constants, quotas, IDs, migration semantics, or authorization callbacks were intentionally changed.
- The release patch now includes the new kernel module and the facade extraction.

The new kernel tests exercise the extracted module directly. In the Windows Node.js 24 CI run for PR #13 at head commit `c2c9b227dc5371e3d2ebaba182f5c45ca1faae87`, all 126 offline tests passed and patch-coverage checks passed. The run failed at the privacy scan because this document contained a numeric commit fragment that matched the QQ-number detector; the upstream patch-apply and byte-for-byte overlay comparison stage was skipped. Therefore, patch application has not yet been verified for this head. The next slice is the main-Session adapter, which still requires dedicated runtime tests for turn/scope/willingness authorization before extraction.
