import test from 'node:test'
import assert from 'node:assert/strict'
import {createSettingsMirrorQueue} from '../overlay/dsh-dafeiyu-life/lib/settings-mirror-queue.mjs'

const deferred=()=>{
  let resolve,reject
  const promise=new Promise((yes,no)=>{resolve=yes;reject=no})
  return {promise,resolve,reject}
}

test('settings mirror queue preserves commit order while writes are asynchronous',async()=>{
  const enqueue=createSettingsMirrorQueue()
  const gate=deferred(),events=[]
  const first=enqueue(async()=>{events.push('first:start');await gate.promise;events.push('first:end');return 'first'})
  const second=enqueue(async()=>{events.push('second:start');events.push('second:end');return 'second'})
  await Promise.resolve()
  assert.deepEqual(events,['first:start'])
  gate.resolve()
  assert.equal(await first,'first')
  assert.equal(await second,'second')
  assert.deepEqual(events,['first:start','first:end','second:start','second:end'])
})

test('a failed settings mirror does not block later mirrors',async()=>{
  const enqueue=createSettingsMirrorQueue(),events=[]
  const first=enqueue(async()=>{events.push('first');throw Error('host unavailable')})
  const second=enqueue(async()=>{events.push('second');return true})
  await assert.rejects(first,/host unavailable/)
  assert.equal(await second,true)
  assert.deepEqual(events,['first','second'])
})

test('settings mirror queue rejects non-function tasks',()=>{
  const enqueue=createSettingsMirrorQueue()
  assert.throws(()=>enqueue(null),/must be a function/)
})
