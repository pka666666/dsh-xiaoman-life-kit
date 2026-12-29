import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync, rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {openQqDurableStore} from '../overlay/dsh-dafeiyu-life/lib/qq-durable-store.mjs'
import {createProactiveOutbox} from '../overlay/dsh-dafeiyu-life/lib/qq-proactive-outbox.mjs'

for (const throws of [false,true]) test('ambiguous proactive send cannot be automatically retried; thrown='+throws,async t=>{
  const dir=mkdtempSync(join(tmpdir(),'qq-ambiguous-'))
  let now=Date.now(), sends=0
  const store=openQqDurableStore({dir,now:()=>now})
  t.after(()=>{store.close();rmSync(dir,{recursive:true,force:true})})
  const outbox=createProactiveOutbox({store,stats:{errors:0,proactiveSent:0},isClosed:()=>false,
    getConfig:()=>({}),classify:()=>({categories:[]}),clean:(s,n)=>String(s).slice(0,n),digest:s=>s,now:()=>now,warn:()=>{},
    resolveSender:()=>async()=>{sends++;if(throws)throw Error('lost');return {ok:false,uncertain:true,error:'outcome-unknown'}}})
  store.enqueueOutbox({id:'item1',text:'synthetic private message',at:now})
  assert.equal((await outbox.flushProactive()).reason,'outcome-unknown')
  now+=86400000
  assert.equal((await outbox.flushProactive()).pending,0)
  assert.equal(store.outboxError('item1'),'outcome-unknown')
  assert.equal(sends,1)
})
