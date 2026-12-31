// R4-V02-RUNTIME-R2 independent acceptance probe (synthetic account/events, isolated temp dirs).
// Focus: lock recovery residues/PID reuse, persistent gap observability, quarantine history,
// fully evicted writers, empty/unknown/zero semantics, privacy whitelist, summary/reader/export consistency.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { pathToFileURL } from 'node:url'

const [root, outFile] = process.argv.slice(2)
const mod = await import(pathToFileURL(path.join(root,'overlay/dsh-onebot-qq/lib/foreground-usage.js')).href)
const { ForegroundUsageMeter, LEDGER_QUARANTINE_MAX_FILES, LEDGER_QUARANTINE_MAX_BYTES } = mod
const { exportQqForegroundLedger } = await import(pathToFileURL(path.join(root,'scripts/t02-qq-foreground-export.mjs')).href)
const ACCOUNT='synthetic-r2-acceptance'
const TAG=createHash('sha256').update('xiaoman-qq-foreground-v1\0'+ACCOUNT).digest('hex').slice(0,16)
const base=fs.mkdtempSync(path.join(os.tmpdir(),'r2-accept-'))
const out={meta:{node:process.version,platform:process.platform,arch:process.arch},candidate:path.basename(root),cases:{}}
const p=(d)=>{const ld=path.join(d,'qq-foreground-usage'),lk=path.join(d,'qq-foreground-usage-locks');return {ld,lk,cur:path.join(ld,TAG+'.jsonl'),old:path.join(ld,TAG+'.jsonl.old'),lock:path.join(lk,TAG+'.lock'),guard:path.join(lk,TAG+'.lock.reclaim')}}
const dirs=d=>{const x=p(d);fs.mkdirSync(x.ld,{recursive:true});fs.mkdirSync(x.lk,{recursive:true});return x}
const scope={account:ACCOUNT,generation:1,connected:true,session:{id:'S'},agent:{id:'A'}}
function harness(d,{writer='a1b2c3d4',maxFileBytes}={}){
  let v={uncachedInputTokens:10,outputTokens:0,cacheReadTokens:0,cacheWriteTokens:0},clock=1000
  const m=new ForegroundUsageMeter({read:()=>v,now:()=>clock++,dataDir:d,writer,maxFileBytes})
  let seq=0,turn=0
  const runTurn=()=>{turn++;const t0=performance.now();m.observe('c',scope,{seq:++seq,type:'turn/start',data:{turn}});m.observe('c',scope,{seq:++seq,type:'assistant/message',data:{turn,usage:{inputTokens:1}}});v={uncachedInputTokens:v.uncachedInputTokens+5,outputTokens:v.outputTokens+8,cacheReadTokens:v.cacheReadTokens+3,cacheWriteTokens:v.cacheWriteTokens+1};m.observe('c',scope,{seq:++seq,type:'turn/end',data:{turn,reason:{kind:'completed'}}});return Math.round(performance.now()-t0)}
  return {m,runTurn}
}
const ents=p=>fs.existsSync(p)?fs.readdirSync(p):[]
const pickSummary=s=>({state:s.state,reason:s.reason,samples:s.samples,observed:s.observed,unknown:s.unknown,totals:s.totals,gaps:s.gaps,damaged:s.damaged,integrity:s.integrity})
const safeSummary=s=>pickSummary(s)
const safeExport=d=>{try{const e=exportQqForegroundLedger({dataDir:d,account:ACCOUNT});return {ok:true,rows:e.rows.length,state:e.state,gaps:e.gaps,integrity:e.integrity,keys:Object.keys(e),rowKeys:e.rows.length?Object.keys(e.rows[0]):[]}}catch(e){return {ok:false,error:String(e?.message||e)}}}
const view=d=>{const m=new ForegroundUsageMeter({read:()=>null,dataDir:d});let s;try{s=m.retainedSummary({account:ACCOUNT})}catch(e){s={error:String(e?.message||e)}}let rows=[];try{rows=m.retainedRows({account:ACCOUNT})}catch{}const ex=safeExport(d);return {summary:s.error?s:{state:s.state,reason:s.reason,samples:s.samples,observed:s.observed,unknown:s.unknown,totals:s.totals,gaps:s.gaps,damaged:s.damaged,integrity:s.integrity,keys:Object.keys(s)},readerRows:rows.length,export:ex}}
const validRow=o=>({at:'2026-12-30T01:00:00.000Z',accountTag:TAG,generation:1,writer:'aaaa1111',sample:1,coverage:'qq-foreground-projection-delta',status:'observed-delta',outcome:'completed',durationMs:2,usage:{uncachedInputTokens:5,outputTokens:2,cacheReadTokens:0,cacheWriteTokens:0,totalTokens:7},cost:null,costStatus:'price-and-route-unverified',...o})
const writeRaw=(d,text)=>{fs.mkdirSync(p(d).ld,{recursive:true});fs.writeFileSync(p(d).cur,text)}
const writeRows=(d,rows)=>writeRaw(d,rows.map(r=>JSON.stringify(r)).join('\n')+'\n')

// 1. Empty lock file (crash after O_EXCL create before payload write)
{
  const d=path.join(base,'empty-lock');const x=dirs(d);fs.writeFileSync(x.lock,'')
  const h=harness(d);const t1=h.runTurn();const ps1=h.m.persistenceGaps({account:ACCOUNT})
  const h2=harness(d,{writer:'b2c3d4e5'});const t2=h2.runTurn();const ps2=h2.m.persistenceGaps({account:ACCOUNT})
  out.cases.emptyLock={turnMs:[t1,t2],persistence:[ps1,ps2],ledgerExists:fs.existsSync(x.cur),lockExists:fs.existsSync(x.lock),lockBytes:fs.statSync(x.lock).size,lockDirEntries:ents(x.lk),restart:view(d)}
}
// 2. Malformed/truncated JSON lock
{
  const d=path.join(base,'malformed-lock');const x=dirs(d);fs.writeFileSync(x.lock,'{"pid":1234,"token":"ab')
  const h=harness(d);const t=h.runTurn();
  out.cases.malformedLock={turnMs:t,persistence:h.m.persistenceGaps({account:ACCOUNT}),lockExists:fs.existsSync(x.lock),lockBytes:fs.statSync(x.lock).size,ledgerExists:fs.existsSync(x.cur),restart:view(d)}
}
// 3. Dead-PID lock + stale .reclaim guards (JSON dead pid / empty / hardlink)
{
  for(const kind of ['json','empty','hardlink']){
    const d=path.join(base,'guard-'+kind);const x=dirs(d)
    const h0=harness(d,{writer:'11112222'});h0.runTurn()
    fs.writeFileSync(x.lock,JSON.stringify({pid:2147483647,token:'b'.repeat(32),at:1}))
    let outside=null
    if(kind==='json') fs.writeFileSync(x.guard,JSON.stringify({pid:2147483647,token:'c'.repeat(32)}))
    else if(kind==='empty') fs.writeFileSync(x.guard,'')
    else { outside=path.join(d,'outside-guard.txt'); fs.writeFileSync(outside,'OUTSIDE_GUARD_KEEP'); fs.linkSync(outside,x.guard) }
    const h=harness(d,{writer:'33334444'});const t1=h.runTurn();const t2=h.runTurn()
    out.cases['staleGuard_'+kind]={turnMs:[t1,t2],persistence:h.m.persistenceGaps({account:ACCOUNT}),lockStillExists:fs.existsSync(x.lock),guardStillExists:fs.existsSync(x.guard),lockDirEntries:ents(x.lk),outsideUnchanged:outside?fs.readFileSync(outside,'utf8')==='OUTSIDE_GUARD_KEEP':null,restart:view(d)}
  }
}
// 4. PID reuse simulation: lock records current live PID with ancient timestamp
{
  const d=path.join(base,'pid-reuse');const x=dirs(d)
  const h0=harness(d,{writer:'11112222'});h0.runTurn()
  fs.writeFileSync(x.lock,JSON.stringify({pid:process.pid,token:'e'.repeat(32),at:1}))
  const h=harness(d,{writer:'55556666'});const t=h.runTurn()
  out.cases.pidReuseLiveOwner={turnMs:t,persistence:h.m.persistenceGaps({account:ACCOUNT}),lockStillExists:fs.existsSync(x.lock),lockContentPreserved:fs.readFileSync(x.lock,'utf8'),restart:view(d)}
}
// 5. Positive: real dead child PID lock recovery (JSON + legacy)
{
  const dead=spawnSync(process.execPath,['-e','']).pid
  for(const kind of ['json','legacy']){
    const d=path.join(base,'dead-'+kind);const x=dirs(d)
    fs.writeFileSync(x.lock,kind==='json'?JSON.stringify({pid:dead,token:'f'.repeat(32),at:1}):String(dead))
    const h=harness(d);const t=h.runTurn()
    out.cases['deadPidRecovery_'+kind]={turnMs:t,deadPidAlive:(()=>{try{process.kill(dead,0);return true}catch{return false}})(),persistence:h.m.persistenceGaps({account:ACCOUNT}),lockDirEntries:ents(x.lk),restart:view(d)}
  }
}
// 6. Skipped write after existing row invisible after restart
{
  const d=path.join(base,'skip-tail');const x=dirs(d)
  const h0=harness(d,{writer:'a2a2a2a2'});h0.runTurn()
  fs.writeFileSync(x.lock,JSON.stringify({pid:process.pid,token:'9'.repeat(32),at:1}))
  const h=harness(d,{writer:'b3b3b3b3'});const t=h.runTurn();const during=h.m.persistenceGaps({account:ACCOUNT})
  out.cases.skippedWriteRestart={turnMs:t,persistenceDuring:during,actualLostSamples:1,afterRestart:view(d)}
}
// 7. Window eviction fully drops writer aaaaaaaa (1 row) while retaining bbbbbbbb:2,3
{
  const d=path.join(base,'window-evict')
  const hA=harness(d,{writer:'aaaaaaaa',maxFileBytes:400});hA.runTurn()
  const hB=harness(d,{writer:'bbbbbbbb',maxFileBytes:400});hB.runTurn();hB.runTurn();hB.runTurn()
  const rows=new ForegroundUsageMeter({read:()=>null,dataDir:d}).retainedRows({account:ACCOUNT})
  const writers=[...new Set(rows.map(r=>r.writer))]
  const st=view(d)
  out.cases.windowEviction={actualTurnsWritten:4,retainedRows:rows.length,retainedSamples:rows.map(r=>r.writer+':'+r.sample),writersRetained:writers,writerAaaaaaaaaPresent:writers.includes('aaaaaaaa'),gapsReported:st.summary.gaps,actualMissingSamples:4-rows.length,windowComplete:st.summary.gaps.windowComplete,restart:st}
}
// 8. Quarantine bounds + missing history after pruning
{
  const d=path.join(base,'quarantine');const x=dirs(d);const h=harness(d,{writer:'11112222',maxFileBytes:200});h.runTurn()
  const PAY=2*1024*1024,rounds=[]
  for(let i=0;i<4;i++){
    if(fs.existsSync(x.old))fs.rmSync(x.old,{recursive:true,force:true})
    fs.mkdirSync(x.old,{recursive:true});fs.writeFileSync(path.join(x.old,'keep.bin'),Buffer.alloc(PAY,0x41+i))
    h.runTurn()
    const names=fs.readdirSync(x.ld).filter(n=>n.includes('.quarantine-'))
    const bytes=names.reduce((n,name)=>{const walk=q=>{const s=fs.lstatSync(q);if(s.isDirectory()){for(const c of fs.readdirSync(q))walk(path.join(q,c))}else if(s.isFile())n+=s.size};walk(path.join(x.ld,name));return n},0)
    rounds.push({round:i+1,quarantineFiles:names.length,quarantineBytes:bytes,names})
  }
  const st=view(d)
  out.cases.quarantineBoundsHistory={limits:{files:LEDGER_QUARANTINE_MAX_FILES,bytes:LEDGER_QUARANTINE_MAX_BYTES},payloadEach:PAY,rounds,restart:st,historyVisible:JSON.stringify(st).includes('quarantineHistory')||JSON.stringify(st).includes('prunedQuarantine'),stateKeys:st.summary.keys,exportKeys:st.export.keys}
}
// 9. Semantics matrix: empty/blank/unknown/zero/missing/damaged/extra fields
{
  const cases={}
  const add=(name,fn)=>{const d=path.join(base,'sem-'+name);fn(d);cases[name]=view(d)}
  add('missing',()=>{})
  add('emptyFile',d=>writeRaw(d,''))
  add('blankFile',d=>writeRaw(d,'\n\n'))
  add('unknownOnly',d=>writeRows(d,[validRow({status:'usage-not-reported',usage:null})]))
  add('actualZero',d=>writeRows(d,[validRow({usage:{uncachedInputTokens:0,outputTokens:0,cacheReadTokens:0,cacheWriteTokens:0,totalTokens:0}})]))
  add('tornTail',d=>{fs.mkdirSync(p(d).ld,{recursive:true});fs.writeFileSync(p(d).cur,JSON.stringify(validRow())+'\n'+JSON.stringify(validRow({sample:2})).slice(0,20))})
  add('damagedJson',d=>writeRaw(d,JSON.stringify(validRow())+'\nbroken\n'))
  add('ledgerDirJunction',d=>{const t=path.join(base,'jtarget');fs.mkdirSync(t,{recursive:true});fs.mkdirSync(d,{recursive:true});fs.symlinkSync(t,p(d).ld,'junction')})
  add('lockDirJunction',d=>{writeRows(d,[validRow()]);const t=path.join(base,'jtarget2');fs.mkdirSync(t,{recursive:true});fs.symlinkSync(t,p(d).lk,'junction')})
  const dirty=validRow({extraTop:'PRIVATE_CANARY',usage:{...validRow().usage,raw:'PRIVATE_CANARY'}})
  const d=path.join(base,'sem-extra');writeRows(d,[dirty]);cases.extraFields=view(d);cases.extraFields.canaryInReaderSummaryExport=JSON.stringify(view(d)).includes('PRIVATE_CANARY')
  out.cases.semanticsMatrix=cases
}
// 10. Dead PID lock with existing ledger row: allowed lock + summary/export consistency
{
  const d=path.join(base,'consistency');const x=dirs(d)
  const h=harness(d,{writer:'77778888'});h.runTurn();h.runTurn()
  const m=new ForegroundUsageMeter({read:()=>null,dataDir:d});const s=m.retainedSummary({account:ACCOUNT});const rows=m.retainedRows({account:ACCOUNT});const ex=safeExport(d)
  out.cases.consistency={summarySamples:s.samples,readerRows:rows.length,exportRows:ex.rows,state:s.state,exportState:ex.state,gapsEqual:JSON.stringify(s.gaps)===JSON.stringify(ex.gaps),quarantineEqual:s.integrity.quarantinedFiles===ex.integrity.quarantinedFiles&&s.integrity.quarantinedBytes===ex.integrity.quarantinedBytes,summaryKeys:Object.keys(s),exportKeys:ex.keys,rowKeys:ex.rowKeys}
}
fs.rmSync(base,{recursive:true,force:true})
const text=JSON.stringify(out,null,2)+'\n'
if(outFile)fs.writeFileSync(outFile,text)
console.log('probe-acceptance done',Object.keys(out.cases).length,'cases')
