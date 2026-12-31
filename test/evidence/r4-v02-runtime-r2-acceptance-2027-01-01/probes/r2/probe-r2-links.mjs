// Independent R2 probe: symlink/junction/hardlink targets around current/old/lock paths.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { pathToFileURL } from 'node:url'
const [root,outFile]=process.argv.slice(2)
const { ForegroundUsageMeter }=await import(pathToFileURL(path.join(root,'overlay/dsh-onebot-qq/lib/foreground-usage.js')).href)
const { exportQqForegroundLedger }=await import(pathToFileURL(path.join(root,'scripts/t02-qq-foreground-export.mjs')).href)
const ACCOUNT='synthetic-r2-links'
const TAG=createHash('sha256').update('xiaoman-qq-foreground-v1\0'+ACCOUNT).digest('hex').slice(0,16)
const base=fs.mkdtempSync(path.join(os.tmpdir(),'r2-links-'))
const out={meta:{node:process.version,platform:process.platform},cases:{}}
const scope={account:ACCOUNT,generation:1,connected:true,session:{id:'S'},agent:{id:'A'}}
const dirs=d=>{const ld=path.join(d,'qq-foreground-usage'),lk=path.join(d,'qq-foreground-usage-locks');fs.mkdirSync(ld,{recursive:true});fs.mkdirSync(lk,{recursive:true});return {ld,lk,cur:path.join(ld,TAG+'.jsonl'),old:path.join(ld,TAG+'.jsonl.old'),lock:path.join(lk,TAG+'.lock')}}
function turn(d,writer='aa11bb22',maxFileBytes){let v={uncachedInputTokens:10,outputTokens:0,cacheReadTokens:0,cacheWriteTokens:0},clock=1000;const m=new ForegroundUsageMeter({read:()=>v,now:()=>clock++,dataDir:d,writer,maxFileBytes});const t0=performance.now();m.observe('c',scope,{seq:1,type:'turn/start',data:{turn:1}});m.observe('c',scope,{seq:2,type:'assistant/message',data:{turn:1,usage:{inputTokens:1}}});v={uncachedInputTokens:15,outputTokens:8,cacheReadTokens:3,cacheWriteTokens:1};m.observe('c',scope,{seq:3,type:'turn/end',data:{turn:1,reason:{kind:'completed'}}});return {m,ms:Math.round(performance.now()-t0)}}
const snap=(d,m)=>{const s=m.retainedSummary({account:ACCOUNT});let exp;try{const e=exportQqForegroundLedger({dataDir:d,account:ACCOUNT});exp={ok:true,rows:e.rows.length,state:e.state,integrity:e.integrity,gaps:e.gaps}}catch(e){exp={ok:false,error:String(e?.message||e)}}return {state:s.state,reason:s.reason,samples:s.samples,totals:s.totals,gaps:s.gaps,integrity:s.integrity,export:exp}}
const entries=p=>fs.existsSync(p)?fs.readdirSync(p).map(n=>({kind:n.includes('.quarantine-')?'quarantine':n.endsWith('.old')?'old':n.endsWith('.jsonl')?'current':'other',isLink:(()=>{try{return fs.lstatSync(path.join(p,n)).isSymbolicLink()}catch{return null}})(),bytes:(()=>{try{return fs.lstatSync(path.join(p,n)).size}catch{return null}})()})):[]
// current symlink file
{
  const d=path.join(base,'cur-symlink');const p=dirs(d);const outside=path.join(base,'outside-symlink.txt');fs.writeFileSync(outside,'OUTSIDE_SYMLINK_KEEP')
  fs.symlinkSync(outside,p.cur,'file')
  const {m}=turn(d);out.cases.currentSymlink={outside:fs.readFileSync(outside,'utf8'),ledger:entries(p.ld),state:snap(d,m),persistence:m.persistenceGaps({account:ACCOUNT})}
}
// current hardlink
{
  const d=path.join(base,'cur-hardlink');const p=dirs(d);const outside=path.join(base,'outside-hardlink.txt');fs.writeFileSync(outside,'OUTSIDE_HARDLINK_KEEP')
  fs.linkSync(outside,p.cur)
  const {m}=turn(d);out.cases.currentHardlink={outside:fs.readFileSync(outside,'utf8'),outsideBytes:fs.lstatSync(outside).size,ledger:entries(p.ld),state:snap(d,m),persistence:m.persistenceGaps({account:ACCOUNT})}
}
// old symlink + rotation
{
  const d=path.join(base,'old-symlink');const p=dirs(d);const outside=path.join(base,'outside-old.txt');fs.writeFileSync(outside,'OUTSIDE_OLD_KEEP');fs.symlinkSync(outside,p.old,'file')
  turn(d,'aa11bb22',200);const {m}=turn(d,'aa11bb22',200);out.cases.oldSymlink={outside:fs.readFileSync(outside,'utf8'),ledger:entries(p.ld),state:snap(d,m),persistence:m.persistenceGaps({account:ACCOUNT})}
}
// old hardlink + rotation
{
  const d=path.join(base,'old-hardlink');const p=dirs(d);const outside=path.join(base,'outside-old-hl.txt');fs.writeFileSync(outside,'OUTSIDE_OLD_HL_KEEP');fs.linkSync(outside,p.old)
  turn(d,'aa11bb22',200);const {m}=turn(d,'aa11bb22',200);out.cases.oldHardlink={outside:fs.readFileSync(outside,'utf8'),outsideBytes:fs.lstatSync(outside).size,ledger:entries(p.ld),state:snap(d,m),persistence:m.persistenceGaps({account:ACCOUNT})}
}
// lock file symlink
{
  const d=path.join(base,'lock-symlink');const p=dirs(d);const outside=path.join(base,'outside-lock.txt');fs.writeFileSync(outside,'OUTSIDE_LOCK_KEEP');fs.symlinkSync(outside,p.lock,'file')
  const {m,ms}=turn(d);out.cases.lockSymlink={turnMs:ms,outside:fs.readFileSync(outside,'utf8'),ledgerFileExists:fs.existsSync(p.cur),lockStillSymlink:fs.lstatSync(p.lock).isSymbolicLink(),state:snap(d,m),persistence:m.persistenceGaps({account:ACCOUNT})}
}
// stale lock + reclaim guard hardlink to outside
{
  const d=path.join(base,'guard-hardlink');const p=dirs(d);const h0=turn(d,'11112222');const outside=path.join(base,'outside-guard.txt');fs.writeFileSync(outside,'OUTSIDE_GUARD_KEEP')
  fs.writeFileSync(p.lock,JSON.stringify({pid:2147483647,token:'1'.repeat(32),at:1}));fs.linkSync(outside,p.lock+'.reclaim')
  const {m,ms}=turn(d,'22223333');out.cases.guardHardlink={turnMs:ms,outside:fs.readFileSync(outside,'utf8'),outsideBytes:fs.lstatSync(outside).size,guardStillExists:fs.existsSync(p.lock+'.reclaim'),lockStillExists:fs.existsSync(p.lock),state:snap(d,m),persistence:m.persistenceGaps({account:ACCOUNT})}
}
fs.rmSync(base,{recursive:true,force:true})
const text=JSON.stringify(out,null,2)+'\n';if(outFile)fs.writeFileSync(outFile,text);console.log('ok')
