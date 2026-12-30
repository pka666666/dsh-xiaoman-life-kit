/** Single T05 passive-encounter bridge between trusted verified observations
 * and the existing T04 agreement kernel. It has no model call, memory write,
 * sender, search or scheduling. Admission is still owned by the existing
 * passive evidence module; candidate references are still owned by the kernel.
 * The observation ledger is only written after admission matches the current
 * agreement version, so title/ASR-only or unmatched material is not stored.
 */
import {createPassiveAgreementEvidence} from './life-passive-agreement-evidence.mjs'

const deny = reason => ({ok:false, reason})
const hex = /^[a-f0-9]{64}$/
const MODES = ['live', 'isolated-simulation']

/** The planner passes a platform account tag, not the agreement's composite
 * owner scope. Bind both and the live generation/policy before any write. */
export function bindPassiveObservationContext({accountTag, isCurrent, getBinding, scopeOf}={}) {
  try {
    if (!/^[a-f0-9]{16}$/.test(accountTag || '') || typeof isCurrent !== 'function' ||
        typeof getBinding !== 'function' || typeof scopeOf !== 'function' || isCurrent() !== true) return null
    const binding = getBinding(), scope = scopeOf(binding)
    if (!binding || binding.accountTag !== accountTag || !hex.test(scope || '') ||
        binding.generation === undefined || binding.policyRevision === undefined) return null
    const {generation, policyRevision} = binding
    const current = () => {
      try {
        if (isCurrent() !== true) return false
        const live = getBinding()
        return live?.accountTag === accountTag && live.generation === generation &&
          live.policyRevision === policyRevision && scopeOf(live) === scope
      } catch { return false }
    }
    return current() ? Object.freeze({scope, isCurrent:current}) : null
  } catch { return null }
}

export function createPassiveAgreementRuntime({kernel, ledger, mode='live'}={}) {
  if (!MODES.includes(mode) || typeof kernel?.current !== 'function' ||
      typeof kernel?.checkOpportunity !== 'function' || typeof kernel?.retainOpportunity !== 'function' ||
      typeof ledger?.record !== 'function' || typeof ledger?.read !== 'function' || ledger.mode !== mode) {
    throw TypeError('passive agreement runtime dependencies missing')
  }
  // Synchronous single-call context: admission reads the pending observation
  // for this call, or falls back to the stored projection. No global cache.
  let pending = null
  const readObservation = (id, {scope, isCurrent}={}) => {
    if (pending && id === pending.id && scope === pending.scope &&
        typeof isCurrent === 'function' && isCurrent() === true) return pending
    return ledger.read(id, {scope, isCurrent})
  }
  const assess = createPassiveAgreementEvidence({kernel, readObservation, mode})
  function currentAgreementRef(context) {
    const current = kernel.current(context)
    const row = current?.ok === true ? current.agreement : null
    return row?.status === 'active' ? Object.freeze({agreementId:row.id,revision:row.revision}) : null
  }
  function observe(context, observation, expectedAgreementRef) {
    try {
      if (!context || typeof context.isCurrent !== 'function' || context.isCurrent() !== true ||
          !hex.test(context.scope || '')) return deny('owner-context-unavailable')
      if (!observation || observation.scope !== context.scope ||
          typeof observation.id !== 'string' || observation.origin !== mode ||
          observation.simulationOnly !== (mode === 'isolated-simulation')) {
        return deny('observation-scope-mismatch')
      }
      const current = kernel.current(context)
      if (current?.ok !== true) return deny('agreement-unavailable')
      if (current.agreement?.status !== 'active') return {ok:true, retained:false, reason:'no-active-agreement'}
      if (expectedAgreementRef && (current.agreement.id !== expectedAgreementRef.agreementId ||
          current.agreement.revision !== expectedAgreementRef.revision)) return deny('observation-agreement-stale')
      pending = observation
      const admission = assess(context, {
        agreementId:current.agreement.id, revision:current.agreement.revision, observationId:observation.id,
      })
      pending = null
      if (admission.ok !== true) return admission
      const stored = ledger.record(observation, {agreementRef:{agreementId:admission.agreementId, revision:admission.revision}, isCurrent:context.isCurrent})
      if (stored?.ok !== true) return stored
      return kernel.retainOpportunity(context, admission)
    } catch { return deny('passive-observation-unavailable') }
    finally { pending = null }
  }
  return Object.freeze({mode, observe, currentAgreementRef})
}
