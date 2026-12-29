/** Canonical current owner agreement, distinct from executable todos and memories.
 * One passive material agreement per trusted owner/account scope in T04.
 * No search, scheduling, recall, delivery, or authorization side effects.
 */
import {createHash, randomUUID} from 'node:crypto'
import {lstatSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {privateLabelSafe} from './life-private-policy.mjs'

export const AGREEMENT_FILE = 'owner-agreements.json'
const MAX_BYTES = 256_000, MAX_SCOPES = 32, MAX_EVENTS = 256
const hash = value => createHash('sha256').update(JSON.stringify(value)).digest('hex')
const hex = /^[a-f0-9]{64}$/
const idPattern = /^agreement-[a-f0-9-]{36}$/
const integer = n => Number.isSafeInteger(n) && n >= 0
const text = (s, max) => typeof s === 'string' && s === s.trim() && s.length > 0 && s.length <= max &&
  !/[\x00-\x1f\x7f]/.test(s) && privateLabelSafe(s)
const deny = reason => ({ok:false, reason})
const exactKeys = (obj, keys) => obj && typeof obj === 'object' && !Array.isArray(obj) &&
  Object.keys(obj).every(k=>keys.includes(k))
const evidence = (value, request, max=160) => text(value,max) && request.includes(value)

/** Scope is derived only by trusted adapters, never from tool arguments. */
export function agreementScope({accountTag, characterId, ownerUid, ownerQQ}={}) {
  if (!/^[a-f0-9]{16}$/.test(accountTag||'') || typeof characterId!=='string' || !characterId || characterId.length>120 ||
      !/^[1-9]\d{0,18}$/.test(ownerUid||'') || !/^[1-9]\d{5,15}$/.test(ownerQQ||'')) return ''
  return hash(['owner-agreement-v1',accountTag,characterId,ownerUid,ownerQQ])
}
const validRow = r => exactKeys(r,['id','revision','status','subject','sound','excludeMusic','quietUntil','endedBy','events']) &&
  idPattern.test(r.id||'') && integer(r.revision) && r.revision>0 &&
  ['active','revoked'].includes(r.status) && integer(r.quietUntil) &&
  (r.status==='active' ? text(r.subject,100)&&text(r.sound,100)&&typeof r.excludeMusic==='boolean'&&r.endedBy==='' : r.subject===''&&r.sound===''&&r.excludeMusic===false&&r.endedBy==='owner-revoked') &&
  Array.isArray(r.events) && r.events.length>0 && r.events.length<=MAX_EVENTS &&
  r.events.every((e,i)=>exactKeys(e,['key','proposal','revision'])&&hex.test(e.key||'')&&hex.test(e.proposal||'')&&e.revision===i+1) &&
  new Set(r.events.map(e=>e.key)).size===r.events.length &&
  r.events.at(-1).revision===r.revision
const publicRow = r => r ? {id:r.id,revision:r.revision,status:r.status,quietUntil:r.quietUntil,
  ...(r.status==='active'?{subject:r.subject,sound:r.sound,excludeMusic:r.excludeMusic,trigger:'passive-encounter'}:{}),
  ...(r.endedBy?{endedBy:r.endedBy}:{})} : null

/** Share the existing plan transaction lock and local path validator.
 * Caller supplies the real Life storage adapters; there is no alternate store.
 * Recheck identity inside the lock, immediately before a write and on return.
 */
export function createLifeAgreementKernel({dataDir,withLock,validateDataPath,now=Date.now}={}) {
  if(typeof withLock!=='function'||typeof validateDataPath!=='function')throw TypeError('agreement storage unavailable')
  const file=join(dataDir,AGREEMENT_FILE)
  function load(){
    validateDataPath(dataDir,{allowMissing:true})
    let st
    try{st=lstatSync(file)}catch(e){if(e.code==='ENOENT')return {version:1,scopes:{}};throw e}
    if(!st.isFile()||st.isSymbolicLink()||st.size>MAX_BYTES)throw Error('agreement storage unsafe')
    const d=JSON.parse(readFileSync(file,'utf8'))
    if(!exactKeys(d,['version','scopes'])||d.version!==1||!d.scopes||typeof d.scopes!=='object'||Array.isArray(d.scopes)||
      Object.keys(d.scopes).length>MAX_SCOPES||Object.entries(d.scopes).some(([k,r])=>!hex.test(k)||!validRow(r)))throw Error('agreement storage invalid')
    return d
  }
  function save(d,current){
    validateDataPath(dataDir,{allowMissing:true})
    mkdirSync(dataDir,{recursive:true,mode:0o700})
    validateDataPath(dataDir)
    const contents=JSON.stringify(d)+'\n'
    if(Buffer.byteLength(contents)>MAX_BYTES)throw Error('agreement store full')
    const tmp=file+'.'+randomUUID()+'.tmp'
    try{
      writeFileSync(tmp,contents,{flag:'wx',mode:0o600})
      if(!current())return false
      renameSync(tmp,file)
      return true
    }finally{rmSync(tmp,{force:true})}
  }
  function checked(context,fn){
    const scope=context?.scope
    const current=()=>hex.test(scope||'')&&typeof context?.isCurrent==='function'&&context.isCurrent()===true
    try{
      if(!current())return deny('owner-context-unavailable')
      validateDataPath(dataDir,{allowMissing:true})
      return withLock(()=>{
        if(!current())return deny('owner-context-unavailable')
        const d=load(), result=fn(d,d.scopes[scope],current)
        return current()?result:deny('owner-context-changed')
      })
    }catch{return deny('agreement-storage-unavailable')}
  }
  /** Trusted owner read only; called on demand, not copied into every prompt. */
  function current(context){return checked(context,(_d,r)=>({ok:true,agreement:publicRow(r)}))}
  /** No model-supplied scope, event identifier, authority or delivery fields.
   * The existing model may select a change in a genuine current owner turn.
   * Persist only bounded condition and hashed evidence; not the transcript.
   */
  function change(context,proposal){
    if(!exactKeys(proposal,['action','expectedRevision','subject','sound','excludeMusic','quietUntil','evidence'])||
      !['accept','revise','revoke'].includes(proposal.action)||!integer(proposal.expectedRevision))return deny('invalid-agreement-change')
    const request=context?.request,eventId=context?.eventId
    if(typeof request!=='string'||!request||request.length>4000||typeof eventId!=='string'||!eventId||eventId.length>200||
      !evidence(proposal.evidence,request,200))return deny('current-owner-evidence-required')
    const {action,expectedRevision,subject,sound,excludeMusic,quietUntil}=proposal
    const fields=[subject,sound,excludeMusic,quietUntil]
    if(action==='revoke'?fields.some(v=>v!==undefined):
      (subject!==undefined&&!evidence(subject,request,100)||sound!==undefined&&!evidence(sound,request,100)||excludeMusic!==undefined&&typeof excludeMusic!=='boolean'))return deny('invalid-agreement-condition')
    if(action==='accept'&&(!subject||!sound||excludeMusic===undefined)||action==='revise'&&fields.every(v=>v===undefined))return deny('invalid-agreement-condition')
    if(quietUntil!==undefined&&(!integer(quietUntil)||quietUntil>now()+48*3600_000))return deny('invalid-quiet-window')
    const key=hash(eventId), signature=hash([action,expectedRevision,subject??null,sound??null,excludeMusic??null,quietUntil??null,proposal.evidence])
    return checked(context,(d,row,isCurrent)=>{
      const replay=row?.events.find(e=>e.key===key)
      if(replay)return replay.proposal===signature?{ok:true,duplicate:true,id:row.id,revision:replay.revision,currentRevision:row.revision,status:row.status}:deny('owner-turn-already-applied')
      if((row?.revision||0)!==expectedRevision)return deny('agreement-version-conflict')
      if(action==='accept'&&row?.status==='active'||action!=='accept'&&row?.status!=='active')return deny('agreement-state-conflict')
      if((row?.events.length||0)>=MAX_EVENTS||!row&&Object.keys(d.scopes).length>=MAX_SCOPES)return deny('agreement-capacity-reached')
      const revision=expectedRevision+1
      if(!integer(revision))return deny('agreement-capacity-reached')
      const next={id:row?.id||'agreement-'+randomUUID(),revision,status:action==='revoke'?'revoked':'active',
        subject:action==='revoke'?'':subject??row.subject,
        sound:action==='revoke'?'':sound??row.sound,
        excludeMusic:action==='revoke'?false:excludeMusic??row.excludeMusic,
        // Revoking the material request is not an instruction to resume videos.
        quietUntil:quietUntil??row?.quietUntil??0,
        endedBy:action==='revoke'?'owner-revoked':'',
        events:[...(row?.events||[]),{key,proposal:signature,revision}]}
      if(!validRow(next))return deny('invalid-agreement-change')
      d.scopes[context.scope]=next
      if(!save(d,isCurrent))return deny('owner-context-changed')
      return {ok:true,id:next.id,revision,status:next.status}
    })
  }
  /** T05 may retain a candidate reference only after verified passive observation.
   * This is not an authorization to send, and stores no candidate or experience.
   * Stale versions and unverified/title-only observations must not proceed.
   */
  function checkOpportunity(context,{id,revision,observationId,source,verified,matched}={}){
    return checked(context,(_d,row)=>{
      if(!row||row.status!=='active'||row.id!==id||row.revision!==revision)return deny('agreement-not-current')
      if(source!=='passive-encounter'||verified!==true||matched!==true||typeof observationId!=='string'||!(/^[A-Za-z0-9:_-]{1,120}$/).test(observationId))return deny('opportunity-not-verified')
      return {ok:true,agreementId:id,revision,observationId,mayRetain:true,quiet:now()<row.quietUntil}
    })
  }
  return Object.freeze({current,change,checkOpportunity})
}
