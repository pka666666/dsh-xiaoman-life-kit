import test from 'node:test'
import assert from 'node:assert/strict'
import { buildOwnerAgreementTool } from '../overlay/dsh-onebot-qq/lib/qq-owner-agreement-tool.js'

const spec={name:'dafeiyu_owner_agreement',description:'current-turn agreement only',parameters:{
  action:{type:'string',required:true,description:'status / accept / revise / revoke'},
}}

test('owner agreement tool is absent when Life channel has no trusted schema',()=>{
  assert.equal(buildOwnerAgreementTool({spec:null,invoke:()=>({ok:true})}),null)
  assert.equal(buildOwnerAgreementTool({spec,invoke:null}),null)
})

test('owner agreement tool forwards model intent only with the calling Agent to live bridge capture',async()=>{
  const calls=[]
  const agent={status:'running',session:{id:'qq-owner-session'}}
  const tool=buildOwnerAgreementTool({spec,invoke:(args,receivedAgent)=>{
    calls.push({args,receivedAgent})
    return {ok:true,revision:4}
  }})
  assert.equal(tool.name,'dafeiyu_owner_agreement')
  const args={action:'status'}
  assert.deepEqual(await tool.execute(args,{agent}),{ok:true,revision:4})
  assert.equal(calls.length,1)
  assert.equal(calls[0].args,args)
  assert.equal(calls[0].receivedAgent,agent)
})
