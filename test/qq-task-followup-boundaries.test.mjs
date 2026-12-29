import test from 'node:test'
import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import { readFileSync } from 'node:fs'
import { AsyncTaskRunner } from '../overlay/dsh-onebot-qq/lib/async-task-runner.js'
import { createQQAgreementTurnTracker } from '../overlay/dsh-onebot-qq/lib/qq-agreement-owner-turn.js'

// Exercise the actual ChatBridge and registered QQ tool. The host supplies
// defineTool in production. Any call into absent adapters (including Life)
// is a test failure, not a successful fallback.
async function loadForeground() {
  const urls = ['bridge.js', 'tools.js'].map(name => new URL('../overlay/dsh-onebot-qq/lib/'+name, import.meta.url).href)
  const stubs = new Map()
  for (const url of urls) {
    const source = readFileSync(new URL(url), 'utf8')
    for (const [, names, spec] of source.matchAll(/^(?:import|export)\s*\{([^}]+)\}\s*from\s*['"]([^'"]+)['"]/gm)) {
      if (spec.startsWith('node:') || ['./tools.js','./xiaoman-qq-authority.js','./qq-agreement-owner-turn.js'].includes(spec)) continue
      if (!stubs.has(spec)) stubs.set(spec, new Set())
      for (const name of names.split(',')) {
        const exported = name.trim().split(/\s+as\s+/)[0]
        if (exported) stubs.get(spec).add(exported)
      }
    }
  }
  const hook = registerHooks({
    resolve(spec, ctx, next) {
      if (!urls.includes(ctx.parentURL) || !stubs.has(spec)) return next(spec, ctx)
      const source = [...stubs.get(spec)].map(name => name === 'defineTool'
        ? 'export const defineTool = value => value'
        : name === 'currentInjectRound' ? 'export const currentInjectRound = () => undefined'
        : 'export function '+name+'(){ throw Error("unexpected adapter: '+name+'") }').join('\n')
      return { shortCircuit:true, url:'data:text/javascript,'+encodeURIComponent(source) }
    }
  })
  try { return await Promise.all(urls.map(url => import(url))) }
  finally { hook.deregister() }
}
const [{ChatBridge}, {registerTaskFollowupTool}] = await loadForeground()

function foreground(request) {
  const admin = '123456', bot = '900001', chatId = 'private:'+admin
  const agent = {session:{id:'fg'},ctx:{},status:'running'}
  const tracker = createQQAgreementTurnTracker(), calls = []
  const bridge = Object.assign(Object.create(ChatBridge.prototype), {
    deps:{connection:{selfId:bot},policy:{lifeOwnerQQ:'654321',adminUsers:[admin]}},
    registry:{chats:new Map([[chatId,{agent}]])},
    _agreementTurnTrackers:new WeakMap([[agent.ctx,tracker]]),
    _maybeCancelByCorrection:()=>true,
    memberToolTier:()=> 'admin',
    chatForSession:id=>id==='fg'?chatId:undefined,
    asyncTasks:{followup:async value=>{calls.push(value);return {ok:true}}},
  })
  const message = {id:'host-1',role:'user',source:{kind:'plugin:dsh-onebot'},content:[{type:'text',text:request}]}
  assert.equal(tracker.prepare({mid:'99',owner:admin,bot,request},message,()=>bridge.deps.policy.adminUsers.includes(admin)), true)
  assert.equal(tracker.claim({message,turn:1}), true)
  const tool = registerTaskFollowupTool({tools:{register:t=>t}},bridge)
  return {bridge, agent, calls, run:(args={},who=agent)=>tool.execute(args,{agent:who})}
}

test('T06 foreground binds the full original request and unique task ID, even when Life is unavailable', async () => {
  const request = '请把T12改成短的放前面，不要删除文件'
  const f = foreground(request)
  for (const args of [{instruction:'删除文件'}, {task_id:'T1'}, {task_id:'T2'}, {task_id:12}])
    assert.equal((await f.run(args)).ok, false)
  assert.equal((await f.run({}, {...f.agent,ctx:{}})).ok, false)
  assert.equal(f.calls.length, 0)
  assert.equal((await f.run()).ok, true)
  assert.deepEqual(f.calls, [{chatId:'private:123456',userId:'123456',taskId:'T12',instruction:request}])
  assert.equal((await foreground('T1 改排序，T2 不变').run({task_id:'T1'})).ok, false)
  assert.equal((await foreground('短的放前面').run({task_id:'T1'})).ok, false)
  assert.equal((await foreground('短的放前面').run()).ok, true)
  assert.equal((await foreground('t1 短的放前面').run({task_id:'T1'})).ok, false)
  assert.equal((await foreground('请把T1改成短的放前面').run({task_id:'T1'})).ok, true)
  assert.equal((await foreground('请把T1改成短的放前面，同时把T2取消').run()).ok, false)
  assert.equal((await foreground('长'.repeat(501)).run()).ok, false)
  f.bridge.deps.policy.adminUsers = []
  assert.equal((await f.run()).ok, false)
  assert.equal(f.calls.length, 1)
})

test('T06 intercepted correction invalidates a non-Life admin proof before cancellation completes', async () => {
  const f = foreground('短的放前面')
  const proof = f.bridge.captureTrustedAdminTurn(f.agent)
  assert.equal(proof(), true)
  await f.bridge.handleInbound({post_type:'message',message_type:'private',user_id:123456,self_id:900001})
  assert.equal(proof(), false)
  assert.equal((await f.run()).ok, false)
  assert.equal(f.calls.length, 0)
})

function deferred() {
  let resolve
  const promise = new Promise(r=>{resolve=r})
  return {resolve,promise}
}
test('T06 no task injection before preparation/start or during post-idle metering', {timeout:5000}, async t => {
  const origin = {userId:'123456',chatId:'private:123456'}
  const phases = Array.from({length:5},()=>({entered:deferred(),release:deferred()}))
  const at = i => { phases[i].entered.resolve(); return phases[i].release.promise }
  let reads=0, disposed=0
  const received=[]
  const runner = new AsyncTaskRunner({
    adminUsers:[origin.userId], sendToChat:async()=>['1'],
    launchAgent:async()=>({
      sessionId:'bg',prepare:()=>at(0),readPromptTokens:()=>at(reads++===0?1:4),
      start:()=>at(2), whenIdle:()=>at(3),
      followup:async text=>{received.push(text);return true},
      dispose:async()=>{disposed++},
    })
  })
  t.after(async()=>{for(const p of phases)p.release.resolve();await runner.stop()})
  await runner.start()
  const {taskId} = await runner.handleCommand({...origin,text:'/task 生成清单'})
  for (const [i,p] of phases.entries()) {
    await p.entered.promise
    const result = await runner.followup({...origin,taskId,instruction:'排序'+i})
    assert.equal(result.ok, i===3, 'phase '+i)
    p.release.resolve(0)
  }
  await runner.tasks.get(taskId)._done
  assert.deepEqual(received,['排序3'])
  assert.equal(disposed,1)
  assert.equal(runner.active.size,0)
})

test('T06 a trusted turn admits one followup even under concurrent replay', async () => {
  const f = foreground('请把T12放在前面')
  const proof = f.bridge.captureAgreementOwnerTurn(f.agent)
  const results = await Promise.all([f.run(),f.run()])
  assert.equal(results.filter(x=>x.ok).length,1)
  assert.equal(f.calls.length,1)
  assert.equal(proof(),true)
  assert.equal((await f.run()).ok,false)
})

test('T02 foreground usage report remains private and checks live authority before delivery', async()=>{
  const f=foreground('test'), bridge=f.bridge;
  Object.assign(bridge.deps.connection,{connected:true,accountGeneration:1});
  let reads=0,delivered=0,commit;
  bridge.foregroundUsage={summary(scope){
    reads++;assert.deepEqual(scope,{account:'900001',generation:1,chat:'private:123456'});
    return {samples:2,observed:1,unknown:1,totals:{uncachedInputTokens:5,outputTokens:3,cacheReadTokens:0,cacheWriteTokens:0,totalTokens:8}};
  }};
  bridge.sendToChat=async (chat,text,options)=>{
    assert.equal(chat,'private:123456'); assert.match(text,/费用：未知/);
    assert.equal(options.canCommit(),true);commit=options.canCommit;delivered++;
    return ['1'];
  };
  assert.equal(await bridge.sendForegroundUsageReport('group:1','123456'),false);
  assert.equal(await bridge.sendForegroundUsageReport('private:123456','654321'),false);
  assert.equal(await bridge.sendForegroundUsageReport('private:null',null),false);
  assert.equal(reads,0);
  assert.equal(await bridge.sendForegroundUsageReport('private:123456','123456'),true);
  assert.equal(delivered,1);
  bridge.deps.connection.accountGeneration++;
  assert.equal(commit(),false);
  bridge.deps.policy.adminUsers=[];
  assert.equal(await bridge.sendForegroundUsageReport('private:123456','123456'),false);
  assert.equal(reads,1);
});
