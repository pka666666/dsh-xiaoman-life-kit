import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,rmSync,readdirSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {agreementScope,createLifeAgreementKernel} from '../overlay/dsh-dafeiyu-life/lib/life-agreement-kernel.mjs'
import {createOwnerAgreementApplication} from '../overlay/dsh-dafeiyu-life/lib/life-agreement-application.mjs'
import {createPassiveAgreementEvidence,createPassiveAgreementRetention} from '../overlay/dsh-dafeiyu-life/lib/life-passive-agreement-evidence.mjs'
import {AsyncTaskRunner} from '../overlay/dsh-onebot-qq/lib/async-task-runner.js'

const owner='123456',otherAdmin='654321'
const binding={accountTag:'a'.repeat(16),characterId:'t07-demo',ownerUid:owner,ownerQQ:owner,generation:1,policyRevision:1}
const initial='碰到合适的空站台、只有风声无配乐素材帮我留一个，不用特意搜索，今晚别推视频了，现在做清单'
const midnight=new Date(2026,11,30).getTime()
function turn(channel,messageId,request){
  return Object.assign(()=>true,{mode:'life',channel,messageId,request,ownerId:owner})
}
function deferred(){let resolve;const promise=new Promise(r=>resolve=r);return {promise,resolve}}
async function waitFor(fn){for(let i=0;i<100;i++){if(fn())return;await new Promise(r=>setTimeout(r,5))}throw Error('timed out')}

test('T07 controlled S01-S04 simulation: one owner, one agreement version, one task, isolated candidate and next-day correction',async t=>{
  const dir=mkdtempSync(join(tmpdir(),'xiaoman-t07-joint-'))
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  let now=new Date(2026,11,29,21).getTime()
  const scope=agreementScope(binding)
  const context={scope,isCurrent:()=>true}
  const makeKernel=()=>createLifeAgreementKernel({dataDir:dir,mode:'isolated-simulation',now:()=>now,
    withLock:fn=>fn(),validateDataPath:()=>dir})
  let kernel=makeKernel()
  const application=()=>createOwnerAgreementApplication({kernel,getBinding:()=>binding,now:()=>now})
  const accept=application()({
    action:'accept',expectedRevision:0,subject:'空站台',sound:'风声',music:'exclude',
    quietChange:'pause-tonight',evidence:initial,
  },turn('main','same-owner-turn',initial))
  assert.equal(accept.ok,true);assert.equal(accept.revision,1)
  assert.equal(kernel.current(context).agreement.quietUntil,midnight)

  // S03: title/ASR-only evidence is insufficient; only explicitly marked
  // isolated visual+acoustic evidence may create a candidate reference.
  const observations=new Map([
    ['title-only',{id:'title-only',origin:'isolated-simulation',simulationOnly:true,source:'passive-encounter',title:'空站台 风声 无配乐'}],
    ['valid',{id:'valid',origin:'isolated-simulation',simulationOnly:true,source:'passive-encounter',
      visual:{basis:'simulated-frame',evidenceId:'frame-1',subjects:['空站台']},
      audio:{basis:'simulated-acoustic',evidenceId:'audio-1',sounds:['风声'],musicPresent:false}}],
  ])
  const readObservation=id=>observations.get(id)
  const evidence=createPassiveAgreementEvidence({kernel,readObservation,mode:'isolated-simulation'})
  const input=observationId=>({agreementId:accept.id,revision:1,observationId})
  assert.equal(evidence(context,input('title-only')).reason,'observation-evidence-incomplete')
  const retain=createPassiveAgreementRetention({kernel,readObservation,mode:'isolated-simulation'})
  const candidate=retain(context,input('valid'))
  assert.equal(candidate.ok,true)
  assert.equal(candidate.candidate.simulationOnly,true)
  assert.equal(candidate.quiet,true)
  assert.equal('maySend' in candidate,false)
  assert.equal(kernel.currentCandidates(context,{agreementId:accept.id,revision:1}).candidates.length,1)

  // S01/S02: the same originating user sentence starts a separate task; a
  // follow-up is delivered to that same task session, never a second task.
  const hold=deferred(),received=[]
  const runner=new AsyncTaskRunner({adminUsers:[owner,otherAdmin],sendToChat:async()=>true,log:()=>{},
    settings:{enabled:true,maxConcurrent:1},
    launchAgent:async task=>({sessionId:'t07-'+task.id,start:async()=>{},whenIdle:()=>hold.promise,
      followup:async text=>{received.push({id:task.id,text});return true},
      cancel:async()=>hold.resolve(),dispose:async()=>{}})})
  await runner.start()
  const task=await runner.handleCommand({chatId:'private:'+owner,userId:owner,text:'/task '+initial})
  assert.equal(task.ok,true)
  await waitFor(()=>runner.active.has(task.taskId))
  const followup=await runner.followup({chatId:'private:'+owner,userId:owner,instruction:'短的放前面'})
  assert.equal(followup.ok,true);assert.equal(followup.taskId,task.taskId)
  assert.deepEqual(received,[{id:task.taskId,text:'短的放前面'}])
  assert.equal(runner.tasks.size,1)
  assert.equal((await runner.followup({chatId:'private:'+otherAdmin,userId:otherAdmin,taskId:task.taskId,instruction:'跨账号修改'})).reason,'task-not-running')
  hold.resolve()
  await runner.tasks.get(task.taskId)._done
  await runner.stop()

  // S04: next-day correction changes the same agreement revision and
  // invalidates the old candidate; simulation storage remains isolated.
  now=new Date(2026,11,30,9).getTime()
  kernel=makeKernel()
  const revise=application()({action:'revise',expectedRevision:1,sound:'雨声',evidence:'改成雨声'},
    turn('qq','same-owner-turn','改成雨声'))
  assert.equal(revise.ok,true);assert.equal(revise.revision,2)
  assert.equal(kernel.checkOpportunity(context,{id:accept.id,revision:1,observationId:'valid',source:'passive-encounter',verified:true,matched:true}).reason,'agreement-not-current')
  assert.equal(kernel.currentCandidates(context,{agreementId:accept.id,revision:2}).candidates.length,0)
  assert.equal(kernel.current(context).agreement.sound,'雨声')
  assert.deepEqual(readdirSync(dir),['owner-agreements.simulation.json'])
})

test('T07 S05 cross-admin task routing remains private to the originating administrator',async()=>{
  // The task follow-up API cannot address another administrator's private
  // chat even when both IDs are configured admins. S06's detailed partial
  // write/restart/notification cases remain covered by the dedicated T06 suite.
  const hold=deferred()
  const runner=new AsyncTaskRunner({adminUsers:[owner,otherAdmin],sendToChat:async()=>true,log:()=>{},
    launchAgent:async task=>({sessionId:'scope-'+task.id,start:async()=>{},whenIdle:()=>hold.promise,
      followup:async()=>true,cancel:async()=>hold.resolve(),dispose:async()=>{}})})
  await runner.start()
  const task=await runner.handleCommand({chatId:'private:'+owner,userId:owner,text:'/task scoped'})
  await waitFor(()=>runner.active.has(task.taskId))
  const cross=await runner.followup({chatId:'private:'+otherAdmin,userId:otherAdmin,taskId:task.taskId,instruction:'not mine'})
  assert.deepEqual(cross,{ok:false,reason:'task-not-running'})
  const member=await runner.followup({chatId:'private:777777',userId:'777777',taskId:task.taskId,instruction:'member attempt'})
  assert.deepEqual(member,{ok:false,reason:'unauthorized'})
  const group=await runner.followup({chatId:'group:10001',userId:owner,taskId:task.taskId,instruction:'group attempt'})
  assert.deepEqual(group,{ok:false,reason:'unauthorized'})
  hold.resolve();await runner.tasks.get(task.taskId)._done;await runner.stop()
})
