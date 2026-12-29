import test from 'node:test'
import assert from 'node:assert/strict'
import {createQQChannel, installQQChannel, subscribeOwnerTransport, readQQChannel} from '../shared/qq-bridge-channel.mjs'

for (const qqFirst of [true,false]) test('owner transport follows Life and QQ generations; QQ first='+qqFirst, async ()=>{
  const host={}, sends=[]
  const a=createQQChannel(), b=createQQChannel()
  const bind = label => channel => channel.bindOwnerTransport({ownerId:'123456',sendOwnerPrivate:async ({text})=>{
    sends.push([label,text]);return {ok:true}
  }})
  let releaseQQ, releaseA
  if(qqFirst) releaseQQ=subscribeOwnerTransport(bind('first'),host)
  releaseA=installQQChannel(a,host)
  if(!qqFirst) releaseQQ=subscribeOwnerTransport(bind('first'),host)
  assert.equal(a.getOwnerId(),'123456')
  assert.equal((await a.sendOwnerPrivate({text:'a'})).ok,true)
  const releaseB=installQQChannel(b,host)
  assert.equal(a.getOwnerId(),'')
  assert.equal((await a.sendOwnerPrivate({text:'old'})).ok,false)
  releaseA()
  assert.equal(readQQChannel(host),b)
  assert.equal((await b.sendOwnerPrivate({text:'b'})).ok,true)
  const releaseNewQQ=subscribeOwnerTransport(bind('new'),host)
  releaseQQ()
  assert.equal((await b.sendOwnerPrivate({text:'new'})).ok,true)
  releaseB()
  assert.equal((await b.sendOwnerPrivate({text:'expired'})).ok,false)
  releaseNewQQ()
  assert.equal(Object.getOwnPropertySymbols(host).length,0)
  assert.deepEqual(sends,[['first','a'],['first','b'],['new','new']])
})
