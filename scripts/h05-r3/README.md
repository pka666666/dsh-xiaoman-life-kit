# H05-R3 isolated Zipformer acoustic benchmark

This is a research-only harness. It does not modify production configuration, Host/Life assembly, agreements, schedules, memory, send policy, or model strategy.

## Requirements

- Windows 10/11 x64.
- Windows PowerShell 5.1 (powershell.exe), because local speech fixtures use System.Speech.
- Node.js 24+ and npm.
- The temporary runtime package lock must match the exact npm tarball integrity values pinned in the DSH Host lockfile.
- Network access only for the pinned model, labels, model card, Apache-2.0 license text, and the exact npm package sherpa-onnx-node@1.13.8.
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
- summary.json: calibration thresholds, matched/missing model label names, independent test metrics, PR-AUC, weak-music miss rates, mixed-scene metrics, performance and cancellation results.

Model weights, WAV files, owner audio manifests, generated dataset manifests and local filesystem paths are not uploaded or committed; cancellation stderr is path-redacted before it enters result JSON. If results need to be handed to the independent reviewer, share only the result files after checking that owner-supplied IDs/scenario labels or other private metadata are not present.

## Important interpretation rules

- Calibration and independent test splits must remain separate.
- A low Music score is never evidence that music is absent.
- Silence, short, clipped, low-level, incomplete, and unknown input remains unknown.
- The default synthetic corpus is a reproducibility/stress suite, not a substitute for natural field recordings.
- A Windows GitHub-hosted runner is not the owner's workstation; use this script for owner-machine performance measurements.
- AudioTagging.compute() is synchronous. Cancellation is tested by hard-terminating an isolated worker process; no cooperative cancel API is claimed.
- The benchmark verifies the downloaded model and label SHA-256 again immediately before each worker loads the runtime.
- Local Windows runs are labelled as local workstation measurements; the harness does not infer or attest the operator's identity.
- No verified-acoustic evidence or production integration is produced.
