import { writeFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { join } from 'node:path'

const root = process.argv[2]
const work = process.argv[3]
process.env.H05_R3_WORK_DIR = work
process.env.H05_R3_AUDIO_DIR = join(work, 'audio')
process.env.H05_R3_RESULTS_DIR = join(work, 'results')
process.env.H05_R3_RUNTIME_DIR = join(work, 'runtime')

const mod = await import(pathToFileURL(join(root, 'repo', 'scripts', 'h05-r3', 'run-benchmark.mjs')).href)
const stab = await import(pathToFileURL(join(root, 'repo', 'scripts', 'h05-r3', 'run-stability.mjs')).href)
const {
  InputValidationError, NativeOutputValidationError, classifyComputeInput, computeOne,
  validateCompleteEvents, scoreGroups, loadLabelIndex, computeRtf, maxRssToBytes,
} = mod

const labelIndex = loadLabelIndex()
const results = { checks: [], issues: [] }
function check(name, ok, detail) {
  results.checks.push({ name, ok: Boolean(ok), detail })
  if (!ok) results.issues.push({ name, detail })
}

check('label_index_loaded_527', labelIndex.labelCount === 527 && labelIndex.namesByIndex.length === 527, { labelCount: labelIndex.labelCount })

// 1. Input gating before native call
function fakeTagger(computeImpl) {
  const state = { createStreamCalls: 0, computeCalls: 0 }
  return {
    state,
    tagger: {
      createStream() {
        state.createStreamCalls += 1
        return { acceptWaveform() {} }
      },
      compute() {
        state.computeCalls += 1
        return computeImpl(state.computeCalls)
      },
    },
  }
}
const fullEvents = labelIndex.namesByIndex.map((name, index) => ({ index, name, prob: (index % 97) / 100 }))
const sr = 16000
const good = new Float32Array(1600).fill(0.01)
const inputCases = [
  ['empty', [], sr, 'empty-samples'],
  ['one-sample', [0.1], sr, 'input-too-short'],
  ['1599-samples', new Float32Array(1599).fill(0.1), sr, 'input-too-short'],
  ['nan-sample', Float32Array.from({ length: 1600 }, (_, i) => i === 3 ? NaN : 0.1), sr, 'non-finite-samples'],
  ['infinity-sample', Float32Array.from({ length: 1600 }, (_, i) => i === 3 ? Infinity : 0.1), sr, 'non-finite-samples'],
  ['8khz-rate', good, 8000, 'unsupported-sample-rate'],
  ['nan-rate', good, NaN, 'unsupported-sample-rate'],
  ['null-samples', null, sr, 'invalid-samples-container'],
  ['null-rate', good, null, 'unsupported-sample-rate'],
]
const inputObserved = []
for (const [name, samples, rate, expectedCode] of inputCases) {
  const { state, tagger } = fakeTagger(() => fullEvents)
  let rejected = false; let code = null; let errorName = null
  try { computeOne(tagger, {}, samples, rate, labelIndex) } catch (error) {
    rejected = error instanceof InputValidationError
    errorName = error.name
    code = error.code
  }
  inputObserved.push({ name, rejected, code, expectedCode, createStreamCalls: state.createStreamCalls, computeCalls: state.computeCalls })
  check('input-rejected:' + name, rejected && code === expectedCode && state.createStreamCalls === 0 && state.computeCalls === 0, { code, errorName, createStreamCalls: state.createStreamCalls, computeCalls: state.computeCalls })
}

// 2. Complete-score validation fail-closed
const clone = () => fullEvents.map(e => ({ ...e }))
const outputCases = [
  ['truncated-top5', () => fullEvents.slice(0, 5), 'incomplete-events'],
  ['missing-one-526', () => fullEvents.slice(0, 526), 'incomplete-events'],
  ['empty-events', () => [], 'empty-events'],
  ['null-events', () => null, 'empty-events'],
  ['out-of-range-index', () => { const e = clone(); e[526] = { index: 527, name: labelIndex.namesByIndex[526], prob: 0.1 }; return e }, 'class-index-out-of-range'],
  ['mismatched-name', () => { const e = clone(); e[5] = { ...e[5], name: labelIndex.namesByIndex[6] }; return e }, 'duplicate-event-name'],
  ['mismatched-name-single', () => { const e = clone(); e[5] = { ...e[5], name: 'Not A Real Label' }; return e }, 'label-name-index-mismatch'],
  ['nan-prob', () => { const e = clone(); e[10] = { ...e[10], prob: NaN }; return e }, 'non-finite-probability'],
  ['infinity-prob', () => { const e = clone(); e[10] = { ...e[10], prob: Infinity }; return e }, 'non-finite-probability'],
  ['prob-over-1', () => { const e = clone(); e[10] = { ...e[10], prob: 1.5 }; return e }, 'probability-out-of-range'],
  ['prob-negative', () => { const e = clone(); e[10] = { ...e[10], prob: -0.5 }; return e }, 'probability-out-of-range'],
  ['negative-index', () => { const e = clone(); e[0] = { ...e[0], index: -1 }; return e }, 'invalid-event-index'],
  ['non-integer-index', () => { const e = clone(); e[0] = { ...e[0], index: 0.5 }; return e }, 'invalid-event-index'],
  ['string-prob', () => { const e = clone(); e[0] = { ...e[0], prob: '0.5' }; return e }, 'invalid-probability-type'],
  ['string-index', () => { const e = clone(); e[0] = { ...e[0], index: 'not-an-index' }; return e }, 'invalid-event-index'],
  ['null-event', () => { const e = clone(); e[0] = null; return e }, 'invalid-event-name'],
]
for (const [name, factory, expectedCode] of outputCases) {
  const events = factory()
  let rejected = false; let code = null; let errorName = null
  // validateCompleteEvents direct
  try { validateCompleteEvents(events, labelIndex) } catch (error) {
    rejected = error instanceof NativeOutputValidationError
    errorName = error.name; code = error.code
  }
  // computeOne via fake native returning malformed events
  const { state, tagger } = fakeTagger(() => events)
  let computeRejected = false; let computeCode = null
  try { computeOne(tagger, {}, good, sr, labelIndex) } catch (error) {
    computeRejected = error instanceof NativeOutputValidationError
    computeCode = error.code
  }
  check('output-fail-closed:' + name, rejected && code === expectedCode && computeRejected && computeCode === expectedCode && state.computeCalls === 1,
    { expectedCode, directCode: code, directErrorName: errorName, computeOneCode: computeCode })
}
{
  const { state, tagger } = fakeTagger((call) => call === 1 ? fullEvents.slice(0, 5) : fullEvents)
  let first = null; let secondCount = null
  try { computeOne(tagger, {}, good, sr, labelIndex) } catch (error) { first = error.code }
  try { secondCount = computeOne(tagger, {}, good, sr, labelIndex).length } catch (error) { secondCount = 'ERR:' + error.code }
  check('complete-527-passes', first === 'incomplete-events' && secondCount === 527, { firstErrorCode: first, nextCompleteLength: secondCount })
}

// 3. scoreGroups fail-closed semantics
{
  const truncated = scoreGroups(fullEvents.slice(0, 5), 527)
  check('scoreGroups_truncated_groups_null_not_zero', truncated.completeClassScores === false && truncated.topKTruncated === true && truncated.scores.music === null && truncated.scoreStatus.music === 'not-returned-in-top-k' && truncated.unknownScoreGroups.includes('music'), { music: truncated.scores.music, status: truncated.scoreStatus.music, complete: truncated.completeClassScores, unknown: truncated.unknownScoreGroups })
  const badMusic = clone(); const mi = labelIndex.indexByName.get('Music'); badMusic[mi] = { ...badMusic[mi], prob: NaN }
  const invalid = scoreGroups(badMusic, 527)
  check('scoreGroups_invalid_group_score_null_not_zero', invalid.scores.music === null && invalid.scoreStatus.music === 'invalid-score-in-output' && invalid.unknownScoreGroups.includes('music') && invalid.completeClassScores === false, { music: invalid.scores.music, status: invalid.scoreStatus.music, complete: invalid.completeClassScores })
  const outOfRange = clone(); outOfRange[mi] = { ...outOfRange[mi], prob: 1.5 }
  const invalid2 = scoreGroups(outOfRange, 527)
  check('scoreGroups_out_of_range_group_score_null', invalid2.scores.music === null && invalid2.scoreStatus.music === 'invalid-score-in-output', { music: invalid2.scores.music, status: invalid2.scoreStatus.music })
  const low = clone(); for (const label of ['Music', 'Background music', 'Song', 'Soundtrack music', 'Musical instrument', 'Piano', 'Guitar', 'Pop music', 'Rock music', 'Classical music']) { const li = labelIndex.indexByName.get(label); low[li] = { ...low[li], prob: 0.00001 } }
  const lowScored = scoreGroups(low, 527)
  check('scoreGroups_low_music_is_numeric_not_absence', lowScored.scores.music === 0.00001 && lowScored.scoreStatus.music === 'observed-in-returned-events' && lowScored.completeClassScores === true, { music: lowScored.scores.music, status: lowScored.scoreStatus.music })
  const full = scoreGroups(fullEvents, 527)
  check('scoreGroups_full_527_complete', full.completeClassScores === true && full.topKTruncated === false && full.unknownScoreGroups.length === 0 && Object.values(full.scores).every(v => typeof v === 'number'), { scores: full.scores, complete: full.completeClassScores })
}

// 4. units and stability safety semantics
check('rtf_unit_definition', computeRtf(127.754, 10) === 0.0127754 && computeRtf(1000, 1) === 1, { rtf127_754ms_10s: computeRtf(127.754, 10), rtf1000ms_1s: computeRtf(1000, 1) })
check('maxrss_kb_to_bytes', maxRssToBytes(659896) === 659896 * 1024, { bytes: maxRssToBytes(659896) })
check('stability_exit_codes_fail_closed', stab.stabilityExitCode({ stopReason: 'iterations', completedIterations: 10, invalidScoreIterations: 0 }) === 0 && stab.stabilityExitCode({ stopReason: 'max-hours', completedIterations: 10, invalidScoreIterations: 0 }) === 0 && stab.stabilityExitCode({ stopReason: 'max-rss-exceeded', completedIterations: 10, invalidScoreIterations: 0 }) === 2 && stab.stabilityExitCode({ stopReason: 'signal-SIGTERM', completedIterations: 10, invalidScoreIterations: 0 }) === 2 && stab.stabilityExitCode({ stopReason: 'iterations', completedIterations: 10, invalidScoreIterations: 1 }) === 2 && stab.stabilityExitCode({ stopReason: 'iterations', completedIterations: 0, invalidScoreIterations: 0 }) === 2, {})
const badArgs = [
  ['both-limits-zero', ['--iterations', '0', '--max-hours', '0']],
  ['rss-too-low', ['--max-rss-mb', '127']],
  ['threads-too-high', ['--threads', '17']],
  ['negative-interval', ['--interval-ms', '-1']],
  ['unknown-option', ['--nope', '1']],
  ['non-integer-iterations', ['--iterations', '1.5']],
]
const badArgResults = badArgs.map(([name, args]) => { try { stab.parseStabilityArgs(args); return { name, rejected: false } } catch (e) { return { name, rejected: true, message: e.message } } })
check('stability_invalid_config_rejected', badArgResults.every(r => r.rejected), badArgResults)
const parsed = stab.parseStabilityArgs(['--iterations', '0', '--max-hours', '2', '--interval-ms', '3500', '--max-rss-mb', '2048'])
check('stability_interval_2h_config_parses', parsed.iterations === 0 && parsed.maxHours === 2 && parsed.intervalMs === 3500 && parsed.maxRssMb === 2048 && stab.supervisorHardTimeoutMs(parsed) === 2 * 3600 * 1000 + 120000, { parsed, hardTimeoutMs: stab.supervisorHardTimeoutMs(parsed) })

results.inputObserved = inputObserved
const outPath = join(root, 'artifacts', 'independent-fail-closed-verification.json')
writeFileSync(outPath, JSON.stringify(results, null, 2))
console.log(JSON.stringify({ total: results.checks.length, passed: results.checks.filter(c => c.ok).length, issues: results.issues }, null, 2))
process.exit(results.issues.length ? 1 : 0)

