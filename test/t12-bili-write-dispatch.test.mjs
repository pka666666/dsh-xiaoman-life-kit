import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import vm from 'node:vm'
import {fileURLToPath} from 'node:url'

// Exact checked-in adapter declarations, isolated from Host assembly.
// Deliberately simulate an MCP wait followed by its beforeRequest boundary.
const source=fs.readFileSync(fileURLToPath(new URL('../overlay/dsh-dafeiyu-life/index.js',import.meta.url)),'utf8')
const start=source.indexOf('  async function runOwnerDmAction(action){')
const end=source.indexOf('  // Owner Agent is initialized',start)
assert.ok(start>=0 && end>start)
function adapter({switchAt='none',unknown=false}={}){
  let current=true
  let writes=0, drafts=0
  const cfg={masterEnabled:true,dmWatch:true,ownerDmAgentEnabled:true,ownerDmActionsEnabled:true,dmOwnerUid:'888888',flag:true,autoVideoLikeDailyLimit:5,commentDailyLimit:5,friendDirectory:'[{"uid":"999999","dm":true}]'}
  const ctx=vm.createContext({
    cfg,refreshCfg(){},accountBinding:{status:()=>({blocked:false})},trustedLifeAccountTag:()=>current?'a1b2c3d4e5f60718':'b1b2c3d4e5f60718',
    OWNER_DM_ACTION_FLAGS:Object.fromEntries(['like','comment_draft','comment_publish','message','dynamic_draft','dynamic_publish'].map(x=>[x,'flag'])),
    hasCredential:()=>true,parseMaybeJson:x=>x,lifeVoiceContext:()=>'',boundedText:s=>s,boundedJson:JSON.stringify,
    invokeInteractionPrompt:async()=>{if(switchAt==='draft-model')current=false;return '{"text":"具体公开草稿"}'},
    ownerDmActions:{addDraft:()=>{drafts++;return {id:'draft'}}},
    normalizeFriendDirectory:x=>x,confirmedOwnerCommentReceipt:r=>({ok:r?.ok===true}),
    lifeSocialWrite:async(_channel,write)=>{if(switchAt==='lane')current=false;return await write()},
    call:async(name,_args,opts)=>{
      if(name==='bili_video_info')return {title:'test'}
      if(name==='bili_comments')return []
      if(switchAt==='mcp-wait')current=false
      if(opts?.isCurrent?.()===false||opts?.beforeDispatch?.()===false)throw Error('dispatch-refused')
      writes++
      if(switchAt==='admitted'){current=false;if(unknown)throw Error('reply lost')}
      return {ok:true,liked:true,action:'dm'}
    },
    dailyDynamic:{createDraft:async({isCurrent}={})=>{current=false;if(isCurrent?.()===false)return {skipped:'account-changed'};drafts++;return {draft:{id:'id'}}},
      sendDraft:async(_id,{isCurrent}={})=>{current=false;if(isCurrent?.()===false)return {ok:false,notAttempted:true,status:'not-sent'};writes++;return {ok:true}}}
  })
  vm.runInContext(source.slice(start,end)+'\nglobalThis.run=runOwnerDmAction',ctx)
  return {run:async(type)=>ctx.run({type,actorUid:'888888',uid:'999999',bvid:'BV1000000001',text:'test',draftId:'draft',isCurrent:()=>current}),counts:()=>({writes,drafts})}
}
test('actual write adapter rechecks after MCP wait',async()=>{const a=adapter({switchAt:'mcp-wait'});const r=await a.run('like');assert.equal(a.counts().writes,0);assert.equal(r.notAttempted,true)})
test('actual write adapter permits normal like',async()=>{const a=adapter();assert.equal((await a.run('like')).ok,true);assert.equal(a.counts().writes,1)})
test('actual write adapter does not label admitted successful operation as absent',async()=>{const a=adapter({switchAt:'admitted'});assert.equal((await a.run('like')).ok,true);assert.equal(a.counts().writes,1)})
test('actual write adapter preserves unknown receipt after admission',async()=>{const a=adapter({switchAt:'admitted',unknown:true});const r=await a.run('like');assert.equal(r.uncertain,true);assert.notEqual(r.notAttempted,true);assert.equal(a.counts().writes,1)})
test('friend DM blocked after social lane wait',async()=>{const a=adapter({switchAt:'lane'});const r=await a.run('message');assert.equal(r.notAttempted,true);assert.equal(a.counts().writes,0)})
test('public comment blocked after social lane wait',async()=>{const a=adapter({switchAt:'lane'});const r=await a.run('comment_publish');assert.equal(r.notAttempted,true);assert.equal(a.counts().writes,0)})
test('comment draft not persisted after model wait',async()=>{const a=adapter({switchAt:'draft-model'});const r=await a.run('comment_draft');assert.equal(r.notAttempted,true);assert.equal(a.counts().drafts,0)})
test('dynamic draft carries original current guard',async()=>{const a=adapter();const r=await a.run('dynamic_draft');assert.equal(r.ok,false);assert.equal(a.counts().drafts,0)})
test('dynamic publish carries original current guard',async()=>{const a=adapter();const r=await a.run('dynamic_publish');assert.equal(r.notAttempted,true);assert.equal(a.counts().writes,0)})

const dmStart=source.indexOf('  const lifeDmWithReceipt=async(')
const dmEnd=source.indexOf('  const lifeSocialShadow=',dmStart)
const senderStart=source.indexOf('    send:async({uid,text,eventId,isCurrent})=>{')
const senderEnd=source.indexOf('    logger:',senderStart)
assert.ok(dmStart>=0&&dmEnd>dmStart&&senderStart>=0&&senderEnd>senderStart)
function dmAdapter(switchAt){
  let current=true,calls=0
  const cfg={masterEnabled:true,dmWatch:true,ownerDmAgentEnabled:true,dmOwnerUid:'888888'}
  const ctx=vm.createContext({
    cfg,refreshCfg(){},accountBinding:{status:()=>({blocked:false})},
    trustedLifeAccountTag:()=>current?'a1b2c3d4e5f60718':'b1b2c3d4e5f60718',
    lifeSocialWrite:async(_channel,run)=>{if(switchAt==='lane')current=false;return run()},
    socialSendTransaction:{execute:async(_scope,run)=>run()},
    call:async(_tool,_args,opts)=>{if(switchAt==='wire')current=false;if(opts.isCurrent()!==true||opts.beforeDispatch()!==true)return {success:false,notAttempted:true};calls++;return {success:true,receiptId:'receipt'}},
    extractBiliDmReceiptId:r=>r.receiptId,log(){},dmSendFailureDiagnostic:()=>'',dmSendFailureEvidence:()=>({}),dmSendFailureFacts:()=>({})
  })
  vm.runInContext(source.slice(dmStart,dmEnd)+'\nglobalThis.sender=({'+source.slice(senderStart,senderEnd)+'}).send',ctx)
  return {run:()=>ctx.sender({uid:'888888',text:'test',eventId:'owner-test',isCurrent:()=>current}),calls:()=>calls}
}
test('DM receipt path refuses original turn after social lane wait',async()=>{const a=dmAdapter('lane');assert.equal((await a.run()).notAttempted,true);assert.equal(a.calls(),0)})
test('DM receipt path carries original guard to wire dispatch',async()=>{const a=dmAdapter('wire');assert.equal((await a.run()).ok,false);assert.equal(a.calls(),0)})
test('DM receipt path preserves valid same-account receipt',async()=>{const a=dmAdapter('none');assert.equal((await a.run()).receiptId,'receipt');assert.equal(a.calls(),1)})
