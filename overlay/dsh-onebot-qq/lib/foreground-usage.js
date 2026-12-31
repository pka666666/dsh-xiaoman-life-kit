// T02: local, session-generation scoped observation of cumulative Host projections.
// This is observed usage coverage, not an attempt ledger or a billing estimate.
// Optional bounded per-account JSONL retention keeps sanitized samples across
// restarts; ledger failures are swallowed and never change session behavior.
//
// Durability model (minimal in-format hardening of the existing append-only
// JSONL files; no storage format replacement or new runtime dependency):
// - one per-account lock with a random ownership token serializes
//   rotate/repair/append across processes of this user. The complete owner
//   payload is published atomically (temp file + hardlink, so a live lock can
//   never be observed empty/truncated). Dead-owner locks are reclaimed without
//   a persistent reclaim guard by an exclusive hardlink claim with ownership
//   re-verification; legacy .reclaim leftovers never block recovery and are
//   cleaned without following links. Empty/malformed locks and aged live-PID
//   locks (possible PID reuse) are never stolen; they fail closed as explicit
//   maintenance-needed state and durable gap records. Every wait/retry path is
//   strictly deadline-bounded. Abnormal lock paths (directory/symlink/
//   hardlink) are never deleted or awaited forever: persistence fails closed
//   and records a sanitized gap reason;
// - an owner-only sidecar state directory (bounded atomic JSON + append-only
//   gap event journal under the same ACL/lock rules) records writer high-water
//   marks, persisted/skipped counters with reasons and quarantine/pruning
//   history so gaps and trimmed quarantine data remain auditable after restart.
//   When the ACL cannot be verified, nothing is written anywhere (no bypass)
//   and the limitation is surfaced rather than claiming exact health;
// - a torn tail left by a crash is repaired before the next append (a complete
//   row without its newline is terminated, anything else is truncated back to
//   the last complete line) so later records stay readable;
// - rotation is strict at the configured byte budget when a single line fits;
//   abnormal rotation/current targets (directory/symlink/hardlink/oversized)
//   are isolated as quarantined names instead of stalling persistence or
//   hiding valid files. Quarantine storage is count/byte bounded and pruned
//   without following links; quarantine and gap metadata are part of the
//   shared summary/reader/export contract;
// - readers treat the two files independently, validate rows with the same
//   whitelist contract as the offline export (extra fields are never emitted),
//   and report missing/unsafe/damaged/quarantined/gap integrity instead of
//   silently returning an empty healthy ledger;
// - on Windows the ledger and lock directories are hardened to an owner-only
//   DACL through a short-lived helper process with a bounded wait. If the DACL
//   cannot be applied and verified, no ledger data is written and a gap is
//   recorded. This is never allowed to turn into an unbounded foreground wait.
import {lstatSync,mkdirSync,openSync,closeSync,writeSync,readSync,fsyncSync,fstatSync,ftruncateSync,readFileSync,readdirSync,renameSync,unlinkSync,rmdirSync,chmodSync,rmSync,existsSync,linkSync,constants as fsConstants} from 'node:fs'
import {join,dirname,basename} from 'node:path'
import {spawn} from 'node:child_process'
import {createHash,randomBytes} from 'node:crypto'
import {tmpdir} from 'node:os'
import {TextDecoder} from 'node:util'

const keys = ['uncachedInputTokens','outputTokens','cacheReadTokens','cacheWriteTokens'];
const keepKeys = [...keys,'totalTokens'];
const count = n => Number.isSafeInteger(n) && n >= 0;
const isRecord = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const counters = value => value && keys.every(k => count(value[k]))
    ? Object.fromEntries(keys.map(k => [k, value[k]])) : null;
const usageKeys = ['inputTokens','outputTokens','cacheReadTokens','cacheWriteTokens','totalTokens'];
const knownUsage = value => value && usageKeys.some(k => count(value[k]));
const positiveUsage = value => value && usageKeys.some(k => count(value[k]) && value[k] > 0);
// Durable assistant settlements store a compact stream: usage chunks are
// `{type:'chunk',chunk:{type:'usage',usage}}` (see the Host's
// lastAssistantStreamChunk reader). Flat `{type:'usage',usage}` chunks are
// still accepted for compatibility with older/synthetic payloads.
const streamUsages = stream => {
    if (!Array.isArray(stream)) return [];
    const out = [];
    for (const record of stream) {
        if (record?.type === 'usage') out.push(record.usage);
        else if (record?.type === 'chunk' && record.chunk?.type === 'usage') out.push(record.chunk.usage);
    }
    return out;
};
const turnNumber = event => count(event?.data?.turn) && event.data.turn > 0 ? event.data.turn : null;
const seqNumber = event => count(event?.seq) ? event.seq : null;
const scopeValid = scope => typeof scope?.account === 'string' && scope.account.length > 0 &&
    scope.connected === true && count(scope.generation) && scope.generation > 0 && scope.session && scope.agent;
const sameScope = (a,b) => scopeValid(b) && a.account === b.account && a.generation === b.generation &&
    a.session === b.session && a.agent === b.agent;

export const LEDGER_DIR='qq-foreground-usage';
export const LEDGER_LOCK_DIR='qq-foreground-usage-locks';
export const LEDGER_STATE_DIR='qq-foreground-usage-state';
const LEDGER_MAX_FILE=512*1024;
export const LEDGER_MAX_READ=2*1024*1024;
export const LEDGER_TAG=/^[a-f0-9]{16}$/;
const LEDGER_WRITER=/^[a-f0-9]{8}$/;
const LEDGER_LOCK_SUFFIX='.lock';
const LEDGER_LOCK_TIMEOUT_MS=800;
// A lock file is published atomically with a complete owner payload. Any lock
// without a parseable owner (empty/truncated) or an owner PID that is alive but
// older than this budget is never stolen; it is surfaced as maintenance-needed.
const LEDGER_LOCK_STALE_MS=30000;
const LEDGER_LOCK_CLAIM_SUFFIX='.claim-';
const PROCESS_STARTED_AT=Math.floor(Date.now()-process.uptime()*1000);
const heldLockTokens=new Set();
// Sub-millisecond retry avoids the ~15ms Windows timer quantization of
// Atomics.wait(ms>=1), which otherwise lets the releasing process reacquire
// the lock before sleeping waiters wake and starves peers into lock-busy.
const LEDGER_LOCK_RETRY_MS=0.5;
const LEDGER_RELEASE_YIELD_MS=1;
const LEDGER_RECLAIM_SUFFIX='.reclaim';
const LEDGER_META_MAX=128*1024;
const LEDGER_EVENTS_MAX=128*1024;
const LEDGER_META_WRITERS_MAX=1024;
const LEDGER_SKIP_REASONS=new Set(['invalid-clock','ledger-path-unsafe','acl-unverified','lock-busy','lock-path-unsafe','quarantine-limit','ledger-file-unsafe','persist-error']);
const LEDGER_ACL_TIMEOUT_MS=1200;
export const LEDGER_QUARANTINE_MAX_FILES=2;
export const LEDGER_QUARANTINE_MAX_BYTES=4*1024*1024;
const LEDGER_AT=/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
export const LEDGER_COVERAGE='qq-foreground-projection-delta';
export const LEDGER_COST_STATUS='price-and-route-unverified';
export const LEDGER_BOUNDARY='retained-window-not-complete-target';
const QQ_STATUSES=new Set(['observed-delta','usage-not-reported','projection-unavailable-or-reset',
    'projection-incomplete','ambiguous-event','scope-changed','interrupted']);
const OUTCOMES=new Set(['completed','cancelled','error','failed','unknown']);
const DATE_MAX_MS=8.64e15;
// Domain-separated hash: the retained ledger stores only a 16-hex opaque tag,
// never the platform account id or any chat/session/agent identifier.
const accountTagOf=account=>createHash('sha256').update('xiaoman-qq-foreground-v1\0'+String(account??'')).digest('hex').slice(0,16);
const pidAlive=pid=>{
    if(!Number.isSafeInteger(pid)||pid<=0) return false;
    try{process.kill(pid,0);return true;}catch(error){return error?.code==='EPERM';}
};
const sleepSync=ms=>{
    if(!(ms>0)) return;
    try{Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,Math.max(0.1,Math.min(Number(ms)||0,600)));}catch{}
};
const safeUnlink=file=>{
    try{unlinkSync(file);return true;}catch{
        try{chmodSync(file,0o666);unlinkSync(file);return true;}catch{return false;}
    }
};
const isUnsafeFileStat=(stat)=>!stat||stat.isSymbolicLink()||!stat.isFile()||Number(stat.nlink)!==1;
const entryBytesNoFollow=(target,limit=Infinity)=>{
    // Count bytes without following symlinks/junctions; bounded to avoid loops.
    let total=0,seen=0;
    const walk=p=>{
        if(seen++>4096||total>limit) return;
        let st;
        try{st=lstatSync(p,{throwIfNoEntry:false});}catch{return;}
        if(!st) return;
        if(st.isSymbolicLink()) return;
        if(st.isFile()){total+=Number(st.size)||0;return;}
        if(st.isDirectory()){
            let names=[];
            try{names=readdirSync(p);}catch{return;}
            for(const name of names) walk(join(p,name));
        }
    };
    walk(target);
    return total;
};
const removeEntryNoFollow=target=>{
    // Never follows symlinks/junctions. Removes only the directory entry tree.
    let st;
    try{st=lstatSync(target,{throwIfNoEntry:false});}catch{return true;}
    if(!st) return true;
    if(st.isSymbolicLink()) return safeUnlink(target)||(()=>{try{rmdirSync(target);return true;}catch{return false;}})();
    if(st.isFile()) return safeUnlink(target);
    if(!st.isDirectory()) return safeUnlink(target);
    let names=[];
    try{names=readdirSync(target);}catch{return false;}
    for(const name of names) removeEntryNoFollow(join(target,name));
    try{rmdirSync(target);return true;}catch{return false;}
};
const isQuarantineName=(name,tag)=>name.startsWith(tag+'.')&&name.includes('.quarantine-');
export function collectQuarantine(dir,tag){
    const result={files:0,bytes:0,names:[]};
    if(!dir||!LEDGER_TAG.test(tag)) return result;
    let names=[];
    try{names=readdirSync(dir);}catch{return result;}
    for(const name of names){
        if(!isQuarantineName(name,tag)) continue;
        const full=join(dir,name);
        let st;
        try{st=lstatSync(full,{throwIfNoEntry:false});}catch{continue;}
        if(!st) continue;
        result.files++;
        result.bytes+=entryBytesNoFollow(full,LEDGER_QUARANTINE_MAX_BYTES+1);
        result.names.push(name);
    }
    return result;
};
// Single whitelist/validation contract shared by retainedRows, retainedSummary
// and the offline exporter. Unknown extra fields are ignored on input and never
// projected into output rows; malformed or missing canonical fields reject.
export const STORED_ROW_KEYS=Object.freeze(['at','accountTag','generation','writer','sample','coverage','status','outcome','durationMs','usage','cost','costStatus']);
export const STORED_USAGE_KEYS=Object.freeze([...keepKeys]);
export function parseStoredRow(row,tag){
    if(!isRecord(row)) return {ok:false,reason:'not-object'};
    if(row.accountTag!==tag) return {ok:false,reason:'account-tag-mismatch'};
    if(row.coverage!==LEDGER_COVERAGE) return {ok:false,reason:'coverage-mismatch'};
    if(!QQ_STATUSES.has(row.status)) return {ok:false,reason:'invalid-status'};
    if(!OUTCOMES.has(row.outcome)) return {ok:false,reason:'invalid-outcome'};
    if(!Object.prototype.hasOwnProperty.call(row,'cost')||row.cost!==null) return {ok:false,reason:'invalid-cost'};
    if(row.costStatus!==LEDGER_COST_STATUS) return {ok:false,reason:'invalid-cost-status'};
    if(!Number.isSafeInteger(row.generation)||row.generation<=0) return {ok:false,reason:'invalid-generation'};
    if(typeof row.writer!=='string'||!LEDGER_WRITER.test(row.writer)) return {ok:false,reason:'invalid-writer'};
    if(!Number.isSafeInteger(row.sample)||row.sample<=0) return {ok:false,reason:'invalid-sample'};
    if(typeof row.at!=='string'||!LEDGER_AT.test(row.at)||!Number.isFinite(Date.parse(row.at))) return {ok:false,reason:'invalid-at'};
    if(!Object.prototype.hasOwnProperty.call(row,'durationMs')||(row.durationMs!==null&&!count(row.durationMs))) return {ok:false,reason:'invalid-duration'};
    let usage=null;
    if(row.status==='observed-delta'){
        if(!isRecord(row.usage)||!keepKeys.every(k=>count(row.usage[k]))) return {ok:false,reason:'invalid-usage'};
        const sum=keys.reduce((n,k)=>n+row.usage[k],0);
        if(!count(sum)||row.usage.totalTokens!==sum) return {ok:false,reason:'usage-inconsistent'};
        usage=Object.fromEntries(keepKeys.map(k=>[k,row.usage[k]]));
    }else if(row.usage!==null&&row.usage!==undefined) return {ok:false,reason:'usage-on-unknown-status'};
    return {ok:true,row:{at:row.at,accountTag:row.accountTag,generation:row.generation,writer:row.writer,
        sample:row.sample,coverage:row.coverage,status:row.status,outcome:row.outcome,
        durationMs:row.durationMs,usage,cost:null,costStatus:row.costStatus}};
}
const summarize=rows=>{
    const observed=rows.filter(row=>row.status==='observed-delta'&&isRecord(row.usage)&&keepKeys.every(k=>count(row.usage[k]))&&
        keys.reduce((n,k)=>n+row.usage[k],0)===row.usage.totalTokens);
    const totals=Object.fromEntries(keepKeys.map(k=>{
        const sum=observed.reduce((n,row)=>n+row.usage[k],0);
        return [k,observed.length&&count(sum)?sum:null];
    }));
    return {samples:rows.length,observed:observed.length,unknown:rows.length-observed.length,totals,cost:null};
};
// Per-writer sample counters expose evicted/truncated samples without trusting
// the bounded window to be complete. When a durable writer registry exists the
// result also accounts for writers whose rows were completely evicted.
export function scanGaps(rows){
    const byWriter=new Map();
    for(const row of rows){
        const list=byWriter.get(row.writer);
        if(list) list.push(row.sample); else byWriter.set(row.writer,[row.sample]);
    }
    let missing=0,duplicates=0;
    for(const list of byWriter.values()){
        const sorted=[...list].sort((a,b)=>a-b);
        if(sorted.length&&sorted[0]>1) missing+=sorted[0]-1;
        for(let i=1;i<sorted.length;i++){
            if(sorted[i]===sorted[i-1]) duplicates++;
            else if(sorted[i]>sorted[i-1]+1) missing+=sorted[i]-sorted[i-1]-1;
        }
    }
    return {evictedOrMissingSamples:missing,duplicateSamples:duplicates,windowComplete:false};
}
const emptyMeta=tag=>({kind:'qq-foreground-usage-meta',schema:1,accountTag:tag,writers:{},
    persistedSamples:0,skippedSamples:0,skippedByReason:{},
    quarantine:{totalFiles:0,totalBytes:0,prunedFiles:0,prunedBytes:0,firstAt:null,lastAt:null,lastPrunedAt:null},writersOverflow:false});
const safeCount=n=>Number.isSafeInteger(n)&&n>=0;
const cloneMeta=meta=>({kind:meta.kind,schema:meta.schema,accountTag:meta.accountTag,
    writers:Object.fromEntries(Object.entries(meta.writers).map(([k,v])=>[k,{maxSample:v.maxSample,persisted:v.persisted}])),
    persistedSamples:meta.persistedSamples,skippedSamples:meta.skippedSamples,
    skippedByReason:{...meta.skippedByReason},quarantine:{...meta.quarantine},writersOverflow:!!meta.writersOverflow});
function normalizeMeta(raw,tag){
    if(!isRecord(raw)||raw.kind!=='qq-foreground-usage-meta'||raw.schema!==1||raw.accountTag!==tag) return null;
    const meta=emptyMeta(tag);
    meta.persistedSamples=safeCount(raw.persistedSamples)?raw.persistedSamples:0;
    meta.skippedSamples=safeCount(raw.skippedSamples)?raw.skippedSamples:0;
    meta.writersOverflow=raw.writersOverflow===true;
    if(isRecord(raw.writers)){
        for(const [writer,value] of Object.entries(raw.writers)){
            if(!LEDGER_WRITER.test(writer)||!isRecord(value)) continue;
            if(!safeCount(value.maxSample)||!safeCount(value.persisted)) continue;
            meta.writers[writer]={maxSample:value.maxSample,persisted:value.persisted};
        }
    }
    if(isRecord(raw.skippedByReason)){
        for(const [reason,n] of Object.entries(raw.skippedByReason)){
            if(LEDGER_SKIP_REASONS.has(reason)&&safeCount(n)) meta.skippedByReason[reason]=n;
        }
    }
    const q=raw.quarantine;
    if(isRecord(q)){
        const iso=v=>typeof v==='string'&&LEDGER_AT.test(v)&&Number.isFinite(Date.parse(v))?v:null;
        for(const key of ['totalFiles','totalBytes','prunedFiles','prunedBytes'])
            meta.quarantine[key]=safeCount(q[key])?q[key]:0;
        meta.quarantine.firstAt=iso(q.firstAt);
        meta.quarantine.lastAt=iso(q.lastAt);
        meta.quarantine.lastPrunedAt=iso(q.lastPrunedAt);
    }
    return meta;
}
function parseEventLine(line,tag){
    try{
        const event=JSON.parse(line);
        if(!isRecord(event)||typeof event.writer!=='string'||!LEDGER_WRITER.test(event.writer)||
            !Number.isSafeInteger(event.sample)||event.sample<=0||!LEDGER_SKIP_REASONS.has(event.reason)) return null;
        return {writer:event.writer,sample:event.sample,reason:event.reason};
    }catch{return null;}
}
const applyEventsToMeta=(meta,events)=>{
    for(const event of events){
        const writer=meta.writers[event.writer];
        if(writer){
            if(event.sample>writer.maxSample) writer.maxSample=event.sample;
        }else if(Object.keys(meta.writers).length<LEDGER_META_WRITERS_MAX){
            meta.writers[event.writer]={maxSample:event.sample,persisted:0};
        }else meta.writersOverflow=true;
        meta.skippedSamples++;
        meta.skippedByReason[event.reason]=(meta.skippedByReason[event.reason]||0)+1;
    }
    return meta;
};
// Read the durable per-account diagnostics sidecar (writer registry, gap
// counters, quarantine pruning history) without following links. Missing files
// are a legacy ledger: gaps then fall back to retained-window inference and
// explicitly report that pre-window losses are unknown.
export function readLedgerMetadata(dataDir,tag){
    const result={stateDir:join(dataDir,LEDGER_STATE_DIR),metaFile:null,eventsFile:null,
        meta:emptyMeta(tag),metaState:'missing',events:[],eventsState:'missing',complete:false};
    if(typeof dataDir!=='string'||!dataDir||!LEDGER_TAG.test(String(tag||''))) return result;
    const stateDir=result.stateDir,metaFile=join(stateDir,tag+'.json'),eventsFile=join(stateDir,tag+'.events.jsonl');
    result.metaFile=metaFile;result.eventsFile=eventsFile;
    let dst=null;
    try{dst=lstatSync(stateDir,{throwIfNoEntry:false});}catch{result.metaState='unsafe';result.eventsState='unsafe';return result;}
    if(!dst) return result;
    if(dst.isSymbolicLink()||!dst.isDirectory()){result.metaState='unsafe';result.eventsState='unsafe';return result;}
    let mst=null;
    try{mst=lstatSync(metaFile,{throwIfNoEntry:false});}catch{result.metaState='unsafe';}
    if(result.metaState!=='unsafe'){
        if(!mst) result.metaState='missing';
        else if(mst.isSymbolicLink()||!mst.isFile()||Number(mst.nlink)!==1||Number(mst.size)>LEDGER_META_MAX) result.metaState='unsafe';
        else{
            try{
                const parsed=normalizeMeta(JSON.parse(readFileSync(metaFile,'utf8')),tag);
                if(parsed){result.meta=parsed;result.metaState='ok';}else result.metaState='damaged';
            }catch{result.metaState='damaged';}
        }
    }
    let est=null;
    try{est=lstatSync(eventsFile,{throwIfNoEntry:false});}catch{result.eventsState='unsafe';}
    if(result.eventsState!=='unsafe'){
        if(!est) result.eventsState='missing';
        else if(est.isSymbolicLink()||!est.isFile()||Number(est.nlink)!==1||Number(est.size)>LEDGER_EVENTS_MAX) result.eventsState='unsafe';
        else{
            try{
                const text=readFileSync(eventsFile,'utf8');
                let bad=0;
                for(const line of text.split('\n')){
                    if(!line.trim()) continue;
                    const event=parseEventLine(line,tag);
                    if(event) result.events.push(event); else bad++;
                }
                result.eventsState=bad?'damaged':'ok';
            }catch{result.eventsState='damaged';}
        }
    }
    result.complete=result.metaState==='ok'&&(result.eventsState==='ok'||result.eventsState==='missing')&&!result.meta.writersOverflow;
    return result;
}
export function computeRetainedGaps(rows,diagnostics){
    const legacy=scanGaps(rows);
    const meta=diagnostics?.meta, events=diagnostics?.events||[];
    const registry=diagnostics&&(diagnostics.metaState==='ok'||events.length>0);
    if(!registry){
        const damaged=diagnostics&&(diagnostics.metaState==='damaged'||diagnostics.metaState==='unsafe'||diagnostics.eventsState==='damaged'||diagnostics.eventsState==='unsafe');
        const stateReason=diagnostics?.metaState==='damaged'?'metadata-damaged':diagnostics?.metaState==='unsafe'?'metadata-unsafe':'metadata-missing';
        return {...legacy,basis:'retained-window-only',persistedSamples:rows.length,retainedSamples:rows.length,
            skippedSamples:0,skippedByReason:{},evictedSamples:legacy.evictedOrMissingSamples,
            knownMissingSamples:legacy.evictedOrMissingSamples,
            unknownMissingSamples:null,missingSamplesUnknown:true,unknownMissingReason:stateReason,
            metadataComplete:false,
            fullyEvictedWriters:[],evictedWriters:[],
            metadataState:damaged?'damaged':'missing',eventsState:diagnostics?.eventsState||'missing',
            inProcessUnrecordedSamples:0,inProcessUnrecordedByReason:{},
            coverageComplete:false};
    }
    const writers=new Map();
    if(meta&&diagnostics.metaState==='ok'){
        for(const [writer,value] of Object.entries(meta.writers)) writers.set(writer,{...value});
    }
    let skippedSamples=0;
    const skippedByReason={};
    if(meta&&diagnostics.metaState==='ok'){
        skippedSamples+=meta.skippedSamples;
        for(const [reason,n] of Object.entries(meta.skippedByReason)) skippedByReason[reason]=(skippedByReason[reason]||0)+n;
    }
    const metaForEvents={writers:Object.fromEntries(writers),skippedSamples:0,skippedByReason:{},writersOverflow:diagnostics?.meta?.writersOverflow};
    // Apply lock-free skip events into a temporary registry copy.
    const eventWriters=metaForEvents.writers;
    for(const event of events){
        const current=eventWriters[event.writer];
        if(current) current.maxSample=Math.max(current.maxSample,event.sample);
        else if(Object.keys(eventWriters).length<LEDGER_META_WRITERS_MAX) eventWriters[event.writer]={maxSample:event.sample,persisted:0};
        else metaForEvents.writersOverflow=true;
        skippedSamples++;
        skippedByReason[event.reason]=(skippedByReason[event.reason]||0)+1;
    }
    for(const [writer,value] of Object.entries(eventWriters)) writers.set(writer,{...value});
    const retainedByWriter=new Map();
    for(const row of rows){
        let set=retainedByWriter.get(row.writer);
        if(!set){set=new Set();retainedByWriter.set(row.writer,set);}
        set.add(row.sample);
    }
    let totalMissing=0,evictedSamples=0;
    const fullyEvictedWriters=[],evictedWriters=[];
    for(const [writer,value] of writers){
        const retained=retainedByWriter.get(writer)?.size||0;
        const missing=Math.max(0,value.maxSample-retained);
        const evicted=Math.max(0,Math.min(missing,value.persisted-Math.min(retained,value.persisted)));
        totalMissing+=missing;
        evictedSamples+=evicted;
        if(evicted>0) evictedWriters.push(writer);
        if(value.persisted>0&&value.maxSample>0&&retained===0) fullyEvictedWriters.push(writer);
    }
    // Rows without a registry entry (e.g. metadata loss) keep their in-window
    // sequence gaps visible; fully evicted writers remain explicitly unknown.
    let unregisteredMissing=0;
    for(const [writer,set] of retainedByWriter){
        if(writers.has(writer)) continue;
        const sorted=[...set].sort((a,b)=>a-b);
        if(sorted.length&&sorted[0]>1) unregisteredMissing+=sorted[0]-1;
        for(let i=1;i<sorted.length;i++) if(sorted[i]>sorted[i-1]+1) unregisteredMissing+=sorted[i]-sorted[i-1]-1;
    }
    totalMissing+=unregisteredMissing;
    const accountingComplete=diagnostics.metaState==='ok'&&diagnostics.eventsState!=='damaged'&&diagnostics.eventsState!=='unsafe'&&!metaForEvents.writersOverflow;
    // Even with a complete sidecar, writes skipped for unverifiable ACL/unsafe
    // paths (which must not bypass ACL to journal) or lost between append and
    // journal cannot be counted. The unknown amount is therefore never claimed
    // to be zero: only durably accounted missing samples are reported exactly.
    const unknownReason=diagnostics.metaState!=='ok'
        ? (diagnostics.metaState==='damaged'?'metadata-damaged':diagnostics.metaState==='unsafe'?'metadata-unsafe':'metadata-missing')
        : diagnostics.eventsState==='damaged'?'events-damaged':diagnostics.eventsState==='unsafe'?'events-unsafe'
        : metaForEvents.writersOverflow?'writers-overflow':'unrecorded-skips-possible';
    return {
        evictedOrMissingSamples:totalMissing,
        duplicateSamples:legacy.duplicateSamples,
        windowComplete:false,
        basis:'persisted-writer-registry',
        persistedSamples:meta&&diagnostics.metaState==='ok'?meta.persistedSamples:null,
        retainedSamples:rows.length,
        skippedSamples,
        skippedByReason,
        evictedSamples,
        knownMissingSamples:totalMissing,
        unknownMissingSamples:null,
        missingSamplesUnknown:true,
        unknownMissingReason:unknownReason,
        metadataComplete:accountingComplete,
        fullyEvictedWriters:fullyEvictedWriters.sort(),
        evictedWriters:evictedWriters.sort(),
        metadataState:diagnostics.metaState,
        eventsState:diagnostics.eventsState,
        inProcessUnrecordedSamples:0,inProcessUnrecordedByReason:{},
        coverageComplete:false,
    };
}
export function quarantineDiagnostics(current,diagnostics){
    const meta=diagnostics?.meta, known=diagnostics?.metaState==='ok'&&meta;
    const history=known?meta.quarantine:{totalFiles:0,totalBytes:0,prunedFiles:0,prunedBytes:0,firstAt:null,lastAt:null,lastPrunedAt:null};
    const totalFiles=known?Math.max(history.totalFiles,current.files):null;
    const totalBytes=known?Math.max(history.totalBytes,current.bytes):null;
    return {
        quarantinedTotalFiles:totalFiles,
        quarantinedTotalBytes:totalBytes,
        quarantinedPrunedFiles:known?history.prunedFiles:null,
        quarantinedPrunedBytes:known?history.prunedBytes:null,
        quarantinedFirstAt:known?history.firstAt:null,
        quarantinedLastAt:known?history.lastAt:null,
        quarantinedLastPrunedAt:known?history.lastPrunedAt:null,
        quarantineHistory:{known:!!known,activeFiles:current.files,activeBytes:current.bytes,
            totalFiles,totalBytes,prunedFiles:known?history.prunedFiles:null,prunedBytes:known?history.prunedBytes:null,
            firstQuarantinedAt:known?history.firstAt:null,lastQuarantinedAt:known?history.lastAt:null,
            lastPrunedAt:known?history.lastPrunedAt:null},
        metadataState:diagnostics?.metaState||'missing',
        eventsState:diagnostics?.eventsState||'missing',
    };
}
// Lock owner parsing shared by the writer, summary and offline exporter. The
// lock payload is published atomically (complete JSON via temp+hardlink), so a
// missing/empty/malformed payload can only be an old crash artefact; it is
// never silently treated as healthy or stolen from a possibly live owner.
function readLockRecord(file){
    let st=null;
    try{st=lstatSync(file,{throwIfNoEntry:false});}catch{return {kind:'unreadable'};}
    if(!st) return {kind:'missing'};
    if(st.isSymbolicLink()||!st.isFile()||Number(st.size)>512) return {kind:'unsafe'};
    let raw='';
    try{raw=readFileSync(file,'utf8').trim();}catch{return {kind:'unreadable'};}
    if(!raw) return {kind:'empty',size:Number(st.size)};
    if(raw.startsWith('{')){
        try{
            const parsed=JSON.parse(raw);
            if(!isRecord(parsed)||typeof parsed.token!=='string'||!/^[a-f0-9]{32}$/.test(parsed.token)||
                !Number.isSafeInteger(parsed.pid)||parsed.pid<=0) return {kind:'malformed'};
            const at=Number.isFinite(parsed.at)&&parsed.at>=0?parsed.at:null;
            const startedAt=Number.isFinite(parsed.startedAt)&&parsed.startedAt>=0?parsed.startedAt:null;
            return {kind:'json',pid:parsed.pid,token:parsed.token,at,startedAt,raw};
        }catch{return {kind:'malformed'};}
    }
    if(/^\d+$/.test(raw)){
        const pid=Number(raw);
        if(!Number.isSafeInteger(pid)||pid<=0) return {kind:'malformed'};
        return {kind:'legacy',pid,raw,at:null,startedAt:null};
    }
    return {kind:'malformed'};
}
const sameLockOwner=(a,b)=>{
    if(!a||!b||a.kind!==b.kind||a.pid!==b.pid) return false;
    return a.kind==='json'?a.token===b.token:a.raw===b.raw;
};
function classifyLock(record,now=Date.now()){
    if(!record||record.kind==='missing') return null;
    if(record.kind==='unreadable') return {busy:true};
    if(record.kind!=='json'&&record.kind!=='legacy')
        return {maintenance:true,reason:'lock-'+(record.kind||'unreadable')};
    if(!pidAlive(record.pid)) return {stale:true};
    if(record.kind==='json'){
        if(record.pid===process.pid&&!heldLockTokens.has(record.token)){
            // The recorded owner PID is this process but this process holds no
            // such lock token. With a start stamp in the payload this is either
            // an orphan of this process (e.g. interrupted release) or a reused
            // PID from an earlier process instance, and is safe to reclaim.
            // Without a start stamp the owner cannot be verified: never steal.
            if(record.startedAt!==null) return {stale:true};
            return {maintenance:true,reason:'lock-owner-unverified'};
        }
        if(record.at!==null&&now-record.at>LEDGER_LOCK_STALE_MS)
            return {maintenance:true,reason:'lock-owner-aged'};
    }
    return {busy:true};
}
function lockClaimPath(layout,record){
    if(!record||!layout?.lockFile) return null;
    if(record.kind==='json') return layout.lockFile+'.claim-'+record.token.slice(0,12);
    if(record.kind==='legacy') return layout.lockFile+'.claim-legacy-'+record.pid;
    return null;
}
export function inspectLockHealth(layout){
    if(!layout||layout.state!=='ok'||!layout.lockFile) return {lockState:'ok',lockReason:null,maintenanceRequired:false};
    const record=readLockRecord(layout.lockFile);
    // A non-regular reclaim claim (symlink/directory) is never followed or
    // deleted: surface it as explicit maintenance instead of silently looping.
    const claim=lockClaimPath(layout,record);
    if(claim){
        let cs=null;
        try{cs=lstatSync(claim,{throwIfNoEntry:false});}catch{cs=null;}
        if(cs&&(cs.isSymbolicLink()||!cs.isFile()))
            return {lockState:'maintenance-needed',lockReason:'lock-claim-unsafe',maintenanceRequired:true};
    }
    const cls=classifyLock(record);
    if(cls===null) return {lockState:'ok',lockReason:null,maintenanceRequired:false};
    if(cls.maintenance) return {lockState:'maintenance-needed',lockReason:cls.reason,maintenanceRequired:true};
    if(cls.stale) return {lockState:'stale-owner',lockReason:'lock-owner-dead',maintenanceRequired:false};
    if(cls.busy) return {lockState:'busy',lockReason:record.kind==='json'?'lock-owner-live':'lock-owner-legacy-live',maintenanceRequired:false};
    return {lockState:'ok',lockReason:null,maintenanceRequired:false};
}
export function deriveRetainedState({unsafe=false,damaged=false,quarantined=false,readableFiles=0,rowsCount=0,lockHealth=null,skippedSamples=0}={}){
    if(unsafe) return 'unsafe';
    if(damaged) return 'damaged';
    // Explicit maintenance outranks missing/empty/quarantined so a blocked lock
    // or unsafe claim is never presented as an ordinary missing/healthy ledger.
    if(lockHealth?.maintenanceRequired) return 'maintenance';
    if(quarantined) return 'quarantined';
    if(readableFiles===0) return 'missing';
    if(rowsCount===0) return 'empty';
    if(skippedSamples>0) return 'degraded';
    return 'ok';
}
function lockFileStatSafe(lockFile){
    let st=null;
    try{st=lstatSync(lockFile,{throwIfNoEntry:false});}catch{return false;}
    if(!st) return true;
    if(st.isSymbolicLink()||!st.isFile()||Number(st.size)>512) return false;
    if(Number(st.nlink)===1) return true;
    // A transient publish temp or reclaim claim is a hardlink to this lock in
    // the same directory. The creator removes it immediately after publishing,
    // so also accept a fresh stat showing the transient link has disappeared.
    try{
        const dir=dirname(lockFile),base=basename(lockFile);
        for(const name of readdirSync(dir)){
            if(!name.startsWith(base+'.')) continue;
            if(!name.startsWith(base+LEDGER_LOCK_CLAIM_SUFFIX)&&!name.startsWith(base+'.tmp-')) continue;
            const cs=lstatSync(join(dir,name),{throwIfNoEntry:false});
            if(cs&&cs.isFile()&&!cs.isSymbolicLink()&&cs.dev===st.dev&&cs.ino===st.ino) return true;
        }
    }catch{}
    try{
        const fresh=lstatSync(lockFile,{throwIfNoEntry:false});
        return !!fresh&&!fresh.isSymbolicLink()&&fresh.isFile()&&Number(fresh.size)<=512&&Number(fresh.nlink)===1;
    }catch{return false;}
}
// Shared safe layout inspection for reader/summary/exporter. Never follows a
// symlink/junction and never treats an unsafe path as an empty healthy ledger.
export function inspectLedgerLayout(dataDir,tag){
    if(typeof dataDir!=='string'||!dataDir||!LEDGER_TAG.test(String(tag||''))) return {state:'missing',reason:'unconfigured'};
    const ledgerDir=join(dataDir,LEDGER_DIR),lockDir=join(dataDir,LEDGER_LOCK_DIR),stateDir=join(dataDir,LEDGER_STATE_DIR);
    let dst=null;
    try{dst=lstatSync(ledgerDir,{throwIfNoEntry:false});}catch{return {state:'unsafe',reason:'ledger-path-unreadable',ledgerDir,lockDir};}
    if(!dst) return {state:'missing',reason:'ledger-dir-missing',ledgerDir,lockDir};
    if(dst.isSymbolicLink()||!dst.isDirectory()) return {state:'unsafe',reason:'ledger-dir-not-directory',ledgerDir,lockDir};
    let lockDirStat=null;
    try{lockDirStat=lstatSync(lockDir,{throwIfNoEntry:false});}catch{return {state:'unsafe',reason:'lock-path-unsafe',ledgerDir,lockDir};}
    if(lockDirStat&&(lockDirStat.isSymbolicLink()||!lockDirStat.isDirectory())) return {state:'unsafe',reason:'lock-path-unsafe',ledgerDir,lockDir};
    const lockFile=join(lockDir,tag+LEDGER_LOCK_SUFFIX);
    if(lockDirStat&&!lockFileStatSafe(lockFile)) return {state:'unsafe',reason:'lock-path-unsafe',ledgerDir,lockDir,lockFile};
    let stateStat=null;
    try{stateStat=lstatSync(stateDir,{throwIfNoEntry:false});}catch{return {state:'unsafe',reason:'state-path-unsafe',ledgerDir,lockDir,lockFile,stateDir};}
    if(stateStat&&(stateStat.isSymbolicLink()||!stateStat.isDirectory())) return {state:'unsafe',reason:'state-path-unsafe',ledgerDir,lockDir,lockFile,stateDir};
    if(stateStat){
        for(const [name,limit] of [[tag+'.json',LEDGER_META_MAX],[tag+'.events.jsonl',LEDGER_EVENTS_MAX]]){
            const full=join(stateDir,name);
            let st=null;
            try{st=lstatSync(full,{throwIfNoEntry:false});}catch{return {state:'unsafe',reason:'state-path-unsafe',ledgerDir,lockDir,lockFile,stateDir};}
            if(st&&(st.isSymbolicLink()||!st.isFile()||Number(st.nlink)!==1||Number(st.size)>limit))
                return {state:'unsafe',reason:'state-path-unsafe',ledgerDir,lockDir,lockFile,stateDir};
        }
    }
    return {state:'ok',ledgerDir,lockDir,stateDir,lockFile,
        current:join(ledgerDir,tag+'.jsonl'),previous:join(ledgerDir,tag+'.jsonl.old')};
}
// Windows owner-only DACL helper. Runs in a short-lived child process so the
// foreground never blocks in a synchronous external process. The helper uses
// whoami.exe for the real current SID and icacls.exe /restore with a minimal
// protected SDDL so pre-existing explicit ACEs (e.g. Everyone) are removed,
// not merely shadowed by inheritance flags.
function aclHelperMain(resultFile,workDir,jobsJson){
    const cp=require('node:child_process'),fs=require('node:fs'),path=require('node:path');
    const writeResult=value=>{try{const tmp=resultFile+'.tmp';fs.writeFileSync(tmp,JSON.stringify(value));fs.renameSync(tmp,resultFile);}catch{}};
    const finish=value=>{writeResult(value);process.exit(0);};
    try{
        const sysdir=path.join(process.env.SystemRoot||'C:\\Windows','System32');
        const who=cp.spawnSync(path.join(sysdir,'whoami.exe'),['/user','/fo','csv','/nh'],{encoding:'utf8',timeout:1500,windowsHide:true});
        if(!who||who.status!==0) return finish({ok:false,reason:'sid-unavailable'});
        const sid=String(who.stdout||'').match(/S-1-[0-9-]+/)?.[0];
        if(!sid) return finish({ok:false,reason:'sid-unavailable'});
        const jobs=JSON.parse(jobsJson);
        const ic=path.join(sysdir,'icacls.exe');
        const query=target=>{
            const r=cp.spawnSync(ic,[target],{encoding:'utf8',timeout:1500,windowsHide:true});
            if(!r||r.status!==0) return false;
            const flags=[...String(r.stdout||'').matchAll(/:((?:\([^)]*\))+)/g)].map(match=>match[1]);
            if(flags.length!==1) return false;
            const f=flags[0];
            if(!/\(F\)/.test(f)) return false;
            if(/\((?:M|W|R|D|RX|X)\)/.test(f)) return false;
            return true;
        };
        const sddlOf=job=>job.isDir?'D:P(A;OICI;FA;;;'+sid+')':'D:P(A;;FA;;;'+sid+')';
        // One /restore per parent directory (dirs share dataDir; files share
        // their ledger/lock directory) removes inherited and explicit ACEs in
        // the fewest bounded icacls invocations.
        const groups=new Map();
        for(const job of jobs){
            const list=groups.get(job.parent);
            if(list) list.push(job); else groups.set(job.parent,[job]);
        }
        for(const [parent,list] of groups){
            const aclFile=path.join(workDir,'a-'+Math.random().toString(16).slice(2)+'.txt');
            fs.writeFileSync(aclFile,list.map(job=>job.name+'\r\n'+sddlOf(job)+'\r\n').join(''),'utf16le');
            const r=cp.spawnSync(ic,[parent,'/restore',aclFile],{encoding:'utf8',timeout:1500,windowsHide:true});
            try{fs.rmSync(aclFile,{force:true});}catch{}
            if(!r||r.status!==0) return finish({ok:false,reason:'acl-restore-failed'});
        }
        for(const job of jobs){
            if(job.verify===false) continue;
            if(!query(job.target)) return finish({ok:false,reason:'acl-verify-failed'});
        }
        finish({ok:true});
    }catch{finish({ok:false,reason:'acl-helper-error'});}
}
const ACL_HELPER_SOURCE='('+aclHelperMain.toString()+')(process.argv[1],process.argv[2],process.argv[3])';
const inheritedRequireArgs=()=>{
    const out=[];
    for(let i=0;i<process.execArgv.length;i++){
        const arg=process.execArgv[i];
        if(arg==='--require'||arg==='-r'){
            if(i+1<process.execArgv.length){out.push(arg,process.execArgv[++i]);}
        }else if(arg.startsWith('--require=')||arg.startsWith('-r=')) out.push(arg);
    }
    return out;
};

// Only the active binding is retained in memory. Snapshots contain no chat,
// session, account, agent, model text, error text, or raw provider data.
export class ForegroundUsageMeter {
    #active = new Map();
    #latest = new Map();
    #rows = [];
    #next = 0;
    #read;
    #clock;
    #dataDir;
    #writer;
    #maxFileBytes;
    #aclState = process.platform==='win32' ? 'pending' : 'not-needed';
    #aclReason = null;
    #persistStats = new Map();
    #unrecordedStats = new Map();
    constructor({read, now = Date.now, dataDir, writer, maxFileBytes = LEDGER_MAX_FILE} = {}) {
        this.#read = read;
        this.#clock = now;
        this.#dataDir = typeof dataDir === 'string' && dataDir ? dataDir : null;
        this.#writer = typeof writer === 'string' && LEDGER_WRITER.test(writer) ? writer : randomBytes(4).toString('hex');
        this.#maxFileBytes = Number.isSafeInteger(maxFileBytes) && maxFileBytes >= 128 ? maxFileBytes : LEDGER_MAX_FILE;
    }
    #projection(scope) {
        try { return counters(this.#read(scope)); } catch { return null; }
    }
    #statFor(tag) {
        if(!this.#persistStats.has(tag)) this.#persistStats.set(tag,{attempted:0,persisted:0,skipped:0,reasons:{}});
        return this.#persistStats.get(tag);
    }
    #recordPersist(tag,outcome,reason=null,{durable=true}={}) {
        const stats=this.#statFor(tag);
        if(outcome==='attempted'){stats.attempted++;return;}
        if(outcome==='persisted'){stats.persisted++;return;}
        stats.skipped++;
        if(reason) stats.reasons[reason]=(stats.reasons[reason]||0)+1;
        // Skips that could not be durably journaled (e.g. ACL unverifiable or an
        // unsafe path) stay visible in this process' summary/gaps but are never
        // written by bypassing ACL and are never claimed as exact after restart.
        if(!durable){
            let extra=this.#unrecordedStats.get(tag);
            if(!extra){extra={skipped:0,reasons:{}};this.#unrecordedStats.set(tag,extra);}
            extra.skipped++;
            if(reason) extra.reasons[reason]=(extra.reasons[reason]||0)+1;
        }
    }
    persistenceGaps(scope={}) {
        const tag=typeof scope?.account==='string'&&scope.account?accountTagOf(scope.account):null;
        if(tag&&LEDGER_TAG.test(tag)){
            const stats=this.#persistStats.get(tag);
            return stats?{attempted:stats.attempted,persisted:stats.persisted,skipped:stats.skipped,reasons:{...stats.reasons}}
                :{attempted:0,persisted:0,skipped:0,reasons:{}};
        }
        const total={attempted:0,persisted:0,skipped:0,reasons:{}};
        for(const stats of this.#persistStats.values()){
            total.attempted+=stats.attempted;total.persisted+=stats.persisted;total.skipped+=stats.skipped;
            for(const [k,v] of Object.entries(stats.reasons)) total.reasons[k]=(total.reasons[k]||0)+v;
        }
        return total;
    }
    #ensurePaths() {
        try{
            const dataDir=this.#dataDir;
            if(!dataDir) return null;
            const ledgerDir=join(dataDir,LEDGER_DIR),lockDir=join(dataDir,LEDGER_LOCK_DIR),stateDir=join(dataDir,LEDGER_STATE_DIR);
            let dst=lstatSync(ledgerDir,{throwIfNoEntry:false});
            if(!dst){
                mkdirSync(ledgerDir,{recursive:true,mode:0o700});
                dst=lstatSync(ledgerDir,{throwIfNoEntry:false});
            }
            if(!dst||dst.isSymbolicLink()||!dst.isDirectory()) return null;
            let lst=lstatSync(lockDir,{throwIfNoEntry:false});
            if(!lst){
                mkdirSync(lockDir,{recursive:true,mode:0o700});
                lst=lstatSync(lockDir,{throwIfNoEntry:false});
            }
            if(!lst||lst.isSymbolicLink()||!lst.isDirectory()) return null;
            let sst=lstatSync(stateDir,{throwIfNoEntry:false});
            if(!sst){
                mkdirSync(stateDir,{recursive:true,mode:0o700});
                sst=lstatSync(stateDir,{throwIfNoEntry:false});
            }
            if(!sst||sst.isSymbolicLink()||!sst.isDirectory()) return null;
            return {dataDir,ledgerDir,lockDir,stateDir};
        }catch{return null;}
    }
    #ensureAcl(paths,tag) {
        if(process.platform!=='win32') return true;
        if(this.#aclState==='ok') return true;
        if(this.#aclState==='failed') return false;
        this.#aclState='failed';
        let workDir=null,child=null;
        try{
            const jobs=[
                {isDir:true,parent:paths.dataDir,name:LEDGER_DIR,target:paths.ledgerDir},
                {isDir:true,parent:paths.dataDir,name:LEDGER_LOCK_DIR,target:paths.lockDir},
                {isDir:true,parent:paths.dataDir,name:LEDGER_STATE_DIR,target:paths.stateDir,verify:false},
            ];
            const addExisting=(dir,accept)=>{
                let names=[];
                try{names=readdirSync(dir);}catch{return;}
                for(const name of names){
                    if(!accept(name)) continue;
                    const target=join(dir,name);
                    let st=null;
                    try{st=lstatSync(target,{throwIfNoEntry:false});}catch{continue;}
                    if(isUnsafeFileStat(st)) continue;
                    jobs.push({isDir:false,parent:dir,name,target});
                }
            };
            addExisting(paths.ledgerDir,name=>name.startsWith(tag+'.jsonl'));
            addExisting(paths.lockDir,name=>name.startsWith(tag+LEDGER_LOCK_SUFFIX));
            addExisting(paths.stateDir,name=>name.startsWith(tag+'.'));
            workDir=join(tmpdir(),'xmt02-acl-'+randomBytes(8).toString('hex'));
            mkdirSync(workDir,{recursive:true,mode:0o700});
            const resultFile=join(workDir,'result.json');
            child=spawn(process.execPath,[...inheritedRequireArgs(),'-e',ACL_HELPER_SOURCE,resultFile,workDir,JSON.stringify(jobs)],
                {stdio:'ignore',windowsHide:true,env:process.env});
            const deadline=Date.now()+LEDGER_ACL_TIMEOUT_MS;
            let result=null;
            for(;;){
                if(existsSync(resultFile)){
                    try{
                        const parsed=JSON.parse(readFileSync(resultFile,'utf8'));
                        if(isRecord(parsed)) result=parsed;
                    }catch{}
                    if(result) break;
                }
                const remaining=deadline-Date.now();
                if(remaining<=0) break;
                sleepSync(Math.min(5,remaining));
            }
            if(result&&result.ok===true){
                this.#aclState='ok';
                this.#aclReason=null;
                return true;
            }
            this.#aclReason=result&&typeof result.reason==='string'?result.reason:'acl-timeout';
            return false;
        }catch{
            this.#aclReason='acl-helper-error';
            return false;
        }finally{
            if(child){
                try{if(child.exitCode===null) child.kill('SIGKILL');}catch{}
                try{child.unref();}catch{}
            }
            if(workDir){
                try{rmSync(workDir,{recursive:true,force:true});}catch{}
            }
        }
    }
    #mutateMeta(paths,tag,mutator,{compactEvents=true}={}) {
        if(!paths?.stateDir) return false;
        try{
            const sst=lstatSync(paths.stateDir,{throwIfNoEntry:false});
            if(!sst||sst.isSymbolicLink()||!sst.isDirectory()) return false;
            const metaFile=join(paths.stateDir,tag+'.json');
            const eventsFile=join(paths.stateDir,tag+'.events.jsonl');
            let mst=null;
            try{mst=lstatSync(metaFile,{throwIfNoEntry:false});}catch{return false;}
            if(mst&&(mst.isSymbolicLink()||!mst.isFile()||Number(mst.nlink)!==1||Number(mst.size)>LEDGER_META_MAX)) return false;
            let meta=emptyMeta(tag);
            if(mst){
                try{
                    const parsed=normalizeMeta(JSON.parse(readFileSync(metaFile,'utf8')),tag);
                    if(parsed) meta=parsed;
                }catch{return false;}
            }
            let movedEvents=null;
            if(compactEvents){
                let est=null;
                try{est=lstatSync(eventsFile,{throwIfNoEntry:false});}catch{est=null;}
                if(est&&!est.isSymbolicLink()&&est.isFile()&&Number(est.nlink)===1&&Number(est.size)<=LEDGER_EVENTS_MAX){
                    const moved=eventsFile+'.merge-'+randomBytes(6).toString('hex');
                    try{renameSync(eventsFile,moved);movedEvents=moved;}catch{movedEvents=null;}
                    if(movedEvents){
                        try{
                            const events=[];
                            for(const line of readFileSync(movedEvents,'utf8').split('\n')){
                                if(!line.trim()) continue;
                                const event=parseEventLine(line,tag);
                                if(event) events.push(event);
                            }
                            applyEventsToMeta(meta,events);
                        }catch{}
                    }
                }
            }
            mutator(meta);
            if(Object.keys(meta.writers).length>LEDGER_META_WRITERS_MAX) meta.writersOverflow=true;
            const payload=Buffer.from(JSON.stringify(meta));
            if(payload.length>LEDGER_META_MAX){
                if(movedEvents){try{renameSync(movedEvents,eventsFile);}catch{}}
                return false;
            }
            const tmp=metaFile+'.tmp-'+randomBytes(6).toString('hex');
            let fd=-1,written=0;
            try{
                fd=openSync(tmp,fsConstants.O_WRONLY|fsConstants.O_CREAT|fsConstants.O_EXCL|(fsConstants.O_NOFOLLOW||0),0o600);
                while(written<payload.length){
                    const n=writeSync(fd,payload,written,payload.length-written);
                    if(!n) throw Error('short meta write');
                    written+=n;
                }
                closeSync(fd);fd=-1;
                const before=lstatSync(metaFile,{throwIfNoEntry:false});
                if(before&&(before.isSymbolicLink()||!before.isFile()||Number(before.nlink)!==1)) throw Error('unsafe meta target');
                renameSync(tmp,metaFile);
                if(movedEvents){try{unlinkSync(movedEvents);}catch{}movedEvents=null;}
                return true;
            }catch{
                if(fd>=0) try{closeSync(fd);}catch{}
                try{unlinkSync(tmp);}catch{}
                if(movedEvents){try{renameSync(movedEvents,eventsFile);}catch{}}
                return false;
            }
        }catch{return false;}
    }
    #recordMetaOutcome(paths,tag,sample,outcome,reason=null) {
        return this.#mutateMeta(paths,tag,meta=>{
            let writer=meta.writers[this.#writer];
            if(!writer){
                if(Object.keys(meta.writers).length>=LEDGER_META_WRITERS_MAX){meta.writersOverflow=true;return;}
                writer={maxSample:0,persisted:0};meta.writers[this.#writer]=writer;
            }
            if(sample>writer.maxSample) writer.maxSample=sample;
            if(outcome==='persisted'){writer.persisted++;meta.persistedSamples++;}
            else{
                meta.skippedSamples++;
                if(reason&&LEDGER_SKIP_REASONS.has(reason)) meta.skippedByReason[reason]=(meta.skippedByReason[reason]||0)+1;
            }
        });
    }
    #appendGapEvent(paths,tag,event) {
        if(!paths?.stateDir||!LEDGER_SKIP_REASONS.has(event.reason)) return false;
        try{
            const sst=lstatSync(paths.stateDir,{throwIfNoEntry:false});
            if(!sst||sst.isSymbolicLink()||!sst.isDirectory()) return false;
            const eventsFile=join(paths.stateDir,tag+'.events.jsonl');
            let est=null;
            try{est=lstatSync(eventsFile,{throwIfNoEntry:false});}catch{return false;}
            const line=Buffer.from(JSON.stringify({writer:this.#writer,sample:event.sample,reason:event.reason})+'\n');
            if(est&&(est.isSymbolicLink()||!est.isFile()||Number(est.nlink)!==1||Number(est.size)+line.length>LEDGER_EVENTS_MAX)) return false;
            const fd=openSync(eventsFile,fsConstants.O_WRONLY|fsConstants.O_CREAT|fsConstants.O_APPEND|(fsConstants.O_NOFOLLOW||0),0o600);
            try{
                let written=0;
                while(written<line.length){
                    const n=writeSync(fd,line,written,line.length-written);
                    if(!n) throw Error('short event write');
                    written+=n;
                }
            }finally{try{closeSync(fd);}catch{}}
            return true;
        }catch{return false;}
    }
    #quarantine(file,tag,paths) {
        // Move an abnormal rotation/current target aside without following links
        // or deleting user data. Quarantine count/bytes stay strictly bounded:
        // room is reserved (oldest entries pruned without following links)
        // before the new entry is created; if room cannot be made, fail closed.
        let entryBytes=0;
        try{
            const st=lstatSync(file,{throwIfNoEntry:false});
            if(!st) return true;
            entryBytes=entryBytesNoFollow(file,LEDGER_QUARANTINE_MAX_BYTES+1);
            if(entryBytes>LEDGER_QUARANTINE_MAX_BYTES) return false;
        }catch{return false;}
        const dir=dirname(file);
        const pruned=this.#pruneQuarantine(dir,tag,1,entryBytes);
        if(!pruned.ok) return false;
        const nowIso=new Date().toISOString();
        const recordPruned=()=>{
            if(!paths||!pruned.prunedFiles) return;
            this.#mutateMeta(paths,tag,meta=>{
                meta.quarantine.prunedFiles+=pruned.prunedFiles;
                meta.quarantine.prunedBytes+=pruned.prunedBytes;
                meta.quarantine.lastPrunedAt=nowIso;
            });
        };
        let renamed=false,removed=false;
        try{renameSync(file,file+'.quarantine-'+this.#writer+'-'+randomBytes(2).toString('hex'));renamed=true;}
        catch{
            let st=null;
            try{st=lstatSync(file,{throwIfNoEntry:false});}catch{}
            if(!st){removed=true;}
            else if(st.isSymbolicLink()||st.isFile()||Number(st.nlink)>1){
                if(safeUnlink(file)) removed=true; else {recordPruned();return false;}
            }else {recordPruned();return false;}
        }
        if(paths){
            this.#mutateMeta(paths,tag,meta=>{
                if(pruned.prunedFiles){
                    meta.quarantine.prunedFiles+=pruned.prunedFiles;
                    meta.quarantine.prunedBytes+=pruned.prunedBytes;
                    meta.quarantine.lastPrunedAt=nowIso;
                }
                if(renamed){
                    meta.quarantine.totalFiles++;
                    meta.quarantine.totalBytes+=entryBytes;
                    if(!meta.quarantine.firstAt) meta.quarantine.firstAt=nowIso;
                    meta.quarantine.lastAt=nowIso;
                }
            });
        }
        return true;
    }
    #pruneQuarantine(dir,tag,extraFiles=0,extraBytes=0) {
        const entries=[];
        let names=[];
        try{names=readdirSync(dir);}catch{return {ok:extraFiles<=LEDGER_QUARANTINE_MAX_FILES&&extraBytes<=LEDGER_QUARANTINE_MAX_BYTES,prunedFiles:0,prunedBytes:0};}
        for(const name of names){
            if(!isQuarantineName(name,tag)) continue;
            const full=join(dir,name);
            let st=null;
            try{st=lstatSync(full,{throwIfNoEntry:false});}catch{continue;}
            if(!st) continue;
            entries.push({full,mtime:Number(st.mtimeMs)||0,bytes:entryBytesNoFollow(full,LEDGER_QUARANTINE_MAX_BYTES+1)});
        }
        entries.sort((a,b)=>a.mtime-b.mtime);
        let totalFiles=entries.length+extraFiles,totalBytes=entries.reduce((n,e)=>n+e.bytes,0)+extraBytes;
        let prunedFiles=0,prunedBytes=0;
        for(const entry of entries){
            if(totalFiles<=LEDGER_QUARANTINE_MAX_FILES&&totalBytes<=LEDGER_QUARANTINE_MAX_BYTES) break;
            if(removeEntryNoFollow(entry.full)){
                totalFiles--;totalBytes-=entry.bytes;prunedFiles++;prunedBytes+=entry.bytes;
            }
        }
        return {ok:totalFiles<=LEDGER_QUARANTINE_MAX_FILES&&totalBytes<=LEDGER_QUARANTINE_MAX_BYTES,prunedFiles,prunedBytes};
    }
    #readLockOwner(file) {
        return readLockRecord(file);
    }
    #sameOwner(a,b) {
        return sameLockOwner(a,b);
    }
    #cleanupLockDir(lockFile) {
        try{
            const dir=dirname(lockFile),base=basename(lockFile);
            let names=[];
            try{names=readdirSync(dir);}catch{return;}
            for(const name of names){
                const isTmp=name.startsWith(base+'.tmp-');
                if(!isTmp&&name!==base+LEDGER_RECLAIM_SUFFIX) continue;
                const full=join(dir,name);
                let st=null;
                try{st=lstatSync(full,{throwIfNoEntry:false});}catch{continue;}
                if(!st||!(st.isSymbolicLink()||st.isFile())) continue;
                // Another process may be preparing its publish temp file for an
                // acquisition that started before this lock was taken; keep fresh
                // temp files, but remove those whose owner record names a dead
                // process (orphan left behind by a crash). Legacy .reclaim
                // guards are never reused by this protocol and are removed.
                if(isTmp&&Date.now()-Number(st.mtimeMs||0)<30000){
                    const owner=readLockRecord(full);
                    // A valid record naming a live process is a waiter's prepared
                    // temp: keep it. Dead-owner records are crash leftovers. An
                    // empty/partial record is either a crash leftover or a live
                    // writer mid-write; removing it is safe because a publisher
                    // whose temp vanished gets ENOENT and simply re-prepares.
                    const orphan=owner.kind==='json'
                        ? owner.pid!==process.pid&&!pidAlive(owner.pid)
                        : owner.kind==='empty'||owner.kind==='malformed';
                    if(!orphan) continue;
                }
                safeUnlink(full);
            }
        }catch{}
    }
    #reclaimStaleLock(lockFile,owner) {
        const identity=owner.kind==='json'?owner.token.slice(0,12):'legacy-'+owner.pid;
        const claim=lockFile+'.claim-'+identity;
        try{
            try{linkSync(lockFile,claim);}
            catch(error){
                if(error?.code==='EEXIST'){
                    try{
                        const ls=lstatSync(lockFile,{throwIfNoEntry:false});
                        const cs=lstatSync(claim,{throwIfNoEntry:false});
                        if(cs&&(cs.isSymbolicLink()||!cs.isFile())) return 'unsafe';
                        if(cs&&ls&&ls.dev===cs.dev&&ls.ino===cs.ino){
                            if(Date.now()-Number(cs.mtimeMs||0)>500){
                                const now=this.#readLockOwner(lockFile);
                                if(now&&(now.kind==='json'||now.kind==='legacy')&&this.#sameOwner(now,owner)&&!pidAlive(now.pid)){
                                    try{unlinkSync(lockFile);}catch{}
                                    try{unlinkSync(claim);}catch{}
                                    return true;
                                }
                            }
                        }else if(cs&&(!ls||ls.dev!==cs.dev||ls.ino!==cs.ino)){try{unlinkSync(claim);}catch{}}
                    }catch{return 'unsafe';}
                }
                return false;
            }
            const ls=lstatSync(lockFile,{throwIfNoEntry:false});
            const cs=lstatSync(claim,{throwIfNoEntry:false});
            const now=this.#readLockOwner(claim);
            if(!ls||!cs||ls.dev!==cs.dev||ls.ino!==cs.ino||!now||!this.#sameOwner(now,owner)||pidAlive(now.pid)){
                try{unlinkSync(claim);}catch{}
                return false;
            }
            try{unlinkSync(lockFile);}catch{}
            try{unlinkSync(claim);}catch{}
            return true;
        }catch{try{unlinkSync(claim);}catch{};return false;}
    }
    #acquireLock(lockFile) {
        const token=randomBytes(16).toString('hex');
        const deadline=Date.now()+LEDGER_LOCK_TIMEOUT_MS;
        const lockDir=dirname(lockFile),base=basename(lockFile);
        const payload=Buffer.from(JSON.stringify({v:2,pid:process.pid,token,at:Date.now(),startedAt:PROCESS_STARTED_AT}));
        // Prepare one atomic-publish temp file per acquisition and reuse it for
        // every retry: while the lock is held waiters only poll the lock path and
        // do not create/delete files, keeping the critical section short and the
        // lock-free handoff window small under contention.
        let tmp=null,tmpReady=false;
        const prepare=()=>{
            if(tmpReady) return true;
            const candidate=join(lockDir,base+'.tmp-'+token.slice(0,12));
            let fd=-1;
            try{
                fd=openSync(candidate,fsConstants.O_WRONLY|fsConstants.O_CREAT|fsConstants.O_EXCL|(fsConstants.O_NOFOLLOW||0),0o600);
                let written=0;
                while(written<payload.length){
                    const n=writeSync(fd,payload,written,payload.length-written);
                    if(!n) throw Error('short lock write');
                    written+=n;
                }
                tmp=candidate;tmpReady=true;
                return true;
            }catch{
                return false;
            }finally{if(fd>=0) try{closeSync(fd);}catch{}}
        };
        // Cache the parsed owner by lock-file identity while waiting: the lock
        // inode/payload is immutable for an owner, so waiters avoid re-opening
        // and reading a contended lock file on every short retry.
        let cachedSig='',cachedOwner=null;
        try{
            for(;;){
                let st=null;
                try{st=lstatSync(lockFile,{throwIfNoEntry:false});}catch{st=null;}
                if(st&&(st.isSymbolicLink()||!st.isFile()||Number(st.size)>512))
                    return {ok:false,reason:'lock-path-unsafe'};
                if(st&&Number(st.nlink)!==1&&!lockFileStatSafe(lockFile))
                    return {ok:false,reason:'lock-path-unsafe'};
                if(st){
                    const sig=st.dev+':'+st.ino+':'+st.size+':'+Number(st.mtimeMs)+':'+Number(st.nlink);
                    if(sig!==cachedSig){cachedOwner=this.#readLockOwner(lockFile);cachedSig=sig;}
                }else{cachedOwner=null;cachedSig='';}
                let linked=false;
                if(!st&&prepare()){
                    try{
                        linkSync(tmp,lockFile);
                        linked=true;
                        // Drop the publish hardlink immediately: keeping it would
                        // expose a transient nlink=2 lock to waiters that check
                        // link safety, and widen the window for false positives.
                        try{unlinkSync(tmp);}catch{}
                        tmp=null;tmpReady=false;
                    }catch(error){
                        const code=error?.code;
                        if(code==='ENOENT'){tmp=null;tmpReady=false;}
                        if(code==='EEXIST'||code==='ENOENT'){ /* raced with another publisher: classify owner below */ }
                        else if(code==='EPERM'||code==='EACCES'||code==='ENOTSUP'||code==='EOPNOTSUPP'||code==='EXDEV'){
                            // Filesystem without hardlink support: fall back to an
                            // exclusive create with the same owner payload. A crash
                            // in the write window leaves an empty/partial lock which
                            // is then surfaced as explicit maintenance (never stolen).
                            let efd=-1;
                            try{
                                efd=openSync(lockFile,fsConstants.O_WRONLY|fsConstants.O_CREAT|fsConstants.O_EXCL|(fsConstants.O_NOFOLLOW||0),0o600);
                                let written=0;
                                while(written<payload.length){
                                    const n=writeSync(efd,payload,written,payload.length-written);
                                    if(!n) throw Error('short lock write');
                                    written+=n;
                                }
                                linked=true;
                            }catch{ /* existing lock or unsafe path: classify below */ }
                            finally{if(efd>=0) try{closeSync(efd);}catch{}}
                        }else return {ok:false,reason:'lock-busy'};
                    }
                }
                if(linked){
                    heldLockTokens.add(token);
                    this.#cleanupLockDir(lockFile);
                    return {ok:true,lockFile,token};
                }
                const owner=st?cachedOwner:this.#readLockOwner(lockFile);
                const cls=classifyLock(owner);
                if(cls?.stale){
                    const reclaimed=this.#reclaimStaleLock(lockFile,owner);
                    if(reclaimed===true) continue;
                    if(reclaimed==='unsafe') return {ok:false,reason:'lock-busy',maintenance:true,maintenanceReason:'lock-claim-unsafe'};
                }else if(cls?.maintenance){
                    return {ok:false,reason:'lock-busy',maintenance:true,maintenanceReason:cls.reason};
                }
                const remaining=deadline-Date.now();
                if(remaining<=0) return {ok:false,reason:'lock-busy'};
                sleepSync(Math.min(remaining,LEDGER_LOCK_RETRY_MS*(0.5+Math.random())));
            }
        }finally{
            if(tmp) try{unlinkSync(tmp);}catch{}
        }
    }
    #releaseLock(lockFile,token) {
        try{
            for(let attempt=0;attempt<20;attempt++){
                const owner=this.#readLockOwner(lockFile);
                if(!owner||owner.kind==='missing') break;
                if(owner.kind==='json'&&owner.token===token){
                    if(safeUnlink(lockFile)){
                        sleepSync(LEDGER_RELEASE_YIELD_MS*(0.5+Math.random()));
                        break;
                    }
                }else if(owner.kind!=='unreadable') break;
                sleepSync(1);
            }
        }catch{}finally{heldLockTokens.delete(token);}
    }
    #repairTail(fd, tag) {
        // Returns the size after making the file end on a complete line.
        const size=Number(fstatSync(fd).size);
        if(size<=0) return 0;
        const one=Buffer.alloc(1);
        readSync(fd,one,0,1,size-1);
        if(one[0]===0x0a) return size;
        const length=Math.min(size,LEDGER_MAX_READ);
        const buf=Buffer.alloc(length);
        let offset=0;
        while(offset<length){
            const n=readSync(fd,buf,offset,length-offset,size-length+offset);
            if(!n) break;
            offset+=n;
        }
        const index=buf.lastIndexOf(0x0a);
        const tail=buf.subarray(index+1);
        try{
            const parsed=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(tail));
            if(parseStoredRow(parsed,tag).ok){
                if(writeSync(fd,Buffer.from('\n'),0,1,size)!==1) return size;
                return size+1;
            }
        }catch{}
        const cut=size-length+index+1;
        ftruncateSync(fd,cut);
        return cut;
    }
    #openCurrent(current) {
        const flags=fsConstants.O_RDWR|fsConstants.O_CREAT|(fsConstants.O_NOFOLLOW||0);
        const fd=openSync(current,flags,0o600);
        try{
            const fst=fstatSync(fd,{bigint:true});
            if(!fst.isFile()||fst.nlink!==1n||fst.size>BigInt(LEDGER_MAX_READ)) throw Error('unsafe ledger target');
            let lst=null;
            try{lst=lstatSync(current,{throwIfNoEntry:false,bigint:true});}catch{lst=null;}
            if(!lst||lst.isSymbolicLink()||!lst.isFile()||lst.nlink!==1n||
                lst.dev!==fst.dev||lst.ino!==fst.ino) throw Error('ledger target changed');
            return fd;
        }catch(error){
            try{closeSync(fd);}catch{}
            throw error;
        }
    }
    #rotate(dir,current,previous,tag,paths) {
        const prev=lstatSync(previous,{throwIfNoEntry:false});
        if(prev){
            if(isUnsafeFileStat(prev)||Number(prev.size)>LEDGER_MAX_READ){
                if(!this.#quarantine(previous,tag,paths)) return false;
            }
        }
        try{renameSync(current,previous);}
        catch{
            // Replace an existing safe regular target explicitly under the lock.
            const now=lstatSync(previous,{throwIfNoEntry:false});
            if(now){
                if(isUnsafeFileStat(now)||Number(now.size)>LEDGER_MAX_READ){
                    if(!this.#quarantine(previous,tag,paths)) return false;
                }else if(!safeUnlink(previous)) return false;
            }
            renameSync(current,previous);
        }
        return true;
    }
    #persist(record, row, at) {
        // Observation durability must never affect replies, permissions or turn outcomes.
        let tag=null;
        try {
            if (!this.#dataDir) return;
            tag = accountTagOf(record.scope.account);
            if (!LEDGER_TAG.test(tag)) return;
            this.#recordPersist(tag,'attempted');
            if (!at) { this.#recordPersist(tag,'skipped','invalid-clock',{durable:false}); return; }
            const paths=this.#ensurePaths();
            if(!paths){ this.#recordPersist(tag,'skipped','ledger-path-unsafe',{durable:false}); return; }
            if(!this.#ensureAcl(paths,tag)){ this.#recordPersist(tag,'skipped','acl-unverified',{durable:false}); return; }
            const current=join(paths.ledgerDir,tag+'.jsonl'),previous=current+'.old';
            const lockFile=join(paths.lockDir,tag+LEDGER_LOCK_SUFFIX);
            const lock=this.#acquireLock(lockFile);
            if(!lock.ok){
                // Lock path/ACL are verified here, so a bounded skip can be
                // journaled durably without taking the contended lock. If the
                // journal itself cannot be written the skip stays in-process
                // only and is never counted as durably accounted.
                const journaled=lock.reason==='lock-busy'&&
                    this.#appendGapEvent(paths,tag,{sample:row.sample,reason:'lock-busy'});
                this.#recordPersist(tag,'skipped',lock.reason,{durable:journaled});
                return;
            }
            try {
                // Revalidate directories after ACL/lock so a symlink swap cannot redirect writes.
                let dst=lstatSync(paths.ledgerDir,{throwIfNoEntry:false});
                let lst=lstatSync(paths.lockDir,{throwIfNoEntry:false});
                if(!dst||dst.isSymbolicLink()||!dst.isDirectory()||!lst||lst.isSymbolicLink()||!lst.isDirectory()){
                    this.#recordPersist(tag,'skipped','ledger-path-unsafe',{durable:false}); return;
                }
                const entry={at,accountTag:tag,generation:record.scope.generation,writer:this.#writer,...row};
                const line=Buffer.from(JSON.stringify(entry)+'\n');
                let cur=lstatSync(current,{throwIfNoEntry:false});
                if(cur&&(isUnsafeFileStat(cur)||Number(cur.size)>LEDGER_MAX_READ)){
                    if(!this.#quarantine(current,tag,paths)){
                        const rec=this.#recordMetaOutcome(paths,tag,row.sample,'skipped','quarantine-limit');
                        this.#recordPersist(tag,'skipped','quarantine-limit',{durable:rec}); return;
                    }
                    cur=null;
                }
                let fd;
                try{fd=this.#openCurrent(current);}
                catch{
                    const rec=this.#recordMetaOutcome(paths,tag,row.sample,'skipped','ledger-file-unsafe');
                    this.#recordPersist(tag,'skipped','ledger-file-unsafe',{durable:rec}); return;
                }
                try{
                    let size=this.#repairTail(fd,tag);
                    if(size>0&&size+line.length>this.#maxFileBytes){
                        closeSync(fd);
                        fd=-1;
                        if(!this.#rotate(paths.ledgerDir,current,previous,tag,paths)){
                            const rec=this.#recordMetaOutcome(paths,tag,row.sample,'skipped','quarantine-limit');
                            this.#recordPersist(tag,'skipped','quarantine-limit',{durable:rec}); return;
                        }
                        try{fd=this.#openCurrent(current);}
                        catch{
                            const rec=this.#recordMetaOutcome(paths,tag,row.sample,'skipped','ledger-file-unsafe');
                            this.#recordPersist(tag,'skipped','ledger-file-unsafe',{durable:rec}); return;
                        }
                        size=0;
                    }
                    let written=0;
                    while(written<line.length){
                        const n=writeSync(fd,line,written,line.length-written,size+written);
                        if(!n) throw Error('short ledger write');
                        written+=n;
                    }
                    try{fsyncSync(fd);}catch{}
                }finally{
                    if(fd>=0) try{closeSync(fd);}catch{}
                }
                this.#recordMetaOutcome(paths,tag,row.sample,'persisted');
                this.#recordPersist(tag,'persisted');
            } catch {
                const rec=this.#recordMetaOutcome(paths,tag,row.sample,'skipped','persist-error');
                this.#recordPersist(tag,'skipped','persist-error',{durable:rec});
            } finally {
                this.#releaseLock(lockFile,lock.token);
            }
        } catch {
            if(tag&&LEDGER_TAG.test(tag)) this.#recordPersist(tag,'skipped','persist-error',{durable:false});
        }
    }
    #finish(chat, record, status, usage = null, outcome = 'unknown') {
        this.#active.delete(chat);
        const ended = this.#clock();
        const elapsed = ended - record.start;
        // Finite but out-of-range clock values must not throw inside toISOString;
        // the sample stays in memory while persistence is skipped without a
        // malformed timestamp. A throwing clock still propagates as before.
        const at = Number.isFinite(ended) && ended >= 0 && ended <= DATE_MAX_MS ? new Date(ended).toISOString() : null;
        const row = Object.freeze({sample: ++this.#next, coverage:LEDGER_COVERAGE,
            status, outcome, durationMs:count(elapsed) ? elapsed : null, usage:usage ? Object.freeze(usage) : null,
            cost:null, costStatus:LEDGER_COST_STATUS});
        this.#rows.push({chat,account:record.scope.account,generation:record.scope.generation,row});
        if (this.#rows.length > 512) this.#rows.shift();
        this.#persist(record, row, at);
    }
    observe(chat, scope, event) {
        // Observation must never change session behavior, including malformed
        // host payloads or projection/clock failures.
        try {
            const type = event?.type;
            if (!['turn/start','turn/end','assistant/message','assistant/attempt'].includes(type)) return;
            let record = this.#active.get(chat);
            const seq = seqNumber(event), turn = turnNumber(event);
            if (record && !sameScope(record.scope,scope)) {
                this.#finish(chat,record,'scope-changed');
                record = undefined;
                if (type !== 'turn/start') return;
            }
            if (seq !== null) {
                const latest = this.#latest.get(chat);
                if (latest && sameScope(latest.scope,scope) && seq <= latest.seq) return;
                if (scopeValid(scope)) this.#latest.set(chat,{scope:{...scope},seq});
            }
            if (type === 'turn/start') {
                if (record) this.#finish(chat,record,'interrupted');
                if (!scopeValid(scope) || seq === null || turn === null) return;
                this.#active.set(chat,{scope:{...scope},turn,seq,start:this.#clock(),
                    baseline:this.#projection(scope),reported:false,positive:false,invalid:false});
                return;
            }
            if (!record) return;
            if (seq === null || (turn !== null && turn !== record.turn)) {
                record.invalid = true;
                return;
            }
            if (seq <= record.seq) return;
            record.seq = seq;
            if (type === 'assistant/message' || type === 'assistant/attempt') {
                const data = event.data;
                const receipts = [data?.usage, ...streamUsages(data?.stream)];
                record.reported ||= receipts.some(knownUsage);
                record.positive ||= receipts.some(positiveUsage);
                return;
            }
            const outcome = ['completed','cancelled','error'].includes(event.data?.reason?.kind) ? event.data.reason.kind : 'unknown';
            if (turn === null || record.invalid) return this.#finish(chat,record,'ambiguous-event',null,outcome);
            if (!record.reported) return this.#finish(chat,record,'usage-not-reported',null,outcome);
            const end = this.#projection(scope);
            if (!record.baseline || !end || keys.some(k => end[k] < record.baseline[k]))
                return this.#finish(chat,record,'projection-unavailable-or-reset',null,outcome);
            const usage = Object.fromEntries(keys.map(k => [k, end[k] - record.baseline[k]]));
            const totalTokens = keys.reduce((sum,k)=>sum+usage[k],0);
            if (!count(totalTokens) || (record.positive && totalTokens === 0))
                return this.#finish(chat,record,'projection-incomplete',null,outcome);
            this.#finish(chat,record,'observed-delta',{...usage,totalTokens},outcome);
        } catch { this.#active.delete(chat); }
    }
    forget(chat) {
        const record = this.#active.get(chat);
        this.#latest.delete(chat);
        if (record) try { this.#finish(chat,record,'interrupted'); } catch { this.#active.delete(chat); }
    }
    dispose() {
        for (const chat of this.#active.keys()) this.forget(chat);
        this.#active.clear();
        this.#latest.clear();
    }
    snapshot(scope) {
        return this.#rows.filter(r=>!scope || (r.account===scope.account && r.generation===scope.generation && (scope.chat===undefined || r.chat===scope.chat)))
            .map(({row})=>({...row, usage:row.usage ? {...row.usage} : null}));
    }
    summary(scope) {
        const rows=this.snapshot(scope), observed=rows.filter(row=>row.usage!==null);
        const totals = Object.fromEntries([...keys,'totalTokens'].map(k=>{
            const sum=observed.reduce((n,r)=>n+r.usage[k],0);
            return [k, observed.length && count(sum) ? sum : null];
        }));
        return {samples:rows.length, observed:observed.length, unknown:rows.length-observed.length, totals, cost:null,
            persistence:this.persistenceGaps(scope||{})};
    }
    #scanRetained(scope = {}) {
        const baseIntegrity=()=>({readableFiles:0,damagedFiles:0,damagedLines:0,invalidRows:0,tornTail:false,unsafeFiles:0,
            quarantinedFiles:0,quarantinedBytes:0,quarantineLimitFiles:LEDGER_QUARANTINE_MAX_FILES,
            quarantineLimitBytes:LEDGER_QUARANTINE_MAX_BYTES,pathState:'missing',lockState:'ok',
            lockReason:null,maintenanceRequired:false,
            quarantinedTotalFiles:null,quarantinedTotalBytes:null,quarantinedPrunedFiles:null,quarantinedPrunedBytes:null,
            quarantinedFirstAt:null,quarantinedLastAt:null,quarantinedLastPrunedAt:null,
            quarantineHistory:{known:false,activeFiles:0,activeBytes:0,totalFiles:null,totalBytes:null,prunedFiles:null,prunedBytes:null,
                firstQuarantinedAt:null,lastQuarantinedAt:null,lastPrunedAt:null},
            metadataState:'missing',eventsState:'missing'});
        const fail=(state,reason,extra={})=>({state,reason,rows:[],integrity:{...baseIntegrity(),...extra},
            gaps:computeRetainedGaps([],null)});
        try {
            if (!this.#dataDir || typeof scope.account !== 'string' || !scope.account) return fail('missing','unconfigured');
            const tag = accountTagOf(scope.account);
            if (!LEDGER_TAG.test(tag)) return fail('missing','invalid-tag');
            const layout=inspectLedgerLayout(this.#dataDir,tag);
            if(layout.state==='missing') return fail('missing',layout.reason);
            if(layout.state==='unsafe'){
                const integrity={...baseIntegrity()};
                if(layout.reason==='lock-path-unsafe'){integrity.pathState='ok';integrity.lockState='unsafe';}
                else {integrity.pathState='unsafe';integrity.lockState='unknown';}
                integrity.unsafeFiles=1;
                integrity.damagedFiles=1;
                return {state:'unsafe',reason:layout.reason,rows:[],integrity,gaps:computeRetainedGaps([],null)};
            }
            const integrity={...baseIntegrity(),pathState:'ok'};
            const diagnostics=readLedgerMetadata(this.#dataDir,tag);
            const lockHealth=inspectLockHealth(layout);
            integrity.lockState=lockHealth.lockState;
            integrity.lockReason=lockHealth.lockReason;
            integrity.maintenanceRequired=lockHealth.maintenanceRequired;
            integrity.metadataState=diagnostics.metaState;
            integrity.eventsState=diagnostics.eventsState;
            const quarantines=collectQuarantine(layout.ledgerDir,tag);
            integrity.quarantinedFiles=quarantines.files;
            integrity.quarantinedBytes=quarantines.bytes;
            Object.assign(integrity,quarantineDiagnostics(quarantines,diagnostics));
            const rows=[];
            const decoder=new TextDecoder('utf-8',{fatal:true});
            for (const filename of [layout.previous, layout.current]) {
                let stat = null;
                try { stat = lstatSync(filename, {throwIfNoEntry:false}); } catch {}
                if (!stat) continue;
                if (stat.isSymbolicLink()||!stat.isFile()||Number(stat.nlink)!==1||Number(stat.size)>LEDGER_MAX_READ) {
                    if(stat.isSymbolicLink()||!stat.isFile()||Number(stat.nlink)!==1) integrity.unsafeFiles++;
                    integrity.damagedFiles++;
                    continue;
                }
                let text;
                try {
                    const buf=readFileSync(filename);
                    text=decoder.decode(buf);
                } catch { integrity.damagedLines++; continue; }
                integrity.readableFiles++;
                const endedWithNewline = text.endsWith('\n');
                const lines = text.split('\n');
                if (endedWithNewline) lines.pop();
                for (let i = 0; i < lines.length; i++) {
                    const line = lines[i];
                    if (!line) continue;
                    let raw;
                    try { raw = JSON.parse(line); } catch {
                        integrity.damagedLines++;
                        if (i === lines.length - 1 && !endedWithNewline) integrity.tornTail = true;
                        continue;
                    }
                    const parsed=parseStoredRow(raw,tag);
                    if (!parsed.ok) { integrity.invalidRows++; continue; }
                    if (scope.generation !== undefined && parsed.row.generation !== scope.generation) continue;
                    rows.push(parsed.row);
                }
            }
            const gaps=computeRetainedGaps(rows,diagnostics);
            const metaDamaged=diagnostics.metaState==='damaged'||diagnostics.eventsState==='damaged';
            const metaUnsafe=diagnostics.metaState==='unsafe'||diagnostics.eventsState==='unsafe';
            const state=deriveRetainedState({
                unsafe:integrity.unsafeFiles>0||metaUnsafe,
                damaged:integrity.damagedFiles>0||integrity.damagedLines>0||integrity.invalidRows>0||integrity.tornTail||metaDamaged,
                quarantined:integrity.quarantinedFiles>0,
                readableFiles:integrity.readableFiles,
                rowsCount:rows.length,
                lockHealth,
                skippedSamples:gaps.skippedSamples,
            });
            const stateReason=state==='maintenance'?lockHealth.lockReason:state==='unsafe'&&metaUnsafe?'state-path-unsafe':null;
            return {state,reason:stateReason,rows,integrity,gaps};
        } catch { return fail('damaged','scan-error',{damagedFiles:1}); }
    }
    // Sanitized retained rows for the given account (optionally a generation).
    // Reads at most two bounded files per account tag; damaged/unsafe files are
    // reported in integrity instead of hiding valid data from the other file.
    // Returned rows contain only whitelist-validated fields.
    retainedRows(scope = {}) {
        return this.#scanRetained(scope).rows;
    }
    retainedSummary(scope = {}) {
        const {rows, integrity, state, reason, gaps} = this.#scanRetained(scope);
        const summary = summarize(rows);
        const damagedCount=integrity.damagedFiles+integrity.damagedLines+integrity.invalidRows;
        const incomplete=state==='unsafe'||state==='damaged';
        // An inconsistent/unsafe/damaged ledger cannot yield a trustworthy sum;
        // keep component totals unknown rather than silently reporting a partial sum.
        const totals = incomplete ? Object.fromEntries(keepKeys.map(k => [k, null])) : summary.totals;
        // Merge skips that this process could not journal durably (ACL
        // unverifiable or unsafe path). They must never be written by bypassing
        // ACL, but the current process still knows them and must not present a
        // healthy state; after restart they remain explicitly unknown, not zero.
        const tag = typeof scope?.account==='string'&&scope.account?accountTagOf(scope.account):null;
        const unrecorded=tag&&LEDGER_TAG.test(tag)?this.#unrecordedStats.get(tag):null;
        let effectiveGaps=gaps, effectiveState=state, effectiveReason=reason||null;
        if(unrecorded&&unrecorded.skipped>0){
            const skippedByReason={...gaps.skippedByReason};
            for(const [k,v] of Object.entries(unrecorded.reasons)) skippedByReason[k]=(skippedByReason[k]||0)+v;
            effectiveGaps={...gaps,
                skippedSamples:gaps.skippedSamples+unrecorded.skipped,
                skippedByReason,
                knownMissingSamples:(typeof gaps.knownMissingSamples==='number'?gaps.knownMissingSamples:0)+unrecorded.skipped,
                inProcessUnrecordedSamples:unrecorded.skipped,
                inProcessUnrecordedByReason:{...unrecorded.reasons}};
            if(['ok','empty','missing','quarantined'].includes(effectiveState)){
                effectiveState='degraded';
                effectiveReason=effectiveReason||'in-process-unrecorded-skips';
            }
        }
        return {
            ...summary,
            totals,
            damaged: damagedCount,
            integrity,
            state: effectiveState,
            reason: effectiveReason,
            gaps: effectiveGaps,
            cost: null,
            coverage: 'retained-bounded-jsonl',
            coverageBoundary: LEDGER_BOUNDARY,
            retention: {filesAtMostPerAccount: 2, maxFileBytes: this.#maxFileBytes},
        };
    }
}
