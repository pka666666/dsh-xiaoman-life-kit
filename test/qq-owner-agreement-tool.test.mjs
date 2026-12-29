import test from 'node:test'
import assert from 'node:assert/strict'
import { registerOwnerAgreementTool } from '../overlay/dsh-onebot-qq/lib/tools.js'

const spec={name:'dafeiyu_owner_agreement',description:'current-turn agreement only',parameters:{
  action:{type:'string',required:true,description:'status / accept / revise / revoke'},
}}

test('owner agreement tool is absent when Life channel has no trusted schema',()=>{
  const registered=[]
  const ctx={tools:{register:tool=>{registered.push(tool);return ()=>{}}}}
  assert.equal(registerOwnerAgreementTool(ctx,{},null),null)
  assert.equal(registered.length,0)
})

test('owner agreement tool forwards model intent only with the calling Agent to live bridge capture',async()=>{
  const registered=[],calls=[]
  const agent={status:'running',session:{id:'qq-owner-session'}}
  const channel={getOwnerAgreementTool:()=>spec,applyOwnerAgreement:(args,turn)=>({ok:true,args,turn})}
  const bridge={invokeOwnerAgreement:(args,receivedAgent,receivedChannel)=>{
    calls.push({args,receivedAgent,receivedChannel})
    return {ok:true,revision:4}
  }}
  const ctx={tools:{register:tool=>{registered.push(tool);return ()=>registered.splice(registered.indexOf(tool),1)}}}
  const dispose=registerOwnerAgreementTool(ctx,bridge,channel)
  assert.equal(registered.length,1)
  assert.equal(registered[0].name,'dafeiyu_owner_agreement')
  const args={action:'status'}
  assert.deepEqual(await registered[0].execute(args,{agent}),{ok:true,revision:4})
  assert.equal(calls.length,1)
  assert.equal(calls[0].args,args)
  assert.equal(calls[0].receivedAgent,agent)
  assert.equal(calls[0].receivedChannel,channel)
  dispose()
  assert.equal(registered.length,0)
})
