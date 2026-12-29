/** Local, account-scoped diagnostic journal for Host model calls only.
 * No prompts, replies, platform UIDs, raw errors, access tokens or credentials are saved.
 * The retained rows are not a complete provider billing ledger.
 * All failures in telemetry are swallowed: diagnostics never break a model call.
 */
import {existsSync,lstatSync,mkdirSync,openSync,closeSync,writeSync,readFileSync,renameSync,constants as fsConstants} from 'node:fs'
import {join} from 'node:path'
import {randomUUID} from 'node:crypto'
import {modelFailureEvidence} from './model-failure-diagnostics.mjs'
import {dayKey} from './state.mjs'
import {withRuntimeLogLock} from './runtime-log-retention.mjs'

const fields=['inputTokens','cacheReadTokens','cacheWriteTokens','outputTokens','totalTokens']
const phaseTimingFields=['schedulerWaitMs','hostPreparationMs','timeToFirstChunkMs','providerStreamMs']
const safeDuration=v=>Number.isSafeInteger(v)&&v>=0&&v<=1_800_000?v:null
const counters=()=>Object.fromEntries(fields.map(field=>[field,null]))
const count=v=>Number.isSafeInteger(v)&&v>=0?v:null
function safeUsage(raw){
  if(!raw||typeof raw!=='object'||Array.isArray(raw))return null
  const out=counters()
  for(const key of fields)out[key]=count(raw[key])
  if(fields.every(key=>out[key]===null))return null
  const parts=fields.slice(0,4).map(key=>out[key])
  if(out.totalTokens===null&&parts.every(v=>v!==null))
    out.totalTokens=count(parts.reduce((a,b)=>a+b,0))
  return out
}

const ACCOUNT=/^[a-f0-9]{16}$/
const SAFE=/^[A-Za-z0-9._-]{1,72}$/
const MAX_FILE=512*1024
const MAX_READ=100
const failureCategory=error=>{
  const s=String(error?.message||error||'').slice(0,800)
  if(modelFailureEvidence(error).category==='invalid-request')return 'invalid-request'
  if(/\b(502|503|504)\b|bad_response_status_code/i.test(s))return 'gateway-or-upstream'
  if(/\b429\b|rate.limit|限流/i.test(s))return 'rate-limited'
  if(/\b(401|403)\b|unauthorized|authentication|鉴权|认证/i.test(s))return 'authentication'
  if(/ETIMEDOUT|timeout|timed.out|超时/i.test(s))return 'timeout'
  if(/ECONN|ENOTFOUND|EAI_AGAIN|DNS|网络/i.test(s))return 'network'
  return 'model-error'
}
const safeFile=p=>{
  const s=lstatSync(p,{throwIfNoEntry:false})
  if(!s)return false
  if(!s.isFile()||s.isSymbolicLink()||s.size>2*1024*1024)throw Error('unsafe model journal file')
  return true
}

export function createModelInvocationJournal({dataDir,getAccountTag,now=Date.now}={}){
  if(!dataDir||typeof getAccountTag!=='function')throw TypeError('model journal requires local dataDir and account scope')
  const paths=(account=String(getAccountTag()||''))=>{
    if(!ACCOUNT.test(account))return null
    const dir=join(dataDir,'model-invocations')
    if(existsSync(dir)){
      const s=lstatSync(dir)
      if(!s.isDirectory()||s.isSymbolicLink())return null
    }else mkdirSync(dir,{recursive:true,mode:0o700})
    const current=join(dir,account+'.jsonl'),previous=current+'.old'
    safeFile(current);safeFile(previous)
    return {current,previous}
  }
  function record({scene='unknown',provider='',model='',durationMs=0,error=null,at=now(),trigger='host',expectedScope,reasoningEffort,purpose,admitted,tokenUsage,invocationId, schedulerWaitMs,hostPreparationMs,timeToFirstChunkMs,providerStreamMs}={}){
    try{return withRuntimeLogLock(dataDir,()=>{
      const account=String(getAccountTag()||'')
      if(expectedScope!==undefined&&String(expectedScope)!==account)return false
      const files=paths(account)
      const usage=safeUsage(tokenUsage)
      if(!files)return false
      const date=new Date(at)
      if(!Number.isFinite(date.getTime()))return false
      const ms=Number(durationMs)
      const row={at:date.toISOString(),invocationId:typeof invocationId==='string'&&/^[a-f0-9-]{36}$/i.test(invocationId)?invocationId:randomUUID(),scene:SAFE.test(scene)?scene:'other',
        trigger:SAFE.test(trigger)?trigger:'host',provider:SAFE.test(provider)?provider:'unavailable',
        model:SAFE.test(model)?model:'unavailable',durationMs:Number.isFinite(ms)?Math.max(0,Math.min(1_800_000,Math.floor(ms))):0,
        result:error?'failed':'completed',errorKind:error?failureCategory(error):'',
        schemaVersion:3,...Object.fromEntries(phaseTimingFields.map(key=>[key,safeDuration(({schedulerWaitMs,hostPreparationMs,timeToFirstChunkMs,providerStreamMs})[key])])),tokenUsage:usage??'not-reported',
        usageStatus:usage?'reported':error?'unavailable-before-finish':'not-reported',
        usageSource:usage?'provider':null,coverage:'host-model-call'}
      if(['social-decision','expression-review'].includes(purpose))row.purpose=purpose
      if(typeof admitted==='boolean')row.admitted=admitted
      if(reasoningEffort===null)row.reasoningEffort=null
      else if(typeof reasoningEffort==='string'&&SAFE.test(reasoningEffort))row.reasoningEffort=reasoningEffort
      // Rotate at a bounded size; keep at most two files for each verified account.
      // Never follow symlinks at either path. In a cross-process rotation race,
      // losing diagnostic lines is preferable to changing model-call behavior.
      if(safeFile(files.current)&&lstatSync(files.current).size>=MAX_FILE){
        safeFile(files.previous)
        renameSync(files.current,files.previous)
      }
      const flags=fsConstants.O_WRONLY|fsConstants.O_CREAT|fsConstants.O_APPEND|(fsConstants.O_NOFOLLOW||0)
      const fd=openSync(files.current,flags,0o600)
      try{writeSync(fd,JSON.stringify(row)+'\n')}finally{closeSync(fd)}
      return true
    })}catch{return false}
  }
  function readRows(){
    const files=paths()
    if(!files)return null
      const lines=[]
      for(const filename of [files.previous,files.current]){
        if(!safeFile(filename))continue
        for(const line of readFileSync(filename,'utf8').split('\n')){
          if(!line)continue
          try{
            const row=JSON.parse(line)
            if(row?.coverage==='host-model-call'&&['completed','failed'].includes(row.result))lines.push(row)
          }catch{}
        }
      }
      return lines
  }
  function recent(limit=40){
    try{return (readRows()||[]).slice(-Math.max(1,Math.min(MAX_READ,Math.floor(Number(limit)||40))))}catch{return []}
  }
  function summarizeRows(rows){
    const out={total:0,completed:0,failed:0,phaseTimings:Object.fromEntries(phaseTimingFields.map(key=>[key,{samples:0,totalMs:0,maxMs:0}])),usage:{reported:0,missing:0,samples:Object.fromEntries(fields.map(key=>[key,0])),totals:counters()},
      wrapperDurationMs:{count:0,sum:0,max:0,histogram:{'lt1s':0,'1to5s':0,'5to15s':0,'15to60s':0,'gte60s':0}}}
    for(const row of rows){
      out.total++
      if(row.result==='completed')out.completed++
      else if(row.result==='failed')out.failed++
      const ms=Number(row.durationMs)
      if(Number.isSafeInteger(ms)&&ms>=0){
        const timing=out.wrapperDurationMs
        timing.count++
        timing.sum=timing.sum===null?null:count(timing.sum+ms)
        timing.max=Math.max(timing.max,ms)
        const bucket=ms<1000?'lt1s':ms<5000?'1to5s':ms<15000?'5to15s':ms<60000?'15to60s':'gte60s'
        timing.histogram[bucket]++
      }
      for(const key of phaseTimingFields){const value=safeDuration(row[key]);if(value===null)continue;const timing=out.phaseTimings[key];timing.samples++;timing.totalMs=count(timing.totalMs+value);timing.maxMs=Math.max(timing.maxMs,value)}
      const usage=safeUsage(row.tokenUsage)
      if(!usage){out.usage.missing++;continue}
      out.usage.reported++
      for(const key of fields){
        if(usage[key]===null)continue
        out.usage.samples[key]++
        const prior=out.usage.totals[key]
        out.usage.totals[key]=out.usage.samples[key]===1?usage[key]:prior===null?null:count(prior+usage[key])
      }
    }
    return out
  }
  function dailySummary(){
    try{
      const rows=readRows(),date=dayKey(new Date(now()))
      if(!rows)return {available:false,date}
      const today=rows.filter(row=>{const at=new Date(row.at);return Number.isFinite(at.getTime())&&dayKey(at)===date})
      const base=summarizeRows(today)
      const out={available:true,date,coverage:'retained-journal',...base,notAdmitted:0,admissionUnknown:0,
        behaviorDecision:0,dm:0,comment:0,otherInteraction:0,professional:0,memeRules:0,socialDecision:0,expressionReview:0,untypedInteraction:0,
        byScene:{},byRoute:{}}
      const addGroup=(map,key,row)=>{
        const valid=typeof key==='string'&&(SAFE.test(key)||/^[A-Za-z0-9._-]{1,72}\/[A-Za-z0-9._-]{1,72}$/.test(key))
        const safe=valid&&!['__proto__','prototype','constructor','toString','valueOf','hasOwnProperty'].includes(key)?key:'other'
        const keys=Object.keys(map)
        const normalKeys=keys.filter(key=>key!=='other').length
        const target=Object.hasOwn(map,safe)?safe:safe==='other'||normalKeys<11?safe:'other'
        ;(map[target]??=[]).push(row)
      }
      for(const row of today){
        addGroup(out.byScene,row.scene||'other',row)
        addGroup(out.byRoute,row.provider&&row.model?row.provider+'/'+row.model:'unavailable',row)
        if(row.admitted===false)out.notAdmitted++;else if(row.admitted!==true)out.admissionUnknown++
        if(row.scene==='behaviorDecision')out.behaviorDecision++
        else if(['interaction','ownerDmAgent'].includes(row.scene)){
          out[row.trigger==='incoming-dm'?'dm':row.trigger==='incoming-comment'?'comment':'otherInteraction']++
          if(row.purpose==='social-decision')out.socialDecision++
          else if(row.purpose==='expression-review')out.expressionReview++
          else out.untypedInteraction++
        }else {out.professional++;if(row.scene==='memeRules')out.memeRules++}
      }
      for(const map of [out.byScene,out.byRoute]){
        for(const [key,group] of Object.entries(map))map[key]=summarizeRows(group)
      }
      if(out.total)out.usage.coverage=out.usage.reported/out.total
      else out.usage.coverage=null
      return out
    }catch{return {available:false}}
  }
  return {record,recent,dailySummary}
}
