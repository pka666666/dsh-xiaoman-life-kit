import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtemp,readFile,writeFile,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {AsyncTaskRunner} from '../overlay/dsh-onebot-qq/lib/async-task-runner.js'

const owner='123456',chatId='private:'+owner
const send=(runner,text)=>runner.handleCommand({chatId,userId:owner,text})
const stateOf=async file=>JSON.parse(await readFile(file,'utf8'))

test('T06/S06 controlled partial write then cancellation: disk differs, interruption does not claim rollback or retry',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'xiaoman-t06-effects-'))
  t.after(()=>rm(dir,{recursive:true,force:true}))
  const a=join(dir,'a.txt'),b=join(dir,'b.txt'),file=join(dir,'tasks.json')
  await writeFile(a,'before-a');await writeFile(b,'before-b')
  const sent=[],ready=Promise.withResolvers(),idle=Promise.withResolvers()
  let dispatches=0
  const runner=new AsyncTaskRunner({adminUsers:[owner],stateFile:file,sendToChat:async(id,text)=>{sent.push({id,text});return ['receipt']},launchAgent:async()=>({
    sessionId:'partial-test',
    async start(){
      dispatches++
      // Controlled host models D04: first operation reaches disk, then the
      // host discards the inner partial result. This is NOT real apply_patch.
      runner.onSessionEvent('partial-test',{type:'tool/call',seq:1,data:{callId:'patch-1',name:'apply_patch'}})
      await writeFile(a,'after-a')
      ready.resolve()
    },
    whenIdle:()=>idle.promise,cancel:()=>idle.resolve(),dispose(){}
  })})
  try{
    await runner.start()
    const accepted=await send(runner,'/task change two files')
    await ready.promise
    await send(runner,'/task cancel '+accepted.taskId)
    const task=runner.tasks.get(accepted.taskId)
    await task._done
    assert.equal(task.status,'cancelled')
    assert.equal(task.effectStatus,'unknown')
    assert.equal(await readFile(a,'utf8'),'after-a')
    assert.equal(await readFile(b,'utf8'),'before-b')
    assert.equal(dispatches,1)
    assert.match(sent.at(-1).text,/可能部分生效/)
    assert.match(sent.at(-1).text,/先核对实际结果/)
    const status=await send(runner,'/task status '+task.id)
    assert.equal(status.task.effectStatus,'unknown')
    assert.match(sent.at(-1).text,/实际操作结果待核对/)
    assert.equal((await stateOf(file)).tasks[0].effectStatus,'unknown')
    const sentBefore=sent.length
    await runner.notifyPending()
    assert.equal(sent.length,sentBefore)
  }finally{idle.resolve();await runner.stop()}
})

test('T06 cancellation before admission or while queue waiting is not-started',async t=>{
  const prepareReady=Promise.withResolvers(),prepare=Promise.withResolvers(),sent=[]
  let starts=0
  const runner=new AsyncTaskRunner({adminUsers:[owner],settings:{maxConcurrent:1},sendToChat:async(_id,text)=>{sent.push(text);return ['receipt']},
    launchAgent:async()=>({sessionId:'prepare-only',prepare(){prepareReady.resolve();return prepare.promise},start(){starts++},whenIdle:async()=>{},cancel(){prepare.resolve()},dispose(){}})})
  try{
    await runner.start()
    const first=await send(runner,'/task prepare')
    await prepareReady.promise
    const second=await send(runner,'/task queued')
    await send(runner,'/task cancel '+second.taskId)
    assert.equal(runner.tasks.get(second.taskId).effectStatus,'not-started')
    await send(runner,'/task cancel '+first.taskId)
    await runner.tasks.get(first.taskId)._done
    assert.equal(runner.tasks.get(first.taskId).effectStatus,'not-started')
    assert.equal(starts,0)
    assert.equal(sent.filter(s=>s.includes('任务内容尚未开始执行')).length,2)
    assert.equal(sent.some(s=>s.includes('可能部分生效')),false)
  }finally{prepare.resolve();await runner.stop()}
})

test('T06 restart of previously running task: unknown, no redispatch, notification stays independent',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'xiaoman-t06-restart-')),file=join(dir,'tasks.json')
  t.after(()=>rm(dir,{recursive:true,force:true}))
  await writeFile(file,JSON.stringify({version:1,nextSeq:2,tasks:[{
    id:'T1',chatId,ownerId:owner,prompt:'test partial',status:'running',createdAt:1,startedAt:1,
    notified:false,delivery:'none',toolCalls:1
  }]}))
  const sent=[]
  let dispatches=0
  const runner=new AsyncTaskRunner({adminUsers:[owner],stateFile:file,sendToChat:async(_id,text)=>{sent.push(text);return ['receipt']},launchAgent:async()=>{dispatches++;throw Error('must never replay')}})
  try{
    await runner.start()
    await runner.notifyPending()
    const task=runner.tasks.get('T1')
    assert.equal(task.status,'failed');assert.equal(task.effectStatus,'unknown')
    assert.equal(dispatches,0)
    assert.equal(sent.filter(text=>text.includes('实际操作结果待核对')).length,1)
    assert.equal(task.deliveryState,'sent-confirmed')
    assert.equal(sent.some(text=>text.includes('重新派发 /task')),false)
    assert.equal((await stateOf(file)).tasks[0].effectStatus,'unknown')
  }finally{await runner.stop()}
})

test('T06 thrown dispatch is not proof of no effects; failed preparation is distinguishable',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'xiaoman-t06-throw-'))
  t.after(()=>rm(dir,{recursive:true,force:true}))
  const output=join(dir,'output.txt')
  const sent=[]
  const runner=new AsyncTaskRunner({adminUsers:[owner],sendToChat:async(_id,text)=>{sent.push(text);return ['receipt']},launchAgent:async task=>({
    sessionId:'throw-'+task.id,
    prepare(){if(task.prompt==='preflight')throw Error('preflight failed')},
    async start(){await writeFile(output,'committed before exception');throw Error('tool call aborted')},
    whenIdle:async()=>{},dispose(){}
  })})
  try{
    await runner.start()
    const first=await send(runner,'/task preflight')
    await runner.tasks.get(first.taskId)._done
    assert.equal(runner.tasks.get(first.taskId).effectStatus,'not-started')
    const second=await send(runner,'/task dispatch')
    await runner.tasks.get(second.taskId)._done
    assert.equal(runner.tasks.get(second.taskId).status,'failed')
    assert.equal(runner.tasks.get(second.taskId).effectStatus,'unknown')
    assert.equal(await readFile(output,'utf8'),'committed before exception')
    assert.match(sent.at(-1),/实际操作结果待核对/)
    assert.equal(sent.some(text=>text.includes('重新派发 /task')),false)
  }finally{await runner.stop()}
})
