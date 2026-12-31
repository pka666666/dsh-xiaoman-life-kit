// Independent R2 probe: real Windows NTFS ACL, existing dirs/files, failures/timeouts, restart observability.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { pathToFileURL } from 'node:url'

const [root, outFile] = process.argv.slice(2)
const node=process.execPath
const here=path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/,'$1'))
// 公开副本仅把 mock 路径由 ../probes_old 调整为同目录（逻辑未变）
const ACL_MOCK=path.join(here,'acl-spawn-mock.cjs')
const ACCOUNT='synthetic-r2-acl'
const TAG=createHash('sha256').update('xiaoman-qq-foreground-v1\0'+ACCOUNT).digest('hex').slice(0,16)
const SYS=process.env.SystemRoot||'C://Windows'
const ICACLS=path.join(SYS,'System32','icacls.exe')
const WHOAMI=path.join(SYS,'System32','whoami.exe')
const base=fs.mkdtempSync(path.join(os.tmpdir(),'r2-acl-'))
const out={meta:{node:process.version,platform:process.platform,osRelease:os.release()},cases:{}}
const ledgerDir=d=>path.join(d,'qq-foreground-usage')
const lockDir=d=>path.join(d,'qq-foreground-usage-locks')
const curFile=d=>path.join(ledgerDir(d),TAG+'.jsonl')
const oldFile=d=>curFile(d)+'.old'
const tmp=name=>fs.mkdtempSync(path.join(base,'t-'+name+'-'))
const who=spawnSync(WHOAMI,['/user','/fo','csv','/nh'],{encoding:'utf8',windowsHide:true})
const whoLine=String(who.stdout||'').trim()
const sid=whoLine.match(/S-1-[0-9-]+/)?.[0]||null
function aclInfo(target){
  const r=spawnSync(ICACLS,[target],{encoding:'utf8',windowsHide:true})
  const stdout=String(r.stdout||'')
  const flags=[...stdout.matchAll(/:((?:\([^)]*\))+)/g)].map(m=>m[1])
  const principals=[...stdout.matchAll(/^([^\r\n:]+):/gm)].map(m=>m[1].trim())
  const count=re=>flags.filter(f=>re.test(f)).length
  return {icaclsStatus:r.status,aceCount:flags.length,inheritedAces:count(/\(I\)/),fullAces:count(/\(F\)/),modifyAces:count(/\(M\)/),writeAces:count(/\(W\)/),readAces:count(/\(R\)/),denyAces:count(/\(D\)/),flags,principalCount:principals.length,principalMatchesCurrentUser:principals.length===1&&whoLine.startsWith('"'+principals[0]+'"'),hasEveryone:principals.some(p=>/everyone/i.test(p))}
}
const grantEveryone=(target,flags)=>spawnSync(ICACLS,[target,'/grant','*S-1-1-0:'+(flags||'(OI)(CI)(F)')],{encoding:'utf8',windowsHide:true})
const runner=path.join(base,'runner.mjs')
fs.writeFileSync(runner,`
import {ForegroundUsageMeter} from ${JSON.stringify(pathToFileURL(path.join(root,'overlay/dsh-onebot-qq/lib/foreground-usage.js')).href)};
const [dataDir,account,writer]=process.argv.slice(2);
const scope={account,generation:1,connected:true,session:{id:'S'},agent:{id:'A'}};
let v={uncachedInputTokens:10,outputTokens:0,cacheReadTokens:0,cacheWriteTokens:0},clock=1000,seq=0,turn=0;
const m=new ForegroundUsageMeter({read:()=>v,now:()=>clock++,dataDir,writer});
const turnRun=()=>{turn++;const t0=performance.now();m.observe('c',scope,{seq:++seq,type:'turn/start',data:{turn}});m.observe('c',scope,{seq:++seq,type:'assistant/message',data:{turn,usage:{inputTokens:1}}});v={uncachedInputTokens:v.uncachedInputTokens+5,outputTokens:v.outputTokens+8,cacheReadTokens:v.cacheReadTokens+3,cacheWriteTokens:v.cacheWriteTokens+1};m.observe('c',scope,{seq:++seq,type:'turn/end',data:{turn,reason:{kind:'completed'}}});return Math.round(performance.now()-t0)};
const t1=turnRun();const t2=turnRun();
const s=m.retainedSummary({account});
console.log(JSON.stringify({turnMs1:t1,turnMs2:t2,memoryRows:m.snapshot(scope).length,persistence:m.persistenceGaps({account}),summary:{state:s.state,reason:s.reason,samples:s.samples,observed:s.observed,totals:s.totals,gaps:s.gaps,damaged:s.damaged,integrity:s.integrity}}));
`)
const runChild=(d,{mock=null,writer='aa000001'}={})=>{
  const args=[];if(mock)args.push('--require',ACL_MOCK)
  args.push(runner,d,ACCOUNT,writer)
  const r=spawnSync(node,args,{encoding:'utf8',timeout:20000,env:{...process.env,...(mock?{R4_ACL_MOCK:mock}:{})}})
  let parsed=null;try{parsed=JSON.parse((r.stdout||'').trim().split('\n').pop())}catch{}
  return {status:r.status,signal:r.signal,errorCode:r.error?.code??null,stderr:(r.stderr||'').slice(0,300),parsed}
}

// 1. Fresh directory: ledger/lock dirs + file ACLs; second turn rotates -> .old ACL
{
  const d=path.join(tmp('fresh'),'data');const r=runChild(d,{writer:'aa000001'})
  out.cases.fresh={whoamiStatus:who.status,sidAvailable:!!sid,child:r,ledgerDirAcl:aclInfo(ledgerDir(d)),ledgerFileAcl:aclInfo(curFile(d)),oldFileExists:fs.existsSync(oldFile(d)),oldFileAcl:fs.existsSync(oldFile(d))?aclInfo(oldFile(d)):null,lockDirAcl:aclInfo(lockDir(d)),lockDirEntries:fs.existsSync(lockDir(d))?fs.readdirSync(lockDir(d)).length:null}
}
// 2. Preexisting ledger dir + lock dir with explicit Everyone (OI)(CI)F; preexisting current/old with explicit Everyone F; existing row preserved
{
  const d=path.join(tmp('existing'),'data')
  fs.mkdirSync(ledgerDir(d),{recursive:true});fs.mkdirSync(lockDir(d),{recursive:true})
  grantEveryone(ledgerDir(d));grantEveryone(lockDir(d))
  const row={at:'2026-12-31T00:00:00.000Z',accountTag:TAG,generation:1,writer:'12345678',sample:1,coverage:'qq-foreground-projection-delta',status:'observed-delta',outcome:'completed',durationMs:2,usage:{uncachedInputTokens:5,outputTokens:2,cacheReadTokens:0,cacheWriteTokens:0,totalTokens:7},cost:null,costStatus:'price-and-route-unverified'}
  fs.writeFileSync(curFile(d),JSON.stringify(row)+'\n');grantEveryone(curFile(d),'(F)')
  fs.writeFileSync(oldFile(d),JSON.stringify({...row,sample:1,writer:'87654321',at:'2026-12-30T00:00:00.000Z'})+'\n');grantEveryone(oldFile(d),'(F)')
  const before={ledgerDir:aclInfo(ledgerDir(d)),lockDir:aclInfo(lockDir(d)),cur:aclInfo(curFile(d)),old:aclInfo(oldFile(d))}
  const r=runChild(d,{writer:'bb000002'})
  const s=parsedSummary(r)
  out.cases.preexistingExplicitEveryone={before,child:r,after:{ledgerDir:aclInfo(ledgerDir(d)),lockDir:aclInfo(lockDir(d)),cur:aclInfo(curFile(d)),old:aclInfo(oldFile(d))},files:fs.readdirSync(ledgerDir(d)).map(n=>({n:n.includes('.quarantine-')?'quarantine':n.endsWith('.old')?'old':n.endsWith('.jsonl')?'current':'other',bytes:fs.lstatSync(path.join(ledgerDir(d),n)).size})),summary:s}
}
function parsedSummary(r){const p=r.parsed;return p?{state:p.summary.state,reason:p.summary.reason,samples:p.summary.samples,observed:p.summary.observed,totals:p.summary.totals,gaps:p.summary.gaps,damaged:p.summary.damaged,integrity:p.summary.integrity}:null}

// 3. ACL failure/timeout modes on fresh dir: no ledger file, bounded foreground; then normal restart writes independently
const failModes=['whoami-missing','whoami-invalid','icacls-fail','icacls-hang','whoami-hang']
out.cases.failModes={}
for(const mode of failModes){
  const d=path.join(tmp('fail-'+mode),'data')
  const r=runChild(d,{mock:mode,writer:'cc000003'})
  const s=parsedSummary(r)
  const immediate={ledgerFileExists:fs.existsSync(curFile(d)),dirEntries:fs.existsSync(ledgerDir(d))?fs.readdirSync(ledgerDir(d)):null,lockDirEntries:fs.existsSync(lockDir(d))?fs.readdirSync(lockDir(d)):null}
  // restart without mock, same directory: does it show any trace of the failed sample?
  const restart=runChild(d,{writer:'dd000004'})
  const s2=parsedSummary(restart)
  out.cases.failModes[mode]={child:r,immediate,summary:s,afterNormalRestart:{child:restart,summary:s2,files:fs.existsSync(ledgerDir(d))?fs.readdirSync(ledgerDir(d)).map(n=>({n,bytes:fs.lstatSync(path.join(ledgerDir(d),n)).size})):[]}}
}
// 4. ACL failure with existing valid row: skipped tail sample invisible after restart
{
  const d=path.join(tmp('fail-existing'),'data')
  const first=runChild(d,{writer:'ee000005'})
  const before=parsedSummary(first)
  const failed=runChild(d,{mock:'icacls-fail',writer:'ff000006'})
  const sFailed=parsedSummary(failed)
  const restart=runChild(d,{writer:'ab000007'})
  const sRestart=parsedSummary(restart)
  out.cases.aclFailureRestartObservability={first:{child:first,summary:before},failed:{child:failed,summary:sFailed},restart:{child:restart,summary:sRestart},note:'failed child skipped 2 samples (sample numbers 1,2 of its writer) without writing; restart summary/export show no trace except its own new rows'}
}
fs.rmSync(base,{recursive:true,force:true})
const text=JSON.stringify(out,null,2)+'\n'
if(outFile)fs.writeFileSync(outFile,text)
console.log('ok')
