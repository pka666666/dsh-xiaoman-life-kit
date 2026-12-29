import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {createQQOwnerBridge} from '../overlay/dsh-dafeiyu-life/lib/qq-owner-bridge.mjs'

const ownerId='123456'
const spec={name:'dafeiyu_owner_agreement',description:'narrow',parameters:{action:{type:'string',required:true}}}

test('QQ Life bridge exposes only the existing owner agreement callback to an exact live owner claim',t=>{
  const dataDir=mkdtempSync(join(tmpdir(),'xiaoman-t04-qq-agreement-'))
  t.after(()=>rmSync(dataDir,{recursive:true,force:true}))
  const calls=[]
  const bridge=createQQOwnerBridge({dataDir,getOwnerId:()=>ownerId,
    ownerAgreement:(args,turn)=>{calls.push({args,turn});return {ok:true,revision:2}},
    ownerAgreementTool:spec})
  t.after(()=>bridge.close())
  assert.equal(bridge.getOwnerAgreementTool(),spec)
  const live=Object.assign(()=>true,{mode:'life',channel:'qq',messageId:'42',request:'改成雨声',ownerId})
  assert.deepEqual(bridge.applyOwnerAgreement({action:'revise'},live),{ok:true,revision:2})
  assert.equal(calls.length,1)
  assert.equal(calls[0].turn,live)
  const wrongOwner=Object.assign(()=>true,{...live,ownerId:'654321'})
  assert.equal(bridge.applyOwnerAgreement({action:'revoke'},wrongOwner).ok,false)
  const stale=Object.assign(()=>false,{...live})
  assert.equal(bridge.applyOwnerAgreement({action:'accept'},stale).ok,false)
  assert.equal(calls.length,1)
  assert.equal(bridge.getOwnerAgreementTool(),spec)
})

test('QQ Life bridge fails closed after close or when agreement application is absent',t=>{
  const dataDir=mkdtempSync(join(tmpdir(),'xiaoman-t04-qq-agreement-'))
  t.after(()=>rmSync(dataDir,{recursive:true,force:true}))
  const bridge=createQQOwnerBridge({dataDir,getOwnerId:()=>ownerId,ownerAgreementTool:spec})
  const live=Object.assign(()=>true,{mode:'life',channel:'qq',messageId:'42',request:'状态',ownerId})
  assert.equal(bridge.getOwnerAgreementTool(),null)
  assert.equal(bridge.applyOwnerAgreement({action:'status'},live).ok,false)
  bridge.close()
  assert.equal(bridge.applyOwnerAgreement({action:'status'},live).ok,false)
})
