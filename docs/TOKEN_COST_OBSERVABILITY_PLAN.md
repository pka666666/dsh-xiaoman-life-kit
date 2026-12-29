# Token Cost Observability — Measurement Before Optimization

> Status: partial implementation is present in the 2026-12-29 R3 snapshot. This document records actual coverage and remaining gaps; it does not authorize scheduler, autonomy cadence, model route, prompt budget or personality changes.
> Goal: obtain provider-reported usage and defensible cost attribution before deciding whether any Life behavior should be optimized.

## 1. Current implementation

The earlier draft's statement that the Host stream consumer does not retain usage is obsolete.

- `host-model-call.mjs` consumes DSH LLM stream chunks and recognizes the `usage` chunk.
- Usage is normalized to disjoint `inputTokens`, `cacheReadTokens`, `cacheWriteTokens`, `outputTokens` and `totalTokens`. Invalid, negative, fractional or unsafe counters become unknown; provider-only extra fields such as `reasoningTokens` are not persisted or added a second time.
- The usage observer is separate from the prompt/reply debug observer. Observer failure or a pending observer does not change model output or completion.
- `model-invocation-journal.mjs` stores bounded, account-scoped schemaVersion 2 rows, usageStatus, usageSource and coverage=`host-model-call`. It stores no prompt, reply, raw provider error, platform UID or credential.
- Missing usage remains `not-reported`; failure before usage is `unavailable-before-finish`. Unknown counters remain null.
- Tests cover duplicate usage chunks (one snapshot only), absent/malformed usage, cancellation after usage, failure after usage, observer isolation, privacy, account scope and safe aggregate overflow.
- QQ `/task` retains a final Session tokenUsage projection when available. It is not yet a complete per-provider-attempt ledger.

## 2. Exact usage semantics

For each provider-reported model attempt, retain disjoint counters:

- `inputTokens`: uncached input only, as defined by the DSH/provider adapter.
- `cacheReadTokens`: cached input read.
- `cacheWriteTokens`: input written to cache.
- `outputTokens`: generated output, including reasoning tokens where the provider defines them as part of output.
- `totalTokens`: preserve an authoritative total or reconstruct only when every disjoint component is known and semantics match.

Never add reasoning tokens on top of output tokens when they are a subset. Never infer cache counters from prompt totals. Missing values remain null/unknown, not zero.

The DSH token-meter context-pressure projection is useful for session context pressure, not billing-grade cost accounting.

## 3. Remaining instrumentation work

### Phase A — Life one-shot Host calls

Already present: stream usage capture, safe normalization, account-scoped journal and non-interfering callback.

Still required:
1. Add stable attempt/call IDs and parent invocation correlation where the Host exposes them.
2. Confirm whether the DSH provider adapter retries internally. If retries occur below the exposed stream, do not mislabel one wrapper row as one provider attempt.
3. Verify every Life callsite supplies the correct account scope and records exactly once across success, cancellation and failure.
4. Add explicit tests for concurrent calls, journal rotation and account-generation changes.

### Phase B — QQ foreground and background Agents

1. Inspect DSH 0.3.0-rc.5 session/assistant-message usage projections and bridge event subscriptions.
2. Establish whether the projection is per attempt, per turn or cumulative. Do not infer granularity from field names.
3. Extend QQ foreground and background attribution only where a provider-reported per-attempt source exists.
4. Bind records to task, Session, turn/step and exact provider/model route; late events from a stale Session or connection generation must not enter the new scope.
5. Keep final `readTokenUsage()` snapshots explicitly labeled as aggregate snapshots if that is what the Host provides.

### Phase C — Other model paths

Inventory Headless, Python/MCP, native vision, embeddings and provider calls that bypass the Host stream helper. Each source must carry an explicit coverage label. Unknown usage stays unknown.

## 4. Cost calculation

Maintain a versioned pricing table outside the runtime hot path, keyed by provider, exact model ID, effective date and currency. Include separate rates for uncached input, cache-read input, cache-write input and output when published.

Calculate cost only when route, effective price and all required usage counters are known and their semantics match. Otherwise cost is null with an explicit reason (unknown-model, missing-usage, missing-price or ambiguous-cache-accounting). Never apply today's price to historical usage without an effective-date match.

Do not mix estimated context pressure with billed provider usage.

## 5. Observation window and decision rule

After coverage and attribution are validated, run the existing scheduler and autonomy behavior unchanged for at least 24–48 hours, including quiet and active periods.

Report actual usage and cost by day, provider/model, Life scene, QQ foreground/background, retries, failures, timeouts, cached/uncached input, output and unknown-coverage share.

Only then identify duplicate calls, repeated context, failed billable attempts or unnecessary repeated planning. Evaluate actual savings against user experience. Preserve useful autonomous thinking, emotion, interests and proactive recall where their measured cost is small or their contribution to personality is material.

## 6. Non-goals and hard constraints

- No changes to Life scheduling intervals, daily decision quotas, autonomy mode, emotion/interest systems, proactive recall or memory depth as part of instrumentation.
- No fixed token budget or forced truncation of necessary reasoning.
- No downgrade of model or reasoning effort.
- No extra model calls to estimate usage.
- No collection of prompts, replies, tool arguments, credentials or platform personal content.
- No claim of complete cost accounting while non-Host paths and provider-internal retries remain uncovered.

## 7. Current conclusion

The first narrow observation slice is implemented and tested offline: Life Host stream usage is retained safely in an account-scoped journal. The remaining work is coverage and attribution, especially provider-internal retry semantics and QQ foreground attempts. Actual price attribution and the 24–48 hour observation window remain pending. No autonomy cadence or personality behavior has been changed.


## 8. Next implementation batch — offline-only, no behavior changes

The next safe batch is instrumentation coverage, not autonomy optimization. Keep model routing, reasoning effort, prompts, Life cadence, emotion/interest systems and proactive recall unchanged.

### A1 — Life Host attempt identity and journal concurrency

- Trace the Host call boundary and identify a stable invocation ID generated by the caller; generate a per-attempt ID only at the layer that can prove an actual provider attempt. Do not label a wrapper invocation as a provider attempt when adapter retries are opaque.
- Preserve parent invocation correlation when supplied by the caller; otherwise leave it null rather than synthesizing a false relationship.
- Test concurrent writes for lost updates, duplicate rows and deterministic ordering; test bounded rotation while writes overlap; test account-generation change between invocation and usage callback.
- Verify one terminal journal outcome per invocation and that late/duplicate usage callbacks cannot overwrite a newer attempt or double count.

### A2 — QQ usage source semantics audit

- Inspect the pinned DSH 0.3.0-rc.5 source for assistant message/session tokenUsage update semantics and event ordering. Record whether values are per provider attempt, per assistant message, per turn or cumulative before adding any ledger.
- If only cumulative snapshots exist, persist them as explicitly labeled snapshots and compute no per-attempt deltas unless monotonicity, reset boundaries and Session identity are proven by source and tests.
- Keep stale Session/account-generation events out of the active attribution scope while retaining only privacy-safe diagnostic counters where possible.

### A3 — Acceptance matrix

- Life: success, provider error, cancellation before usage, cancellation after usage, duplicate usage, missing usage, malformed counters, concurrent calls, journal rotation, account-generation switch, late callback.
- QQ: foreground and background source semantics, cumulative snapshot reset, Session replacement, account switch, stale late event, missing usage.
- Every row must state evidence level (unit, integration, Windows CI, isolated DSH staging, real provider). Synthetic usage never counts as billed-cost evidence.

### Guardrails

No prompt/reply/tool argument/credential/platform personal content in the journal. Unknown remains null; never coerce missing to zero. No price estimate until exact provider/model/effective-date pricing and matching usage semantics are available. Do not collect a live 24–48h sample without explicit authorization and an agreed privacy-safe export. This plan update itself is documentation only; it does not claim implementation or test completion.


## 9. Pinned DSH source audit — QQ usage semantics clarified (2026-12-29)

Audited the pinned upstream tag `deepseek-ai/deepseek-harness@dsh-v0.3.0-rc.5` directly:

- `packages/llm/llm/src/types.ts` (blob `75beaf5e7f6ead08d6da96b7dfc63a03ebfe0b73`) defines `TokenUsage` as one model call. Input is uncached input; cache read/write are disjoint; reasoning is an output subset and must not be added again.
- `packages/llm/token-meter/src/usage-projection.ts` (blob `4efc2d103bbbf9ce916027456575d3b7a0bd7a56`) folds durable `assistant/attempt` and `assistant/message` events. It replaces a stream sample with the final message sample for the same turn/step and clears that replacement slot on `llm/retry-started`, so retries in one step add separate usage rather than being overwritten.
- `packages/llm/token-meter/src/turn-usage.ts` (blob `56c1adc54bca2673d563da9d4313b5fed2ec6d21`) derives a completed Turn aggregate from durable lifecycle events. It rejects incomplete/ambiguous attempt boundaries, invalid counts and contradictory totals; optional cache/reasoning/route aggregates appear only when all attempts provide them.
- `packages/llm/token-meter/README.md` (blob `8848121fa6b1891a83fa5fb74a83e8e7ea2529b6`) documents the projection and retry replacement semantics.

### Consequence for XiaoMan

The earlier statement that QQ's available DSH usage is only a cumulative snapshot is not established and must not be repeated as fact. DSH has durable per-attempt events and a turn-level exact fold. What remains unverified in XiaoMan is whether the pinned Life/QQ runtime actually mounts and exposes the token-meter/session projection service on the relevant QQ Agent Sessions, and whether the QQ bridge consumes it with correct task/account-generation correlation. Next implementation should first test service availability and retrieve the durable Turn event slice for the exact Session; use `deriveTurnTokenUsage` only for a complete, validated turn. If that service/package is not mounted, report unavailable rather than synthesize attempt-level accounting from `readTokenUsage()`.

### Retry semantics caveat

The token-meter README describes `llm/retry-started` closing the same-attempt replacement scope; the source fold is authoritative for the pinned tag and additionally handles `assistant/attempt` finish boundaries. Keep tests for stream usage replaced by final message usage, retry adding a second billed attempt, recovered attempts, incomplete lifecycle and missing optional cache buckets. Do not infer provider-internal retries hidden below the adapter unless they emit durable retry/attempt evidence.

This is a source audit and plan correction only. No runtime instrumentation or provider billing collection is claimed by this section.


## 10. XiaoMan QQ task usage path audit — implementation already exists

Direct source review of the R3 branch found the QQ task path is further along than section 9's blocker wording suggested:

- `overlay/dsh-onebot-qq/lib/bridge.js` (blob `4587c3251f4ccbd5efb6055036a1d46d87d79d03`) resolves `tokenMeter` and `sessionProjections` from the task Agent context/host context. `readTokenUsage()` reads `agent.session`'s `values.tokenUsage` projection and exposes the four disjoint cumulative buckets. Each task has its own Agent Session, so the projection's Session-wide cumulative totals are naturally scoped to that task Session, including multiple turns/retries within it.
- `overlay/dsh-onebot-qq/lib/async-task-runner.js` (blob `b95841b6f95039292ee918fcf47278d92c74eba3`) marks usage as reported only on the exact task Session's `assistant/attempt` or `assistant/message` event, then reads the projection after the Agent is idle. It validates safe integer buckets and derives total only from the four disjoint buckets. Missing usage stays absent. Event admission is already fenced by task/session/account/admin state and monotonic event seq.
- Existing `test/fg-token-observability-acceptance.test.mjs` covers host calls and QQ runner behavior with synthetic usage, including usage retained after failure/cancellation, missing usage absent, late events after revoke/account-generation change ignored, and journal account-scope rejection. Its QQ handle is a controlled fake; it does NOT mount a real DSH Session projection.

### Corrected status

The QQ bridge integration is implemented; do not start a parallel ledger or duplicate usage aggregation. The remaining validation gap is an isolated integration test using the pinned DSH 0.3.0-rc.5 token-meter projection fold (or a source-faithful imported projection) and a real Agent Session event stream, then proving the bridge's `readTokenUsage()` returns the aggregate for that exact Session. Also test that a task with no usage projection returns null and cannot inherit usage from another Session. Keep Windows staging separate.

### Next safe implementation action

Add deterministic tests for the actual DSH projection semantics (stream sample replaced by final message sample; retry adds a second attempt; multiple turns aggregate; absent optional cache buckets remain unknown in exact turn accounting) and a bridge-level Session-isolation test. Avoid production logic changes unless those tests expose a defect. Current unit/acceptance suite's synthetic tests are not evidence of live DSH plugin mounting.


## 11. Upstream projection precision audit — important distinction (2026-12-29)

A second pass over the pinned DSH implementation clarifies that the QQ bridge's native `tokenUsage` projection and `deriveTurnTokenUsage` are not interchangeable:

- `tokenUsageProjectionDefinition` in DSH 0.3.0-rc.5 is a Session-wide running aggregate. It folds `assistant/attempt` and `assistant/message` usage samples, replacing the previous sample for the same turn/step; `llm/retry-started` clears that replacement slot so a retry is added. This is suitable for broad Session totals, not an exact independently auditable per-attempt ledger.
- Its `bucketsFrom()` maps absent `cacheReadTokens` and `cacheWriteTokens` to zero. Therefore the projection loses the distinction between “provider explicitly reported zero” and “provider omitted this optional bucket”. QQ's current `readTokenUsage()` and runner then require four integer buckets and derive a total. Treat those cache bucket values as projection-normalized, not proof that every provider explicitly reported them.
- `deriveTurnTokenUsage(events)` is stricter and Turn-local: it follows lifecycle boundaries, rejects missing/incomplete attempt usage, validates exact totals and contradictory buckets, and omits cache/reasoning aggregates unless every billed attempt reported them. It returns undefined if the complete Turn cannot be proven.
- The current QQ task implementation reads the Session-wide projection after idle. It does not call `deriveTurnTokenUsage`; do not describe its `task.tokenUsage` as an exact per-attempt ledger. It is a Session aggregate with projection semantics.

### Decision / safe next step

Do not replace the existing task summary with a guessed per-attempt reconstruction. For exact billing-quality attribution, integrate the pinned `deriveTurnTokenUsage` at the point where durable Turn-local event slices are available, retaining the existing Session aggregate as a separate compatibility/overview field. Before any production change, prove package export availability in the actual installed DSH build and verify the bridge can obtain a complete Turn-local event slice without relying on private APIs. If unavailable, keep the current field explicitly labeled “Session aggregate (DSH projection)” and keep exact per-attempt cost unknown.

### Coverage and terminology update

- Host journal: one row per direct Host model call; provider usage snapshot when emitted. It does not represent QQ Agent turns.
- QQ task: cumulative Session projection for the task's dedicated Agent Session; not one row per provider attempt.
- DSH exact Turn fold: source-supported API, but not yet integrated into XiaoMan runtime.
- No cost amount can be asserted until provider/model route attribution and effective pricing are both joined to the matching usage granularity. Never multiply a Session aggregate by a per-attempt rate table or infer omitted cache buckets as provider-reported zero.


## 12. Public API availability check (2026-12-29)

The pinned upstream package manifest and root entrypoint were inspected:

- `@deepseek-ai/dsh-token-meter` version is `0.3.0-rc.5`; its root export points to `lib/index.js`.
- The root entrypoint imports and registers `tokenUsageProjectionDefinition` internally and exports `TokenMeter` plus `types.ts`; it does not export `deriveTurnTokenUsage` and does not import/export `turn-usage.ts`.
- The package manifest has a broad `./src/*` export mapping, but that is not equivalent to a supported compiled public API contract for this helper. Do not import an internal TypeScript source helper into production bridge code based only on this mapping.

Therefore the exact Turn fold is source-available for audit but not exposed as a supported root API in the pinned release. The safe options are: request an upstream public export with versioned contract/tests; or keep Session projection summaries and label them honestly. Do not vendor/copy the helper into XiaoMan unless a deliberate maintenance decision is made with upstream parity tests and license review.


## 13. Life model-call coverage and attribution audit (2026-12-29)

Inspected the actual overlay call wrappers and journal consumers:

- `index.js` centralizes Life Host calls through `hostText()` → `runHostModelText()`. Memory calls go through `invokeMemoryPrompt()`; social/interaction, owner DM, comment, reflection, behavior-decision and video-summary calls go through `invokeInteractionPrompt()`. Both wrappers capture one provider usage snapshot and record success/failure, scene, trigger, provider/model, reasoning effort, duration, admission and account scope in `modelInvocationJournal`.
- The autonomous planner's main decisions, continuation/reselection, video revisit/follow-up and retries call the injected `invokeModel`; those calls route through the interaction wrapper. Life reflection's initial/follow-up decisions route through the same wrapper. Thus these are not separate uninstrumented direct provider paths in the inspected call graph.
- Memory retrieval/consolidation is separately instrumented as `scene=memory` or `reflection`, `trigger=memory`. Standalone local-memory mode uses the same Host wrapper and account-generation guard.
- `hostText()` also serves configured-model connection tests and meme-rule updates. These currently call the low-level Host function directly and are not written to the normal model invocation journal. This is intentional for connection tests (comments explicitly exclude them from normal telemetry); meme-rule update calls are a small coverage exception and should be classified separately if operational cost accounting needs them.
- QQ `/task` is not covered by this Host journal; it has its own task/session usage field. Do not add it to Host-journal totals without a cross-source dedupe key and matching granularity.

### What the existing journal can and cannot answer

- It can show retained Host-call counts, success/failure, missing-usage coverage, per-call duration, provider/model route and disjoint token snapshots, with scene/trigger/purpose tags.
- Its `dailySummary()` currently aggregates total usage and broad interaction categories, but it does not produce per-scene/per-route token totals, latency percentiles, queue-wait vs provider-execution time, or cost estimates. The `professional` counter is a catch-all for all non-interaction/non-behaviorDecision scenes and should not be interpreted as a single Life behavior.
- The `durationMs` recorded by wrappers surrounds scheduler admission plus model invocation and post-call scope checks. It is not pure provider latency. Current journal has no separate queueWaitMs/providerDurationMs, so do not use it to diagnose provider slowness without additional phase timings.
- A wrapper invocation may produce no provider attempt if admission fails; the journal records an unavailable/no-usage outcome. Provider-internal retries are not separately priced by this wrapper unless the provider reports aggregate usage for them.
- Daily summary is based on bounded retained rows (current + one rotated file), not a complete lifetime ledger. Coverage is coverage of retained Host wrapper rows only, not all model calls across Life, QQ tasks, UI tests and every plugin.

### Safe next implementation slice

1. Add privacy-safe `byScene` and `byRoute` summaries from retained rows, retaining existing top-level fields for compatibility. Group only validated SAFE identifiers; cap map cardinality and fold overflow into `other` to avoid unbounded state.
2. Add latency count/sum/max and fixed-bucket histogram, but label current measurement `wrapperDurationMs` (scheduler + provider + post-check), not provider latency. Do not claim percentiles from tiny samples.
3. Separately instrument scheduler queue wait and actual Host stream duration at the call boundary; keep both optional and unknown when not measured. This should be passive timing only and must not alter scheduling/admission.
4. Add a distinct `memeRules` telemetry category only if those calls need inclusion; preserve explicit exclusion of connection self-tests from normal usage totals.
5. Keep QQ task Session aggregate separate. Any combined dashboard must display source/granularity and avoid summing overlapping Life/QQ records.

No code change is authorized by this audit section itself. Do not change model routing, reasoning effort, scheduler priority/cadence, prompts, autonomy behavior or memory retention as part of observability work.


## 14. Passive summary implementation (2026-12-29)

Implemented the first read-only aggregation slice in `model-invocation-journal.mjs`:

- Retains the existing daily summary fields and adds bounded `byScene` and `byRoute` groups. Keys are accepted only through the existing SAFE identifier rule; cardinality is capped at 12 buckets per map with overflow folded into `other`.
- Each group reports call outcome counts, provider usage reported/missing and per-bucket sample counts/totals, plus `wrapperDurationMs` count/sum/max and fixed duration histogram (`lt1s`, `1to5s`, `5to15s`, `15to60s`, `gte60s`). These are wrapper durations only, not provider-only latency or scheduler queue wait.
- Overflowed sums remain `null`; missing usage remains missing; sample counts distinguish absent buckets from observed zeros. Existing fields are retained for compatibility.
- Added unit assertions for scene/route grouping and timing buckets in `test/model-usage-journal.test.mjs`.

Validation status: source edits and test assertions committed, but this environment has not run Node tests or Windows CI. Treat as implemented / unverified until the repository CI executes. No scheduler, model route, reasoning effort, prompt, Life cadence, autonomy or memory behavior changed. QQ task Session aggregates remain separate.


### 14.1 — Route-key CI correction and bounded-group hardening (2026-12-29)

- The first Windows CI run for the passive summary slice exposed a route-key validation mismatch: route keys are two independently validated identifiers joined by `/`. The validator now accepts that exact composite shape; arbitrary strings remain rejected. The test now asserts the normalized `unavailable/unavailable` bucket.
- A follow-up review found the 12-bucket cap could produce 13 entries when the overflow `other` bucket was first created after 12 distinct keys. The cap now reserves one slot for `other`, so each map is bounded to 12 entries including overflow.
- Prototype-sensitive keys (`__proto__`, `constructor`, `toString`, etc.) are folded into `other` rather than being used as ordinary object properties. Added regression coverage for overflow cardinality and a prototype-sensitive scene name.
- Commits: `a862863`, `38046d1`, `01e4d4b`, `9811ec7`, `b16d73a`. All changes are source/test only and remain passive.
- Validation: the previous Windows run was 260/261; the latest commits have no associated Actions run yet. These fixes are therefore **not CI-verified**. The 12-bucket/prototype hardening was identified by code review after the first correction and must be included in the next Windows run.


### 14.2 — Meme-rule model call coverage (2026-12-29)

- The audit's small coverage exception is now instrumented: `invokeMemeRulesUpdatePrompt()` records its exact resolved Host route, provider usage snapshot, wrapper duration, result/error, admission marker and trusted account scope into the existing journal. It does not create a second telemetry store or an extra model call.
- `dailySummary()` exposes an explicit `memeRules` count and its existing `byScene` / `byRoute` groups carry token totals. The legacy broad `professional` counter still includes this scene for backward compatibility; `memeRules` is an overlapping diagnostic subcategory, not an additive total.
- Added a regression test for the explicit category and route/scene token attribution. Commits: `e3b73de`, `0052172`, `5cfe203`.
- The current Windows CI run `run-B` was started before this additional memeRules slice; the latest PR head `5cfe203` has no Actions run yet. This newest slice remains unverified until a new Windows run completes.


### 14.3 — Windows CI caught and corrected a regex escape (2026-12-29)

- Windows CI run `run-B` checked merge head `ab68a738` and failed at the syntax gate before tests: the route composite regex contained a doubled backslash before `/`, producing an invalid JavaScript regular expression. This is a source syntax defect in the route-key fix, not a test failure.
- Corrected the literal to the single escaped slash and committed `72462f3f0c3be5da7f8e6f2bb3577d444b144eaa`.
- A fresh Windows CI run `run-C` has been created for the corrected head and is currently queued/in progress. Do not infer success until all gates complete.


### 14.4 — Final Windows Node 24 validation for passive summaries (2026-12-29)

- Windows CI run 538 passed all gates on the implementation head: syntax check (135 files), patch coverage (Life 49 patch files; OneBot 28), privacy scan (175 text files; no local paths/private keys/high-confidence tokens/suspected real accounts), offline tests **263/263** across 38 test files, and pinned upstream patch application.
- Exact patch verification passed: `dsh-dafeiyu-life@2.8.7` **50 files byte-for-byte equal after LF normalization**; `dsh-onebot-qq@0.12.1` **28 files equal**. The passive journal and memeRules changes are now included in the distributable Life patch.
- This run validates the telemetry source/test/patch slice only. It does not validate real provider billing, live QQ/Bilibili usage, cost pricing, queue-vs-provider timing, or a 24–48 hour observation window. No model, scheduler, autonomy, emotion, interests or memory behavior was changed.


### 14.5 — Phase-timing prototype deferred after package parity check (2026-12-29)

- A prototype for wrapper invocation IDs and separate scheduler/Host stream timing was explored, but it was **reverted before acceptance**. Regenerating the whole Life patch against the GitHub `v2.8.7` tag failed `git apply --check` against the actual pinned npm `dsh-dafeiyu-life@2.8.7` package, demonstrating that the GitHub tag is not a safe substitute for the exact published tarball base.
- Restored the previously CI-validated source, tests, and release patch from the last green baseline. No timing prototype is present in the distributable overlay or tests; no production behavior changed.
- The prior green Windows result (263/263 offline tests plus exact pinned patch application) remains evidence for that baseline only. The restored current PR head must receive its own CI run before continuing.
- Do not regenerate release patches from a GitHub tag. Before resuming phase timing, recover the exact npm tarball source/gitHead used by `verify-patch-apply.mjs`, then derive the minimal patch against that exact base and rerun Windows patch-apply equality.


### 14.6 — Phase timing restored against the exact release source (2026-12-29)

The 14.5 deferral was resolved. The exact reproducible 2.8.7 source base is commit `f51b0e4be73e8995395e95dfa8e7a5ee6da63a4a` (its `package.json` declares version 2.8.7). Regenerated only the affected Life patch sections against this source, and fixed the patch generator to exclude the synthetic empty array element created by splitting a newline-terminated file. This avoids a false extra EOF context line.

The passive phase-timing slice is now present again in overlay, tests and distribution patch:
- Per retained wrapper call UUID (`invocationId`), explicitly not a provider-attempt ID.
- `schedulerWaitMs` from immediately before the existing scheduler request until its work callback starts; no scheduler policy or queue behavior changed.
- `hostPreparationMs` from Host helper entry until the `llm.stream()` call starts.
- `timeToFirstChunkMs` from stream start until the first provider stream chunk (which may be a usage event, not first text token).
- `providerStreamMs` for the complete exposed DSH async stream wall time; not provider-internal compute time.
- Schema v3 retains nullable, bounded measurements and aggregates by day/scene/route. No prompt/reply or stream content is stored. Timing observer errors cannot change call outcomes.

Windows CI run 583 passed on the timing implementation: syntax 135 files; patch coverage Life 49 / OneBot 28; privacy scan clean; offline tests **265/265**; exact patch application Life 50 files and OneBot 28 files byte-identical after LF normalization. That run included temporary source diagnostics in `verify-patch-apply.mjs`, which have since been removed. A clean CI rerun after that diagnostic-only revert is required before calling the final head green.


### 14.7 — Clean Windows validation after removing diagnostics (2026-12-29)

- Final clean Windows Node 24 CI run 586 passed after temporary debug output was removed from `verify-patch-apply.mjs`.
- Results: syntax **135 files**; patch coverage Life **49** / OneBot **28**; privacy scan clean; offline tests **265/265**; exact pinned patch application Life **50 files** and OneBot **28 files**, both byte-identical after LF normalization. No diagnostic-only code remains.
- Phase timing implementation is now validated at source/test/distribution-patch level. Still not validated: real provider timing/usage, internal provider retry counts, actual cost calculation, QQ foreground per-turn usage, and a 24–48h live observation window.


### 14.8 — QQ foreground coverage audit and safe measurement boundary (2026-12-29)

Audited the pinned DSH `dsh-v0.3.0-rc.5` `tokenUsageProjectionDefinition` in `packages/llm/token-meter/src/usage-projection.ts`:

- Its session projection exposes cumulative per-session totals with four disjoint buckets: uncached input, output, cache read and cache write. Missing cache fields are normalized to zero by the upstream projection, not guessed by XiaoMan.
- `assistant/attempt` and `assistant/message` consume the last usage sample in their stream. A duplicate identical sample for the same turn/step is ignored; a final message sample replaces that step's provisional sample. `llm/retry-started` clears the replacement slot so a retried attempt is counted separately. Therefore the settled projection is a cumulative session total, not a per-turn or per-provider-attempt row.
- The existing QQ `/task` path reads `sessionProjections.getProjections(agent.session).values.tokenUsage` after its isolated task session becomes idle. That is a task-session cumulative snapshot; it must not be relabeled as a single provider attempt.
- The main QQ chat path in `ChatBridge.onSessionEvent()` currently tracks user/assistant text and turn lifecycle but does not capture token usage. This is a genuine coverage gap for ordinary QQ foreground conversation.

Safe next design (not yet implemented): take a baseline cumulative projection at `turn/start`, take the settled projection at `turn/end`, and record a delta only when the same session ID/account generation remains active and every bucket is a safe nonnegative integer with no decrease. A missing projection, session rebind, account switch, or decreasing bucket yields unknown usage and resets the baseline; never estimate from prompt size. The record must be a per-turn aggregate with explicit coverage granularity, not a per-provider-attempt claim. Persist only token counters, session-scoped opaque identifiers, timestamp and provider/model only if the host can supply the exact route without exposing personal IDs. A bounded, account-scoped journal and retention policy are required before a 24–48h sample.

No QQ foreground production code was changed in this audit. The exact published npm source base for OneBot 0.12.1 must be established before changing its release patch; do not assume the current GitHub main/tag matches the package tarball.


### 14.9 — Final CI after failed-stream timing test and QQ coverage audit (2026-12-29)

- Windows Node 24 CI run 593 passed on the latest source and documentation head after adding a synthetic failure-path timing assertion and recording the QQ projection audit.
- Results remain: syntax 135 files; patch coverage Life 49 / OneBot 28; privacy scan clean; offline tests **265/265**; pinned patch apply Life 50 / OneBot 28 files byte-identical after LF normalization.
- The timing tests now cover both successful and failed exposed streams, plus observer isolation, invocation UUID uniqueness, aggregate phase metrics and invalid timing rejection.
- QQ foreground usage remains an explicit known gap; no live usage or cost data has been collected. Next implementation is the bounded per-turn Session projection delta journal, after recovering the exact OneBot 0.12.1 npm package base.


## 15. QQ foreground exact per-turn usage (2026-12-29)

### Corrected DSH API finding

The earlier §14.8 note that a per-turn derivation API was not publicly available was incomplete. The pinned DSH tag dsh-v0.3.0-rc.5 (commit 42235f1263a2e7bd2e07617d27f498dcbb77a261) exports deriveTurnTokenUsage from the documented public subpath @deepseek-ai/dsh-token-meter/client. The package manifest exposes ./client, the client entry re-exports the fold and its types, and the package README documents its exact per-turn contract. This is preferable to differencing cumulative Session projections.

The fold consumes the durable lifecycle from turn/start through turn/end. It accounts for attempts, retries and steps; returns exact whole-turn totals; includes cache, reasoning and route aggregates only when every participating attempt supplies the corresponding evidence; and returns undefined when lifecycle or accounting evidence is incomplete or contradictory.

### Implementation

- ChatBridge feeds the already-mapped QQ Session events into the foreground journal. The journal keeps only turn/start, step boundaries, assistant attempt/message usage evidence, retry boundaries and turn/end.
- The in-memory event buffer is minimized: assistant text, user messages, tool calls/results, tool arguments, message IDs and error details are excluded. Usage objects are projected to the six recognized numeric fields; assistant source is reduced to provider/model strings only.
- At turn/end, the journal calls the public DSH deriveTurnTokenUsage fold. It records one exact turn aggregate, not one row per provider attempt. Provider/model route names are included only when the DSH fold proves attribution for every attempt.
- Missing usage, unavailable public API, incomplete lifecycle, oversized turn, account-generation change, chat removal and interrupted turns remain explicit non-reported states. No prompt-size estimate, cumulative-delta fallback or guessed zero is used.
- Journal rows contain timestamps, random opaque account/session/turn scopes, a bounded status/result enum and validated numeric usage. No QQ ID, chat/session ID, prompt, reply, tool arguments, error text or credentials are persisted.
- Retention is bounded to 2,000 rows and 30 days. Account scope rotates on account-generation change and process restart; daily summaries filter to the current scope rather than combining different accounts. A restart is a measurement discontinuity.
- This remains passive: no additional model call, prompt, scheduler, model route, reasoning effort, Life cadence, autonomy, memory or personality behavior changes.

### Validation status and limits

- Synthetic tests cover event filtering, exact DSH fold invocation, retries/multiple steps, optional exact route/cache/reasoning fields, missing usage, incomplete lifecycle, account-scope changes, bounded retention, shutdown flush and privacy.
- Windows Node 24 CI run #660 passed after the native-fold refactor: syntax, patch coverage, privacy scan, 269/269 offline tests, Life 50-file parity and OneBot 29-file parity. The CI probe packed the exact published DSH 0.3.0-rc.5 token-meter/llm/util dependencies, loaded the public client from a simulated plugin install path (exercising the helper's default dynamic import), and passed direct native fold, retry stream and QQ journal integration checks. The real DSH host's Agent Session event delivery/order and live account-generation transitions still require an isolated staging check.
- The DSH fold returns a whole-turn aggregate and a list of contributing routes; it does not return token totals broken down by individual provider/model route. Do not allocate the whole-turn total to every route or sum route labels as if they were per-route usage.
- The journal is a local diagnostic source, not a user-facing billing statement. It captures provider-reported usage only where the durable event lifecycle proves it; it does not reveal retries hidden inside a provider adapter.
- The existing QQ /task Session aggregate and Life Host-call journal remain separate sources. Do not add them to QQ foreground totals until their scopes and granularity are reconciled.


### 15.1 — 当前 T02 Draft HEAD 的复核（2026-12-29）

- Draft PR #19 当前代码 HEAD `353ff3905707c252d795d600087845236fb8e4fd` 的 Windows Node 24 CI [run](https://github.com/pka666666/dsh-xiaoman-life-kit/actions/runs/52466051329) SUCCESS；实际 [job log](https://github.com/pka666666/dsh-xiaoman-life-kit/actions/runs/52466051329/job/162306203575) 确认离线测试 269/269 PASS、Life 2.8.7 50 文件和 OneBot 0.12.1 29 文件 pinned patch apply/parity 通过，公开 DSH client 动态导入、原生 `deriveTurnTokenUsage()` 及 QQ journal runtime probe 通过。
- 这比早期 #660 记录更新，不能将早期 CI 号误认为当前 PR HEAD。该结果仍是 Windows CI + npm runtime probe，不是实际 DSH Host Agent Session 事件验收。
- 真实 Host 事件顺序、账号切换/重连、插件热卸载 flush 和 24–48 小时真实观察仍未完成；PR #19 保持 Draft，不部署、不合并 main。
