// R4-H05-R5 thinnest adapter between an isolated acoustic worker and the PR #45
// `finish.beginEvidence()` ticket (research-only, simulationOnly fixtures only).
//
// What it adds over #45 (nothing more): #45 proves `startedAt < observedAt <= now` for
// an evidence object, but cannot prove the acoustic worker actually computed between
// those instants. This adapter binds ONE worker request to the seal taken from
// beginEvidence(), measures begin/complete on the parent's monotonic + wall clocks,
// and only then builds the #45-shaped evidence and calls seal(evidence) once.
//
// Hard rules (fail-closed, no "+1 ms" repairs, no re-binding):
//   - ticket single-use; agreementId/revision must be unchanged at completion
//   - strict begin < worker-complete on monotonic clock; startedAt < observedAt <= now on wall clock
//   - worker returns only computation data; it can never set scope/revision/verified
//   - musicPresent is `true` or `null`; this layer refuses to emit `false`

import { createHash, randomBytes } from 'node:crypto'

export const EVIDENCE_KEYS = ['basis', 'evidenceId', 'bvid', 'analyzer', 'sounds', 'musicPresent', 'observedAt']

export class TicketRejected extends Error {
  constructor(reason) { super('acoustic-ticket-rejected: ' + reason); this.reason = reason }
}

const sameRef = (a, b) => Boolean(a && b && a.agreementId === b.agreementId && a.revision === b.revision)

export function validateWorkerResult(result) {
  if (!result || typeof result !== 'object') return 'worker-result-not-object'
  if (typeof result.requestId !== 'string' || !/^[0-9a-f]{32}$/.test(result.requestId)) return 'worker-request-id-invalid'
  if (!Array.isArray(result.scores) || result.scores.length !== 527) return 'worker-scores-incomplete'
  if (!result.scores.every(p => Number.isFinite(p) && p >= -1e-6 && p <= 1 + 1e-6)) return 'worker-scores-non-finite'
  if (typeof result.complete !== 'boolean' || !result.complete) return 'worker-incomplete'
  if (result.cancelled === true || result.timedOut === true) return 'worker-cancelled-or-timeout'
  if (typeof result.modelSha256 !== 'string' || result.modelSha256.length !== 64) return 'worker-model-unpinned'
  if (typeof result.audioSha256 !== 'string' || result.audioSha256.length !== 64) return 'worker-audio-identity-missing'
  for (const key of ['agreementId', 'revision', 'scope', 'verified', 'musicPresent', 'observedAt']) if (key in result) return 'worker-claims-reserved-field:' + key
  return null
}

// `clock` is the TRUSTED PARENT clock, never the worker's. Injectable for tests.
export function createAcousticProducer({ seal, agreementRef, bvid, analyzer, clock = defaultClock, requestId = randomBytes(16).toString('hex') }) {
  if (typeof seal !== 'function') return { ok: false, reason: 'no-seal-from-beginEvidence' }
  if (!agreementRef || typeof agreementRef.agreementId !== 'string' || !Number.isSafeInteger(agreementRef.revision)) return { ok: false, reason: 'agreement-ref-invalid' }
  if (typeof bvid !== 'string' || !bvid) return { ok: false, reason: 'bvid-invalid' }
  const opened = clock()
  let used = false
  const ticket = Object.freeze({
    token: randomBytes(32).toString('hex'), requestId, agreementRef: Object.freeze({ ...agreementRef }),
    bvid, startedAt: opened.wall, startedMono: opened.mono, get used() { return used },
  })
  return {
    ok: true, ticket, requestId,
    // `sounds` mapping is supplied by the trusted parent from validated worker scores
    // (group thresholds etc.). The worker never provides it.
    complete(workerResult, { currentAgreementRef, sounds, musicPresent, modelSha256 }) {
      if (used) throw new TicketRejected('ticket-already-used')
      const bad = validateWorkerResult(workerResult)
      if (bad) throw new TicketRejected(bad)
      if (workerResult.requestId !== ticket.requestId) throw new TicketRejected('request-id-mismatch')
      if (!sameRef(ticket.agreementRef, currentAgreementRef)) throw new TicketRejected('agreement-revision-changed')
      if (workerResult.modelSha256 !== modelSha256) throw new TicketRejected('model-pin-mismatch')
      const done = clock()
      if (!(done.mono > ticket.startedMono)) throw new TicketRejected('monotonic-order-unprovable')
      if (!(done.wall > ticket.startedAt)) throw new TicketRejected('same-millisecond-unprovable')
      const observedAt = done.wall
      if (musicPresent !== true && musicPresent !== null) throw new TicketRejected('music-present-false-not-allowed')
      const evidence = {
        basis: 'verified-acoustic',
        evidenceId: 'ev_' + createHash('sha256').update(JSON.stringify([ticket.token, workerResult.audioSha256, observedAt])).digest('hex').slice(0, 32),
        bvid: ticket.bvid, analyzer, sounds, musicPresent, observedAt,
      }
      used = true
      const sealed = seal(evidence) // #45 checks observedAt > its own startedAt and ref; one-shot inside #45 too
      if (!sealed) throw new TicketRejected('seal-rejected-by-observation-source')
      return { ok: true, evidence, simulationOnly: true, generationMs: Number((done.mono - ticket.startedMono).toFixed(3)) }
    },
  }
}

export function defaultClock() {
  return { wall: Date.now(), mono: performance.now() }
}

export const exportedForTest = { validateWorkerResult, createAcousticProducer, TicketRejected, EVIDENCE_KEYS, sameRef }
