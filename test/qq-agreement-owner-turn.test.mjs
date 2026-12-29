import test from 'node:test'
import assert from 'node:assert/strict'
import { markOwnerTransportEvent, markDirectOwnerInput, markDirectOwnerDispatch, takeDirectOwnerDispatch, takeDirectAdminDispatch, createQQAgreementTurnTracker, createQQIngressFence, isDirectSourceCurrent } from '../overlay/dsh-onebot-qq/lib/qq-agreement-owner-turn.js'

const ownerId='123456',botId='789012',chatId='private:'+ownerId
const binding={ownerId,botId,chatId,generation:1,ingressCurrent:()=>true}
function source(){
  const request='帮我留遇见的空站台，风声，无配乐'
  const event={post_type:'message',message_type:'private',user_id:ownerId,self_id:botId,message_id:42,message:[{type:'text',data:{text:request}}]}
  const inbound={chatId,userId:ownerId,messageId:'42',media:[]}
  const dispatch={kind:'private',senderId:ownerId,messageId:'42',role:'admin',plain:true}
  const rendered='[框架前缀]'+request
  return {request,event,inbound,dispatch,rendered}
}
const host=(id,text)=>({id,role:'user',source:{kind:'plugin:dsh-onebot'},content:[{type:'text',text}]})
const mark=f=>{markOwnerTransportEvent(f.event,binding);return markDirectOwnerInput(f.inbound,f.event,binding)}
const ticket=f=>{assert.equal(mark(f),true);assert.equal(markDirectOwnerDispatch(f.inbound,f.dispatch,f.rendered),true);return takeDirectOwnerDispatch(f.dispatch,f.rendered,binding)}

test('direct owner source binds only the exact normal dispatch; no reuse or fabricated structured copy',()=>{
  const f=source()
  assert.equal(markDirectOwnerDispatch(f.inbound,f.dispatch,f.rendered),false)
  assert.equal(mark(f),true)
  assert.equal(markDirectOwnerDispatch(f.inbound,f.dispatch,f.rendered),true)
  assert.equal(takeDirectOwnerDispatch({...f.dispatch},f.rendered,binding),null)
  assert.deepEqual(takeDirectOwnerDispatch(f.dispatch,f.rendered,binding),{owner:ownerId,bot:botId,generation:1,mid:'42',request:f.request})
  assert.equal(takeDirectOwnerDispatch(f.dispatch,f.rendered,binding),null)
})
test('no proof for group, other sender, wrong self account, quoted/forwarded/unknown or merged dispatch',()=>{
  for(const alter of [
    f=>{f.event.message_type='group'}, f=>{f.event.user_id='654321'},
    f=>{f.event.self_id='654321'}, f=>{f.event.message_id='0'},
    f=>{f.event.message.push({type:'reply',data:{id:7}})},
    f=>{f.event.message.push({type:'forward',data:{id:7}})},
    f=>{f.event.message=f.request},f=>{f.inbound.media=[{}]}
  ]){
    const f=source();alter(f)
    assert.equal(mark(f),false)
    assert.equal(markDirectOwnerDispatch(f.inbound,f.dispatch,f.rendered),false)
  }
  const synthetic=source()
  assert.equal(markOwnerTransportEvent(synthetic.event,binding),true)
  assert.equal(markDirectOwnerInput(synthetic.inbound,{...synthetic.event},binding),false)
  const f=source()
  assert.equal(mark(f),true)
  assert.equal(markDirectOwnerDispatch(f.inbound,f.dispatch,f.rendered),true)
  assert.equal(takeDirectOwnerDispatch(f.dispatch,f.rendered+' merged',binding),null)
  const g=source();assert.equal(mark(g),true)
  assert.equal(markDirectOwnerDispatch(g.inbound,g.dispatch,g.rendered),true)
  assert.equal(takeDirectOwnerDispatch(g.dispatch,g.rendered,{...binding,generation:2}),null)
})
test('R3-07: unrelated same-turn Host bookkeeping claims do not erase a pending owner turn',()=>{
  const f=source(),s=ticket(f),tracker=createQQAgreementTurnTracker()
  const msg=host('host-test-1',f.rendered)
  let live=true
  assert.equal(tracker.prepare(s,msg,()=>live),true)
  assert.equal(tracker.capture(),null)
  tracker.inserted({message:msg})
  assert.equal(tracker.claim({turn:1,message:{...msg,id:'host-next-step'}}),false)
  assert.equal(tracker.claim({turn:1,message:{...msg,source:{kind:'host'}}}),false)
  assert.equal(tracker.capture(),null)
  assert.equal(tracker.claim({turn:1,message:msg}),true)
  const result=tracker.capture()
  assert.equal(result.request,f.request);assert.equal(result.messageId,'42')
  assert.equal(result.hostMessageId,'host-test-1');assert.equal(result(),true)
  live=false
  assert.equal(result(),false);assert.equal(tracker.capture(),null)
})
test('new host insertion and clear invalidate already captured closure; missing Host ID fails closed',()=>{
  const f=source(),s=ticket(f),tracker=createQQAgreementTurnTracker(),msg=host('host-test-1',f.rendered)
  assert.equal(tracker.prepare(s,{...msg,id:''},()=>true),false)
  assert.equal(tracker.prepare(s,msg,()=>true),true)
  assert.equal(tracker.claim({turn:1,message:msg}),true)
  const captured=tracker.capture()
  tracker.inserted({message:host('host-test-new','other')})
  assert.equal(captured(),false)
  assert.equal(tracker.prepare(s,msg,()=>true),true)
  assert.equal(tracker.claim({turn:2,message:msg}),true)
  const next=tracker.capture()
  tracker.clear()
  assert.equal(next(),false)
})

test('two administrators have independent direct turn proofs; revocation and account change invalidate only affected proof',()=>{
 const admins=new Set(['123456','654321'])
 let generation=1
 const trackers=[]
 for(const id of admins){
   const f=source(), b={...binding,ownerId:id,chatId:'private:'+id}
   f.event.user_id=id;f.inbound.userId=id;f.inbound.chatId=b.chatId;f.dispatch.senderId=id
   assert.equal(markOwnerTransportEvent(f.event,b),true)
   assert.equal(markDirectOwnerInput(f.inbound,f.event,b),true)
   assert.equal(markDirectOwnerDispatch(f.inbound,f.dispatch,f.rendered),true)
   const s=takeDirectOwnerDispatch(f.dispatch,f.rendered,b)
   const tracker=createQQAgreementTurnTracker(), msg=host('host-'+id,f.rendered)
   assert.equal(tracker.prepare(s,msg,()=>admins.has(id)&&generation===s.generation),true)
   assert.equal(tracker.claim({turn:1,message:msg}),true)
   trackers.push(tracker)
 }
 const [a,b]=trackers.map(t=>t.capture())
 assert.equal(a.ownerId,'123456');assert.equal(b.ownerId,'654321')
 assert.equal(a(),true);assert.equal(b(),true)
 admins.delete('123456')
 assert.equal(a(),false);assert.equal(b(),true)
 generation++
 assert.equal(b(),false)
 assert.equal(createQQAgreementTurnTracker().capture(),null)
})

test('a newer real private message invalidates old transport, normalized and rendered tickets',()=>{
  for(const stage of ['transport','normalized','rendered','taken']){
    const fence=createQQIngressFence(),first=source(),next=source()
    next.event.message_id=43
    next.event.message=[{type:'text',data:{text:'撤回'}}]
    const opts={...binding,adminUsers:[ownerId]}
    const a={...binding,ingressCurrent:fence.advance(first.event,opts)}
    assert.equal(markOwnerTransportEvent(first.event,a),true)
    if(stage!=='transport')assert.equal(markDirectOwnerInput(first.inbound,first.event,binding),true)
    if(['rendered','taken'].includes(stage))assert.equal(markDirectOwnerDispatch(first.inbound,first.dispatch,first.rendered),true)
    const taken=stage==='taken'?takeDirectOwnerDispatch(first.dispatch,first.rendered,binding):null
    assert.equal(typeof fence.advance(next.event,opts),'function')
    assert.equal(fence.advance(first.event,opts),null)
    if(stage==='transport')assert.equal(markDirectOwnerInput(first.inbound,first.event,binding),false)
    if(stage==='normalized')assert.equal(markDirectOwnerDispatch(first.inbound,first.dispatch,first.rendered),false)
    if(stage==='rendered')assert.equal(takeDirectOwnerDispatch(first.dispatch,first.rendered,binding),null)
    if(stage==='taken')assert.equal(isDirectSourceCurrent(taken),false)
  }
})
test('ingress watermarks isolate admins and invalidate on revoke, account change and dispose',()=>{
  const fence=createQQIngressFence(),a=source(),b=source()
  b.event.user_id='654321'
  const opts={...binding,adminUsers:[ownerId,'654321']}
  const liveA=fence.advance(a.event,opts),liveB=fence.advance(b.event,{...opts,ownerId:'654321'})
  assert.equal(liveA(),true);assert.equal(liveB(),true)
  assert.equal(fence.advance({...a.event},{...opts,adminUsers:['654321']}),null)
  assert.equal(liveA(),false);assert.equal(liveB(),true)
  const newB=fence.advance({...b.event},{...opts,ownerId:'654321',generation:2})
  assert.equal(liveB(),false);assert.equal(newB(),true)
  fence.clear();assert.equal(newB(),false)
})

test('R3-02 queued admin proof survives the prior turn end and binds the exact next Host claim',()=>{
  const f=source()
  assert.equal(mark(f),true)
  assert.equal(markDirectOwnerDispatch(f.inbound,f.dispatch,f.rendered),true)
  const sourceTicket=takeDirectAdminDispatch(f.dispatch,f.rendered,binding)
  assert.equal(sourceTicket.request,f.request)
  const tracker=createQQAgreementTurnTracker(),msg=host('host-queued',f.rendered)
  let live=true
  assert.equal(tracker.prepare(sourceTicket,msg,()=>live),true)
  tracker.inserted({message:msg})
  tracker.endTurn()
  assert.equal(tracker.capture({forTask:true}),null)
  assert.equal(tracker.claim({turn:2,message:msg}),true)
  const proof=tracker.capture({forTask:true})
  assert.equal(proof.request,f.request)
  assert.equal(proof.claimTaskFollowup(),true)
  assert.equal(proof.claimTaskFollowup(),false)
  tracker.endTurn()
  assert.equal(proof(),false)
})

test('R3-02 steered admin proof is active only for the exact steered message and current turn',()=>{
  const f=source()
  assert.equal(mark(f),true)
  assert.equal(markDirectOwnerDispatch(f.inbound,f.dispatch,f.rendered),true)
  const sourceTicket=takeDirectAdminDispatch(f.dispatch,f.rendered,binding)
  const tracker=createQQAgreementTurnTracker(),msg=host('host-steered',f.rendered)
  let live=true
  assert.equal(tracker.prepareSteer(sourceTicket,msg,()=>live,7),true)
  tracker.inserted({message:msg})
  const proof=tracker.capture({forTask:true})
  assert.equal(proof.request,f.request)
  assert.equal(proof.claimTaskFollowup(),true)
  assert.equal(tracker.claim({turn:99,message:msg}),true)
  tracker.endTurn()
  assert.equal(proof(),false)
})

test('R3-02 a newer QQ user insertion invalidates queued proof; non-plain admin input gets no task ticket',()=>{
  const f=source()
  assert.equal(mark(f),true)
  assert.equal(markDirectOwnerDispatch(f.inbound,f.dispatch,f.rendered),true)
  const ticket=takeDirectAdminDispatch(f.dispatch,f.rendered,binding)
  const tracker=createQQAgreementTurnTracker(),msg=host('host-queued',f.rendered)
  assert.equal(tracker.prepare(ticket,msg,()=>true),true)
  tracker.inserted({message:host('host-new','new request')})
  assert.equal(tracker.capture({forTask:true}),null)
  const g=source();g.dispatch.plain=false
  assert.equal(mark(g),true)
  assert.equal(markDirectOwnerDispatch(g.inbound,g.dispatch,g.rendered),true)
  assert.equal(takeDirectAdminDispatch(g.dispatch,g.rendered,binding),null)
})
