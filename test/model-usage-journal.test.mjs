import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,rmSync} from 'node:fs'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {registerHooks} from 'node:module'

const url=new URL('../overlay/dsh-dafeiyu-life/lib/model-invocation-journal.mjs',import.meta.url)
// The npm-only helper modules are not distributed in the overlay.
const helpers=new Map([
  ['./runtime-log-retention.mjs','export const withRuntimeLogLock=(_,fn)=>fn()'],
  ['./state.mjs','export const dayKey=d=>d.toISOString().slice(0,10)'],
  ['./model-failure-diagnostics.mjs','export const modelFailureEvidence=()=>({})'],
])
const hooks=registerHooks({resolve(spec,ctx,next){
  if(ctx.parentURL!==url.href||!helpers.has(spec))return next(spec,ctx)
  return {shortCircuit:true,url:'data:text/javascript,'+encodeURIComponent(helpers.get(spec))}
}})
const {createModelInvocationJournal}=await import(url).finally(()=>hooks.deregister())

test('only disjoint numeric counters survive; missing usage stays unknown', t=>{
  const dataDir=mkdtempSync(join(tmpdir(),'model-usage-'))
  t.after(()=>rmSync(dataDir,{recursive:true,force:true}))
  const original='a'.repeat(16)
  let scope=original
  const journal=createModelInvocationJournal({dataDir,getAccountTag:()=>scope,now:()=>1700000000000})
  const record=data=>journal.record({...data,expectedScope:original})
  assert.equal(journal.dailySummary().usage.coverage,null)
  assert(record({tokenUsage:{inputTokens:1,cacheReadTokens:2,cacheWriteTokens:0,outputTokens:3,
    reasoningTokens:3,prompt:'secret-marker'},reply:'secret-marker'}))
  assert(record({error:Error('secret-marker'),tokenUsage:{inputTokens:-1,outputTokens:0,
    cacheReadTokens:2**53,cacheWriteTokens:'1',totalTokens:9}}))
  assert(record({}))
  assert(record({error:Error('secret-marker')}))
  const rows=journal.recent()
  assert.doesNotMatch(JSON.stringify(rows),/secret-marker|reasoningTokens/)
  assert.equal(rows[0].tokenUsage.totalTokens,6)
  assert.equal(rows[1].tokenUsage.inputTokens,null)
  assert.equal(rows[2].tokenUsage,'not-reported')
  assert.equal(rows[3].usageStatus,'unavailable-before-finish')
  const usage=journal.dailySummary().usage
  assert.equal(usage.coverage,0.5)
  assert.equal(usage.totals.totalTokens,15)
  assert.equal(usage.samples.cacheWriteTokens,1)
  assert.equal(usage.samples.outputTokens,2)
  const summary=journal.dailySummary()
  assert.equal(summary.byScene.unknown.total,4)
  assert.equal(summary.byRoute['unavailable/unavailable'].total,4)
  assert.equal(summary.wrapperDurationMs.count,4)
  assert.equal(summary.wrapperDurationMs.histogram.lt1s,4)
  assert.equal(summary.byScene.unknown.usage.reported,2)
  scope='b'.repeat(16)
  assert.equal(record({tokenUsage:{inputTokens:5}}),false)
  assert.deepEqual(journal.recent(),[])
  assert(journal.record({tokenUsage:{inputTokens:1}}))
  assert.equal(journal.dailySummary().usage.totals.totalTokens,null)
  assert.equal(journal.dailySummary().usage.totals.outputTokens,null)
  assert(journal.record({tokenUsage:{inputTokens:Number.MAX_SAFE_INTEGER}}))
  assert.equal(journal.dailySummary().usage.totals.inputTokens,null)
})

test('group summaries cap cardinality including overflow and reject prototype-sensitive keys', t=>{
  const dataDir=mkdtempSync(join(tmpdir(),'model-usage-groups-'))
  t.after(()=>rmSync(dataDir,{recursive:true,force:true}))
  const journal=createModelInvocationJournal({dataDir,getAccountTag:()=>'c'.repeat(16),now:()=>1700000000000})
  for(let i=0;i<20;i++)assert(journal.record({scene:i===0?'__proto__':'scene-'+i,provider:'provider',model:'model-'+i,tokenUsage:{inputTokens:1}}))
  const summary=journal.dailySummary()
  assert.equal(Object.keys(summary.byRoute).length,12)
  assert.equal(summary.byRoute.other.total,9)
  assert.equal(summary.byScene.other.total,9)
  assert.equal(Object.keys(summary.byScene).length,12)
})

test('memeRules model calls are visible as a distinct daily category', t=>{
  const dataDir=mkdtempSync(join(tmpdir(),'model-usage-meme-'))
  t.after(()=>rmSync(dataDir,{recursive:true,force:true}))
  const journal=createModelInvocationJournal({dataDir,getAccountTag:()=>'d'.repeat(16),now:()=>1700000000000})
  assert(journal.record({scene:'memeRules',trigger:'meme-rules-update',provider:'provider',model:'model',tokenUsage:{inputTokens:7,outputTokens:3}}))
  const summary=journal.dailySummary()
  assert.equal(summary.memeRules,1)
  assert.equal(summary.byScene.memeRules.usage.totals.inputTokens,7)
  assert.equal(summary.byRoute['provider/model'].usage.totals.outputTokens,3)
})

test('invocation IDs are unique and phase timings remain separate, bounded measurements',t=>{
  const dataDir=mkdtempSync(join(tmpdir(),'model-usage-phases-'))
  t.after(()=>rmSync(dataDir,{recursive:true,force:true}))
  const journal=createModelInvocationJournal({dataDir,getAccountTag:()=>'e'.repeat(16),now:()=>1700000000000})
  assert(journal.record({scene:'interaction',provider:'p',model:'m',durationMs:1800,schedulerWaitMs:1200,hostPreparationMs:40,timeToFirstChunkMs:800,providerStreamMs:760}))
  assert(journal.record({scene:'interaction',provider:'p',model:'m',durationMs:900,schedulerWaitMs:0,hostPreparationMs:30,timeToFirstChunkMs:null,providerStreamMs:500}))
  const [second,first]=journal.recent()
  assert.match(first.invocationId,/^[a-f0-9-]{36}$/i)
  assert.match(second.invocationId,/^[a-f0-9-]{36}$/i)
  assert.notEqual(first.invocationId,second.invocationId)
  assert.equal(first.schedulerWaitMs,1200)
  assert.equal(first.hostPreparationMs,40)
  assert.equal(first.timeToFirstChunkMs,800)
  assert.equal(first.providerStreamMs,760)
  assert.equal(second.timeToFirstChunkMs,null)
  const summary=journal.dailySummary()
  assert.deepEqual(summary.phaseTimings.schedulerWaitMs,{samples:2,totalMs:1200,maxMs:1200})
  assert.deepEqual(summary.phaseTimings.providerStreamMs,{samples:2,totalMs:1260,maxMs:760})
  assert(journal.record({schedulerWaitMs:-1,hostPreparationMs:1800001,providerStreamMs:1.5,timeToFirstChunkMs:'bad'}))
  const row=journal.recent()[2]
  assert.equal(row.schedulerWaitMs,null)
  assert.equal(row.hostPreparationMs,null)
  assert.equal(row.providerStreamMs,null)
  assert.equal(row.timeToFirstChunkMs,null)
})
