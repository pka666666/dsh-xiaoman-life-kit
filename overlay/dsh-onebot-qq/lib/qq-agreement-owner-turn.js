/** T04 preparation: direct QQ owner input -> exact claimed Host turn.
 * Weak, in-process references only; no tool registration, storage or model call.
 * Do not derive an owner request from rendered prompt text, a role FIFO,
 * a nickname, the reply journal or an unclaimed user/message event.
 */
import { normalizeQqUserId } from './xiaoman-qq-authority.js'
const transportEvents = new WeakMap()
const original = new WeakMap()
const dispatched = new WeakMap()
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

/** Mint before the inbound queue. A merged/synthetic event is a different
 * object and therefore cannot inherit the original platform message ID.
 */
export function markOwnerTransportEvent(event,{ownerId,botId,generation}={}){
  const owner=normalizeQqUserId(ownerId),bot=normalizeQqUserId(botId)
  if(!Number.isSafeInteger(generation)||generation<0||!owner||!bot||owner===bot||
    event?.post_type!=='message'||event.message_type!=='private'||
    normalizeQqUserId(event.user_id)!==owner||normalizeQqUserId(event.self_id)!==bot)return false
  const mid=userMessageId(event.message_id)
  if(!mid||!Array.isArray(event.message)||!event.message.length||
    event.message.some(s=>s?.type!=='text'||typeof s.data?.text!=='string'))return false
  const request=event.message.map(s=>s.data.text).join('')
  if(!request.trim()||request.length>4000)return false
  transportEvents.set(event,Object.freeze({owner,bot,generation,mid,request}))
  return true
}
/** Consume only the same, unchanged pre-queue transport event. */
export function markDirectOwnerInput(inbound,event,{ownerId,botId,generation}={}){
  const source=transportEvents.get(event)
  transportEvents.delete(event)
  if(!source||source.generation!==generation||source.owner!==normalizeQqUserId(ownerId)||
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
/** The final normal dispatch only; busy, steer, ask/answer and commands do
 * not reach this point. The source is not copied into enumerable metadata.
 */
export function markDirectOwnerDispatch(inbound,message,rendered){
  const source=original.get(inbound)
  original.delete(inbound)
  if(!source||message?.kind!=='private'||message.senderId!==source.owner||
    message.messageId!==source.mid||typeof rendered!=='string'||!rendered)return false
  dispatched.set(message,{source,rendered})
  return true
}
export function takeDirectOwnerDispatch(message,rendered,{chatId,ownerId,botId,generation}={}){
  if(!message||typeof message!=='object')return null
  const ticket=dispatched.get(message)
  dispatched.delete(message)
  if(!ticket||ticket.source.generation!==generation||ticket.rendered!==rendered||chatId!=='private:'+ticket.source.owner||
    ticket.source.owner!==normalizeQqUserId(ownerId)||ticket.source.bot!==normalizeQqUserId(botId))return null
  return ticket.source
}

/** One tracker per QQ agent context, not a reusable role or identity cache.
 * A new dispatch/claim invalidates the old view; no FIFO guessing.
 * Id, origin and exact dispatched content all have to match.
 */
export function createQQAgreementTurnTracker(){
  let pending=null,active=null
  function clear(){pending=null;active=null}
  function prepare(source,message,isCurrent){
    clear()
    const id=hostId(message),text=hostText(message)
    if(!source||!id||message?.role!=='user'||message.source?.kind!=='plugin:dsh-onebot'||text===null||
      typeof isCurrent!=='function'||!currentProof(isCurrent))return false
    pending={source,id,text,isCurrent,observedTurn:undefined}
    return true
  }
  function claim(payload){
    // Host may emit unrelated same-turn claims (e.g. next-step bookkeeping).
    // They are not evidence that the prepared platform message was replaced.
    const message=payload?.message,turn=payload?.turn
    const current=active??pending
    if(!current||!Number.isSafeInteger(turn)||turn<=0)return false
    const matches=message?.role==='user'&&message.source?.kind==='plugin:dsh-onebot'&&
      hostId(message)===current.id&&hostText(message)===current.text&&currentProof(current.isCurrent)
    if(active){
      if(active.turn===turn&&matches)return true
      if(active.turn!==turn)clear()
      return false
    }
    if(pending.observedTurn!==undefined&&pending.observedTurn!==turn){clear();return false}
    pending.observedTurn=turn
    if(!matches)return false
    active={...pending,turn};delete active.observedTurn;pending=null
    return true
  }
  function inserted(payload){
    const message=payload?.message??payload
    // Only a new producer-owned QQ user message invalidates a pending claim.
    // Internal host/assistant/next-step insertions are not user supersession.
    if(message?.role!=='user'||message.source?.kind!=='plugin:dsh-onebot')return
    if(pending&&hostId(message)===pending.id&&hostText(message)===pending.text)return
    clear()
  }
  function capture({forTask=false}={}){
    const record=active
    const current=()=>active===record&&currentProof(record?.isCurrent)
    if(!record||!current())return null
    // It is not a capability by its string fields. The live closure must
    // still hold at the application transaction boundary.
    // All captures of the same Host claim share one task admission.
    // Do not clear Life's independent agreement proof or reset on lost ACK.
    if(forTask)current.claimTaskFollowup=()=>{
      if(!current()||record.taskClaimed)return false
      record.taskClaimed=true
      return true
    }
    return Object.assign(current,{mode:forTask?'task':'life',channel:'qq',messageId:record.source.mid,
      hostMessageId:record.id,ownerId:record.source.owner,botId:record.source.bot,request:record.source.request})
  }
  return Object.freeze({prepare,claim,inserted,clear,capture})
}
