# H05-R3 isolated Zipformer acoustic benchmark

This is a research-only harness. It does not modify production configuration, Host/Life assembly, agreements, schedules, memory, send policy, or model strategy.

## Requirements

- Windows 10/11 x64.
- Windows PowerShell 5.1 (powershell.exe), because local speech fixtures use System.Speech.
- Node.js 24+ and npm.
- The temporary runtime package.json pins `sherpa-onnx-node@1.13.8`; `run-local.ps1` installs without `--no-save` so npm writes the root `runtime/package-lock.json`. The benchmark refuses to run if that root lock is missing, and verifies its two tarball integrity values against the DSH Host lockfile pins.
- Network access only for the pinned model, labels, model card, Apache-2.0 license text, and the exact npm package sherpa-onnx-node@1.13.8.
- The measured labels file SHA-256 `cdd1049833c4b86127c2773ac0d14a2754b6a6d0d1798002ed5c66e699708429` is pinned in `download-assets.mjs` and rechecked before every worker loads the runtime.
- Enough temporary disk space for the approximately 26 MB model, labels, generated test WAVs, and runtime package.
- The runner clears only four child directories under a dedicated WorkDir named exactly `xiaoman-h05-r3`; if overriding WorkDir, use a dedicated directory with that final folder name. Symbolic links and junctions are rejected.

## Run on the owner Windows workstation

From the repository root:

~~~powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\scripts\h05-r3\run-local.ps1
~~~

Optional owner-provided licensed WAVs:

1. Use mono PCM16 WAV at 16 kHz.
2. Prepare a manifest based on owner-audio-manifest.example.json.
3. Record the actual SHA-256, license/ownership attestation, `humanReviewed: true`, human-reviewed expected labels, and a disjoint calibration/test split.
4. Keep source WAVs and the manifest outside the temporary WorkDir on the local machine; the runner clears its own audio/model/runtime/results subdirectories before each run.
5. Run:

~~~powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\scripts\h05-r3\run-local.ps1 -OwnerAudioManifest C:\approved-audio\owner-audio-manifest.json
~~~

Owner-provided files are copied only into the local temporary test directory. They are not committed and are not uploaded by this harness.

## Outputs

The temporary results directory contains:
- assets-manifest.json: pinned revision, model/label/license hashes and file sizes; it intentionally contains no local filesystem paths.
- worker-1-threads.json, worker-2-threads.json, worker-4-threads.json: full raw class events, per-sample scores, timing, CPU/RSS and native prototype/release-method inventory.
- scores.csv: category-level scores and quality outcomes.
- raw-events.csv: raw per-class model scores.
- summary.json: calibration thresholds, matched/missing model label names, independent test metrics, PR-AUC, weak-music miss rates, mixed-scene metrics, score semantics, preflight checks, performance and cancellation results.
- Score semantics are explicit: the runner calls `AudioTagging.compute(stream, labelCount)` with the validated 527-class label index, not `-1`. Every inference must return exactly one event for each class index `0..526`, with unique indexes, label names matching the validated labels file and finite probabilities in `[0, 1]`. Any missing, duplicate, out-of-range, mismatched or non-finite class score rejects that row to unknown (`null` in JSON, blank in `scores.csv`); it never becomes probability zero or absence. `scoreSemantics.completeClassScoresObserved`, `requestedTopK`, `returnedEventCountsObserved`, `rowsWithTruncatedEvents` and `rowsWithIncompleteOrInvalidScores` record the outcome. Group scores remain `null` if none of the group's labels is present or any returned score for the group is invalid; `unknown_score_groups` lists those groups.
- RTF is `computeMs / 1000 / decodedAudioDurationSeconds` (`> 1` is slower than real time). `processMaxRssBytes` is converted from the raw Windows `maxRSS` kilobytes by multiplying by 1024.
- Before any native compute call, inputs are rejected as unknown if empty, shorter than 0.1 s, not 16 kHz, or containing NaN/Infinity; non-finite native probabilities also fail closed. The invalid-file error recovery and independent worker-process hard-cancel checks remain enabled.
- Windows SAPI speech manifest rows include the actual decoded WAV `durationSeconds`; mixed dataset preparation rejects rows missing a positive finite duration.

## Long stability and repeated worker lifecycle

`run-local.ps1` prepares the model, audio corpus, pinned runtime and dataset. Reuse that prepared `xiaoman-h05-r3` WorkDir without regenerating assets to run the long stability entry or the worker lifecycle check:

~~~powershell
# Default is 2000 inferences with a 2-hour outer bound (whichever is reached first).
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\scripts\h05-r3\run-stability.ps1

# Explicit 2000-call bounded run with no 2-hour wait.
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\scripts\h05-r3\run-stability.ps1 -Iterations 2000 -MaxHours 0

# Time-bounded 2-hour run with spaced calls (about 3.5 s between call starts).
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\scripts\h05-r3\run-stability.ps1 -Iterations 0 -MaxHours 2 -IntervalMs 3500

# Repeated isolated worker creation, inference, exit and reclamation check.
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\scripts\h05-r3\run-lifecycle.ps1 -Cycles 6 -InferencesPerWorker 2
~~~

- Stability options: `-Iterations` (default 2000, `0` disables the iteration limit), `-MaxHours` (default 2, `0` disables the time limit; at least one of iterations or max-hours must be greater than 0), `-IntervalMs` (default 0, delay between call starts), `-Threads` (default 1, 1..16), `-MaxRssMb` (default 4096, >=128) and `-Output` (default `results/stability-<threads>threads.json`). The wrapper propagates the stability process exit code.
- Safety guards: the worker checks the RSS cap and wall-clock budget before and after every inference, records a signal stop, and exits with code `2` on any RSS-cap stop, signal stop or invalid/incomplete native score result; `0` means the iteration or max-hours limit was reached normally with all scores valid; `1` is a fatal setup/configuration error. A parent supervisor enforces a hard timeout (configured budget or estimated iterations plus 120 s, whichever is larger) and kills the child with SIGTERM, then SIGKILL after 5 s if needed, writing `stability-*.supervisor.json` with the reason. Per-call samples are appended synchronously to `stability-*.samples.jsonl`, so partial evidence survives a hard stop.
- Each JSON result contains the full per-call `samples` array (iteration, elapsed ms, RSS/heap/external/arrayBuffers bytes, compute ms, CPU ms, RTF, valid flag, returned event count, group scores, top-1 and score sum) and the `analysis` block: first/last/min/max/mean RSS, full net growth, full linear slope in bytes/call and MiB/hour, a reliable tail window (last 25% capped at 500 samples; needs >=20 samples), tail net growth and tail slope, and `plateauDetected`. Plateau requires a reliable tail window, `|tail net growth| <= max(8 MiB, 1% of tail mean RSS)` and `|tail slope| <= max(1024 B/call, 0.001% of tail mean RSS per call)`; the criteria and tolerances are written into the result. `plateauDetected=false` means no plateau was demonstrated, not that a leak was proven.
- Worker lifecycle options: `-Cycles` (default 6, 1..100), `-InferencesPerWorker` (default 2, 1..100), `-Threads` (default 1), `-MaxParentGrowthMb` (default 64) and `-Output` (default `results/worker-lifecycle.json`). Each cycle starts a fresh Node process that loads the pinned runtime/model, performs full-index inferences and exits; the parent verifies exit code 0, complete-class telemetry, that the child PID is absent after exit, and that parent RSS growth stays within the configured limit. The tested wrapper exposes no explicit release/close method (only `compute` and `createStream`), so reclamation is provided by isolated worker process exit and measured by this check.
- Stability and lifecycle results are local implementer evidence. They do not replace an independent long-run acceptance or owner-machine confirmation.

Model weights, WAV files, owner audio manifests, generated dataset manifests and local filesystem paths are not uploaded or committed; cancellation stderr is path-redacted before it enters result JSON. If results need to be handed to the independent reviewer, share only the result files after checking that owner-supplied IDs/scenario labels or other private metadata are not present.

## Important interpretation rules

- Calibration and independent test splits must remain separate.
- A low, missing, invalid or unknown Music score is never evidence that music is absent.
- Scores of `null` mean "unknown: not returned, incomplete or invalid", not a probability and not evidence of absence.
- Silence, short, clipped, low-level, incomplete, non-finite, and unknown input remains unknown.
- The default synthetic corpus is a reproducibility/stress suite, not a substitute for natural field recordings.
- A Windows GitHub-hosted runner is not the owner's workstation; use this script for owner-machine performance measurements.
- AudioTagging.compute() is synchronous. Cancellation is tested by hard-terminating an isolated worker process; no cooperative cancel API is claimed.
- The benchmark verifies the downloaded model and label SHA-256 again immediately before each worker loads the runtime.
- Local Windows runs are labelled as local workstation measurements; the harness does not infer or attest the operator's identity.
- No verified-acoustic evidence or production integration is produced.
