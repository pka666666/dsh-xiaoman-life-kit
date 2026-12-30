import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {loadOwnerDmAgent} from './fixtures/t08-t12-extended/load-owner-dm-agent.mjs'

const A='a1b2c3d4e5f60718', B='b1b2c3d4e5f60718', uid='888888'
async function scenario(t,{change='none',during='model',write=false,silence=false,multi=false,writeResult={ok:true,summary:'已确认点赞'}}={}){
  const {createOwnerDmAgent}=await loadOwnerDmAgent({realisticBurst:true})
  const dataDir=fs.mkdtempSync(path.join(os.tmpdir(),'t12-binding-'))
  t.after(()=>fs.rmSync(dataDir,{recursive:true,force:true}))
  let tag=A,epoch=1,clock=Date.now(),probes=0,models=0
  let armed=!silence
  const sent=[],writes=[]
  const flip=()=>{if(change==='tag'||change==='both')tag=B;if(change==='epoch'||change==='both')epoch++}
  const cfg={masterEnabled:true,dmWatch:true,ownerDmAgentEnabled:true,dmOwnerUid:uid,dmP6Enabled:true,dmP6MaxBubbles:3,ownerDmActionsEnabled:true,ownerDmLikeEnabled:true,lifeAgentMode:'active',ownerSpontaneousChatEnabled:true,ownerDmSilenceFollowupEnabled:true}
  const agent=createOwnerDmAgent({dataDir,getConfig:()=>cfg,getAccountTag:()=>tag,getAccountEpoch:()=>epoch,now:()=>clock,
    invokeModel:async()=>{models++;if(armed&&during==='model')flip();return JSON.stringify(write?{action:'like',bvid:'BV1000000001'}:{action:'reply',topicState:'open',messages:multi?['第一条。','第二条。']:['好呀。'],text:'好呀。'})},
    executeRead:async()=>({ok:true}),executeWrite:async()=>{writes.push({tag,epoch});if(during==='write')flip();return writeResult},
    probeOwnerIncoming:async()=>{probes++;if(armed&&during==='probe')flip();return []},
    send:async({text})=>{sent.push({text,tag,epoch});if(armed&&during==='send')flip();return {ok:true,receiptId:'r-'+sent.length}},
    reserveOwnerContact:()=>({ok:true}),settleOwnerContact:()=>({ok:true}),logger:{warn(){}}
  })
  agent.primeInbox([])
  const run=()=>agent.processMessage({incoming:true,senderUid:uid,messageId:'m1',timestampMs:clock-1000,text:write?'给 BV1000000001 点赞':'今天有点累'})
  let result
  if(silence){await run();sent.length=0;clock+=60*60*1000;armed=true;result=await agent.considerSilence()}
  else result=await run()
  return {sent,writes,result,models,probes}
}
for(const change of ['tag','epoch','both']){
  test('model switch '+change,async t=>{const r=await scenario(t,{change});assert.equal(r.sent.length,0)})
  test('write switch '+change,async t=>{const r=await scenario(t,{change,write:true});assert.equal(r.writes.length,0)})
}
test('same account reply',async t=>assert.equal((await scenario(t)).sent.length,1))
test('same account write',async t=>assert.equal((await scenario(t,{write:true})).writes.length,1))
test('silence epoch switch',async t=>assert.equal((await scenario(t,{silence:true,change:'epoch'})).sent.length,0))
test('probe switch before second bubble',async t=>{const r=await scenario(t,{multi:true,during:'probe',change:'both'});assert.equal(r.sent.length,1)})
test('normal burst',async t=>assert.equal((await scenario(t,{multi:true})).sent.length,2))
test('switch after transport admission',async t=>{const r=await scenario(t,{multi:true,during:'send',change:'both'});assert.equal(r.sent.length,1);assert.equal(r.result.burst.confirmed,1)})

test('write succeeds on old account; stale reply is not sent or relabeled',async t=>{
  const r=await scenario(t,{write:true,during:'write',change:'both'})
  assert.equal(r.writes.length,1)
  assert.equal(r.sent.length,0)
  assert.equal(r.result.writeOutcome,'confirmed')
})
test('write response unknown after account change is not retried',async t=>{
  const r=await scenario(t,{write:true,during:'write',change:'epoch',writeResult:{ok:false,uncertain:true}})
  assert.equal(r.writes.length,1)
  assert.equal(r.sent.length,0)
  assert.equal(r.result.writeOutcome,'unknown')
})
test('normal silence continuation remains available',async t=>assert.equal((await scenario(t,{silence:true})).sent.length,1))
