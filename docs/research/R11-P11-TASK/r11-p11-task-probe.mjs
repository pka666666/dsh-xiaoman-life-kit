// R11-P11-TASK: synthetic contract probe ONLY; not an executor or production integration.
// node --test ./r11-p11-task-probe.mjs
// Optional: XM_COMPARE_ROOT=<checkout #37 or #56> enables an observation of actual baseline.
import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { pathToFileURL } from 'node:url'
const digest = x => createHash('sha256').update(JSON.stringify(x)).digest('hex')
const hashBytes = x => createHash('sha256').update(x).digest('hex')
const defs = { read: { deps: [], keys: ['source'] }, sort: { deps: ['read'], keys: ['order'] },
  render: { deps: ['sort'], keys: ['format'] }, label: { deps: [], keys: ['label'] } }
const make = () => ({owner:'fake-A', account:'fake-bot', workspace:'fixture-A', rev:1,
  inputs:{source:'synthetic',order:'long-first',format:'txt'}, steps:{}, effects:{},
  cancelled:false, delivery:'pending', questions:0})
const authority = (t, ctx) => !t.cancelled && ctx.admins.includes(ctx.actor) &&
  ctx.actor===t.owner && ctx.account===t.account && ctx.workspace===t.workspace
const ctx = () => ({actor:'fake-A',admins:['fake-A','fake-B'],account:'fake-bot',workspace:'fixture-A'})
function basis(t,id) {
  const d=defs[id]
  return digest([d.keys.map(k=>t.inputs[k]??null),d.deps.map(k=>t.steps[k]?.evidence??null)])
}
function ready(t,id) {
  const d=defs[id]
  return d.keys.every(k=>t.inputs[k]!==undefined) && d.deps.every(k=>t.steps[k]?.status==='verified')
}
function ticket(t,id,c) {
  assert.ok(authority(t,c)); assert.ok(ready(t,id))
  return {id,rev:t.rev,basis:basis(t,id)}
}
function commit(t,a,c,evidence) {
  // In production this must be a fence at actual effect boundary, not just a callback.
  if(!authority(t,c)||a.rev!==t.rev||a.basis!==basis(t,a.id)||!ready(t,a.id)||!evidence)return false
  t.steps[a.id]={status:'verified',basis:a.basis,evidence}
  return true
}
function revise(t,patch) {
  const changed=new Set(Object.keys(patch).filter(k=>t.inputs[k]!==patch[k]))
  if(!changed.size)return []
  Object.assign(t.inputs,patch); t.rev++
  const invalid=new Set()
  for(const [id,d] of Object.entries(defs))if(d.keys.some(k=>changed.has(k)))invalid.add(id)
  for(let growing=true;growing;){growing=false;for(const [id,d] of Object.entries(defs))
    if(!invalid.has(id)&&d.deps.some(k=>invalid.has(k))){invalid.add(id);growing=true}}
  for(const id of invalid)delete t.steps[id]
  return [...invalid]
}
const verify=(t,id,c)=>commit(t,ticket(t,id,c),c,'sha-'+id+'-'+basis(t,id))
function complete(t){return Object.keys(defs).every(id=>t.steps[id]?.status==='verified'&&t.steps[id].basis===basis(t,id))}
function claim(t,a,c,key){
  if(!authority(t,c)||a.rev!==t.rev||!ready(t,a.id)||a.basis!==basis(t,a.id)||t.effects[key])return false
  t.effects[key]={status:'unknown',rev:a.rev,basis:a.basis}; return true
}
// Structured allowlist for this fixture only. Not an arbitrary Markdown sanitizer.
function skill(input){
  const permitted=new Set(['name','description','steps'])
  if(Object.keys(input).some(k=>!permitted.has(k)))throw Error('unexpected field')
  if(input.name!=='sort-fixture'||input.description!=='sort current inputs'||
    JSON.stringify(input.steps)!==JSON.stringify(['read-current-source','sort-current-order','verify-output']))throw Error('requires review')
  return structuredClone(input)
}
test('S12: missing required input does not block independent steps; only dependency descendants invalidated',()=>{
  const t=make(),c=ctx()
  assert.equal(ready(t,'label'),false)
  t.questions++; assert.equal(verify(t,'read',c),true)
  assert.equal(verify(t,'sort',c),true); const old=ticket(t,'render',c)
  const read=t.steps.read.evidence
  assert.deepEqual(revise(t,{order:'short-first'}),['sort','render'])
  assert.equal(t.steps.read.evidence,read); assert.equal(commit(t,old,c,'old'),false)
  assert.equal(verify(t,'sort',c),true); assert.equal(verify(t,'render',c),true)
  assert.equal(complete(t),false); assert.equal(t.questions,1)
  revise(t,{label:'new'}); assert.equal(verify(t,'label',c),true); assert.equal(complete(t),true)
})
test('unrelated completed evidence persists, unchanged instruction is a no-op; tool failure is not success',()=>{
  const t=make(),c=ctx(); revise(t,{label:'label'}); verify(t,'read',c);verify(t,'label',c)
  const old=t.steps.label; const a=ticket(t,'sort',c)
  assert.equal(commit(t,a,c,null),false); assert.equal(ready(t,'render'),false)
  assert.deepEqual(revise(t,{order:'short-first'}),['sort','render']);assert.deepEqual(t.steps.label,old)
  const rev=t.rev;assert.deepEqual(revise(t,{order:'short-first'}),[]);assert.equal(t.rev,rev)
  verify(t,'sort',c); verify(t,'render',c);assert.equal(complete(t),true)
})
test('S12: late, revoked, wrong-account and borrowed tickets cannot commit; cancellation does not undo effects',()=>{
  const t=make(),c=ctx();const a=ticket(t,'read',c)
  assert.equal(commit(t,a,{...c,actor:'fake-B'},'e'),false)
  assert.equal(commit(t,a,{...c,admins:[]},'e'),false)
  assert.equal(commit(t,a,{...c,account:'other'},'e'),false)
  assert.equal(commit(t,a,{...c,workspace:'other'},'e'),false)
  assert.equal(commit(t,a,c,'e'),true); t.cancelled=true
  assert.equal(claim(t,a,c,'late'),false);assert.equal(t.steps.read.evidence,'e')
})
test('S12: asynchronous work yields to chat, cancellation requires worker cooperation and quiescence',async()=>{
  const t=make(),c=ctx(),a=ticket(t,'read',c);const ctl=new AbortController()
  let release,executed=0,chat=0
  const hold=new Promise(r=>release=r)
  const worker=(async()=>{await hold;if(!ctl.signal.aborted&&commit(t,a,c,'e'))executed++})()
  await Promise.resolve().then(()=>chat++)
  assert.equal(chat,1);t.cancelled=true;ctl.abort();release();await worker
  assert.equal(executed,0)
})
test('unknown outcome recovery: actual synthetic artifact hash, no replay and separate delivery',async()=>{
  const dir=await mkdtemp(join(tmpdir(),'xm-r11-p11-'))
  try {
    let t=make();const c=ctx();verify(t,'read',c);verify(t,'sort',c)
    const a=ticket(t,'render',c);const key='render:'+a.basis
    const out=join(dir,'synthetic.txt'), ledger=join(dir,'ledger.json')
    const expected=hashBytes('fixture-output')
    assert.equal(claim(t,a,c,key),true)
    await writeFile(ledger,JSON.stringify(t));await writeFile(out,'fixture-output',{flag:'wx'})
    // crash after effect, prior to result settlement; restart with stored UNKNOWN claim.
    t=JSON.parse(await readFile(ledger,'utf8'))
    assert.equal(t.effects[key].status,'unknown');assert.equal(claim(t,a,c,key),false)
    const observed=hashBytes(await readFile(out));assert.equal(observed,expected)
    assert.equal(commit(t,a,c,observed),true);t.effects[key].status='verified'
    t.delivery='unknown';assert.equal(t.steps.render.evidence,expected)
    assert.equal(claim(t,a,c,key),false)
    // wrong hash cannot be proof; no blind retry even if absent or mismatched.
    await writeFile(out,'changed');assert.notEqual(hashBytes(await readFile(out)),expected)
    assert.equal(claim(t,a,c,key),false)
  }finally{await rm(dir,{recursive:true,force:true})}
})
test('S13: reusable method only, fresh owner/workspace/permission and no previous evidence',()=>{
  const reusable=skill({name:'sort-fixture',description:'sort current inputs',steps:['read-current-source','sort-current-order','verify-output']})
  assert.throws(()=>skill({...reusable,owner:'fake-A'}))
  assert.throws(()=>skill({...reusable,description:'private fixture-A path'}))
  assert.throws(()=>skill({...reusable,steps:['run-old-credential']}))
  const fresh=make();fresh.owner='fake-B';fresh.workspace='fixture-B'
  const freshCtx={actor:'fake-B',admins:['fake-A','fake-B'],account:'fake-bot',workspace:'fixture-B'}
  assert.equal(authority(fresh,ctx()),false);assert.equal(authority(fresh,freshCtx),true)
  assert.equal(complete(fresh),false);assert.equal(commit(fresh,ticket(fresh,'read',freshCtx),{...freshCtx,admins:[]},'old'),false)
})
test('observed baseline gap: idle with no actual tool/result still stores completed', {skip:!process.env.XM_COMPARE_ROOT},async()=>{
  const root=process.env.XM_COMPARE_ROOT
  const {AsyncTaskRunner}=await import(pathToFileURL(join(root,'overlay/dsh-onebot-qq/lib/async-task-runner.js')).href)
  let launched=0;const notices=[]
  const runner=new AsyncTaskRunner({adminUsers:['123456'],getAccountId:()=> 'fake-bot',
    sendToChat:async(_id,text)=>{notices.push(text);return ['fake-msg']},log:()=>{},
    settings:{enabled:true,maxConcurrent:2},launchAgent:async()=>{launched++;return {
      sessionId:'fake-session',start:async()=>{},whenIdle:async()=>{},dispose:async()=>{},cancel:async()=>{}
    }}})
  try{
    await runner.start();const accepted=await runner.handleCommand({chatId:'private:123456',userId:'123456',text:'/task 生成并验证合成清单'})
    assert.equal(accepted.ok,true)
    const t=runner.tasks.get(accepted.taskId)
    for(let i=0;i<100&&t.status!=='completed';i++)await new Promise(r=>setTimeout(r,5))
    await t._done
    assert.equal(launched,1);assert.equal(t.toolCalls,0);assert.equal(t.status,'completed')
    assert.match(t.result,/模型没有返回可见文本/)
    // PASS here means the counterexample reproduced, not T11 acceptance.
  }finally{await runner.stop()}
})

