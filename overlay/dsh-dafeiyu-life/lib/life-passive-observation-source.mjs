/** Builds a live passive observation ONLY from structured evidence attached by
 * the trusted reader for this exact read: a verified visual sampling proof and
 * an explicit acoustic verifier artifact. Title, description, subtitles, ASR
 * transcripts, sampled-frame prose and comments are never inputs here.
 * An unavailable acoustic/visual artifact fails closed; it is never inferred.
 */
import {createHash} from 'node:crypto'
import {agreementScope} from './life-agreement-kernel.mjs'
const deny = reason => ({ok:false, reason})
const ref = value => typeof value === 'string' && /^[A-Za-z0-9:_-]{1,120}$/.test(value)
const labels = value => Array.isArray(value) && value.length <= 12 &&
  value.every(x => typeof x === 'string' && x.length > 0 && x.length <= 100)
const hex = /^[a-f0-9]{64}$/
const BV = /^BV[0-9A-Za-z]{10}$/
const exact = (obj, keys) => Boolean(obj) && typeof obj === 'object' && !Array.isArray(obj) &&
  Object.keys(obj).every(k => keys.includes(k))
const unique = list => [...new Set(list)]

export function buildLivePassiveObservation({scope, result, proof, evidence, now=Date.now}={}) {
  if (!hex.test(scope || '')) return deny('scope-unavailable')
  if (!result || result.ok !== true || !BV.test(String(result.bvid || ''))) return deny('observation-not-verified')
  const bvid = result.bvid
  if (!proof || proof.ok !== true || proof.bvid !== bvid ||
      !['standard', 'deep'].includes(proof.depth) ||
      !['decoded-public-video', 'low-resolution-preview'].includes(proof.source) ||
      !Number.isSafeInteger(proof.frameCount) || proof.frameCount < 1 || proof.frameCount > 48 ||
      !Number.isSafeInteger(proof.firstAtMs) || !Number.isSafeInteger(proof.lastAtMs) ||
      proof.firstAtMs < 0 || proof.lastAtMs < proof.firstAtMs) return deny('visual-evidence-unavailable')
  // Attached only in-process by the trusted reader; never parsed from model
  // output or platform metadata.
  if (!evidence || typeof evidence !== 'object' || Array.isArray(evidence)) return deny('passive-evidence-unavailable')
  if (Object.keys(evidence).some(k => !['visual','acoustic'].includes(k))) return deny('passive-evidence-invalid')
  const {visual, acoustic} = evidence
  if (!exact(visual, ['subjects']) || !labels(visual.subjects) || visual.subjects.length < 1) return deny('visual-evidence-unavailable')
  if (!exact(acoustic, ['basis','evidenceId','bvid','analyzer','sounds','musicPresent','observedAt'])) return deny('acoustic-evidence-unavailable')
  if (acoustic.basis !== 'verified-acoustic' || acoustic.bvid !== bvid ||
      !labels(acoustic.sounds) || acoustic.sounds.length < 1 ||
      ![true, false, null].includes(acoustic.musicPresent) ||
      !ref(acoustic.evidenceId) ||
      typeof acoustic.analyzer !== 'string' || !/^[a-z][a-z0-9-]{2,40}$/.test(acoustic.analyzer)) {
    return deny('acoustic-evidence-invalid')
  }
  const visualEvidenceId = proof.cid
    ? 'frame-' + String(proof.cid)
    : 'frame-' + proof.source + '-' + proof.firstAtMs + '-' + proof.lastAtMs + '-' + proof.frameCount
  if (!ref(visualEvidenceId)) return deny('visual-evidence-unavailable')
  const id = 'passive-' + createHash('sha256')
    .update(JSON.stringify(['passive-observation-v1', scope, bvid, visualEvidenceId, acoustic.evidenceId]))
    .digest('hex').slice(0, 32)
  if (!id) return deny('observation-id-unavailable')
  // A trusted verifier receipt owns observation time. Replaying an old
  // artifact must not refresh its age at the adapter boundary.
  const observedAt = acoustic.observedAt
  const currentTime = typeof now === 'function' ? now() : NaN
  if (!Number.isSafeInteger(observedAt) || observedAt <= 0 || !Number.isSafeInteger(currentTime) || observedAt > currentTime) return deny('observation-time-invalid')
  return {ok:true, observation:{
    id, scope, origin:'live', simulationOnly:false, source:'passive-encounter', observedAt,
    visual:{basis:'verified-frame', evidenceId:visualEvidenceId, subjects:unique(visual.subjects)},
    audio:{basis:'verified-acoustic', evidenceId:acoustic.evidenceId,
      sounds:unique(acoustic.sounds), musicPresent:acoustic.musicPresent},
  }}
}
// Account tags identify the platform account; agreement scopes identify the
// bound character/owner tuple. Never compare them as if they were the same.
// A read-start snapshot and object-identity receipt prevent delayed or copied
// results from acquiring a new owner's scope at settlement time.
export function createLivePassiveObservationPort({getBinding, runtime, now=Date.now}={}) {
  if (typeof getBinding !== 'function' || typeof runtime?.observe !== 'function' || typeof runtime?.currentAgreementRef !== 'function')
    throw TypeError('passive observation port dependencies missing')
  const receipts = new WeakMap()
  const sameRef = (a,b) => Boolean(a && b && a.agreementId === b.agreementId && a.revision === b.revision)
  const proofKey = p => JSON.stringify([p?.bvid,p?.depth,p?.source,p?.cid ?? null,
    p?.frameCount,p?.firstAtMs,p?.lastAtMs])
  function snapshot() {
    const b = getBinding()
    const scope = agreementScope(b)
    const transportGeneration = b?.channel?.getOwnerTransportGeneration?.()
    if (!Number.isSafeInteger(transportGeneration) || transportGeneration < 1 || !scope || !b.channel || typeof b.channel !== 'object' ||
        !Number.isSafeInteger(b.generation) || !Number.isSafeInteger(b.policyRevision)) return null
    return {scope, accountTag:b.accountTag, generation:b.generation, policyRevision:b.policyRevision, transportGeneration, channel:b.channel}
  }
  function matches(a, b) {
    return Boolean(a && b && a.scope === b.scope && a.accountTag === b.accountTag &&
      a.generation === b.generation && a.policyRevision === b.policyRevision && a.transportGeneration === b.transportGeneration && a.channel === b.channel)
  }
  function begin(accountTag, isReadCurrent) {
    try {
      const start = snapshot()
      if (!start || start.accountTag !== accountTag || typeof isReadCurrent !== 'function' ||
          isReadCurrent() !== true) return null
      const current = () => {
        try { return isReadCurrent() === true && matches(start, snapshot()) }
        catch { return false }
      }
      const context = {scope:start.scope,isCurrent:current}
      const initialRef = runtime.currentAgreementRef(context)
      if (!initialRef) return null
      let ended = false, prepared = false
      const tickets = new WeakMap()
      // The in-process verifier must obtain this ticket BEFORE starting new
      // evidence generation. No current production caller creates a ticket.
      // A revision change during verification invalidates the ticket.
      const beginEvidence = () => {
        if (ended || prepared || !current()) return null
        prepared = true
        const ref = runtime.currentAgreementRef(context), startedAt = now()
        if (!ref || ref.agreementId !== initialRef.agreementId ||
            !Number.isSafeInteger(startedAt) || startedAt <= 0) return null
        let used = false
        return evidence => {
          if (used) return false
          used = true
          if (ended || !current() || !evidence || typeof evidence !== 'object' ||
              !sameRef(ref,runtime.currentAgreementRef(context)) ||
              !Number.isSafeInteger(evidence.acoustic?.observedAt) ||
              evidence.acoustic.observedAt <= startedAt || evidence.acoustic.observedAt > now()) return false
          tickets.set(evidence, {ref, artifact:JSON.stringify(evidence)})
          return true
        }
      }
      const finish = (result, proof, evidence) => {
        try {
          if (ended) return false
          ended = true
          const r = result?.observationReceipt
          if (!current() || !r || r.kind !== 'fresh' || r.phase !== 'global' ||
              r.accountTag !== accountTag || r.bvid !== result?.bvid) return false
          const ticket = evidence && tickets.get(evidence)
          if (!ticket || ticket.artifact !== JSON.stringify(evidence) ||
              !sameRef(ticket.ref,runtime.currentAgreementRef(context))) return false
          tickets.delete(evidence)
          const built = buildLivePassiveObservation({scope:start.scope,result,proof,evidence,now})
          if (!built.ok || !current()) return false
          receipts.set(result, {start,proofKey:proofKey(proof),observation:built.observation,agreementRef:ticket.ref})
          return true
        } catch { return false }
      }
      return Object.freeze(Object.assign(finish,{beginEvidence}))
    } catch { return null }
  }
  function record(result, proof, accountTag, isCurrent) {
    try {
      const receipt = receipts.get(result)
      if (!receipt) return deny('passive-read-receipt-unavailable')
      if (receipt.start.accountTag !== accountTag || receipt.proofKey !== proofKey(proof))
        return deny('passive-read-receipt-mismatch')
      receipts.delete(result)
      // The read lease may no longer be current after the canonical visual
      // receipt is committed (the episode menu changes). Settlement uses the
      // caller's post-read gate and the same captured owner binding instead.
      const current = () => {
        try { return typeof isCurrent === 'function' && isCurrent() === true && matches(receipt.start, snapshot()) }
        catch { return false }
      }
      if (!current()) return deny('life-read-scope-changed')
      return runtime.observe({scope:receipt.start.scope,isCurrent:current},receipt.observation,receipt.agreementRef)
    } catch { return deny('passive-observation-unavailable') }
  }
  return Object.freeze({begin,record})
}
