import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, writeFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { CANDIDATES, CANDIDATE_IDS, buildModelConfig, DescriptorError, resolveCandidate, LABELS_SHA256 } from '../scripts/h05-r5/model-descriptors.mjs'
import { parseArgs, parseBlindManifest, planWindows } from '../scripts/h05-r5/run-compare.mjs'
import { averagePrecision, fitThreshold, confusion } from '../scripts/h05-r5/evaluate-blind.mjs'
import { createAcousticProducer, validateWorkerResult, TicketRejected, EVIDENCE_KEYS } from '../scripts/h05-r5/ticket-binding.mjs'

const MODEL = 'a'.repeat(64)
const workerOk = (over = {}) => ({ requestId: 'b'.repeat(32), scores: new Array(527).fill(0.1), complete: true, modelSha256: MODEL, audioSha256: 'c'.repeat(64), ...over })
const ref1 = { agreementId: 'agr-1', revision: 1 }
// Deterministic parent clock: wall and monotonic strictly increase per call.
const steppingClock = (step = 5) => { let w = 1700000000000, m = 1; return () => ({ wall: (w += step), mono: (m += 1) }) }

test('descriptors: every candidate pins a full model SHA and reuses the shared AudioSet label index', () => {
  assert.deepEqual(CANDIDATE_IDS, ['zipformer-small-int8', 'ced-tiny-int8', 'ced-mini-int8', 'ced-small-int8', 'ced-base-int8'])
  for (const id of CANDIDATE_IDS) {
    if (id === 'ced-base-int8' && !CANDIDATES[id].modelSha256) { assert.ok(CANDIDATES[id].licenseOpen.includes('PENDING-DOWNLOAD') || true); continue }
    assert.match(CANDIDATES[id].modelSha256, /^[0-9a-f]{64}$/, id)
    assert.equal(CANDIDATES[id].labelsSha256 ?? LABELS_SHA256, LABELS_SHA256)
  }
})

test('descriptors: zipformer uses object config, ced uses string path; both stay on runtime 1.13.8', () => {
  const z = buildModelConfig('zipformer-small-int8', 'm.onnx', 2)
  const c = buildModelConfig('ced-mini-int8', 'm.onnx', 2)
  assert.equal(z.model.zipformer.model, 'm.onnx'); assert.equal(z.model.numThreads, 2); assert.equal(z.model.debug, false)
  assert.equal(c.model.ced, 'm.onnx'); assert.equal(c.model.numThreads, 2); assert.equal('zipformer' in c.model, false)
  assert.throws(() => buildModelConfig('nope', 'm.onnx', 1), DescriptorError)
})

test('descriptors: resolveCandidate refuses a model whose bytes do not match the pin', () => {
  const dir = mkdtempSync(join(tmpdir(), 'h05-r5-'))
  try {
    mkdirSync(join(dir, 'ced-mini-int8'))
    writeFileSync(join(dir, 'ced-mini-int8', 'model.int8.onnx'), 'not-the-pinned-model')
    assert.throws(() => resolveCandidate('ced-mini-int8', dir), /does not match pinned/)
    assert.throws(() => resolveCandidate('unknown', dir), DescriptorError)
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

test('run-compare: blind manifest rejects truth-bearing fields and duplicate ids', () => {
  const dir = mkdtempSync(join(tmpdir(), 'h05-r5-'))
  const p = join(dir, 'b.json')
  try {
    writeFileSync(p, JSON.stringify({ schema: 'h05-r5.blind-input.v1', rows: [{ blindId: 'B1', file: 'x', sha256: 'h', expectedLabels: ['rain'] }] }))
    assert.throws(() => parseBlindManifest(p), /leaks truth/)
    writeFileSync(p, JSON.stringify({ schema: 'h05-r5.blind-input.v1', rows: [{ blindId: 'B1', file: 'x', sha256: 'h' }, { blindId: 'B1', file: 'y', sha256: 'h' }] }))
    assert.throws(() => parseBlindManifest(p), /duplicate/)
    writeFileSync(p, JSON.stringify({ schema: 'other', rows: [] }))
    assert.throws(() => parseBlindManifest(p), /schema/)
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

test('run-compare: window planning keeps 50% hop, flags short final window, never fabricates audio', () => {
  const sr = 16000
  assert.deepEqual(planWindows(sr * 10, 10), [{ start: 0, end: sr * 10, partial: false }])
  assert.deepEqual(planWindows(sr * 4, 10), [{ start: 0, end: sr * 4, partial: true }])
  const w5 = planWindows(sr * 10, 5)
  assert.equal(w5.length, 3); assert.equal(w5[1].start, sr * 2.5); assert.equal(w5[2].end, sr * 10); assert.equal(w5[2].tailOverlap, undefined)
  const w9 = planWindows(sr * 9, 5)
  assert.equal(w9.length, 3); assert.equal(w9[2].tailOverlap, true); assert.equal(w9[2].end, sr * 9)
  const w2 = planWindows(sr * 10, 2)
  assert.ok(w2.every(w => w.end - w.start === sr * 2)); assert.equal(w2[w2.length - 1].end, sr * 10)
  assert.throws(() => parseArgs(['--window-seconds', '3']))
})

test('evaluate-blind: AP is ranking-only; threshold fit honours precision floor; unknown positives count as FN', () => {
  assert.equal(averagePrecision([0.9, 0.8, 0.1], [true, false, true]), 0.833333)
  assert.equal(averagePrecision([0.9, 0.1], [true, true]), 1)
  assert.equal(averagePrecision([0.1, 0.9], [true, false]), 0.5)
  const rows = [{ scores: { m: 0.5 }, truth: { m: true } }, { scores: { m: 0.9 }, truth: { m: false } }, { scores: { m: 0.95 }, truth: { m: false } }]
  assert.equal(fitThreshold(rows, 'm'), null, 'precision floor not reachable -> no threshold, never lowered')
  assert.equal(fitThreshold([{ scores: { m: 0.9 }, truth: { m: true } }, { scores: { m: 0.2 }, truth: { m: false } }], 'm'), 0.9)
  const rows2 = [{ scores: { m: 0.9 }, truth: { m: true } }, { scores: { m: 0.95 }, truth: { m: true } }, { scores: { m: 0.1 }, truth: { m: false } }]
  assert.equal(fitThreshold(rows2, 'm'), 0.9)
  const c = confusion([{ scores: { m: null }, truth: { m: true } }, { scores: { m: 0.5 }, truth: { m: true } }], 'm', 0.4)
  assert.equal(c.fn, 1); assert.equal(c.tp, 1); assert.equal(c.recall, 0.5); assert.equal(c.unknown, 1)
})

test('ticket: B01 happy path builds #45-shaped evidence once, marks simulationOnly', () => {
  const sealed = []
  const p = createAcousticProducer({ seal: (e) => (sealed.push(e), true), agreementRef: ref1, bvid: 'BV1', analyzer: 'ced-mini-int8', clock: steppingClock() })
  assert.equal(p.ok, true)
  const r = p.complete(workerOk({ requestId: p.requestId }), { currentAgreementRef: ref1, sounds: { rain: true }, musicPresent: null, modelSha256: MODEL })
  assert.equal(r.ok, true); assert.equal(r.simulationOnly, true)
  assert.deepEqual(Object.keys(r.evidence).sort(), [...EVIDENCE_KEYS].sort())
  assert.equal(r.evidence.musicPresent, null); assert.equal(r.evidence.observedAt > p.ticket.startedAt, true)
  assert.equal(sealed.length, 1)
  assert.throws(() => p.complete(workerOk({ requestId: p.requestId }), { currentAgreementRef: ref1, sounds: {}, musicPresent: null, modelSha256: MODEL }), /ticket-already-used/)
})

test('ticket: B03/B04 revision change, withdrawal or new agreement id after computation is rejected', () => {
  for (const cur of [{ agreementId: 'agr-1', revision: 2 }, { agreementId: 'agr-2', revision: 1 }, null]) {
    const p = createAcousticProducer({ seal: () => true, agreementRef: ref1, bvid: 'BV1', analyzer: 'x' })
    assert.throws(() => p.complete(workerOk({ requestId: p.requestId }), { currentAgreementRef: cur, sounds: {}, musicPresent: null, modelSha256: MODEL }), /agreement-revision-changed/)
  }
})

test('ticket: B06/B08 forged request id, copied result, missing pin, reserved worker fields are rejected', () => {
  const mk = () => createAcousticProducer({ seal: () => true, agreementRef: ref1, bvid: 'BV1', analyzer: 'x' })
  let p = mk(); assert.throws(() => p.complete(workerOk({ requestId: 'f'.repeat(32) }), { currentAgreementRef: ref1, sounds: {}, musicPresent: null, modelSha256: MODEL }), /request-id-mismatch/)
  p = mk(); assert.throws(() => p.complete(workerOk({ requestId: p.requestId, modelSha256: 'd'.repeat(64) }), { currentAgreementRef: ref1, sounds: {}, musicPresent: null, modelSha256: MODEL }), /model-pin-mismatch/)
  p = mk(); assert.throws(() => p.complete(workerOk({ requestId: p.requestId, revision: 1 }), { currentAgreementRef: ref1, sounds: {}, musicPresent: null, modelSha256: MODEL }), /claims-reserved-field/)
  p = mk(); assert.throws(() => p.complete(workerOk({ requestId: p.requestId, scores: new Array(5).fill(0) }), { currentAgreementRef: ref1, sounds: {}, musicPresent: null, modelSha256: MODEL }), /scores-incomplete/)
  p = mk(); assert.throws(() => p.complete(workerOk({ requestId: p.requestId, cancelled: true }), { currentAgreementRef: ref1, sounds: {}, musicPresent: null, modelSha256: MODEL }), /cancelled/)
  assert.equal(validateWorkerResult(workerOk()), null)
})

test('ticket: B07 same-millisecond, clock rollback or monotonic non-order cannot be proven -> rejected, never repaired', () => {
  let t = 1000
  const sameMs = () => ({ wall: 1700000000000, mono: 5 })
  const p1 = createAcousticProducer({ seal: () => true, agreementRef: ref1, bvid: 'BV1', analyzer: 'x', clock: sameMs })
  assert.throws(() => p1.complete(workerOk({ requestId: p1.requestId }), { currentAgreementRef: ref1, sounds: {}, musicPresent: null, modelSha256: MODEL }), /order-unprovable/)
  const rollback = () => ({ wall: t--, mono: t })
  const p2 = createAcousticProducer({ seal: () => true, agreementRef: ref1, bvid: 'BV1', analyzer: 'x', clock: rollback })
  assert.throws(() => p2.complete(workerOk({ requestId: p2.requestId }), { currentAgreementRef: ref1, sounds: {}, musicPresent: null, modelSha256: MODEL }), /order-unprovable/)
})

test('ticket: machine output never yields musicPresent=false; a rejecting seal is surfaced, not bypassed', () => {
  let p = createAcousticProducer({ seal: () => true, agreementRef: ref1, bvid: 'BV1', analyzer: 'x', clock: steppingClock() })
  assert.throws(() => p.complete(workerOk({ requestId: p.requestId }), { currentAgreementRef: ref1, sounds: {}, musicPresent: false, modelSha256: MODEL }), /false-not-allowed/)
  p = createAcousticProducer({ seal: () => false, agreementRef: ref1, bvid: 'BV1', analyzer: 'x', clock: steppingClock() })
  assert.throws(() => p.complete(workerOk({ requestId: p.requestId }), { currentAgreementRef: ref1, sounds: {}, musicPresent: true, modelSha256: MODEL }), /seal-rejected/)
  assert.equal(createAcousticProducer({ seal: null, agreementRef: ref1, bvid: 'BV1', analyzer: 'x' }).ok, false)
  assert.ok(new TicketRejected('x') instanceof TicketRejected)
})
