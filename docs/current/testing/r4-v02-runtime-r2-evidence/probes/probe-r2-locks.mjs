// Independent R4-V02-RUNTIME-R2 probe: lock recovery residues, PID reuse, crash recovery.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawn, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { pathToFileURL } from 'node:url'

const [root, outFile] = process.argv.slice(2)
const { ForegroundUsageMeter } = await import(pathToFileURL(path.join(root,'overlay/dsh-onebot-qq/lib/foreground-usage.js')).href)
const { exportQqForegroundLedger } = await import(pathToFileURL(path.join(root,'scripts/t02-qq-foreground-export.mjs')).href)
const ACCOUNT='synthetic-r2-lock'
const TAG=createHash('sha256').update('xiaoman-qq-foreground-v1\0'+ACCOUNT).digest('hex').slice(0,16)
const base=fs.mkdtempSync(path.join(os.tmpdir(),'r2-lock-'))
const out={meta:{node:process.version,platform:process.platform,osRelease:os.release()},cases:{}}
const dirs=d=>{const ld=path.join(d,'qq-foreground-usage'),lk=path.join(d,'qq-foreground-usage-locks');fs.mkdirSync(ld,{recursive:true});fs.mkdirSync(lk,{recursive:true});return {ld,lk,cur:path.join(ld,TAG+'.jsonl'),prev:path.join(ld,TAG+'.jsonl.old'),lock:path.join(lk,TAG+'.lock'),guard:path.join(lk,TAG+'.lock.reclaim')}}
const scope={account:ACCOUNT,generation:1,connected:true,session:{id:'S'},agent:{id:'A'}}
function harness(d,{writer='a1b2c3d4',maxFileBytes}={}){
  let v={uncachedInputTokens:10,outputTokens:0,cacheReadTokens:0,cacheWriteTokens:0},clock=1000
  const m=new ForegroundUsageMeter({read:()=>v,now:()=>clock++,dataDir:d,writer,maxFileBytes})
  let seq=0,turn=0
  const runTurn=()=>{turn++;const t0=performance.now();m.observe('c',scope,{seq:++seq,type:'turn/start',data:{turn}});m.observe('c',scope,{seq:++seq,type:'assistant/message',data:{turn,usage:{inputTokens:1}}});v={uncachedInputTokens:v.uncachedInputTokens+5,outputTokens:v.outputTokens+8,cacheReadTokens:v.cacheReadTokens+3,cacheWriteTokens:v.cacheWriteTokens+1};m.observe('c',scope,{seq:++seq,type:'turn/end',data:{turn,reason:{kind:'completed'}}});return Math.round(performance.now()-t0)}
  return {m,runTurn}
}
const safeSummary=s=>({state:s.state,reason:s.reason,samples:s.samples,observed:s.observed,unknown:s.unknown,totals:s.totals,gaps:s.gaps,damaged:s.damaged,integrity:s.integrity})
const safeExport=d=>{try{const e=exportQqForegroundLedger({dataDir:d,account:ACCOUNT});return {ok:true,rows:e.rows.length,state:e.state,gaps:e.gaps,integrity:e.integrity,keys:Object.keys(e)}}catch(e){return {ok:false,error:String(e?.message||e)}}}
const entries=p=>fs.existsSync(p)?fs.readdirSync(p):[]

// 1. Empty lock file (crash between O_EXCL create and payload write)
{
  const d=path.join(base,'empty-lock');const p=dirs(d);fs.writeFileSync(p.lock,'')
  const h=harness(d);const ms=h.runTurn();const after=harness(d);const ms2=after.runTurn()
  out.cases.emptyLockFile={firstTurnMs:ms,secondFreshMeterTurnMs:ms2,persistenceFirst:h.m.persistenceGaps({account:ACCOUNT}),persistenceSecond:after.m.persistenceGaps({account:ACCOUNT}),memoryRowsFirst:h.m.snapshot(scope).length,ledgerExists:fs.existsSync(p.cur),lockExists:fs.existsSync(p.lock),lockBytes:fs.lstatSync(p.lock).size,summaryRestart:safeSummary(h.m.retainedSummary({account:ACCOUNT})),exportRestart:safeExport(d),lockDirEntries:entries(p.lk)}
}
// 2. Malformed / partial JSON lock file
{
  const d=path.join(base,'malformed-lock');const p=dirs(d);fs.writeFileSync(p.lock,'{"pid":1234,"token":"ab')
  const h=harness(d);const ms=h.runTurn()
  out.cases.malformedLock={turnMs:ms,persistence:h.m.persistenceGaps({account:ACCOUNT}),lockStillExists:fs.existsSync(p.lock),lockContentPreserved:fs.readFileSync(p.lock,'utf8'),ledgerExists:fs.existsSync(p.cur),summary:safeSummary(h.m.retainedSummary({account:ACCOUNT})),export:safeExport(d)}
}
// 3. Stale dead-PID lock + crashed reclaim guard residue (guard blocks reclamation forever)
{
  const d=path.join(base,'guard-residue');const p=dirs(d)
  const h0=harness(d);h0.runTurn()
  const before=safeSummary(h0.m.retainedSummary({account:ACCOUNT}))
  fs.writeFileSync(p.lock,JSON.stringify({pid:2147483647,token:'b'.repeat(32),at:1}))
  fs.writeFileSync(p.guard,JSON.stringify({pid:2147483647,token:'c'.repeat(32)}))
  const h=harness(d,{writer:'bbbb2222'});const ms1=h.runTurn();const ms2=h.runTurn()
  const s=h.m.retainedSummary({account:ACCOUNT})
  // new process restart view
  const h2=harness(d,{writer:'cccc3333'});const ms3=h2.runTurn()
  out.cases.staleGuardResidue={before:safeSummary(before),turnMs:[ms1,ms2,ms3],persistence:h.m.persistenceGaps({account:ACCOUNT}),persistenceRestart:h2.m.persistenceGaps({account:ACCOUNT}),lockStillExists:fs.existsSync(p.lock),guardStillExists:fs.existsSync(p.guard),guardBytes:fs.lstatSync(p.guard).size,ledgerRows:h0.m.retainedSummary({account:ACCOUNT}).samples,summaryRestart:safeSummary(s),exportRestart:safeExport(d),lockDirEntries:entries(p.lk)}
}
// 3b. Stale dead-PID lock + EMPTY guard residue (crash before guard payload write)
{
  const d=path.join(base,'guard-empty');const p=dirs(d)
  const h0=harness(d);h0.runTurn()
  fs.writeFileSync(p.lock,JSON.stringify({pid:2147483647,token:'d'.repeat(32),at:1}))
  fs.writeFileSync(p.guard,'')
  const h=harness(d,{writer:'dddd4444'});const ms=h.runTurn()
  out.cases.emptyGuardResidue={turnMs:ms,persistence:h.m.persistenceGaps({account:ACCOUNT}),lockStillExists:fs.existsSync(p.lock),guardStillExists:fs.existsSync(p.guard),summary:safeSummary(h.m.retainedSummary({account:ACCOUNT})),export:safeExport(d)}
}
// 4. PID reuse simulation: dead owner PID reused by a currently-live process -> stale lock never reclaimed
{
  const d=path.join(base,'pid-reuse');const p=dirs(d)
  const h0=harness(d);h0.runTurn()
  // current live PID with ancient timestamp; represents a lock left by a dead process whose PID was reused
  fs.writeFileSync(p.lock,JSON.stringify({pid:process.pid,token:'e'.repeat(32),at:1}))
  const h=harness(d,{writer:'eeee5555'});const ms=h.runTurn()
  out.cases.pidReuseLiveOwner={turnMs:ms,persistence:h.m.persistenceGaps({account:ACCOUNT}),lockStillExists:fs.existsSync(p.lock),summary:safeSummary(h.m.retainedSummary({account:ACCOUNT})),export:safeExport(d)}
}
// 5. Dead PID recovery positive (real dead child PID, JSON lock and legacy lock)
{
  const dead=spawnSync(process.execPath,['-e','']).pid
  for(const kind of ['json','legacy']){
    const d=path.join(base,'dead-'+kind);const p=dirs(d)
    const content=kind==='json'?JSON.stringify({pid:dead,token:'f'.repeat(32),at:1}):String(dead)
    fs.writeFileSync(p.lock,content)
    const h=harness(d);const ms=h.runTurn()
    out.cases['deadPidRecovery_'+kind]={deadChildPid:dead,deadPidAlive:(()=>{try{process.kill(dead,0);return true}catch{return false}})(),turnMs:ms,persistence:h.m.persistenceGaps({account:ACCOUNT}),lockDirEntries:entries(p.lk),summary:safeSummary(h.m.retainedSummary({account:ACCOUNT})),export:safeExport(d)}
  }
}
// 6. Real SIGKILL loop writer after rows exist, then recovery
{
  const d=path.join(base,'kill-recover');const p=dirs(d)
  const worker=path.join(base,'worker-kill.mjs')
  fs.writeFileSync(worker,`import {ForegroundUsageMeter} from ${JSON.stringify(pathToFileURL(path.join(root,'overlay/dsh-onebot-qq/lib/foreground-usage.js')).href)};\nconst [dataDir,account,writer]=process.argv.slice(2);const scope={account,generation:1,connected:true,session:{id:'S'},agent:{id:'A'}};let v={uncachedInputTokens:0,outputTokens:0,cacheReadTokens:0,cacheWriteTokens:0},clock=1000,seq=0,turn=0;const m=new ForegroundUsageMeter({read:()=>v,now:()=>clock++,dataDir,writer});for(;;){turn++;m.observe('c',scope,{seq:++seq,type:'turn/start',data:{turn}});m.observe('c',scope,{seq:++seq,type:'assistant/message',data:{turn,usage:{inputTokens:1}}});v={uncachedInputTokens:v.uncachedInputTokens+1,outputTokens:v.outputTokens+2,cacheReadTokens:0,cacheWriteTokens:0};m.observe('c',scope,{seq:++seq,type:'turn/end',data:{turn,reason:{kind:'completed'}}})}\n`)
  const rounds=[]
  for(let r=0;r<4;r++){
    fs.rmSync(d,{recursive:true,force:true});const pp=dirs(d)
    const child=spawn(process.execPath,[worker,d,ACCOUNT,'7777'+String(r).repeat(4)],{stdio:['ignore','ignore','pipe']})
    const deadline=Date.now()+8000;let lines=0,size=0
    while(Date.now()<deadline){const st=fs.lstatSync(pp.cur,{throwIfNoEntry:false});if(st&&st.size>800){const raw=fs.readFileSync(pp.cur,'utf8');lines=raw.split('\n').filter(Boolean).length;if(lines>=3){size=st.size;break}}await new Promise(r=>setTimeout(r,10))}
    // let the worker enter further writes, then kill abruptly
    await new Promise(r=>setTimeout(r, r%2?0:7))
    const exited=new Promise(r=>{if(child.exitCode!==null||child.signalCode!==null)return r();child.once('exit',r);setTimeout(()=>{try{child.kill('SIGKILL')}catch{};r()},3000)});spawnSync('taskkill',['/PID',String(child.pid),'/F','/T'],{stdio:'ignore'});await exited
    const lockFilesAfterKill=entries(pp.lk)
    const lockContent=lockFilesAfterKill.length===1?fs.readFileSync(path.join(pp.lk,lockFilesAfterKill[0]),'utf8').slice(0,200):null
    const pre=fs.existsSync(pp.cur)?fs.readFileSync(pp.cur,'utf8').split('\n').filter(Boolean).length:0
    const h=harness(d,{writer:'8888000'+r});const ms=h.runTurn();const s=h.m.retainedSummary({account:ACCOUNT})
    rounds.push({round:r,linesBeforeKill:lines,sizeBeforeKill:size,lockFilesAfterKill,lockContentAfterKill:lockContent,preRecoveryLines:pre,recoveryTurnMs:ms,lockDirEntriesAfter:entries(pp.lk),guardExistsAfter:fs.existsSync(pp.guard),summary:{samples:s.samples,observed:s.observed,damaged:s.damaged,gaps:s.gaps,integrity:s.integrity},persistence:h.m.persistenceGaps({account:ACCOUNT}),export:safeExport(d)})
  }
  out.cases.sigkillRecovery=rounds
}
fs.rmSync(base,{recursive:true,force:true})
const text=JSON.stringify(out,null,2)+'\n'
if(outFile)fs.writeFileSync(outFile,text)
console.log(text.slice(0,1000))
