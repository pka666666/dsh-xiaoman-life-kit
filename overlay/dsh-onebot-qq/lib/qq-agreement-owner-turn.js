/** T04 preparation: direct QQ owner input -> exact claimed Host turn.
 * Weak, in-process references only; no tool registration, storage or model call.
 * Do not derive an owner request from rendered prompt text, a role FIFO,
 * a nickname, the reply journal or an unclaimed user/message event.
 */
import { normalizeQqUserId } from './xiaoman-qq-authority.js'
const transportEvents = new WeakMap()
const original = new WeakMap()
const dispatched = new WeakMap()
const taskDispatched = new WeakMap()
const ingressGuards = new WeakMap()
const userMessageId = value => {
  if(typeof value==='number'&&!Number.isSafeInteger(value))return ''
  if(typeof value!=='string'&&typeof value!=='number')return ''
  const id=String(value)
  return /^-?[1-9]\d{0,18}$/.test(id)?id:''
}
const hostId = msg => {
  const id=msg?.id??msg?.messageId
  return typeof id==='string'&&id.length>0&&id.length<=200?id:''
}
const currentProof = callback => { try { return callback?.()===true } catch { return false } }
const hostText = msg => Array.isArray(msg?.content)&&msg.content.length===1&&
  msg.content[0]?.type==='text'&&typeof msg.content[0].text==='string'?msg.content[0].text:null

/** Per-bridge private ingress watermarks. Advance before any async queue or
 * correction interception, even if the new message has no text capability.
 * Weak event identity prevents re-admitting the same transport object.
 */
export function createQQIngressFence(){
  const latest=new Map(),seen=new WeakSet()
  return Object.freeze({
    advance(event,{ownerId,botId,generation,adminUsers}={}){
      const owner=normalizeQqUserId(ownerId),bot=normalizeQqUserId(botId)
      if(!owner||!bot||owner===bot||!Number.isSafeInteger(generation)||generation<0||
        event?.post_type!=='message'||event.message_type!=='private'||
        normalizeQqUserId(event.user_id)!==owner||normalizeQqUserId(event.self_id)!==bot)return null
      const admins=new Set(Array.isArray(adminUsers)?adminUsers.map(normalizeQqUserId).filter(Boolean):[])
      for(const [uid,record] of latest)if(!admins.has(uid)||record.bot!==bot||record.generation!==generation)latest.delete(uid)
      if(!admins.has(owner)||seen.has(event))return null
      seen.add(event)
      const record={bot,generation}
      latest.set(owner,record)
      return ()=>latest.get(owner)===record
    },
    forget(owner){latest.delete(normalizeQqUserId(owner))},
    clear(){latest.clear()},
  })
}
export function isDirectSourceCurrent(source){return currentProof(ingressGuards.get(source))}

/** Mint before the inbound queue. A merged/synthetic event is a different
 * object and therefore cannot inherit the original platform message ID.
 */
export function markOwnerTransportEvent(event,{ownerId,botId,generation,ingressCurrent}={}){
  const owner=normalizeQqUserId(ownerId),bot=normalizeQqUserId(botId)
  if(!currentProof(ingressCurrent)||!Number.isSafeInteger(generation)||generation<0||!owner||!bot||owner===bot||
    event?.post_type!=='message'||event.message_type!=='private'||
    normalizeQqUserId(event.user_id)!==owner||normalizeQqUserId(event.self_id)!==bot)return false
  const mid=userMessageId(event.message_id)
  if(!mid||!Array.isArray(event.message)||!event.message.length||
    event.message.some(s=>s?.type!=='text'||typeof s.data?.text!=='string'))return false
  const request=event.message.map(s=>s.data.text).join('')
  if(!request.trim()||request.length>4000)return false
  const source=Object.freeze({owner,bot,generation,mid,request})
  ingressGuards.set(source,ingressCurrent)
  transportEvents.set(event,source)
  return true
}
/** Consume only the same, unchanged pre-queue transport event. */
export function markDirectOwnerInput(inbound,event,{ownerId,botId,generation}={}){
  const source=transportEvents.get(event)
  transportEvents.delete(event)
  if(!source||!isDirectSourceCurrent(source)||source.generation!==generation||source.owner!==normalizeQqUserId(ownerId)||
    source.bot!==normalizeQqUserId(botId)||event?.post_type!=='message'||event.message_type!=='private'||
    normalizeQqUserId(event.user_id)!==source.owner||normalizeQqUserId(event.self_id)!==source.bot||
    userMessageId(event.message_id)!==source.mid||!Array.isArray(event.message)||
    event.message.some(s=>s?.type!=='text'||typeof s.data?.text!=='string')||
    event.message.map(s=>s.data.text).join('')!==source.request||
    inbound?.chatId!=='private:'+source.owner||inbound.userId!==source.owner||
    inbound.messageId!==source.mid||inbound.replyId!==undefined||
    inbound.forwardId!==undefined||inbound.media?.length!==0)return false
  original.set(inbound,source)
  return true
}
/** Called after all inbound gates but before the busy-turn seam. The Life
 * ticket remains separate from the admin-task ticket; both are weak and
 * tied to the same exact transport event/rendered Host message.
 */
export function markDirectOwnerDispatch(inbound,message,rendered){
  const source=original.get(inbound)
  original.delete(inbound)
  if(!source||!isDirectSourceCurrent(source)||message?.kind!=='private'||message.senderId!==source.owner||
    message.messageId!==source.mid||typeof rendered!=='string'||!rendered)return false
  dispatched.set(message,{source,rendered})
  if(message.role==='admin'&&message.plain===true)taskDispatched.set(message,{source,rendered})
  return true
}
export function takeDirectOwnerDispatch(message,rendered,{chatId,ownerId,botId,generation}={}){
  if(!message||typeof message!=='object')return null
  const ticket=dispatched.get(message)
  dispatched.delete(message)
  if(!ticket||!isDirectSourceCurrent(ticket.source)||ticket.source.generation!==generation||ticket.rendered!==rendered||chatId!=='private:'+ticket.source.owner||
    ticket.source.owner!==normalizeQqUserId(ownerId)||ticket.source.bot!==normalizeQqUserId(botId))return null
  return ticket.source
}
/** Independent admin proof for a queued/steered busy-turn path. Taking it also
 * discards the Life-only ticket if the normal idle dispatch did not consume it.
 */
export function takeDirectAdminDispatch(message,rendered,{chatId,ownerId,botId,generation}={}){
  if(!message||typeof message!=='object')return null
  const ticket=taskDispatched.get(message)
  taskDispatched.delete(message)
  dispatched.delete(message)
  if(!ticket||message.kind!=='private'||message.role!=='admin'||message.plain!==true||
    !isDirectSourceCurrent(ticket.source)||ticket.source.generation!==generation||ticket.rendered!==rendered||
    chatId!=='private:'+ticket.source.owner||ticket.source.owner!==normalizeQqUserId(ownerId)||
    ticket.source.bot!==normalizeQqUserId(botId))return null
  return ticket.source
}

/** One tracker per QQ agent context, not a reusable role or identity cache.
 * A new dispatch/claim invalidates the old view; no FIFO guessing.
 * Id, origin and exact dispatched content all have to match.
 */
export function createQQAgreementTurnTracker(){
  let pending=null,active=null
  function clear(){pending=null;active=null}
  function endTurn(){active=null}
  function prepare(source,message,isCurrent){
    clear()
    const id=hostId(message),text=hostText(message)
    if(!source||!id||message?.role!=='user'||message.source?.kind!=='plugin:dsh-onebot'||text===null||
      typeof isCurrent!=='function'||!currentProof(isCurrent))return false
    pending={source,id,text,isCurrent}
    return true
  }
  function prepareSteer(source,message,isCurrent,turn){
    clear()
    const id=hostId(message),text=hostText(message)
    if(!source||!id||message?.role!=='user'||message.source?.kind!=='plugin:dsh-onebot'||text===null||
      typeof isCurrent!=='function'||!Number.isSafeInteger(turn)||turn<=0||!currentProof(isCurrent))return false
    active={source,id,text,isCurrent,turn,steered:true}
    return true
  }
  function claim(payload){
    // Internal Host bookkeeping claims are not evidence that a pending
    // producer-owned QQ message was replaced. The inserted event is the
    // authoritative invalidator for a genuinely newer QQ user message.
    const message=payload?.message,turn=payload?.turn
    if(!Number.isSafeInteger(turn)||turn<=0)return false
    const current=active??pending
    if(!current)return false
    const matches=message?.role==='user'&&message.source?.kind==='plugin:dsh-onebot'&&
      hostId(message)===current.id&&hostText(message)===current.text&&currentProof(current.isCurrent)
    if(active){
      if(active.steered)return matches
      if(active.turn===turn&&matches)return true
      if(active.turn!==turn)clear()
      return false
    }
    if(!matches){
      if(message?.role==='user'&&message.source?.kind==='plugin:dsh-onebot')clear()
      return false
    }
    active={...pending,turn};pending=null
    return true
  }
  function inserted(payload){
    const message=payload?.message??payload
    if(message?.role!=='user'||message.source?.kind!=='plugin:dsh-onebot')return
    const current=active??pending
    if(current&&hostId(message)===current.id&&hostText(message)===current.text)return
    clear()
  }
  function capture({forTask=false}={}){
    const record=active
    const current=()=>active===record&&currentProof(record?.isCurrent)
    if(!record||!current())return null
    if(forTask)current.claimTaskFollowup=()=>{
      if(!current()||record.taskClaimed)return false
      record.taskClaimed=true
      return true
    }
    return Object.assign(current,{mode:forTask?'task':'life',channel:'qq',messageId:record.source.mid,
      hostMessageId:record.id,ownerId:record.source.owner,botId:record.source.bot,request:record.source.request})
  }
  return Object.freeze({prepare,prepareSteer,claim,inserted,endTurn,clear,capture})
}
