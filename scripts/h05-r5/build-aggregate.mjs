// R4-H05-R5-R2 evidence aggregator (research-only, offline).
//
// Re-aggregates the complete raw score files with the revised evaluate-blind.mjs
// (PR #48 aligned quality filter + threshold rule, strict validation, corrected RTF).
// It verifies the blind manifest audio SHA-256 against the local files and refuses to
// emit an aggregate if any score row / metadata / coverage / class score is invalid.
//
// Usage:
//   node scripts/h05-r5/build-aggregate.mjs --truth <truth.local.json> \
//     --manifest <blind.json> --labels <class_labels_indices.csv> \
//     --scores-dirs <dir-w10>,<dir-w5>,<dir-w2> --out <aggregate.json> \
//     [--rotation <rotation-summary.json>] [--threads <threads-summary.json>] \
//     [--host-note <text>]

import { readFileSync, writeFileSync, readdirSync, existsSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { cpus, totalmem, platform, arch, release } from 'node:os'
import {
  evaluate, parseLabelsCsv, verifyManifestAudio, validateTruth, EvaluationInputError,
} from './evaluate-blind.mjs'
import { validateBlindManifestObject } from './run-compare.mjs'

const CANDIDATE_ORDER = ['zipformer-small-int8', 'ced-tiny-int8', 'ced-mini-int8', 'ced-small-int8']
const WINDOW_ORDER = [10, 5, 2]

function parseCli(argv) {
  const out = { truth: null, manifest: null, labels: null, scoresDirs: null, out: null, rotation: null, threads: null, hostNote: null }
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i]
    if (!token.startsWith('--')) throw new Error('unexpected argument: ' + token)
    const eq = token.indexOf('=')
    const key = eq >= 0 ? token.slice(0, eq) : token
    const value = eq >= 0 ? token.slice(eq + 1) : argv[++i]
    if (value === undefined || value === '' || value.startsWith('--')) throw new Error('missing value for ' + key)
    const name = key.slice(2).replace(/-([a-z])/g, (_, c) => c.toUpperCase())
    if (!(name in out)) throw new Error('unknown option: ' + key)
    out[name] = value
  }
  for (const k of ['truth', 'manifest', 'labels', 'scoresDirs', 'out']) if (!out[k]) throw new Error('--' + k.replace(/[A-Z]/g, c => '-' + c.toLowerCase()) + ' is required')
  return out
}

function main() {
  const options = parseCli(process.argv.slice(2))
  const truthPath = resolve(options.truth)
  const manifestPath = resolve(options.manifest)
  const scoresDirs = options.scoresDirs.split(',').map(s => resolve(s.trim()))
  const truth = JSON.parse(readFileSync(truthPath, 'utf8'))
  const manifest = validateBlindManifestObject(JSON.parse(readFileSync(manifestPath, 'utf8')))
  const labelNames = parseLabelsCsv(readFileSync(options.labels, 'utf8'))
  const truthById = validateTruth(truth)
  if (truthById.size !== manifest.rows.length) {
    throw new EvaluationInputError('manifest-truth-mismatch', `truth has ${truthById.size} rows, manifest has ${manifest.rows.length}`)
  }
  const audioCheck = verifyManifestAudio(manifest)

  const tags = []
  for (const windowSeconds of WINDOW_ORDER) {
    for (const candidate of CANDIDATE_ORDER) tags.push({ tag: `${candidate}-t1-w${windowSeconds}`, windowSeconds })
  }
  const evaluations = []
  for (const { tag, windowSeconds } of tags) {
    const dir = scoresDirs.find(d => existsSync(join(d, `scores-${tag}.jsonl`)))
    if (!dir) throw new Error(`score file not found for ${tag} in ${scoresDirs.join(', ')}`)
    evaluations.push(evaluate({ scoresDir: dir, tag, truth, manifest, labelNames }))
  }
  // Fail closed if evaluation order/window coverage is incomplete.
  if (evaluations.length !== CANDIDATE_ORDER.length * WINDOW_ORDER.length) throw new Error('incomplete evaluation set')

  const rotation = options.rotation ? JSON.parse(readFileSync(options.rotation, 'utf8')) : null
  const threadsSummary = options.threads ? JSON.parse(readFileSync(options.threads, 'utf8')) : []
  const rejectedTest = evaluations[0].rows.testQualityRejected
  const dataset = {
    name: 'SYNTHETIC CONTROL derived from PR #48 generated corpus (126 scored rows: calibration 39, test 87; support 1 excluded)',
    rows: truthById.size,
    calibration: [...truthById.values()].filter(r => r.split === 'calibration').length,
    test: [...truthById.values()].filter(r => r.split === 'test').length,
    naturalFieldRecordings: 0,
    ownerSuppliedAudioRows: 0,
    weakBackgroundMusicRows: [...truthById.values()].filter(r => r.scenario === 'weak-background-music').length,
    syntheticOnly: true,
    realWorldEvidence: false,
  }
  const aggregate = {
    schema: 'h05-r5.evidence.v2',
    researchOnly: true,
    simulationOnly: false,
    revisionOf: 'c5dca84568abdb9769c97b014649ad11c6b4574e',
    baseline: 'PR #48 026778db0df216d6fd82ca0ab00188a61c7b2703; PR #45 real interface f1362d746851f9726c258e7598504b3d868f2cfb',
    dataset,
    runtime: 'sherpa-onnx-node@1.13.8 + sherpa-onnx-win-x64@1.13.8 (reused from #48 work dir, no new runtime)',
    host: {
      os: `${platform()} ${arch()}`,
      release: release(),
      node: process.version,
      cpus: cpus().length,
      totalMemGiB: Number((totalmem() / 2 ** 30).toFixed(1)),
      note: options.hostNote || 'aggregated offline from complete raw scores; Node version noted for latency comparisons',
    },
    methodology: {
      thresholdRule: 'PR #48 aligned: quality.ok rows only; calibration precision >= 0.90 and tp > 0; highest recall; same recall -> LOWEST qualifying threshold; positives<3 or negatives<6 -> null; no-threshold -> null',
      qualityFilter: 'quality.ok rows only for both calibration and test (confusion matrix and AP); quality-rejected rows are reported separately and excluded',
      apRule: 'PR #48 tie-group average precision (equal scores form one threshold step), quality.ok rows only',
      rtfRule: 'per-window computeMs / 1000 / actual window duration ((end-start)/16000), percentile p50/p95 over all scored windows',
      windowRule: '50% hop; audio shorter than window -> single flagged partial window; final window shifted back to audio end with tailOverlap; no zero padding; call-budget exhaustion fails closed',
      weakMusicRule: 'detection requires quality.ok + observed music score >= calibration music threshold; ranking vs clean background or music negatives is NOT detection; missed != music absent',
      mixedRule: 'both expected labels must clear their own calibration thresholds; scenarios containing a label with null threshold are structurally undetectable',
      evidenceInvariant: 'a missed/unknown/low score is never evidence that music is absent; no no-music conclusion is emitted',
    },
    validation: {
      manifestRows: manifest.rows.length,
      truthRows: truthById.size,
      audioSha256Rows: audioCheck.rows,
      audioSha256Verified: audioCheck.sha256Verified,
      audioSha256Mismatches: audioCheck.mismatches,
      evaluations: evaluations.map(e => ({
        tag: e.tag,
        scoreFileSha256: e.validation.scoreFileSha256,
        rows: e.validation.rows,
        uniqueIds: e.validation.uniqueIds,
        idsMatchTruth: e.validation.idsMatchTruth,
        metadataConsistent: e.validation.metadataConsistent,
        sampleCountsConsistentWithManifest: e.validation.sampleCountsConsistentWithManifest,
        groupMappingChecked: e.validation.groupMappingChecked,
        fullScoresChecked: e.validation.fullScoresChecked,
        windowsScored: e.validation.coverage.windowsScored,
        skippedWindows: e.validation.coverage.skippedWindows,
        partialWindows: e.validation.coverage.partialWindows,
        complete: e.validation.coverage.complete,
      })),
      testQualityRejected: rejectedTest,
    },
    rotation,
    threadsSummary,
    evaluations,
  }
  writeFileSync(options.out, JSON.stringify(aggregate, null, 2) + '\n')
  console.log(JSON.stringify({ ok: true, out: options.out, evaluations: evaluations.length, audioSha256Verified: audioCheck.sha256Verified }))
}

main()
