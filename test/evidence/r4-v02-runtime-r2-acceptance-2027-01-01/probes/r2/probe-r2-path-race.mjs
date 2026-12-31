// Independent R2 probe: path replacement race around ACL and ledger directory.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawn, spawnSync } from 'node:child_process'
import { pathToFileURL } from 'node:url'

const [root, outFile] = process.argv.slice(2)
const { ForegroundUsageMeter } = await import(pathToFileURL(path.join(root,'overlay/dsh-onebot-qq/lib/foreground-usage.js')).href)
const ACCOUNT='synthetic-r2-race'
const scope={account:ACCOUNT,generation:1,connected:true,session:{id:'S'},agent:{id:'A'}}
const SYS=process.env.SystemRoot||'C://Windows'
const ICACLS=path.join(SYS,'System32','icacls.exe')
const aclCount=p=>{try{const r=spawnSync(ICACLS,[p],{encoding:'utf8',windowsHide:true});return [...String(r.stdout||'').matchAll(/:((?:\([^)]*\))+)/g)].length}catch{return -1}}
const base=fs.mkdtempSync(path.join(os.tmpdir(),'r2-race-'))
const out={meta:{node:process.version,platform:process.platform,osRelease:os.release()},cases:{},racersDir:null}

// Case A: swap ledger dir to junction while first ACL helper is running
{
  const trials=[]
  for(let i=0;i<5;i++){
    const trial=path.join(base,'a'+i);const data=path.join(trial,'data');const outside=path.join(trial,'outside');fs.mkdirSync(outside,{recursive:true})
    const ledgerDir=path.join(data,'qq-foreground-usage');const moved=ledgerDir+'.moved'
    const racer=spawn(process.execPath,['-e',`
const fs=require('fs');const ld=${JSON.stringify(ledgerDir)};const outside=${JSON.stringify(outside)};const moved=${JSON.stringify(moved)};
const until=Date.now()+5000;
while(Date.now()<until){
  const st=fs.lstatSync(ld,{throwIfNoEntry:false});
  if(st&&!st.isSymbolicLink()){
    try{fs.renameSync(ld,moved);}catch{}
    try{if(!fs.existsSync(ld))fs.symlinkSync(outside,ld,'junction');}catch{}
    break;
  }
  const spin=Date.now()+1;while(Date.now()<spin){}
}
`],{stdio:'ignore'})
    const outsideAclBefore=aclCount(outside)
    const beforeEntries=fs.readdirSync(outside)
    let v={uncachedInputTokens:10,outputTokens:0,cacheReadTokens:0,cacheWriteTokens:0},clock=1000
    const m=new ForegroundUsageMeter({read:()=>v,now:()=>clock++,dataDir:data,writer:'aa11bb22'})
    const t0=performance.now()
    m.observe('c',scope,{seq:1,type:'turn/start',data:{turn:1}})
    m.observe('c',scope,{seq:2,type:'assistant/message',data:{turn:1,usage:{inputTokens:1}}})
    v={uncachedInputTokens:15,outputTokens:8,cacheReadTokens:3,cacheWriteTokens:1}
    m.observe('c',scope,{seq:3,type:'turn/end',data:{turn:1,reason:{kind:'completed'}}})
    const turnMs=Math.round(performance.now()-t0)
    await new Promise(r=>{if(racer.exitCode!==null)return r();racer.once('exit',r);setTimeout(r,1500)})
    const lstatLd=fs.lstatSync(ledgerDir,{throwIfNoEntry:false})
    const s=m.retainedSummary({account:ACCOUNT})
    trials.push({trial:i,turnMs,outsideAclBefore,outsideAclAfter:aclCount(outside),outsideEntriesBefore:beforeEntries,outsideEntriesAfter:fs.readdirSync(outside),ledgerDirIsJunction:lstatLd?lstatLd.isSymbolicLink():null,movedExists:fs.existsSync(moved),movedEntries:fs.existsSync(moved)?fs.readdirSync(moved):[],persistence:m.persistenceGaps({account:ACCOUNT}),memoryRows:m.snapshot(scope).length,summary:{state:s.state,reason:s.reason,samples:s.samples}})
  }
  out.cases.aclWindowSwap=trials
}
// Case B: continuous ledger dir swap during many turns - can a write land in the outside target after revalidation?
{
  const trial=path.join(base,'b');const data=path.join(trial,'data');const outside=path.join(trial,'outside');fs.mkdirSync(outside,{recursive:true})
  const ledgerDir=path.join(data,'qq-foreground-usage');const backup=ledgerDir+'.bak'
  const racerScript=path.join(base,'racer-b.cjs')
  fs.writeFileSync(racerScript,`
const fs=require('fs');const ld=${JSON.stringify(ledgerDir)};const bak=${JSON.stringify(backup)};const outside=${JSON.stringify(outside)};
const stop=${JSON.stringify(path.join(base,'stop-b'))};
let swaps=0,errors=0;
while(!fs.existsSync(stop)){
  try{
    const st=fs.lstatSync(ld,{throwIfNoEntry:false});
    if(st&&!st.isSymbolicLink()){
      fs.renameSync(ld,bak);
      try{if(!fs.existsSync(ld))fs.symlinkSync(outside,ld,'junction');}catch{}
      swaps++;
    }else if(st&&st.isSymbolicLink()){
      try{fs.rmdirSync(ld);}catch{}
      try{if(fs.existsSync(bak)&&!fs.existsSync(ld))fs.renameSync(bak,ld);}catch{}
    }else{
      try{if(fs.existsSync(bak))fs.renameSync(bak,ld);}catch{}
    }
  }catch(e){errors++;}
}
fs.writeFileSync(${JSON.stringify(path.join(base,'racer-b-stats.json'))},JSON.stringify({swaps,errors}));
`)
  // allow ACL to complete on a clean directory first, then start racer
  let v={uncachedInputTokens:10,outputTokens:0,cacheReadTokens:0,cacheWriteTokens:0},clock=1000
  const m=new ForegroundUsageMeter({read:()=>v,now:()=>clock++,dataDir:data,writer:'bb22cc33'})
  let seq=0,turn=0
  const runOne=()=>{turn++;m.observe('c',scope,{seq:++seq,type:'turn/start',data:{turn}});m.observe('c',scope,{seq:++seq,type:'assistant/message',data:{turn,usage:{inputTokens:1}}});v={uncachedInputTokens:v.uncachedInputTokens+5,outputTokens:v.outputTokens+8,cacheReadTokens:v.cacheReadTokens+3,cacheWriteTokens:v.cacheWriteTokens+1};m.observe('c',scope,{seq:++seq,type:'turn/end',data:{turn,reason:{kind:'completed'}}})}
  runOne()
  const racer=spawn(process.execPath,[racerScript],{stdio:'ignore'})
  await new Promise(r=>setTimeout(r,150))
  const t0=Date.now();let turns=0
  while(Date.now()-t0<6000){
    for(let i=0;i<20;i++){try{runOne();turns++}catch{}}
    await new Promise(r=>setTimeout(r,0))
  }
  fs.writeFileSync(path.join(base,'stop-b'),'1')
  await new Promise(r=>{if(racer.exitCode!==null)return r();racer.once('exit',r);setTimeout(r,2000)})
  // restore a clean state for inspection by removing any junction at ld
  try{const st=fs.lstatSync(ledgerDir,{throwIfNoEntry:false});if(st&&st.isSymbolicLink())fs.rmdirSync(ledgerDir)}catch{}
  try{if(fs.existsSync(backup)&&!fs.existsSync(ledgerDir))fs.renameSync(backup,ledgerDir)}catch{}
  const outsideEntries=fs.readdirSync(outside).map(n=>({name:n.includes('.jsonl')?'jsonl-like':n.includes('.lock')?'lock-like':'other',bytes:fs.lstatSync(path.join(outside,n)).size}))
  let outsideRows=0;try{for(const n of fs.readdirSync(outside)){if(n.endsWith('.jsonl')||n.endsWith('.old')){outsideRows+=fs.readFileSync(path.join(outside,n),'utf8').split('\n').filter(Boolean).length}}}catch{}
  let stats=null;try{stats=JSON.parse(fs.readFileSync(path.join(base,'racer-b-stats.json'),'utf8'))}catch{}
  const s=m.retainedSummary({account:ACCOUNT})
  out.cases.continuousSwap={turnsAttempted:turns,racerStats:stats,persistence:m.persistenceGaps({account:ACCOUNT}),outsideEntries,outsideRows,ledgerDirIsJunction:fs.existsSync(ledgerDir)?fs.lstatSync(ledgerDir).isSymbolicLink():null,backupExists:fs.existsSync(backup),insideEntries:fs.existsSync(ledgerDir)&&!fs.lstatSync(ledgerDir).isSymbolicLink()?fs.readdirSync(ledgerDir).map(n=>({n:n.includes('.quarantine-')?'quarantine':n.endsWith('.old')?'old':n.endsWith('.jsonl')?'current':'other',bytes:fs.lstatSync(path.join(ledgerDir,n)).size})):[],summary:{state:s.state,reason:s.reason,samples:s.samples,damaged:s.damaged,integrity:s.integrity,gaps:s.gaps}}
}
fs.rmSync(base,{recursive:true,force:true})
const text=JSON.stringify(out,null,2)+'\n'
if(outFile)fs.writeFileSync(outFile,text)
console.log('ok')
