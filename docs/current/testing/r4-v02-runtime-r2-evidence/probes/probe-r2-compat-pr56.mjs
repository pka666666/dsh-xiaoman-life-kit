// Independent R2 probe: PR #56 offline consumers (read-only) consuming candidate export documents.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { pathToFileURL } from 'node:url'
const [candRoot, pr56Root, outFile] = process.argv.slice(2)
const candExport = await import(pathToFileURL(path.join(candRoot,'scripts/t02-qq-foreground-export.mjs')).href)
const pr56Compare = await import(pathToFileURL(path.join(pr56Root,'scripts/t02-metering-compare.mjs')).href)
const ACCOUNT='synthetic-r2-compat'
const TAG=createHash('sha256').update('xiaoman-qq-foreground-v1\0'+ACCOUNT).digest('hex').slice(0,16)
const base=fs.mkdtempSync(path.join(os.tmpdir(),'r2-compat-'))
const out={meta:{node:process.version,platform:process.platform},candidateRoot:path.basename(candRoot),pr56Root:path.basename(pr56Root),cases:{}}
function row(over={}){return {at:'2026-12-30T01:00:00.000Z',accountTag:TAG,generation:1,writer:'aaaa1111',sample:1,coverage:'qq-foreground-projection-delta',status:'observed-delta',outcome:'completed',durationMs:2,usage:{uncachedInputTokens:5,outputTokens:2,cacheReadTokens:0,cacheWriteTokens:0,totalTokens:7},cost:null,costStatus:'price-and-route-unverified',...over}}
const setup=(name,rows)=>{const d=path.join(base,name);const ld=path.join(d,'qq-foreground-usage');fs.mkdirSync(ld,{recursive:true});fs.writeFileSync(path.join(ld,TAG+'.jsonl'),rows.map(r=>JSON.stringify(r)).join('\n')+'\n');return d}
function testDoc(name,rows){
  const d=setup(name,rows);const res={}
  try{
    const doc=candExport.exportQqForegroundLedger({dataDir:d,account:ACCOUNT})
    res.exportTopKeys=Object.keys(doc);res.state=doc.state;res.gaps=doc.gaps;res.integrity=doc.integrity;res.rows=doc.rows.length
    try{
      const parsed=pr56Compare.parseDocument(JSON.stringify(doc))
      res.parseOk=true;res.parsedRows=parsed.rows.length
      const cmp=pr56Compare.compareMeasurements(parsed,parsed)
      const g=cmp.left.groups['qq-foreground']
      res.compareOk=true
      res.groupObservedTotal=g?.observedUsage?.totals?.totalTokens
      res.groupTargetTotal=g?.targetTotal?.value?.totalTokens
      res.targetCompleteCoverage=g?.targetTotal?.completeCoverage
      res.targetReasons=g?.targetTotal?.reasons
      res.costStatus=cmp.left.groups['qq-foreground']?.cost?.status ?? cmp.cost?.status ?? null
    }catch(e){res.compareOk=false;res.compareError=String(e?.message||e).slice(0,300)}
  }catch(e){res.exportOk=false;res.exportError=String(e?.message||e)}
  return res
}
out.cases.normalObserved=testDoc('normal',[row()])
out.cases.unknownOnly=testDoc('unknown',[row({status:'usage-not-reported',usage:null})])
out.cases.zero=testDoc('zero',[row({usage:{uncachedInputTokens:0,outputTokens:0,cacheReadTokens:0,cacheWriteTokens:0,totalTokens:0}})])
out.cases.mixed=testDoc('mixed',[row({sample:1}),row({sample:2,writer:'bbbb2222',status:'usage-not-reported',usage:null}),row({sample:3,writer:'cccc3333',usage:{uncachedInputTokens:0,outputTokens:0,cacheReadTokens:0,cacheWriteTokens:0,totalTokens:0}})])
out.cases.extraFields=testDoc('extra',[{...row(),extraTop:'PRIVATE_CANARY',usage:{...row().usage,raw:'PRIVATE_CANARY'}}])
// PR56 retained-evidence-integrity expectations against candidate export
const d1=path.join(base,'utf8');fs.mkdirSync(path.join(d1,'qq-foreground-usage'),{recursive:true});fs.writeFileSync(path.join(d1,'qq-foreground-usage',TAG+'.jsonl'),Buffer.from([0xff,0xfe]))
let utf8Error=null;try{candExport.exportQqForegroundLedger({dataDir:d1,account:ACCOUNT})}catch(e){utf8Error=String(e.message)}
const d2=path.join(base,'big');fs.mkdirSync(path.join(d2,'qq-foreground-usage'),{recursive:true});fs.writeFileSync(path.join(d2,'qq-foreground-usage',TAG+'.jsonl'),Buffer.alloc(2*1024*1024+1))
let bigError=null;try{candExport.exportQqForegroundLedger({dataDir:d2,account:ACCOUNT})}catch(e){bigError=String(e.message)}
const d3=setup('badat',[row({at:{raw:'PRIVATE_CANARY'}})])
let badAtError=null;try{candExport.exportQqForegroundLedger({dataDir:d3,account:ACCOUNT})}catch(e){badAtError=String(e.message)}
out.cases.pr56RetainedEvidenceExpectations={utf8Error,utf8Matches:/UTF-8/.test(utf8Error||''),bigError,bigMatches:/上限/.test(bigError||''),badAtError,badAtMatches:/时间字段非法/.test(badAtError||'')}
// PR56 static integration facts (read-only)
const bridge=fs.readFileSync(path.join(pr56Root,'overlay/dsh-onebot-qq/lib/bridge.js'),'utf8')
const pr56Fg=fs.readFileSync(path.join(pr56Root,'overlay/dsh-onebot-qq/lib/foreground-usage.js'),'utf8')
const pr56Export=fs.readFileSync(path.join(pr56Root,'scripts/t02-qq-foreground-export.mjs'),'utf8')
const candFg=fs.readFileSync(path.join(candRoot,'overlay/dsh-onebot-qq/lib/foreground-usage.js'),'utf8')
const candExportSrc=fs.readFileSync(path.join(candRoot,'scripts/t02-qq-foreground-export.mjs'),'utf8')
const manifestsDir=path.join(pr56Root,'scripts/architecture-manifests')
const manifestText=fs.existsSync(manifestsDir)?fs.readdirSync(manifestsDir).map(n=>fs.readFileSync(path.join(manifestsDir,n),'utf8')).join('\n'):''
out.cases.pr56StaticFacts={
  pr56BridgePassesDataDir:/new ForegroundUsageMeter\(\{[^}]*dataDir/.test(bridge),
  pr56BridgeCallsForegroundUsageMeter:bridge.includes('new ForegroundUsageMeter'),
  pr56ForegroundUsageHasPersistence:pr56Fg.includes('LEDGER_DIR')||pr56Fg.includes('dataDir'),
  candidateForegroundUsageAcceptsDataDir:candFg.includes('dataDir'),
  candidateExportImportsOverlay:candExportSrc.includes("overlay/dsh-onebot-qq/lib/foreground-usage.js"),
  pr56ExportHasR2StateIntegrityGaps:pr56Export.includes("state:")&&pr56Export.includes("integrity")&&pr56Export.includes("gaps"),
  pr56ManifestMentionsLedgerDir:manifestText.includes('qq-foreground-usage'),
  pr56ManifestMentionsLockDir:manifestText.includes('qq-foreground-usage-locks'),
  pr56ManifestMentionsForegroundUsage:manifestText.includes('foreground-usage'),
}
fs.rmSync(base,{recursive:true,force:true})
const text=JSON.stringify(out,null,2)+'\n';if(outFile)fs.writeFileSync(outFile,text);console.log('ok')
