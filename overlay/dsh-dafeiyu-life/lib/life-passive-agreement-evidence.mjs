/** T05 evidence admission. No browsing, model invocation, memory write,
 * candidate persistence, or transport. Only an already observed reference
 * from the trusted, scoped observation adapter can enter the agreement check.
 *
 * Simulation and live evidence remain explicitly separate. The existing
 * vision/ASR implementation is NOT an acoustic (wind/rain/music) verifier.
 */
import {issuePassiveAgreementAdmission} from './passive-agreement-admission.mjs'
const deny=reason=>({ok:false,reason})
const ref=value=>typeof value==='string'&&/^[A-Za-z0-9:_-]{1,120}$/.test(value)
const labels=value=>Array.isArray(value)&&value.length<=12&&value.every(x=>typeof x==='string'&&x.length>0&&x.length<=100)
export function createPassiveAgreementEvidence({kernel,readObservation,mode='live'}={}){
  if(!['live','isolated-simulation'].includes(mode)||typeof kernel?.current!=='function'||typeof kernel?.checkOpportunity!=='function')throw TypeError('passive agreement dependencies missing')
  if(kernel.mode!==mode)throw TypeError('passive agreement kernel mode mismatch')
  const simulated=mode==='isolated-simulation'
  return function assess(context,{agreementId,revision,observationId}={}){
    if(typeof readObservation!=='function')return deny('observation-adapter-unavailable')
    if(!ref(agreementId)||!Number.isSafeInteger(revision)||revision<1||!ref(observationId))return deny('invalid-agreement-reference')
    try{
      const current=kernel.current(context),agreement=current?.agreement
      if(current?.ok!==true||agreement?.status!=='active'||agreement.id!==agreementId||agreement.revision!==revision)return deny('agreement-not-current')
      // No search fallbacks; this dependency is a read-only local evidence
      // projection, not a model or arbitrary network tool.
      const o=readObservation(observationId,{scope:context.scope,isCurrent:context.isCurrent})
      if(!o||o.id!==observationId||o.origin!==mode||o.source!=='passive-encounter')return deny('observation-not-eligible')
      if(simulated&&o.simulationOnly!==true||!simulated&&o.simulationOnly!==false)return deny('observation-scope-mismatch')
      const {visual,audio}=o
      const visualBasis=simulated?'simulated-frame':'verified-frame'
      const audioBasis=simulated?'simulated-acoustic':'verified-acoustic'
      if(visual?.basis!==visualBasis||!ref(visual.evidenceId)||!labels(visual.subjects)||
        audio?.basis!==audioBasis||!ref(audio.evidenceId)||!labels(audio.sounds)||
        ![true,false,null].includes(audio.musicPresent))return deny('observation-evidence-incomplete')
      // The first slice uses evidence labels supplied by the observation
      // adapter, not title/description/ASR keyword matching. General semantic
      // normalization is not inferred or added as a model call here.
      if(!visual.subjects.includes(agreement.subject)||!audio.sounds.includes(agreement.sound)||
        agreement.excludeMusic&&audio.musicPresent!==false)return deny('observation-no-match')
      const admission=kernel.checkOpportunity(context,{id:agreementId,revision,observationId,source:'passive-encounter',verified:true,matched:true})
      if(!admission.ok)return admission
      return issuePassiveAgreementAdmission({...admission,origin:mode,simulationOnly:simulated,
        visualEvidenceId:visual.evidenceId,audioEvidenceId:audio.evidenceId})
    }catch{return deny('observation-evidence-unavailable')}
  }
}

/** Explicit retention use case. Admission by itself remains read-only.
 * The kernel owns storage and the final revision/identity check. No sender.
 */
export function createPassiveAgreementRetention(deps){
  const assess=createPassiveAgreementEvidence(deps)
  if(typeof deps?.kernel?.retainOpportunity!=='function')throw TypeError('candidate storage unavailable')
  return (context,input)=>{
    const result=assess(context,input)
    return result.ok?deps.kernel.retainOpportunity(context,result):result
  }
}
