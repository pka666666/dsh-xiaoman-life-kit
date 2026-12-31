// Independent negative/contract probes for R4-H05-R5 (acceptance only; does not modify candidate).
// Run: node probes/probe_negative.mjs
import { mkdirSync, writeFileSync, readFileSync, rmSync, existsSync, cpSync } from 'node:fs'
import { join } from 'node:path'
import { createHash, randomBytes } from 'node:crypto'
import { pathToFileURL } from 'node:url'
import { parseArgs, parseBlindManifest, planWindows } from '../wt-candidate/scripts/h05-r5/run-compare.mjs'
import { createAcousticProducer, validateWorkerResult, EVIDENCE_KEYS } from '../wt-candidate/scripts/h05-r5/ticket-binding.mjs'
import { evaluate, fitThreshold, averagePrecision } from '../wt-candidate/scripts/h05-r5/evaluate-blind.mjs'
import { createLivePassiveObservationPort, buildLivePassiveObservation } from './pr45/life-passive-observation-source.mjs'
import { agreementScope } from './pr45/life-agreement-kernel.mjs'

const ROOT = '<ACCEPTANCE_ROOT>'
const TMP = join(ROOT, 'probes', 'tmp')
mkdirSync(TMP, { recursive: true })
const WORK = '<LOCAL_H05_WORK_DIR>'
const out = {}

// ---------- 1. manifest / args negatives ----------
function manifestWith(rows) {
  const p = join(TMP, 'm-' + randomBytes(4).toString('hex') + '.json')
  writeFileSync(p, JSON.stringify({ schema: 'h05-r5.blind-input.v1', rows }))
  return p
}
const baseRow = { blindId: 'B1', file: 'x.wav', sha256: 'h' }
const leakTests = {}
for (const [label, extra] of [
  ['expectedLabels', { expectedLabels: ['rain'] }],
  ['scenario', { scenario: 'rain-synthetic' }],
  ['truth', { truth: { rain: true } }],
  ['split', { split: 'test' }],
  ['musicToBackgroundDb', { musicToBackgroundDb: -12 }],
  ['db', { db: -12 }],
  ['label', { label: 'rain' }],
]) {
  try { parseBlindManifest(manifestWith([{ ...baseRow, ...extra }])); leakTests[label] = 'ACCEPTED' }
  catch (e) { leakTests[label] = 'REJECTED: ' + e.message }
}
out.manifestFieldFilter = leakTests
const weakRow = {}
for (const [label, row] of [
  ['bad-sha-format-x', { ...baseRow, sha256: 'x' }],
  ['missing-durationMs', { blindId: 'B1', file: 'x.wav', sha256: 'a'.repeat(64) }],
  ['sha-valid-never-verified-in-worker', { blindId: 'B1', file: 'x.wav', sha256: 'f'.repeat(64) }],
]) {
  try { parseBlindManifest(manifestWith([row])); weakRow[label] = 'ACCEPTED' }
  catch (e) { weakRow[label] = 'REJECTED: ' + e.message }
}
out.manifestWeakValidation = weakRow
const argTests = {}
for (const [label, argv] of [
  ['window-3', ['--window-seconds', '3']],
  ['max-calls-0', ['--max-calls-per-worker', '0']],
  ['max-calls-10001', ['--max-calls-per-worker', '10001']],
  ['threads-abc', ['--threads', 'abc']],
  ['threads-0', ['--threads', '0']],
  ['ttl-abc', ['--worker-ttl-seconds', 'abc']],
  ['ttl-negative-130', ['--worker-ttl-seconds', '-130']],
  ['unknown-option', ['--nope', '1']],
  ['manifest-no-value', ['--manifest']],
]) {
  try { const a = parseArgs(argv); argTests[label] = 'ACCEPTED -> threads=' + String(a.threads) + ' ttl=' + String(a.workerTtlSeconds) + ' manifest=' + String(a.manifest) }
  catch (e) { argTests[label] = 'REJECTED: ' + e.message }
}
out.argValidation = argTests

// ---------- 2. PR#45 real beginEvidence() integration ----------
const channel = { getOwnerTransportGeneration: () => 1 }
const binding = { accountTag: '0123456789abcdef', characterId: 'char-accept', ownerUid: '12345', ownerQQ: '123456789', channel, generation: 1, policyRevision: 1 }
const scope = agreementScope(binding)
out.pr45 = { scopeLength: typeof scope === 'string' ? scope.length : -1, scopeIs64hex: /^[a-f0-9]{64}$/.test(scope || '') }
const ref = { agreementId: 'agr-1', revision: 1 }
const runtime = { observe: () => ({ ok: true }), currentAgreementRef: () => ref }
const port = createLivePassiveObservationPort({ getBinding: () => binding, runtime })
const bvid = 'BV1xx411c7mD'
const workerOk = (over = {}) => ({ requestId: 'b'.repeat(32), scores: new Array(527).fill(0.1), complete: true, modelSha256: 'a'.repeat(64), audioSha256: 'c'.repeat(64), ...over })

// 2a. candidate producer with the REAL seal returned by PR#45 port.beginEvidence()
{
  const finish = port.begin(binding.accountTag, () => true)
  const seal = finish?.beginEvidence?.()
  out.pr45.beginEvidenceType = typeof seal
  let result
  try {
    const p = createAcousticProducer({ seal, agreementRef: ref, bvid, analyzer: 'ced-mini-int8' })
    await new Promise(r => setTimeout(r, 8))
    const r = p.complete(workerOk({ requestId: p.requestId }), { currentAgreementRef: ref, sounds: ['rain'], musicPresent: null, modelSha256: 'a'.repeat(64) })
    result = { ok: r.ok }
  } catch (e) {
    result = { thrown: e.constructor.name, message: String(e.message), reason: e.reason }
  }
  out.pr45.candidateWithRealSeal = result
}
// 2b. what shape the real seal accepts (wrapped {visual, acoustic})
await new Promise(r => setTimeout(r, 8))
{
  const finish2 = port.begin(binding.accountTag, () => true)
  const seal2 = finish2.beginEvidence()
  const acoustic = {
    basis: 'verified-acoustic', evidenceId: 'ev_' + 'a'.repeat(32), bvid, analyzer: 'ced-mini-int8',
    sounds: ['rain'], musicPresent: null, observedAt: Date.now(),
  }
  out.pr45.flatEvidenceToRealSeal = seal2({ ...acoustic })
  const finish3 = port.begin(binding.accountTag, () => true)
  const seal3 = finish3.beginEvidence()
  await new Promise(r => setTimeout(r, 8))
  acoustic.observedAt = Date.now()
  out.pr45.wrappedEvidenceToRealSeal = seal3({ visual: { subjects: ['cat'] }, acoustic })
  out.pr45.buildLivePassiveObservationFlat = buildLivePassiveObservation({
    scope, result: { ok: true, bvid }, proof: { ok: true, bvid, depth: 'standard', source: 'decoded-public-video', frameCount: 1, firstAtMs: 0, lastAtMs: 1000 }, evidence: { ...acoustic },
  })
  out.pr45.buildLivePassiveObservationWrapped = buildLivePassiveObservation({
    scope, result: { ok: true, bvid }, proof: { ok: true, bvid, depth: 'standard', source: 'decoded-public-video', frameCount: 1, firstAtMs: 0, lastAtMs: 1000 }, evidence: { visual: { subjects: ['cat'] }, acoustic },
  })
}

// ---------- 3. adapter-only fabrication with a permissive seal ----------
{
  const sealed = []
  const p = createAcousticProducer({ seal: (e) => (sealed.push(e), true), agreementRef: ref, bvid, analyzer: 'ced-mini-int8' })
  await new Promise(r => setTimeout(r, 8))
  // p.requestId is exported on the producer object; a caller can fabricate every worker field.
  const fabricated = { requestId: p.requestId, scores: new Array(527).fill(0.5), complete: true, modelSha256: 'a'.repeat(64), audioSha256: 'd'.repeat(64) }
  const r = p.complete(fabricated, { currentAgreementRef: ref, sounds: ['rain'], musicPresent: true, modelSha256: 'a'.repeat(64) })
  out.adapterFabrication = {
    accepted: r.ok, simulationOnly: r.simulationOnly, evidenceKeys: Object.keys(r.evidence), evidenceId: r.evidence.evidenceId,
    note: 'adapter only checks caller-supplied fields; scores do not enter evidenceId; requestId is readable from producer.requestId',
  }
}

// ---------- 4. evaluate-blind missing-data & rule probes ----------
const truth = JSON.parse(readFileSync(join(WORK, 'data', 'truth-synthetic-control.LOCAL-ONLY.json'), 'utf8'))
const srcScores = join(WORK, 'results', 'main-w10', 'scores-ced-mini-int8-t1-w10.jsonl')
const lines = readFileSync(srcScores, 'utf8').split('\n').filter(Boolean)
const truncDir = join(TMP, 'truncated')
mkdirSync(truncDir, { recursive: true })
writeFileSync(join(truncDir, 'scores-ced-mini-int8-t1-w10.jsonl'), lines.slice(0, 100).join('\n') + '\n')
{
  const ev = evaluate({ scoresDir: truncDir, tag: 'ced-mini-int8-t1-w10', truth })
  out.missingRowsSilentlyAccepted = { truthRows: truth.rows.length, scoreLinesGiven: 100, evaluatedRows: ev.rows, rainTest: ev.perGroup.rain.test, note: 'evaluate() never reconciles score lines with manifest/truth rows; missing 26 rows silently drop from metrics' }
}
{
  // duplicate blindId lines
  const dupDir = join(TMP, 'dup')
  mkdirSync(dupDir, { recursive: true })
  writeFileSync(join(dupDir, 'scores-ced-mini-int8-t1-w10.jsonl'), lines[0] + '\n' + lines.join('\n') + '\n')
  const ev = evaluate({ scoresDir: dupDir, tag: 'ced-mini-int8-t1-w10', truth })
  out.duplicateRowsSilentlyAccepted = { evaluatedRows: ev.rows, testSupportRain: ev.perGroup.rain.testSupport, note: 'duplicate blindId lines counted twice; no unique-id check' }
}
{
  const ev = evaluate({ scoresDir: join(WORK, 'results', 'main-w10'), tag: 'ced-mini-int8-t1-w10', truth })
  out.evaluateIncludesQualityRejected = {
    rows: ev.rows, weakKeys: Object.keys(ev.weakBackgroundMusic),
    weakNegativesAllTestMax: (() => {
      return null
    })(),
  }
}
{
  const ev5 = evaluate({ scoresDir: join(WORK, 'results', 'main-w5'), tag: 'ced-mini-int8-t1-w5', truth })
  out.rtfHardcoded10s = { tag: 'ced-mini-int8-t1-w5', computeMsP50: ev5.computeMs.p50, reportedRtfP50: ev5.rtfP50, trueRtfP50If5sWindow: Number((ev5.computeMs.p50 / 5000).toFixed(5)) }
  const ev2 = evaluate({ scoresDir: join(WORK, 'results', 'main-w2'), tag: 'ced-mini-int8-t1-w2', truth })
  out.rtfHardcoded10s.w2 = { computeMsP50: ev2.computeMs.p50, reportedRtfP50: ev2.rtfP50, trueRtfP50If2sWindow: Number((ev2.computeMs.p50 / 2000).toFixed(5)), unknownRowsReported: ev2.perGroup.rain.test.unknown }
}
{
  // fitThreshold tie-break (two thresholds both satisfy floor with equal tp)
  const rows = [
    { scores: { m: 0.0012 }, truth: { m: true } }, { scores: { m: 0.0010 }, truth: { m: true } }, { scores: { m: 0.0009 }, truth: { m: true } },
    { scores: { m: 0.0005 }, truth: { m: false } }, { scores: { m: 0.0001 }, truth: { m: false } },
  ]
  out.fitThresholdTieBreak = { picked: fitThreshold(rows, 'm'), note: 'both 0.0012 (tp=3,prec=1.0) and 0.0005 (tp=3,prec=3/4=0.75 no) - see real-data deltas below' }
}
// real threshold deltas between R5 rule and PR48 rule on the same w10 calibration data
function loadW10(tag) { return readFileSync(join(WORK, 'results', 'main-w10', `scores-${tag}.jsonl`), 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l)) }
function clip(l, g) { const ws = l.windows.filter(x => !x.skipped); return ws.length ? Math.max(...ws.map(x => x.groups.scores[g] ?? -1)) : null }
function fitPR48(rows, group) {
  const cands = [...new Set(rows.map(r => r.scores[group]).filter(v => v !== null && Number.isFinite(v)))].sort((a, b) => a - b)
  let best = null
  for (const t of cands) {
    let tp = 0, fp = 0
    for (const r of rows) { const p = r.scores[group] !== null && r.scores[group] >= t; if (p && r.truth[group]) tp += 1; else if (p) fp += 1 }
    const prec = tp + fp ? tp / (tp + fp) : 0
    const rec = tp / rows.filter(r => r.truth[group]).length
    if (prec >= 0.90 && tp > 0 && (!best || rec > best.rec || (rec === best.rec && t < best.t))) best = { t, rec, tp, fp }
  }
  return best
}
out.thresholdRuleDeltas = {}
for (const tag of ['zipformer-small-int8-t1-w10', 'ced-tiny-int8-t1-w10', 'ced-mini-int8-t1-w10', 'ced-small-int8-t1-w10']) {
  const ls = loadW10(tag)
  const rows = ls.map(l => {
    const t = truth.rows.find(x => x.blindId === l.blindId)
    const tg = Object.fromEntries(['wind', 'rain', 'water', 'speech', 'music', 'other'].map(g => [g, t.expectedLabels.some(x => (x === 'stream' ? 'water' : x) === g)]))
    return { blindId: l.blindId, split: t.split, ok: l.quality.ok, truth: tg, scores: Object.fromEntries(['wind', 'rain', 'water', 'speech', 'music', 'other'].map(g => [g, clip(l, g)])) }
  })
  const cal = rows.filter(r => r.split === 'calibration')
  out.thresholdRuleDeltas[tag] = {}
  for (const g of ['rain', 'music', 'speech', 'other']) {
    const r5 = fitThreshold(cal, g)
    const p48 = fitPR48(cal.filter(r => r.ok), g)
    if (r5 !== (p48?.t ?? null)) out.thresholdRuleDeltas[tag][g] = { r5Threshold: r5, pr48Threshold: p48?.t ?? null, pr48CalTp: p48?.tp, pr48CalFp: p48?.fp }
  }
}

writeFileSync(join(ROOT, 'evidence', 'negative-probes.json'), JSON.stringify(out, null, 2))
console.log(JSON.stringify(out, null, 2))
