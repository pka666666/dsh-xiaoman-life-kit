import test from 'node:test'
import assert from 'node:assert/strict'
import {AsyncTaskRunner} from '../overlay/dsh-onebot-qq/lib/async-task-runner.js'

function deferred(){
  let resolve
  const promise=new Promise(r=>{resolve=r})
  return {promise,resolve}
}
async function waitFor(fn){
  for(let i=0;i<100;i++){
    if(fn())return
    await new Promise(resolve=>setTimeout(resolve,5))
  }
  throw new Error('timed out waiting for task runner state')
}

test('follow-up is delivered to the one active task in the same admin-private chat without creating another task',async t=>{
  const admin='123456',chatId='private:'+admin
  const holds=new Map(),received=[]
  const runner=new AsyncTaskRunner({
    getAdminUsers:()=>[admin],getAccountId:()=> 'bot-1',
    sendToChat:async()=>true,log:()=>{},
    settings:{enabled:true,maxConcurrent:2},
    launchAgent:async task=>{
      const hold=deferred();holds.set(task.id,hold)
      return {
        sessionId:'session-'+task.id,
        start:async()=>{},
        whenIdle:()=>hold.promise,
        followup:async text=>{received.push({taskId:task.id,text});return true},
        cancel:async()=>{hold.resolve()},
        dispose:async()=>{},
      }
    },
  })
  t.after(async()=>{for(const h of holds.values())h.resolve();await runner.stop()})
  await runner.start()
  const started=await runner.handleCommand({chatId,userId:admin,text:'/task make a duration list'})
  assert.equal(started.ok,true)
  await waitFor(()=>runner.active.has(started.taskId))
  const denied=await runner.followup({chatId,userId:'654321',instruction:'short first'})
  assert.deepEqual(denied,{ok:false,reason:'unauthorized'})
  const invalid=await runner.followup({chatId,userId:admin,instruction:'x'.repeat(501)})
  assert.deepEqual(invalid,{ok:false,reason:'invalid-instruction'})
  const accepted=await runner.followup({chatId,userId:admin,instruction:'短的放前面'})
  assert.equal(accepted.ok,true)
  assert.equal(accepted.taskId,started.taskId)
  assert.equal(accepted.followupCount,1)
  assert.deepEqual(received,[{taskId:started.taskId,text:'短的放前面'}])
  assert.equal(runner.tasks.size,1)
  holds.get(started.taskId).resolve()
  await runner.tasks.get(started.taskId)._done
  const after=await runner.followup({chatId,userId:admin,instruction:'再改一下'})
  assert.deepEqual(after,{ok:false,reason:'no-active-task'})
})

test('follow-up refuses ambiguous active tasks and requires the selected task id',async t=>{
  const admin='123456',chatId='private:'+admin
  const holds=new Map(),received=[]
  const runner=new AsyncTaskRunner({
    getAdminUsers:()=>[admin],getAccountId:()=> 'bot-1',
    sendToChat:async()=>true,log:()=>{},
    settings:{enabled:true,maxConcurrent:2},
    launchAgent:async task=>{
      const hold=deferred();holds.set(task.id,hold)
      return {sessionId:'session-'+task.id,start:async()=>{},whenIdle:()=>hold.promise,
        followup:async text=>{received.push(task.id+':'+text);return true},
        cancel:async()=>hold.resolve(),dispose:async()=>{}}
    },
  })
  t.after(async()=>{for(const h of holds.values())h.resolve();await runner.stop()})
  await runner.start()
  const a=await runner.handleCommand({chatId,userId:admin,text:'/task first task'})
  const b=await runner.handleCommand({chatId,userId:admin,text:'/task second task'})
  await waitFor(()=>runner.active.has(a.taskId)&&runner.active.has(b.taskId))
  const ambiguous=await runner.followup({chatId,userId:admin,instruction:'change the order'})
  assert.deepEqual(ambiguous,{ok:false,reason:'ambiguous-task',taskIds:[b.taskId,a.taskId]})
  const selected=await runner.followup({chatId,userId:admin,taskId:b.taskId,instruction:'second task only'})
  assert.equal(selected.ok,true)
  assert.deepEqual(received,[b.taskId+':second task only'])
})
