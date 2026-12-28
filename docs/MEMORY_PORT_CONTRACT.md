# Memory Boundaries and Port Contract

> Design-only proposal. No runtime code or persisted data format is changed by this document.

## 1. Current data ownership

The current runtime has two distinct persistent memory owners.

| Owner | Current module | Data domain | Main responsibilities |
|---|---|---|---|
| Identity memory | lib/long-term-memory.mjs | Owner-approved identity/profile facts and reflected long-term memories | JSON persistence, semantic validation, fact-key dedupe, consolidation, backup/restore, legacy Session mount |
| Episodic memory | lib/life-memory-gateway.mjs | Bili/Life events, private-social evidence, action evidence, video details and associations | Episode persistence, access policy, decay, archive/forget, evidence projections, visual detail lifecycle |
| Recall application | lib/memory-retriever.mjs | Cross-source retrieval | Combines identity memories and episodic evidence, ranking, embedding search, owner contextual recall |
| Memory reflection application | lib/life-reflection.mjs and related services | Candidate-to-memory transformation | Selects evidence, reflects/consolidates, writes approved results through the owning service |

These stores must not be merged merely to simplify the API. They have different provenance, retention, authorization and write semantics. A unified recall surface can compose them while keeping repositories separate.

## 2. Current coupling to remove

The current long-term-memory module is not only a repository/facade. It also mounts DSH tools and imports behavior services:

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

Add tests for:
- ordinary recall excludes superseded, forgotten and sensitive rows;
- public reads cannot select private visibility;
- private reads without a verified capability return no private evidence;
- cross-account evidence is rejected;
- owner-DM fact capture requires a current owner turn and an exact source quote;
- reflected memories require live evidence IDs;
- full-history list/inspect is reachable only through authenticated management routes;
- forget and consolidation preserve cascade and source-snapshot invariants.

### Step 2 — extract the main-session tool adapter

Move only DSH tool schema/registration and argument parsing out of long-term-memory. Keep the current facade as a compatibility dependency. Route private reads through the existing authorization coordinator; do not change the model tool names or argument schema in this step.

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
