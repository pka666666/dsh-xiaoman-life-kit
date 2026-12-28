# Token Cost Observability — Measurement Before Optimization

> Status: design only. No scheduler, autonomy cadence, model route, prompt budget or personality behavior is changed by this document.
> Goal: obtain real provider-reported usage and defensible cost attribution before deciding whether any Life behavior should be optimized.

## 1. Current measurement gap

The current implementation has useful but incomplete signals:

- Life records model invocation metadata through model-invocation-journal: scene, trigger, provider, model, reasoning effort, duration and success/failure category. It intentionally stores no prompt, reply, credentials or raw provider errors.
- The journal explicitly writes tokenUsage="not-reported". Its API exposes host-model-only coverage, so it is not a complete billing ledger.
- model-usage / readModelTaskUsage records task-launch counts (behaviorDecision, interaction, reflection, vision, memory, etc.). Its own note correctly says these counts are not provider API request counts or token consumption.
- QQ /task stores provider token usage when the Agent reports it and the handle's readTokenUsage() returns valid uncached input, output, cache-read and cache-write counts. This does not automatically cover ordinary QQ foreground turns.
- DSH 0.3.0-rc.5 LLM StreamChunk has a usage chunk before finish. The current Life host-model-call helper consumes text and finish but does not persist that usage chunk in its journal. This is the narrowest high-value measurement gap to close first.

Do not treat context-pressure estimates, prompt length, task-launch counts or elapsed time as billable token usage.

## 2. Exact usage semantics

For each provider-reported model attempt, retain disjoint counters:

- inputTokens: uncached input only.
- cacheReadTokens: cached input read.
- cacheWriteTokens: input written to cache.
- outputTokens: generated output, including reasoning tokens where the provider reports them as part of output.
- totalTokens: preserve only when supplied authoritatively or reconstructable without double counting.

Never add reasoningTokens on top of outputTokens if the provider defines it as a subset. Do not infer cache counters from a total prompt count unless the exact adapter contract defines the decomposition. Missing values remain null/unknown, not zero.

The DSH token-meter projection is useful for session context pressure and provider usage anchors, but its fixed text heuristic is not billing-grade. Use provider-reported usage for cost accounting.

## 3. Instrumentation design

### Phase A — Life one-shot Host calls

1. Extend the existing host-model-call stream consumer to capture the DSH usage chunk. Validate all numeric fields as non-negative safe integers; preserve unknown optional counters as null.
2. Deliver usage through a separate usage callback/return metadata channel. Do not overload the raw prompt/reply debug observer.
3. Extend model-invocation-journal with a bounded schema version and per-attempt usage fields. Keep the current account-scoped file, rotation, locking and telemetry-failure isolation.
4. Record one row per actual provider attempt, including retries as separate attempts when the host makes multiple requests. Do not count a wrapper invocation as one attempt if it internally retries.
5. Keep the current scene/trigger/provider/model/reasoning/duration/outcome fields. Add attempt ID, call ID where available, parent invocation ID, usage source, and a schema version.
6. Store no prompt text, output text, tool arguments, QQ IDs, Bilibili IDs, account credentials or raw provider errors. Existing short account tag remains the only account partition key.
7. If a provider does not emit usage, record usageStatus="not-reported"; if the response fails before usage arrives, record usageStatus="unavailable-before-finish". Do not substitute estimated counts.

### Phase B — QQ foreground and background Agents

1. Confirm the DSH session/assistant-message usage projection and the QQ bridge's event subscription cover all foreground Agent attempts, including retries and aborted attempts.
2. Read provider-reported per-attempt usage from the host-supported token-meter/session projection rather than parsing rendered messages.
3. Preserve the existing /task tokenUsage fields, but add attempt-level totals and make the collection source explicit. A single final readTokenUsage() snapshot must not be misrepresented as a complete attempt ledger if the host projection aggregates differently.
4. Bind usage to the task ID, Session ID, turn/step and exact provider/model route. Avoid writing usage into a different chat or after Session rebinding.
5. Include tool-call counts and durations only as operational metrics; they are not tokens and must not be used as a proxy for cost.

### Phase C — Other model paths

- Explicitly inventory Headless, Python/MCP, native vision, embeddings and any provider calls that do not pass through the DSH Host stream helper.
- Keep each source's coverage label explicit. Do not merge partial host-only data into a total and label it complete.
- For external service calls without reliable provider usage, report request counts and elapsed time separately; keep token and cost fields unknown.

## 4. Cost calculation

Maintain a versioned pricing table outside the runtime hot path, keyed by provider, exact model ID, effective date and currency. Include separate rates for uncached input, cache-read input, cache-write input and output when the provider publishes them.

Cost is calculated only when:
- the provider/model route is known;
- the pricing record is valid for the request date;
- all required usage counters are present;
- the counter semantics match the pricing table.

Otherwise cost is null with a reason such as unknown-model, missing-usage, missing-price or ambiguous-cache-accounting. Never silently apply another model's price or today's price to an older usage row.

Do not mix estimated context tokens with billed provider usage. Report measured tokens and estimated context pressure in separate columns.

## 5. Observation window and decision rule

Run the existing scheduler and autonomy behavior unchanged for at least 24–48 hours after the usage instrumentation is validated, preferably including a quiet period and an active period.

Report:
- total provider cost and tokens by day;
- cost by model/provider and Life scene;
- cost by autonomous decision, memory recall, reflection, interaction, vision and QQ task;
- cached versus uncached input and output;
- retries, failures, timeouts and duplicate attempts;
- idle/background spend versus user-triggered spend;
- coverage percentage and the amount of unknown usage/cost.

Only after the measurement window:
1. Identify concrete waste: repeated identical model calls, duplicate context, failed requests that still incur usage, unnecessary repeated planning, or excessive background work.
2. Estimate the actual savings and user-experience impact for each candidate.
3. Preserve behavior where its real cost is small or its contribution to personality/liveliness is material.
4. Never switch periodic autonomous thinking to event-driven scheduling solely because it seems cheaper. The user explicitly requires evidence of actual spend and experience value first.
5. Prefer eliminating duplicate/failed work and repeated context before changing the cadence of useful autonomous activity.

## 6. Tests and acceptance

- Unit tests for usage chunk parsing, malformed/negative/unsafe values, absent usage, multiple usage chunks and finish ordering.
- Retry tests proving every provider attempt is counted once and no attempt is double counted.
- Cancellation/timeout tests: usage received before abort is retained; missing final usage stays unknown.
- Privacy tests: no prompt, response, credentials, raw UID or platform content appears in journal rows.
- Rotation/concurrency tests: append remains atomic, bounded and non-blocking.
- Account/Session generation tests: late usage from an old scope cannot be attributed to the new account/session.
- Integration tests against the exact DSH 0.3.0-rc.5 stream contract.
- Windows Node 24 full CI and isolated DSH staging validation before enabling the new counters.

## 7. Non-goals

- No changes to Life scheduling intervals, daily decision quotas, autonomy mode, emotion/interest systems, proactive recall or memory depth.
- No fixed token budget or forced truncation of necessary reasoning.
- No downgrade of model, reasoning effort or personality context.
- No new model calls to estimate usage.
- No collection of prompts, replies, personal content or credentials.
- No claim of complete cost accounting while Headless/other external paths remain uncovered.

## 8. Current conclusion

The existing Life journal already gives useful call attribution and explicitly admits that token usage is not reported. DSH's provider stream exposes a usage chunk, so the first step should be to retain that already-available metadata at the Host-call boundary. This is an observation-only change: it should not alter prompts, model decisions, tool availability, scheduling or behavior. The actual optimization decision remains deferred until the collected evidence shows where money is being spent.
