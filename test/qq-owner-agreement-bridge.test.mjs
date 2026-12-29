import test from 'node:test'
import assert from 'node:assert/strict'
import {createQQOwnerAgreementGate} from '../overlay/dsh-dafeiyu-life/lib/qq-owner-agreement-gate.mjs'

const ownerId='123456'
const live=Object.assign(()=>true,{mode:'life',channel:'qq',messageId:'42',request:'改成雨声',ownerId})

test('QQ Life gate delegates only the exact live owner claim to the existing Life application',()=>{
  const calls=[]
  const apply=createQQOwnerAgreementGate({isEnabled:()=>true,isClosed:()=>false,
    getOwnerId:()=>ownerId,isOwnerChat:id=>id==='private:'+ownerId,
    apply:(args,turn)=>{calls.push({args,turn});return {ok:true,revision:2}}})
  assert.deepEqual(apply({action:'revise'},live),{ok:true,revision:2})
  assert.equal(calls.length,1)
  assert.equal(calls[0].turn,live)
  assert.equal(calls[0].args.action,'revise')
})

test('QQ Life gate rejects stale, wrong-owner, disabled, closed and unbound claims without delegation',()=>{
  const calls=[]
  const gate=createQQOwnerAgreementGate({isEnabled:()=>true,isClosed:()=>false,
    getOwnerId:()=>ownerId,isOwnerChat:id=>id==='private:'+ownerId,
    apply:()=>{calls.push(true);return {ok:true}}})
  const wrongOwner=Object.assign(()=>true,{...live,ownerId:'654321'})
  const stale=Object.assign(()=>false,{...live})
  assert.equal(gate({},wrongOwner).ok,false)
  assert.equal(gate({},stale).ok,false)
  assert.equal(createQQOwnerAgreementGate({isEnabled:()=>false,isClosed:()=>false,getOwnerId:()=>ownerId,isOwnerChat:()=>true,apply:()=>{calls.push(true)}})({},live).ok,false)
  assert.equal(createQQOwnerAgreementGate({isEnabled:()=>true,isClosed:()=>true,getOwnerId:()=>ownerId,isOwnerChat:()=>true,apply:()=>{calls.push(true)}})({},live).ok,false)
  assert.equal(createQQOwnerAgreementGate({isEnabled:()=>true,isClosed:()=>false,getOwnerId:()=>'',isOwnerChat:()=>true,apply:()=>{calls.push(true)}})({},live).ok,false)
  assert.equal(calls.length,0)
})

test('QQ Life gate forwards AbortSignal and fails closed when already aborted',()=>{
  const calls=[],signal={aborted:false}
  const gate=createQQOwnerAgreementGate({isEnabled:()=>true,isClosed:()=>false,getOwnerId:()=>ownerId,
    isOwnerChat:id=>id==='private:'+ownerId,apply:(args,turn,options)=>{calls.push(options.signal);return {ok:true}}})
  assert.deepEqual(gate({},live,{signal}),{ok:true})
  assert.equal(calls[0],signal)
  signal.aborted=true
  assert.equal(gate({},live,{signal}).ok,false)
  assert.equal(calls.length,1)
})
