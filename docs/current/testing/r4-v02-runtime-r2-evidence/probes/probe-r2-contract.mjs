// Independent R2 probe: quarantine bounds/history, semantics, window eviction, summary/reader/export contract.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { pathToFileURL } from 'node:url'

const [root, outFile] = process.argv.slice(2)
const mod = await import(pathToFileURL(path.join(root,'overlay/dsh-onebot-qq/lib/foreground-usage.js')).href)
const { ForegroundUsageMeter, parseStoredRow, LEDGER_QUARANTINE_MAX_FILES, LEDGER_QUARANTINE_MAX_BYTES } = mod
const { exportQqForegroundLedger } = await import(pathToFileURL(path.join(root,'scripts/t02-qq-foreground-export.mjs')).href)
const ACCOUNT='synthetic-r2-contract'
const TAG=createHash('sha256').update('xiaoman-qq-foreground-v1\0'+ACCOUNT).digest('hex').slice(0,16)
const base=fs.mkdtempSync(path.join(os.tmpdir(),'r2-contract-'))
const out={meta:{node:process.version,platform:process.platform,osRelease:os.release()},cases:{}}
const ledgerDir=d=>path.join(d,'qq-foreground-usage')
const lockDir=d=>path.join(d,'qq-foreground-usage-locks')
const curFile=d=>path.join(ledgerDir(d),TAG+'.jsonl')
const oldFile=d=>curFile(d)+'.old'
const lockFile=d=>path.join(lockDir(d),TAG+'.lock')
const tmp=name=>fs.mkdtempSync(path.join(base,'t-'+name+'-'))
const scope={account:ACCOUNT,generation:1,connected:true,session:{id:'S'},agent:{id:'A'}}
function harness(d,{writer='a1b2c3d4',maxFileBytes}={}){
  let v={uncachedInputTokens:10,outputTokens:0,cacheReadTokens:0,cacheWriteTokens:0},clock=1000
  const m=new ForegroundUsageMeter({read:()=>v,now:()=>clock++,dataDir:d,writer,maxFileBytes})
  let seq=0,turn=0
  const runTurn=()=>{turn++;const t0=performance.now();m.observe('c',scope,{seq:++seq,type:'turn/start',data:{turn}});m.observe('c',scope,{seq:++seq,type:'assistant/message',data:{turn,usage:{inputTokens:1}}});v={uncachedInputTokens:v.uncachedInputTokens+5,outputTokens:v.outputTokens+8,cacheReadTokens:v.cacheReadTokens+3,cacheWriteTokens:v.cacheWriteTokens+1};m.observe('c',scope,{seq:++seq,type:'turn/end',data:{turn,reason:{kind:'completed'}}});return Math.round(performance.now()-t0)}
  return {m,runTurn}
}
function validRow(overrides={}){
  return {at:'2026-12-30T01:00:00.000Z',accountTag:TAG,generation:1,writer:'aaaa1111',sample:1,coverage:'qq-foreground-projection-delta',status:'observed-delta',outcome:'completed',durationMs:2,usage:{uncachedInputTokens:5,outputTokens:2,cacheReadTokens:0,cacheWriteTokens:0,totalTokens:7},cost:null,costStatus:'price-and-route-unverified',...overrides}
}
const writeRaw=(d,text)=>{fs.mkdirSync(ledgerDir(d),{recursive:true});fs.writeFileSync(curFile(d),text)}
const writeRows=(d,rows)=>writeRaw(d,rows.map(r=>JSON.stringify(r)).join('\n')+'\n')
function snapshotState(d){
  const m=new ForegroundUsageMeter({read:()=>null,dataDir:d})
  let summary=null,reader=null,exportRes=null
  try{summary=m.retainedSummary({account:ACCOUNT})}catch(e){summary={error:String(e?.message||e)}}
  try{const rows=m.retainedRows({account:ACCOUNT});reader={rows:rows.length,keys:rows.length?Object.keys(rows[0]).sort():[],usageKeys:rows.length&&rows[0].usage?Object.keys(rows[0].usage).sort():[]}}catch(e){reader={error:String(e?.message||e)}}
  try{const e=exportQqForegroundLedger({dataDir:d,account:ACCOUNT});exportRes={ok:true,state:e.state,rows:e.rows.length,gaps:e.gaps,integrity:e.integrity,keys:Object.keys(e),note:e.note,coverageBoundary:e.coverageBoundary,rowObserved:e.rows.filter(r=>r.status==='observed-delta').length,rowUnknown:e.rows.filter(r=>r.status!=='observed-delta').length,sumTotalTokens:e.rows.filter(r=>r.status==='observed-delta'&&r.usage).reduce((n,r)=>n+(r.usage.totalTokens||0),0),rowKeys:e.rows.length?Object.keys(e.rows[0]).sort():[]}}catch(e){exportRes={ok:false,error:String(e?.message||e)}}
  const s=summary;
  let consistency={}
  if(s&&!s.error){
    consistency.summaryVsReader=s.samples===reader.rows;
    if(exportRes.ok){
      consistency.summaryVsExportRows=s.samples===exportRes.rows;
      consistency.observedVsExport=s.observed===exportRes.rowObserved;
      consistency.unknownVsExport=s.unknown===exportRes.rowUnknown;
      consistency.gapsEqual=JSON.stringify(s.gaps)===JSON.stringify(exportRes.gaps);
      consistency.quarantineEqual=s.integrity.quarantinedFiles===exportRes.integrity.quarantinedFiles&&s.integrity.quarantinedBytes===exportRes.integrity.quarantinedBytes;
      consistency.stateEqual=s.state===exportRes.state;
      consistency.totalsVsExport=(s.observed===0?s.totals.totalTokens===null:s.totals.totalTokens===exportRes.sumTotalTokens);
    }else{
      consistency.exportRejected=true;
    }
  }
  return {summary:s?{state:s.state,reason:s.reason,samples:s.samples,observed:s.observed,unknown:s.unknown,totals:s.totals,gaps:s.gaps,damaged:s.damaged,integrity:s.integrity,coverageBoundary:s.coverageBoundary,retention:s.retention,keys:Object.keys(s)}:null,reader,export:exportRes,consistency}
}

// 1. Quarantine bounds + history observability across 4 abnormal rotations (2 MiB each)
{
  const d=tmp('qbound');const h=harness(d,{writer:'11112222',maxFileBytes:200})
  h.runTurn()
  const rounds=[];const PAY=2*1024*1024
  for(let i=0;i<4;i++){
    if(fs.existsSync(oldFile(d)))fs.rmSync(oldFile(d),{recursive:true,force:true})
    fs.mkdirSync(oldFile(d),{recursive:true});fs.writeFileSync(path.join(oldFile(d),'keep.bin'),Buffer.alloc(PAY,0x41+i))
    h.runTurn()
    const names=fs.readdirSync(ledgerDir(d)).filter(n=>n.includes('.quarantine-'))
    const bytes=names.reduce((n,name)=>{const p=path.join(ledgerDir(d),name);const walk=x=>{const st=fs.lstatSync(x);if(st.isDirectory()){for(const c of fs.readdirSync(x))walk(path.join(x,c))}else if(st.isFile())n+=st.size};walk(p);return n},0)
    rounds.push({round:i+1,quarantineFiles:names.length,quarantineBytes:bytes,names,dirEntries:fs.readdirSync(ledgerDir(d)).map(n=>n.includes('.quarantine-')?'quarantine':n.endsWith('.old')?'old':n.endsWith('.jsonl')?'current':'other')})
  }
  const st=snapshotState(d)
  const restarted=snapshotState(d)
  out.cases.quarantineBounds={limits:{maxFiles:LEDGER_QUARANTINE_MAX_FILES,maxBytes:LEDGER_QUARANTINE_MAX_BYTES},payloadBytesEach:PAY,rounds,state:st,restartStateSame:JSON.stringify(st.summary)===JSON.stringify(restarted.summary),historyFieldsInOutput:{summaryKeys:st.summary?.keys,hasHistory:JSON.stringify(st).includes('quarantineHistory')||JSON.stringify(st).includes('prunedQuarantine'),exportKeys:st.export?.keys}}
}
// 2. Oversized current (> quarantine byte limit) rejected, quarantine-limit gap, stays damaged across restart
{
  const d=tmp('qoversize');const h=harness(d,{writer:'22223333'});fs.mkdirSync(ledgerDir(d),{recursive:true})
  const big=LEDGER_QUARANTINE_MAX_BYTES+100
  fs.writeFileSync(curFile(d),Buffer.alloc(big,0x78))
  const ms=h.runTurn()
  const ps=h.m.persistenceGaps({account:ACCOUNT})
  const qEntries=fs.readdirSync(ledgerDir(d)).filter(n=>n.includes('.quarantine-'))
  const s=h.m.retainedSummary({account:ACCOUNT})
  const st=snapshotState(d)
  out.cases.quarantineOversizeReject={bigBytes:big,turnMs:ms,persistence:ps,memoryRows:h.m.snapshot(scope).length,quarantineEntries:qEntries,currentStillExists:fs.existsSync(curFile(d)),currentBytes:fs.lstatSync(curFile(d)).size,summary:{state:s.state,reason:s.reason,samples:s.samples,damaged:s.damaged,totals:s.totals,integrity:s.integrity,gaps:s.gaps},state:st}
}
// 3. Prune never follows junctions inside old quarantine entries
{
  const d=tmp('qprune');const outside=tmp('outside');fs.writeFileSync(path.join(outside,'victim.txt'),'OUTSIDE_KEEP')
  fs.mkdirSync(ledgerDir(d),{recursive:true});fs.mkdirSync(lockDir(d),{recursive:true})
  // valid current row
  fs.writeFileSync(curFile(d),JSON.stringify(validRow())+'\n')
  // two old quarantine dirs each containing a junction to outside dir
  const oldNames=[]
  for(let i=0;i<2;i++){
    const q=path.join(ledgerDir(d),TAG+'.jsonl.quarantine-old'+i);fs.mkdirSync(q,{recursive:true});oldNames.push(q)
    try{fs.symlinkSync(outside,path.join(q,'link'),'junction')}catch(e){}
    const past=new Date(Date.now()-100000+i*1000);fs.utimesSync(q,past,past)
  }
  // trigger new quarantine entries with abnormal .old dirs (small)
  const h=harness(d,{writer:'33334444',maxFileBytes:200})
  // ensure current exists > budget? maxFileBytes 200 so next turn rotates
  const events=[]
  for(let i=0;i<3;i++){
    if(fs.existsSync(oldFile(d)))fs.rmSync(oldFile(d),{recursive:true,force:true})
    fs.mkdirSync(oldFile(d),{recursive:true});fs.writeFileSync(path.join(oldFile(d),'x.txt'),'x')
    h.runTurn()
    const q=fs.readdirSync(ledgerDir(d)).filter(n=>n.includes('.quarantine-'))
    events.push({round:i+1,quarantineCount:q.length,names:q,old0Exists:fs.existsSync(oldNames[0]),old1Exists:fs.existsSync(oldNames[1]),outsideVictimExists:fs.existsSync(path.join(outside,'victim.txt')),outsideVictimContent:fs.existsSync(path.join(outside,'victim.txt'))?fs.readFileSync(path.join(outside,'victim.txt'),'utf8'):null})
  }
  out.cases.quarantinePruneJunctionNoFollow={events,state:snapshotState(d)}
}
// 4. Semantics matrix + summary/reader/export consistency
{
  const cases={}
  const add=(name,fn)=>{const d=tmp('sem-'+name);fn(d);cases[name]=snapshotState(d)}
  add('missing',()=>{})
  add('emptyFile',d=>{fs.mkdirSync(ledgerDir(d),{recursive:true});fs.writeFileSync(curFile(d),'')})
  add('blankFile',d=>{fs.mkdirSync(ledgerDir(d),{recursive:true});fs.writeFileSync(curFile(d),'\n\n')})
  add('unknownOnly',d=>writeRows(d,[validRow({status:'usage-not-reported',usage:null})]))
  add('unknownMixedStatuses',d=>writeRows(d,[validRow({sample:1,status:'projection-incomplete',usage:null}),validRow({sample:2,status:'interrupted',usage:null})]))
  add('actualZero',d=>writeRows(d,[validRow({usage:{uncachedInputTokens:0,outputTokens:0,cacheReadTokens:0,cacheWriteTokens:0,totalTokens:0}})]))
  add('observedPositive',d=>writeRows(d,[validRow()]))
  add('mixedUnknownAndZero',d=>writeRows(d,[validRow({sample:1,status:'usage-not-reported',usage:null}),validRow({sample:2,writer:'bbbb2222',usage:{uncachedInputTokens:0,outputTokens:0,cacheReadTokens:0,cacheWriteTokens:0,totalTokens:0}})]))
  add('tornTail',d=>{fs.mkdirSync(ledgerDir(d),{recursive:true});fs.writeFileSync(curFile(d),JSON.stringify(validRow())+'\n'+JSON.stringify(validRow({sample:2})).slice(0,20))})
  add('damagedJson',d=>writeRaw(d,JSON.stringify(validRow())+'\nbroken\n'))
  add('damagedInvalidRow',d=>writeRows(d,[validRow({usage:{...validRow().usage,totalTokens:999}})]))
  add('damagedMissingField',d=>{const r=validRow();delete r.durationMs;writeRows(d,[r])})
  add('invalidUtf8',d=>{fs.mkdirSync(ledgerDir(d),{recursive:true});fs.writeFileSync(curFile(d),Buffer.from([0xff,0xfe,0x0a]))})
  add('ledgerDirRegularFile',d=>{fs.mkdirSync(d,{recursive:true});fs.writeFileSync(ledgerDir(d),'not-a-dir')})
  add('ledgerDirJunction',d=>{const t=tmp('jtarget');fs.mkdirSync(t,{recursive:true});fs.mkdirSync(d,{recursive:true});fs.symlinkSync(t,ledgerDir(d),'junction')})
  add('lockDirJunction',d=>{writeRows(d,[validRow()]);const t=tmp('ltarget');fs.mkdirSync(t,{recursive:true});fs.symlinkSync(t,lockDir(d),'junction')})
  add('lockFileDirectory',d=>{writeRows(d,[validRow()]);fs.mkdirSync(lockFile(d),{recursive:true})})
  add('lockFileHardlink',d=>{writeRows(d,[validRow()]);fs.mkdirSync(lockDir(d),{recursive:true});const o=path.join(d,'outside-lock.txt');fs.writeFileSync(o,'OUTSIDE_LOCK');fs.linkSync(o,lockFile(d))})
  add('lockFileOversized',d=>{writeRows(d,[validRow()]);fs.mkdirSync(lockDir(d),{recursive:true});fs.writeFileSync(lockFile(d),'x'.repeat(513))})
  out.cases.semanticsMatrix=cases
}
// 5. Extra fields never projected (privacy)
{
  const d=tmp('extra');const dirty=validRow();dirty.extraTop='PRIVATE_CANARY';dirty.usage={...dirty.usage,raw:'PRIVATE_CANARY'}
  writeRows(d,[dirty])
  const st=snapshotState(d);const m=new ForegroundUsageMeter({read:()=>null,dataDir:d});const rows=m.retainedRows({account:ACCOUNT})
  out.cases.extraFieldsPrivacy={readerValueHasCanary:JSON.stringify(rows).includes('PRIVATE_CANARY'),summaryHasCanary:JSON.stringify(st.summary).includes('PRIVATE_CANARY'),exportHasCanary:JSON.stringify(st.export).includes('PRIVATE_CANARY'),readerKeys:st.reader.keys,readerUsageKeys:st.reader.usageKeys,exportRowKeys:st.export.rowKeys,rowCount:rows.length}
}
// 6. Window eviction omits fully evicted writers and undercounts missing
{
  const d=tmp('evict')
  const hA=harness(d,{writer:'aaaaaaaa',maxFileBytes:400});hA.runTurn()
  const hB=harness(d,{writer:'bbbbbbbb',maxFileBytes:400});hB.runTurn();hB.runTurn();hB.runTurn()
  const st=snapshotState(d)
  const m=new ForegroundUsageMeter({read:()=>null,dataDir:d});const rows=m.retainedRows({account:ACCOUNT})
  const writers=[...new Set(rows.map(r=>r.writer))];const samples=rows.map(r=>r.writer+':'+r.sample)
  out.cases.windowEviction={actualTurnsWritten:4,retainedRows:rows.length,writersRetained:writers,retainedSamples:samples,summary:st.summary?{state:st.summary.state,samples:st.summary.samples,gaps:st.summary.gaps,totals:st.summary.totals,coverageBoundary:st.summary.coverageBoundary}:null,export:st.export,gapsReported:st.summary?.gaps?.evictedOrMissingSamples,actualMissing:4-rows.length,writerA_aaaaaaaa_present:writers.includes('aaaaaaaa'),windowCompleteFlag:st.summary?.gaps?.windowComplete}
}
// 7. Skipped tail write after existing row: invisible after restart (lock-busy)
{
  const d=tmp('skiptail');const h0=harness(d,{writer:'a2a2a2a2'});h0.runTurn()
  fs.mkdirSync(lockDir(d),{recursive:true});fs.writeFileSync(lockFile(d),JSON.stringify({pid:process.pid,token:'9'.repeat(32),at:1}))
  const h1=harness(d,{writer:'b3b3b3b3'});const ms=h1.runTurn();const during={persistence:h1.m.persistenceGaps({account:ACCOUNT}),summary:{samples:h1.m.retainedSummary({account:ACCOUNT}).samples,state:h1.m.retainedSummary({account:ACCOUNT}).state,gaps:h1.m.retainedSummary({account:ACCOUNT}).gaps}}
  const st=snapshotState(d)
  out.cases.skippedTailRestart={turnMs:ms,duringSkip:during,afterRestart:st.summary?{state:st.summary.state,samples:st.summary.samples,gaps:st.summary.gaps,integrityLock:st.summary.integrity.lockState}:null,export:st.export,actualLostSamples:1,reportedMissingSamples:st.summary?.gaps?.evictedOrMissingSamples}
}
fs.rmSync(base,{recursive:true,force:true})
const text=JSON.stringify(out,null,2)+'\n'
if(outFile)fs.writeFileSync(outFile,text)
console.log('ok')
