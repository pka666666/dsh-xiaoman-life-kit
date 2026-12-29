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
