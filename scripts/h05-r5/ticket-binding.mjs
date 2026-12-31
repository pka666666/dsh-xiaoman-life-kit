// R4-H05-R5-R2 thinnest adapter between an isolated acoustic worker and the PR #45
// `finish.beginEvidence()` ticket (research-only, simulationOnly fixtures only).
//
// R2 revision (independent acceptance F3/F6):
//   1. Evidence is wrapped in the REAL #45 shape: { visual: { subjects }, acoustic: { ...7 keys } }.
//      The flat 7-key object produced in R5 is rejected by #45 buildLivePassiveObservation.
//   2. A caller can no longer hand an arbitrary `workerResult` to complete(): the producer
//      itself invokes `submit({ runWorker, ... })`. Only the private bindingToken passed to
//      the dispatch function can produce a result whose bindingDigest matches
//      sha256(['h05-r5.worker-binding.v1', token, requestId, audioSha256, modelSha256, scores]).
//      A forged / stale / tampered result is rejected BEFORE seal() is called.
//   3. evidenceId includes a digest of the full 527-class scores (and ticket token, requestId,
//      agreement ref, bvid, analyzer, audio/model SHA, sounds, musicPresent, observedAt),
//      so any score change yields a different evidence identity.
//   4. All R5 hard rules are preserved: ticket single-use; agreementId/revision unchanged;
//      strict monotonic + wall clock ordering with no "+1 ms" repair; worker can never set
//      scope/revision/verified/musicPresent/observedAt; musicPresent is true or null only.
//
// This helper is still research-only / simulationOnly: it is not wired into production or
// the real acoustic intake. Real #45 contract testing uses the pinned fixture copies under
// test/fixtures/h05-r5/pr45-f1362d74 (blob SHA-256 verified in the test).

import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'

// Real #45 wrapper keys and acoustic keys (kept separate and explicit).
export const EVIDENCE_WRAPPER_KEYS = ['visual', 'acoustic']
export const EVIDENCE_KEYS = ['basis', 'evidenceId', 'bvid', 'analyzer', 'sounds', 'musicPresent', 'observedAt']
const WORKER_RESULT_KEYS = ['requestId', 'scores', 'complete', 'modelSha256', 'audioSha256', 'bindingDigest', 'cancelled', 'timedOut']
const RESERVED_WORKER_FIELDS = ['agreementId', 'revision', 'scope', 'verified', 'musicPresent', 'observedAt', 'evidence', 'evidenceId', 'visual', 'acoustic']
const HEX64 = /^[0-9a-f]{64}$/
const REQUEST_ID = /^[0-9a-f]{32}$/
const BVID = /^BV[0-9A-Za-z]{10}$/
const ANALYZER = /^[a-z][a-z0-9-]{2,40}$/

export class TicketRejected extends Error {
  constructor(reason) { super('acoustic-ticket-rejected: ' + reason); this.reason = reason }
}

const sha256 = (text) => createHash('sha256').update(text).digest('hex')
const sameRef = (a, b) => Boolean(a && b && a.agreementId === b.agreementId && a.revision === b.revision)
const readRef = (value) => (typeof value === 'function' ? value() : value)
const legalText = (value, max) => typeof value === 'string' && value.length > 0 && value.length <= max && !/[\x00-\x1f\x7f]/.test(value)

// Canonical worker binding digest. The token is generated inside createAcousticProducer and
// handed only to the dispatch function given to submit(); it is never exposed on the ticket.
export function computeBindingDigest(bindingToken, result) {
  return sha256(JSON.stringify([
    'h05-r5.worker-binding.v1',
    bindingToken,
    result.requestId,
    result.audioSha256,
    result.modelSha256,
    result.scores,
  ]))
}

export function computeScoresDigest(scores) {
  return sha256(JSON.stringify(scores))
}

export function validateWorkerResult(result) {
  if (!result || typeof result !== 'object' || Array.isArray(result)) return 'worker-result-not-object'
  for (const key of Object.keys(result)) {
    if (RESERVED_WORKER_FIELDS.includes(key)) return 'worker-claims-reserved-field:' + key
  }
  for (const key of Object.keys(result)) {
    if (!WORKER_RESULT_KEYS.includes(key)) return 'worker-result-unexpected-field:' + key
  }
  if (typeof result.requestId !== 'string' || !REQUEST_ID.test(result.requestId)) return 'worker-request-id-invalid'
  if (!Array.isArray(result.scores) || result.scores.length !== 527) return 'worker-scores-incomplete'
  if (!result.scores.every(p => typeof p === 'number' && Number.isFinite(p) && p >= -1e-6 && p <= 1.000001)) return 'worker-scores-non-finite'
  if (typeof result.complete !== 'boolean' || !result.complete) return 'worker-incomplete'
  if (result.cancelled === true || result.timedOut === true) return 'worker-cancelled-or-timeout'
  if (typeof result.modelSha256 !== 'string' || !HEX64.test(result.modelSha256)) return 'worker-model-unpinned'
  if (typeof result.audioSha256 !== 'string' || !HEX64.test(result.audioSha256)) return 'worker-audio-identity-missing'
  if (typeof result.bindingDigest !== 'string' || !HEX64.test(result.bindingDigest)) return 'worker-binding-digest-missing'
  return null
}

function validateSubjects(subjects) {
  return Array.isArray(subjects) && subjects.length >= 1 && subjects.length <= 12 && subjects.every(s => legalText(s, 100))
}

function validateSounds(sounds) {
  return Array.isArray(sounds) && sounds.length >= 1 && sounds.length <= 12 && sounds.every(s => legalText(s, 100))
}

// `clock` is the TRUSTED PARENT clock, never the worker's. Injectable for tests.
export function createAcousticProducer({
  seal, agreementRef, bvid, analyzer, visualSubjects,
  clock = defaultClock, requestId = randomBytes(16).toString('hex'), bindingToken = randomBytes(32).toString('hex'),
}) {
  if (typeof seal !== 'function') return { ok: false, reason: 'no-seal-from-beginEvidence' }
  if (!agreementRef || typeof agreementRef.agreementId !== 'string' || !agreementRef.agreementId || !Number.isSafeInteger(agreementRef.revision)) {
    return { ok: false, reason: 'agreement-ref-invalid' }
  }
  if (typeof bvid !== 'string' || !BVID.test(bvid)) return { ok: false, reason: 'bvid-invalid' }
  if (typeof analyzer !== 'string' || !ANALYZER.test(analyzer)) return { ok: false, reason: 'analyzer-invalid' }
  if (!validateSubjects(visualSubjects)) return { ok: false, reason: 'visual-subjects-invalid' }
  if (typeof requestId !== 'string' || !REQUEST_ID.test(requestId)) return { ok: false, reason: 'request-id-invalid' }
  if (typeof bindingToken !== 'string' || !HEX64.test(bindingToken)) return { ok: false, reason: 'binding-token-invalid' }
  const opened = clock()
  if (!opened || !Number.isFinite(opened.wall) || !Number.isFinite(opened.mono)) return { ok: false, reason: 'clock-invalid' }
  let used = false
  const subjects = Object.freeze([...visualSubjects])
  const ticket = Object.freeze({
    requestId,
    agreementRef: Object.freeze({ agreementId: agreementRef.agreementId, revision: agreementRef.revision }),
    bvid, analyzer, startedAt: opened.wall, startedMono: opened.mono,
    get used() { return used },
  })
  return {
    ok: true,
    ticket,
    requestId,
    // `runWorker` is the ONLY path to a worker result. It receives the private bindingToken;
    // the isolated worker must return bindingDigest = computeBindingDigest(bindingToken, result).
    // There is deliberately no complete(workerResult) method: caller-supplied results are never promoted.
    async submit({ runWorker, audioSha256, modelSha256, currentAgreementRef, sounds, musicPresent }) {
      if (used) throw new TicketRejected('ticket-already-used')
      used = true
      if (typeof runWorker !== 'function') throw new TicketRejected('worker-runner-required')
      if (typeof audioSha256 !== 'string' || !HEX64.test(audioSha256)) throw new TicketRejected('audio-sha256-invalid')
      if (typeof modelSha256 !== 'string' || !HEX64.test(modelSha256)) throw new TicketRejected('model-pin-invalid')
      if (!validateSounds(sounds)) throw new TicketRejected('sounds-invalid')
      if (musicPresent !== true && musicPresent !== null) throw new TicketRejected('music-present-false-not-allowed')
      const refBefore = readRef(currentAgreementRef)
      if (!sameRef(ticket.agreementRef, refBefore)) throw new TicketRejected('agreement-revision-changed')

      const request = Object.freeze({ requestId: ticket.requestId, bindingToken, audioSha256, modelSha256 })
      let raw
      try { raw = await runWorker(request) } catch (error) { throw new TicketRejected('worker-runner-failed:' + (error?.message || 'unknown')) }
      let result = raw
      if (typeof raw === 'string') {
        try { result = JSON.parse(raw) } catch { throw new TicketRejected('worker-result-not-json') }
      }
      const bad = validateWorkerResult(result)
      if (bad) throw new TicketRejected(bad)
      if (result.requestId !== ticket.requestId) throw new TicketRejected('request-id-mismatch')
      if (result.audioSha256 !== audioSha256) throw new TicketRejected('audio-identity-mismatch')
      if (result.modelSha256 !== modelSha256) throw new TicketRejected('model-pin-mismatch')
      const expectedDigest = computeBindingDigest(bindingToken, result)
      const actualBuf = Buffer.from(result.bindingDigest, 'hex')
      const expectedBuf = Buffer.from(expectedDigest, 'hex')
      if (actualBuf.length !== expectedBuf.length || !timingSafeEqual(actualBuf, expectedBuf)) {
        throw new TicketRejected('worker-binding-digest-mismatch')
      }
      const refAfter = readRef(currentAgreementRef)
      if (!sameRef(ticket.agreementRef, refAfter)) throw new TicketRejected('agreement-revision-changed')
      const done = clock()
      if (!(done.mono > ticket.startedMono)) throw new TicketRejected('monotonic-order-unprovable')
      if (!(done.wall > ticket.startedAt)) throw new TicketRejected('same-millisecond-unprovable')
      const observedAt = done.wall
      const scoresDigest = computeScoresDigest(result.scores)
      const evidenceId = 'ev_' + sha256(JSON.stringify([
        'h05-r5.acoustic-evidence.v2', bindingToken, ticket.requestId,
        ticket.agreementRef.agreementId, ticket.agreementRef.revision,
        ticket.bvid, analyzer, result.audioSha256, result.modelSha256,
        scoresDigest, sounds, musicPresent, observedAt,
      ])).slice(0, 32)
      const acoustic = {
        basis: 'verified-acoustic',
        evidenceId,
        bvid: ticket.bvid,
        analyzer,
        sounds: [...sounds],
        musicPresent,
        observedAt,
      }
      const evidence = {
        visual: { subjects: [...subjects] },
        acoustic,
      }
      const sealed = seal(evidence) // real #45 checks wrapper shape + observedAt > startedAt + ref; one-shot inside #45
      if (!sealed) throw new TicketRejected('seal-rejected-by-observation-source')
      return {
        ok: true, evidence, simulationOnly: true,
        scoresDigest,
        generationMs: Number((done.mono - ticket.startedMono).toFixed(3)),
      }
    },
  }
}

export function defaultClock() {
  return { wall: Date.now(), mono: performance.now() }
}

export const exportedForTest = {
  validateWorkerResult, createAcousticProducer, TicketRejected, EVIDENCE_KEYS, EVIDENCE_WRAPPER_KEYS,
  sameRef, computeBindingDigest, computeScoresDigest, validateSubjects, validateSounds,
}
