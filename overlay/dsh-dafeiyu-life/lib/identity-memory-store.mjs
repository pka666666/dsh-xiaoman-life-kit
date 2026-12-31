import { createHash } from 'node:crypto'
import { closeSync, existsSync, lstatSync, mkdirSync, openSync, readFileSync, readdirSync, renameSync, rmdirSync, unlinkSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { restoreIdentityMemorySnapshot, validateIdentityMemoryStructure, IDENTITY_MEMORY_MAX_BYTES, IDENTITY_MEMORY_MAX_MEMORIES, IDENTITY_MEMORY_MAX_DELETED, IDENTITY_MEMORY_MAX_TRACES } from './identity-memory-restore.mjs'

export const STORE_VERSION = 3
export const MEMORY_BACKUP_FORMAT = 'dsh-dafeiyu-identity-memory-backup'
export const MEMORY_BACKUP_SCHEMA = 1
export const IDENTITY_FILE = 'dafeiyu.json'
export const MAX_FILE = IDENTITY_MEMORY_MAX_BYTES
export const MAX_MEMORIES = IDENTITY_MEMORY_MAX_MEMORIES
export const MAX_DELETED = IDENTITY_MEMORY_MAX_DELETED
export const MAX_TRACES = IDENTITY_MEMORY_MAX_TRACES
const DAY = 86400000

export const DEFAULT_MEMORY_POLICY = Object.freeze({
  baseHalfLifeDays: 30,
  emotionHalfLifeDays: 7,
  baselineWeight: 0.55,
  activationWeight: 0.25,
  importanceWeight: 0.15,
  emotionWeight: 0.05,
  threshold: 0.35,
  maxItems: 6,
  maxChars: 800,
  rarityK: 1,
  queryGate: 0.8,
  factsMax: 2,
  unknownActivation: 0.5,
})

// A store-written empty ledger is output by storeOutput(): default policy
// values, pendingCandidates and the migration ledger are always serialized.
// Only that exact shape is authoritative; unknown empty shapes are ambiguous
// when legacy sources coexist and must fail closed rather than guess.
export function isAuthoritativeEmptyIdentityLedger(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return false
  if (Object.keys(raw).sort().join(',') !== 'deleted,memories,migration,pendingCandidates,policy,scope,traces,version') return false
  if (Number(raw.version) !== 3 || raw.scope !== 'dafeiyu-identity') return false
  if (!Array.isArray(raw.memories) || raw.memories.length || !Array.isArray(raw.traces) || raw.traces.length || !Array.isArray(raw.deleted) || raw.deleted.length) return false
  if (!raw.policy || typeof raw.policy !== 'object' || Array.isArray(raw.policy)) return false
  for (const key of Object.keys(DEFAULT_MEMORY_POLICY)) if (!Number.isFinite(raw.policy[key])) return false
  if (!Array.isArray(raw.pendingCandidates)) return false
  const migration = raw.migration
  return Boolean(migration && typeof migration === 'object' && !Array.isArray(migration) &&
    Object.keys(migration).length === 1 && Array.isArray(migration.legacySessionFiles) &&
    migration.legacySessionFiles.every(name => typeof name === 'string' && name))
}

export function createIdentityMemoryStoreKernel(dependencies = {}) {
  const { hasSelfMarker, isSelfRecord, validateSelfRecordRows, validEmotionImprint } = dependencies
  for (const [name, fn] of Object.entries({ hasSelfMarker, isSelfRecord, validateSelfRecordRows, validEmotionImprint })) {
    if (typeof fn !== 'function') throw new TypeError('identity memory kernel requires dependency: ' + name)
  }
const clean = (v, n=1000) => String(v ?? '').replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0,n)
const cleanId = v => clean(v,180).replace(/^session-/, '').replace(/[^a-zA-Z0-9_-]/g,'_')
const clamp = (v, lo, hi, d) => { const n=Number(v); return Number.isFinite(n)?Math.max(lo,Math.min(hi,n)):d }
const iso = t => new Date(Number(t)||Date.now()).toISOString()
const normalized = s => clean(s,2000).toLowerCase().replace(/[\s，。、！？；：,.!?;:'"“”‘’（）()【】\[\]{}<>《》·~`!@#$%^&*+=|\\/-]+/g,'')

function policyOf(c={}) {
  return {
    ...DEFAULT_MEMORY_POLICY,
    baseHalfLifeDays:clamp(c.mainSessionMemoryHalfLifeDays,15,120,30),
    threshold:clamp(c.mainSessionMemoryThreshold,0.1,0.8,0.35),
    maxItems:Math.round(clamp(c.mainSessionMemoryMaxItems,1,12,6)),
    maxChars:Math.round(clamp(c.mainSessionMemoryMaxChars,200,3000,800)),
    factsMax:Math.round(clamp(c.mainSessionMemoryFactsMax,0,6,2)),
  }
}

function blank(policy=DEFAULT_MEMORY_POLICY) {
  return {version:STORE_VERSION,scope:'dafeiyu-identity',policy:{...policy},memories:[],traces:[],deleted:[],migration:{legacySessionFiles:[]},pendingCandidates:[]}
}
function storePath(storeDir){return join(storeDir,IDENTITY_FILE)}
function safeReadJson(file){
  let st;try{st=lstatSync(file)}catch(e){if(e.code==='ENOENT')return null;throw e}
  if(!st.isFile()||st.isSymbolicLink()||st.nlink!==1||st.size>MAX_FILE)throw Error('长期记忆文件不安全或过大')
  return JSON.parse(readFileSync(file,'utf8'))
}
function fromRaw(raw,policy){
  return {version:STORE_VERSION,scope:'dafeiyu-identity',policy:{...(raw?.policy||{}),...policy},
    memories:Array.isArray(raw?.memories)?raw.memories.slice():[],
    traces:Array.isArray(raw?.traces)?raw.traces.slice():[],
    deleted:Array.isArray(raw?.deleted)?raw.deleted.slice():[],
    migration:{legacySessionFiles:Array.isArray(raw?.migration?.legacySessionFiles)?raw.migration.legacySessionFiles.map(x=>clean(x,180)).filter(Boolean).slice(-200):[]},pendingCandidates:Array.isArray(raw?.pendingCandidates)?raw.pendingCandidates.slice(-500):[]}
}
function storeOutput(data){
  const out={version:STORE_VERSION,scope:'dafeiyu-identity',policy:{...data.policy},memories:(data.memories||[]).slice(-MAX_MEMORIES),traces:(data.traces||[]).slice(-MAX_TRACES),deleted:(data.deleted||[]).slice(),migration:{legacySessionFiles:(data.migration?.legacySessionFiles||[]).slice(-200)},pendingCandidates:(data.pendingCandidates||[]).slice(-500)}
  return out
}
function serializedStore(data){
  validateSelfRecordRows(data)
  const out=storeOutput(data)
  validateIdentityMemoryStructure(out)
  const text=JSON.stringify(out,null,2)+'\n'
  if(Buffer.byteLength(text,'utf8')>MAX_FILE)throw Error('长期记忆文件超过 8MB 安全上限，保留原文件')
  return {out,text}
}
function writeStore(storeDir,data){
  const {out,text}=serializedStore(data),file=storePath(storeDir)
  // Record only absent ancestors; failed first-time migration/restore must
  // not leave an empty identity directory or a partially written temp file.
  const missing=[];let parent=storeDir
  while(!existsSync(parent)){missing.push(parent);const up=dirname(parent);if(up===parent)break;parent=up}
  const tmp=file+`.${process.pid}.${Math.random().toString(16).slice(2)}.tmp`
  let committed=false,owned=false
  try{
    mkdirSync(storeDir,{recursive:true})
    const dir=lstatSync(storeDir)
    if(!dir.isDirectory()||dir.isSymbolicLink())throw Error('长期记忆目录不安全')
    let target;try{target=lstatSync(file)}catch(e){if(e.code!=='ENOENT')throw e}
    if(target&&(!target.isFile()||target.isSymbolicLink()||target.nlink!==1))throw Error('长期记忆目标不安全，拒绝写入')
    const fd=openSync(tmp,'wx',0o600);owned=true
    try{writeFileSync(fd,text,'utf8')}finally{closeSync(fd)}
    renameSync(tmp,file)
    committed=true
    return out
  }finally{
    if(owned&&existsSync(tmp))try{unlinkSync(tmp)}catch{}
    if(!committed)for(const dir of missing)try{rmdirSync(dir)}catch{}
  }
}
function factKey(v){return clean(v,100).replace(/[\s\/\\]+/g,'').slice(0,80)}
function normalizeImported(m){
  if(!m||typeof m!=='object')return null;const text=clean(m.text,1500);if(!text)return null
  return {...m,id:clean(m.id,120)||('m'+Date.now().toString(36)+Math.random().toString(36).slice(2,7)),text,importance:clamp(m.importance,0,1,.5),category:m.category==='stable_profile'?'stable_profile':'event',tags:Array.isArray(m.tags)?m.tags.slice(0,10).map(x=>clean(x,50)).filter(Boolean):[],...(factKey(m.事实键)?{事实键:factKey(m.事实键)}:{})}
}
function memoryTime(m){return Date.parse(m?.createdAt||m?.at||'')||0}
function markReplaced(m,newId,reason){if(!m||m.已被取代)return false;m.已被取代={by:newId,reason:clean(reason,100),at:new Date().toISOString()};return true}
function reconcileFactKeys(data){
  const newest=new Map()
  for(const m of data.memories||[]){if(!m||m.已被取代)continue;const key=factKey(m.事实键);if(!key)continue;const old=newest.get(key);if(!old||memoryTime(m)>=memoryTime(old)){if(old&&old!==m)markReplaced(old,m.id,'升级到身份级记忆时合并同一事实键');newest.set(key,m)}else markReplaced(m,old.id,'升级到身份级记忆时合并同一事实键')}
}
// Legacy session files predate identity stores; version/traces/deleted may be
// omitted. Adapt the envelope only, never clip, clean or invent tombstone IDs.
function legacySnapshot(raw){
  if(!raw||typeof raw!=='object'||Array.isArray(raw))throw Error('旧会话记忆格式不兼容')
  const snapshot={...raw,version:raw.version===undefined?2:raw.version,
    traces:raw.traces===undefined?[]:raw.traces,deleted:raw.deleted===undefined?[]:raw.deleted}
  validateIdentityMemoryStructure(snapshot)
  validateSelfRecordRows(snapshot)
  return snapshot
}
// One locale-independent rule decides which archived session files take part
// in a migration and in which order. The live reader and the backup adapter
// share it so the same source collection always yields the same surviving
// memory IDs; otherwise a deletion made after one migration could miss the
// other ID and restore the deleted text. Never use localeCompare here.
const LEGACY_SESSION_FILE = /^[a-zA-Z0-9_-]+\.json$/
function listLegacySessionFiles(names){
  return [...new Set(names)].filter(name=>LEGACY_SESSION_FILE.test(name)&&name!==IDENTITY_FILE).sort()
}
// A legacy row without an ID gets a stable ID derived from its source file and
// position, so every path assigns the same identity and tombstones still match.
function legacyRowId(name,index){
  return 'migrated-'+createHash('sha256').update(name+'\n'+index).digest('hex').slice(0,16)
}
function normalizeLegacySessionStores(entries,policy){
  const data=blank(policy),rows=[],origin=new Map()
  // Check each source before merging; a bad source is not an empty ledger.
  for(const [name,raw] of entries){
    const current=legacySnapshot(raw)
    data.migration.legacySessionFiles.push(name)
    current.memories.forEach((row,index)=>{if(hasSelfMarker(row))return;rows.push(row);origin.set(row,{name,index})})
    data.deleted.push(...current.deleted)
    data.traces.push(...current.traces)
  }
  // Check the complete source collection before any dedupe/normalization.
  validateIdentityMemoryStructure({...data,memories:rows})
  // Apply deletion decisions to original IDs/text before migration can change
  // them or collapse equivalent legacy memories. Tombstones remain unmodified.
  const replay=restoreIdentityMemorySnapshot(null,{...data,memories:rows}).memory
  data.deleted=replay.deleted
  const seen=new Set(),ids=new Set(data.deleted.filter(row=>row.id).map(row=>String(row.id)))
  for(const row of replay.memories){
    const source=origin.get(row),m=normalizeImported(source&&!clean(row?.id,120)?{...row,id:legacyRowId(source.name,source.index)}:row);if(!m)continue
    const dedupe=factKey(m.事实键)+'|'+normalized(m.text);if(seen.has(dedupe))continue;seen.add(dedupe)
    // Deterministic suffix for an ID repeated across sources; no random IDs.
    let id=m.id;for(let n=2;ids.has(String(id));n++)id=m.id+'-migrated-'+n
    ids.add(String(id))
    data.memories.push({...m,id,source:m.source||'v2478-session-memory-migration'})
  }
  reconcileFactKeys(data)
  validateIdentityMemoryStructure(data)
  validateSelfRecordRows(data)
  return data
}
function readIdentityState(storeDir,policy=DEFAULT_MEMORY_POLICY){
  let st;try{st=lstatSync(storeDir)}catch(e){if(e.code==='ENOENT')return {raw:null,migrated:false};throw e}
  if(!st.isDirectory()||st.isSymbolicLink())throw Error('长期记忆目录不安全')
  const file=storePath(storeDir)
  // A canonical identity file supersedes archived session copies. In its
  // absence, session files are still authoritative and must be read together.
  let identityNode;try{identityNode=lstatSync(file)}catch(e){if(e.code!=='ENOENT')throw e}
  if(identityNode){
    const raw=safeReadJson(file)
    validateIdentityMemoryStructure(raw)
    validateSelfRecordRows(raw)
    return {raw,migrated:false}
  }
  const names=listLegacySessionFiles(readdirSync(storeDir))
  if(!names.length)return {raw:null,migrated:false}
  const data=normalizeLegacySessionStores(names.map(name=>[name,safeReadJson(join(storeDir,name))]),policy)
  return {raw:data,migrated:true}
}
// Pure with respect to persistence. Recovery callers share this source reader;
// normal reads alone may commit the migration/repair plan after validation.
function readIdentityRecoveryState(storeDir,policy=DEFAULT_MEMORY_POLICY){
  const {raw,migrated}=readIdentityState(storeDir,policy)
  if(!raw)return {data:null,changed:false}
  const data=structuredClone(raw)
  const fixed=repairInvalidDeterministicFacts(data)
  const replay=restoreIdentityMemorySnapshot(null,data)
  validateSelfRecordRows(replay.memory)
  return {data:replay.memory,changed:migrated||fixed.changed||replay.removedCount>0||replay.memory.deleted.length!==data.deleted.length}
}
function isQuestionPlaceholder(v){
  const x=trimFactValue(v,80).replace(/[？?]+$/,'').trim()
  if(!x)return true
  return /^(?:什么|啥|啥子|哪个|哪一个|哪种|哪些|多少|几(?:个|杯|种|份|次)?|谁|哪里|哪儿|怎么|如何|为何|为什么)(?:来着|呢|啊|呀|吧|嘛|么)?$/i.test(x)
    || /^(?:什么|啥|哪个|哪种|哪些|多少|几|谁|哪里|哪儿|怎么|如何|为何|为什么)/i.test(x)
}
function safeFactValue(v,n=80){const x=trimFactValue(v,n);return isQuestionPlaceholder(x)?'':x}
function repairInvalidDeterministicFacts(data){
  const removed=[],keys=new Set(),keep=[]
  for(const m of data.memories||[]){
    const key=factKey(m?.事实键),src=String(m?.source||'')
    const quoted=String(m?.text||'').match(/[「『“‘\"']([^」』”’\"']+)[」』”’\"']/)?.[1]||''
    const invalid=src==='owner-deterministic' && ['主人.偏好.饮料','主人.偏好.食物','主人.称呼','主人.自称','主人.近期关注.项目'].includes(key) && quoted && isQuestionPlaceholder(quoted)
    if(invalid){removed.push(m);keys.add(key)}else keep.push(m)
  }
  if(!removed.length)return {changed:false,removed:0}
  data.memories=keep
  const now=new Date().toISOString()
  for(const m of removed)data.deleted.push({...m,deletedAt:now,deleteReason:'v2.4.80 修复：疑问占位词被误写为长期事实'})
  // Never drop a deletion decision to fit capacity; the caller validates before commit.
  if(data.deleted.length>MAX_DELETED)throw Error('长期记忆删除账本超过安全限制，保留原文件')
  for(const key of keys){
    const rows=data.memories.filter(m=>factKey(m?.事实键)===key)
    if(!rows.length)continue
    rows.sort((a,b)=>memoryTime(a)-memoryTime(b))
    const newest=rows.at(-1)
    for(const m of rows){delete m.已被取代;if(m!==newest)markReplaced(m,newest.id,'修复疑问占位事实后恢复同一事实键的最近有效值')}
  }
  return {changed:true,removed:removed.length}
}
function readStore(storeDir,policy){
  const {data,changed}=readIdentityRecoveryState(storeDir,policy)
  if(!data)return blank(policy)
  const normalized=fromRaw(data,policy)
  // Maintenance is an explicit normal-read commit, never a recovery read.
  if(changed)writeStore(storeDir,normalized)
  return normalized
}


function validateIdentityMemoryBackup(input, policy=DEFAULT_MEMORY_POLICY){
  const wrapped=input?.format===MEMORY_BACKUP_FORMAT
  if(wrapped && input?.schema!==MEMORY_BACKUP_SCHEMA)throw Error('长期记忆备份格式版本不支持')
  const raw=wrapped?input.memory:input
  if(!raw||typeof raw!=='object'||Array.isArray(raw))throw Error('不是有效的大肥鱼长期记忆备份')
  validateIdentityMemoryStructure(raw)
  const bytes=Buffer.byteLength(JSON.stringify(raw),'utf8')
  validateSelfRecordRows(raw)
  const data=fromRaw(raw,policy)
  reconcileFactKeys(data)
  serializedStore(data) // Check the actual formatted file that restore will write.
  return {data,summary:{createdAt:wrapped?String(input.createdAt||''):'',count:data.memories.filter(m=>!m?.已被取代).length,total:data.memories.length,deleted:data.deleted.length,traces:data.traces.length,bytes}}
}

function tokenSet(text){
  const out=new Set(),s=clean(text,2000).toLowerCase()
  for(const m of s.matchAll(/[a-z0-9][a-z0-9_.+-]{1,31}/g))out.add(m[0])
  for(const m of s.matchAll(/[\u3400-\u9fff]{2,20}/g)){
    const r=m[0];if(r.length<=8)out.add(r)
    for(let n=2;n<=Math.min(4,r.length);n++)for(let i=0;i+n<=r.length;i++)out.add(r.slice(i,i+n))
  }
  if(/怎么叫|叫你|叫我|称呼|外号|名字/.test(s))out.add('称呼')
  if(/喜欢|爱好|偏好|最爱/.test(s))out.add('喜欢')
  if(/约定|答应|说好|承诺/.test(s))out.add('约定')
  if(/研究|开发|项目|最近在做/.test(s))out.add('项目')
  return out
}
function evidence(memories,queryTokens,memTokens,rarityK=1){
  if(!queryTokens.size||!memTokens.size)return 0
  const N=Math.max(1,memories.length);let sum=0
  for(const t of queryTokens){if(!memTokens.has(t))continue;let df=0;for(const m of memories)if(tokenSet(m.text).has(t))df++;sum+=Math.log((N+1)/(df+1))+0.5}
  return 1-Math.exp(-sum/Math.max(.2,rarityK))
}
function activation(m,p,now){
  if(m.category==='stable_profile')return 1
  if(!m.at&&!m.activationAnchor)return clamp(p.unknownActivation,0,1,.5)
  const anchor=Date.parse(m.activationAnchor||m.at||m.createdAt||'')||now
  const I=clamp(m.importance,0,1,.5),half=Math.max(1,p.baseHalfLifeDays*(1+2*I)),a0=clamp(m.activation0,0,1,1)
  return a0*Math.pow(2,-Math.max(0,now-anchor)/DAY/half)
}
function queryInfo(tokens){let n=0;for(const t of tokens)n+=Math.min(1.5,Math.max(.15,t.length/4));return n}
function recall(data,query,now=Date.now()){
  const p={...DEFAULT_MEMORY_POLICY,...(data.policy||{})},q=tokenSet(query)
  if(queryInfo(q)<p.queryGate)return {selected:[],scored:[],gate:'query'}
  const active=(data.memories||[]).filter(m=>m&&!m.已被取代&&clean(m.text))
  const scored=[]
  for(const m of active){
    const C=evidence(active,q,tokenSet([m.text,...(m.tags||[]),m.事实键||''].join(' ')),p.rarityK),A=activation(m,p,now),I=clamp(m.importance,0,1,.5),E=clamp(m.emotion,0,1,0)
    const P=C*(p.baselineWeight+p.activationWeight*A+p.importanceWeight*I+p.emotionWeight*E)
    if(C>=p.threshold)scored.push({m,C,P,A})
  }
  scored.sort((a,b)=>b.P-a.P||b.C-a.C||String(b.m.at||'').localeCompare(String(a.m.at||'')))
  const selected=[];let facts=0,chars=0
  for(const row of scored){
    if(selected.length>=p.maxItems)break
    if(row.m.category==='stable_profile'&&facts>=p.factsMax)continue
    const n=String(row.m.text||'').length;if(selected.length&&chars+n>p.maxChars)continue
    selected.push(row);chars+=n;if(row.m.category==='stable_profile')facts++
  }
  return {selected,scored,gate:null}
}
function relative(at,now=Date.now()){
  const t=Date.parse(at||'');if(!Number.isFinite(t))return ''
  const d=Math.max(0,Math.floor((now-t)/DAY));if(d===0)return '今天';if(d===1)return '昨天';if(d<30)return `${d} 天前`;return String(at).slice(0,10)
}
function renderRecall(rows,now=Date.now()){
  if(!rows.length)return ''
  return ['【大肥鱼的长期记忆｜跨 Session 身份记忆】','下面是过去真实留下的记忆。把它们当作背景事实/经历；不确定的细节不要自行补全。',...rows.map(({m})=>`- ${m.at?relative(m.at,now)+'：':m.category==='stable_profile'?'一直：':''}${clean(m.text,900)}`)].join('\n')
}
function similarity(a,b){const A=tokenSet(a),B=tokenSet(b);if(!A.size||!B.size)return 0;let hit=0;for(const x of A)if(B.has(x))hit++;return hit/Math.max(A.size,B.size)}
// Only pre-dev.5 persisted candidates retain the historical category mapping.
// New proposals always carry a validated category, even when omitted on the wire.
const legacyCandidateCategory=item=>(item.importance??.5)>=.95?'stable_profile':'event'
const validMemoryCategory=category=>category==='stable_profile'||category==='event'
function addLegacyPendingMemory(data,input){
  return addClassifiedMemoryToStore(data,{...input,category:legacyCandidateCategory(input)})
}
function addSemanticMemoryToStore(data,input){
  return addClassifiedMemoryToStore(data,{...input,semantic:true})
}
function addClassifiedMemoryToStore(data,{text,category,importance=.5,tags=[],supersedes='',fact_key='',source='session',sourceKey='',evidenceKeys=[],at=Date.now(),bypassQuota=false,semantic=false}){
  if(!validMemoryCategory(category))return {ok:false,message:'未知记忆分类'}
  text=clean(text,1500);if(!text)return {ok:false,message:'内容是空的'}
  const now=Date.now()
  if(sourceKey){const old=(data.memories||[]).find(m=>!isSelfRecord(m)&&m.sourceKey===sourceKey);if(old)return {ok:true,duplicate:true,id:old.id,message:'这条经历已经在长期记忆里'} }
  let key=factKey(fact_key);const active=(data.memories||[]).filter(m=>!m.已被取代&&!isSelfRecord(m))
  // New semantic corrections target an exact active row or the stable key.
  // No substring deduplication or fuzzy replacement of a different fact.
  let target=null
  if(semantic){
    if(category!=='stable_profile'&&(key||supersedes))return {ok:false,message:'事实键和事实修订仅用于明确稳定事实'}
    if(supersedes){
      const exact=active.filter(m=>String(m.id)===String(supersedes))
      const matches=exact.length?exact:active.filter(m=>m.text===supersedes)
      if(matches.length!==1)return {ok:false,message:'修订目标不唯一或已失效，请重新回忆并选择准确旧记忆'}
      target=matches[0]
      if(key&&factKey(target.事实键)&&factKey(target.事实键)!==key)return {ok:false,message:'修订目标与事实键不一致'}
      key=key||factKey(target.事实键)
    }
  }
  const n=normalized(text)
  for(const m of active){
    const a=normalized(m.text)
    const duplicate=semantic?m.text===text&&m.category===category&&factKey(m.事实键)===key&&(!target||target===m):a&&n&&(a===n||(a.length>10&&n.length>10&&(a.includes(n)||n.includes(a))))
    if(duplicate){m.activation0=Math.min(1,clamp(m.activation0,0,1,1)+0.2*(1-clamp(m.activation0,0,1,1)));m.activationAnchor=iso(now);m.reinforceCount=(Number(m.reinforceCount)||0)+1;return {ok:true,duplicate:true,id:m.id,message:'这件事以前记过，已强化'}}
  }
  // Never let the old FIFO truncation evict either category in a mixed store.
  // Preserve the historic legacy-only capacity behavior and all duplicate updates.
  if(data.memories.length>=MAX_MEMORIES&&data.memories.some(isSelfRecord))return {ok:false,capacityExceeded:true,message:'混合身份记忆已达容量上限，不覆盖现有记忆'}
  const id='m'+now.toString(36)+Math.random().toString(36).slice(2,7),replaced=[]
  if(semantic){if(target&&markReplaced(target,id,'新记忆明确取代'))replaced.push(target.id)}
  else if(supersedes){let best=null,score=0;for(const m of data.memories||[]){if(m.已被取代||isSelfRecord(m))continue;const s=(String(m.id)===String(supersedes))?1:similarity(String(supersedes),m.text);if(s>score){score=s;best=m}}if(best&&score>=.5&&markReplaced(best,id,'新记忆明确取代'))replaced.push(best.id)}
  const mem={id,text,at:iso(at),createdAt:iso(now),category:category==='stable_profile'?'stable_profile':'event',importance:clamp(importance,0,1,.5),emotion:null,tags:Array.isArray(tags)?tags.slice(0,8).map(x=>clean(x,50)).filter(Boolean):[],source:clean(source,80)||'session',sourceKey:clean(sourceKey,220),...(key?{事实键:key}:{}),evidenceKeys:Array.isArray(evidenceKeys)?evidenceKeys.slice(0,16).map(x=>clean(x,80)).filter(Boolean):[],activation0:1,activationAnchor:iso(at),reinforceCount:0,...(key?{事实键:key}:{})}
  data.memories.push(mem)
  if(key){for(const m of data.memories){if(m===mem||m.已被取代||isSelfRecord(m)||factKey(m.事实键)!==key)continue;if(markReplaced(m,id,'同一事实键已有更新'))replaced.push(m.id)}}
  return {ok:true,id,replaced,message:'记下了'}
}

function trimFactValue(v,n=80){return clean(v,n).replace(/^[「『“‘\"']+|[」』”’\"']+$/g,'').replace(/[吧呀哦啊呢啦嘛]+$/,'').trim()}
function isPureMemoryQuery(text){
  const s=clean(text,2000);if(!s)return false
  if(/(?:请|一定要|务必)?(?:记住|记下|别忘了)\s*[：:,，]?\s*[^？?]{2,}/.test(s))return false
  if(/(?:以后|今后|从现在起|从今以后).{0,24}(?:叫|称呼|不要|别|请|希望)/.test(s))return false
  if(/^(?:你|大肥鱼).{0,20}(?:还)?(?:记得|知道).{0,80}(?:什么|啥|谁|哪个|哪种|多少|哪里|哪儿|怎么|如何|吗|呢|来着)/.test(s))return true
  if(/^(?:我|主人).{0,30}(?:叫什么|是谁|喜欢.{0,12}(?:什么|啥|哪个|哪种)|最喜欢.{0,12}(?:什么|啥|哪个|哪种)|不喜欢.{0,12}(?:什么|啥|哪个|哪种)|最近在做什么|最近在研究什么)/.test(s))return true
  if(/[？?]\s*$/.test(s)&&/^(?:你|我|主人|大肥鱼|还记得|记得|知道|告诉我)/.test(s))return true
  return false
}
function proposedMemoryHasPlaceholder(text){
  const s=clean(text,1500);if(!s)return true
  if(/[？?]/.test(s))return true
  const quoted=[...s.matchAll(/[「『“‘\"']([^」』”’\"']+)[」』”’\"']/g)].map(m=>m[1])
  if(quoted.some(isQuestionPlaceholder))return true
  if(/(?:主人|我).{0,30}(?:喜欢|最喜欢|称呼|名字|项目|研究|住在|来自).{0,16}(?:什么|啥|哪个|哪种|谁|哪里|哪儿|多少)(?:[。！]?|$)/.test(s))return true
  return false
}
function validateSemanticMemoryProposal(args={},sourceText=''){
  const text=clean(args?.text,1500),key=factKey(args?.fact_key)
  if(!text)return {ok:false,message:'长期记忆内容是空的'}
  if(sourceText&&isPureMemoryQuery(sourceText))return {ok:false,message:'当前主人消息是在查询/回忆已有记忆，本轮不能反向写入新的长期事实'}
  if(proposedMemoryHasPlaceholder(text))return {ok:false,message:'长期记忆包含疑问句或“什么/谁/哪个”等占位内容，已拒绝写入'}
  if(key&&isQuestionPlaceholder(key))return {ok:false,message:'事实键不能是疑问占位词'}
  if(/^(?:主人|我)(?:可能|也许|大概|似乎|应该|或许)/.test(text)||/(?:我猜|推测|根据上下文猜|看起来主人)/.test(text))return {ok:false,message:'长期记忆必须来自主人明确表达，不能保存模型推测'}
  // Empty optional strings are materialized by some hosts. Missing category
  // is safe only as an ordinary event, never a fact correction or promotion.
  const category=args?.memory_category===undefined||args.memory_category===''?'event':args.memory_category
  if(!validEmotionImprint(args?.emotion_imprint)||category!=='event'&&args?.emotion_imprint!==undefined)return {ok:false,message:'情绪印记仅用于真实经历，须为0至1的数值'}
  if(!validMemoryCategory(category))return {ok:false,message:'未知 memory_category，请选择 stable_profile 或 event'}
  if(category!=='stable_profile'&&(key||args?.supersedes))return {ok:false,message:'事实键和事实修订需要明确选择 memory_category=stable_profile'}
  return {ok:true,value:{text,category,importance:clamp(args?.importance,0,1,.5),...(args?.emotion_imprint!==undefined?{emotionImprint:args.emotion_imprint}:{}),tags:Array.isArray(args?.tags)?args.tags:[],supersedes:args?.supersedes,fact_key:key}}
}
  return { clean, cleanId, clamp, iso, normalized, policyOf, blank, storePath, safeReadJson, fromRaw, storeOutput, serializedStore, writeStore, factKey, normalizeImported, memoryTime, markReplaced, reconcileFactKeys, readIdentityRecoveryState, listLegacySessionFiles, normalizeLegacySessionStores, legacySnapshot, isQuestionPlaceholder, safeFactValue, repairInvalidDeterministicFacts, readStore, validateIdentityMemoryBackup, tokenSet, evidence, activation, queryInfo, recall, relative, renderRecall, similarity, legacyCandidateCategory, validMemoryCategory, addLegacyPendingMemory, addSemanticMemoryToStore, addClassifiedMemoryToStore, trimFactValue, isPureMemoryQuery, proposedMemoryHasPlaceholder, validateSemanticMemoryProposal }
}

export const IDENTITY_MEMORY_MAX_FILE_BYTES = MAX_FILE
