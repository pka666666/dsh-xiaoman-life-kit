// T02: local, session-generation scoped observation of cumulative Host projections.
// This is observed usage coverage, not an attempt ledger or a billing estimate.
// Optional bounded per-account JSONL retention keeps sanitized samples across
// restarts; ledger failures are swallowed and never change session behavior.
//
// Durability model (minimal adaptation of the existing append-only JSONL files
// and the repository's established durable-lock protocol):
// - one per-account lock with a random ownership token serializes
//   rotate/repair/append across processes of this user. Stale locks are only
//   reclaimed when the recorded owner PID is confirmed dead, removal is
//   serialized through an exclusive reclaim guard with an ownership recheck,
//   and every wait/retry path is strictly deadline-bounded. Abnormal lock
//   paths (directory/symlink/hardlink) are never deleted or awaited forever:
//   persistence fails closed and records a sanitized gap reason;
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
import {lstatSync,mkdirSync,openSync,closeSync,writeSync,readSync,fsyncSync,fstatSync,ftruncateSync,readFileSync,readdirSync,renameSync,unlinkSync,rmdirSync,chmodSync,rmSync,existsSync,constants as fsConstants} from 'node:fs'
import {join} from 'node:path'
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
const LEDGER_MAX_FILE=512*1024;
export const LEDGER_MAX_READ=2*1024*1024;
export const LEDGER_TAG=/^[a-f0-9]{16}$/;
const LEDGER_WRITER=/^[a-f0-9]{8}$/;
const LEDGER_LOCK_SUFFIX='.lock';
const LEDGER_LOCK_TIMEOUT_MS=800;
// Sub-millisecond retry avoids the ~15ms Windows timer quantization of
// Atomics.wait(ms>=1), which otherwise lets the releasing process reacquire
// the lock before sleeping waiters wake and starves peers into lock-busy.
const LEDGER_LOCK_RETRY_MS=0.5;
const LEDGER_RELEASE_YIELD_MS=1;
const LEDGER_RECLAIM_SUFFIX='.reclaim';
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
// the bounded window to be complete.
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
// Shared safe layout inspection for reader/summary/exporter. Never follows a
// symlink/junction and never treats an unsafe path as an empty healthy ledger.
export function inspectLedgerLayout(dataDir,tag){
    if(typeof dataDir!=='string'||!dataDir||!LEDGER_TAG.test(String(tag||''))) return {state:'missing',reason:'unconfigured'};
    const ledgerDir=join(dataDir,LEDGER_DIR),lockDir=join(dataDir,LEDGER_LOCK_DIR);
    let dst=null;
    try{dst=lstatSync(ledgerDir,{throwIfNoEntry:false});}catch{return {state:'unsafe',reason:'ledger-path-unreadable',ledgerDir,lockDir};}
    if(!dst) return {state:'missing',reason:'ledger-dir-missing',ledgerDir,lockDir};
    if(dst.isSymbolicLink()||!dst.isDirectory()) return {state:'unsafe',reason:'ledger-dir-not-directory',ledgerDir,lockDir};
    let lockDirStat=null;
    try{lockDirStat=lstatSync(lockDir,{throwIfNoEntry:false});}catch{return {state:'unsafe',reason:'lock-path-unsafe',ledgerDir,lockDir};}
    if(lockDirStat&&(lockDirStat.isSymbolicLink()||!lockDirStat.isDirectory())) return {state:'unsafe',reason:'lock-path-unsafe',ledgerDir,lockDir};
    const lockFile=join(lockDir,tag+LEDGER_LOCK_SUFFIX);
    if(lockDirStat){
        let fileStat=null;
        try{fileStat=lstatSync(lockFile,{throwIfNoEntry:false});}catch{return {state:'unsafe',reason:'lock-path-unsafe',ledgerDir,lockDir,lockFile};}
        if(fileStat&&(fileStat.isSymbolicLink()||!fileStat.isFile()||Number(fileStat.nlink)!==1||Number(fileStat.size)>512))
            return {state:'unsafe',reason:'lock-path-unsafe',ledgerDir,lockDir,lockFile};
    }
    return {state:'ok',ledgerDir,lockDir,lockFile,current:join(ledgerDir,tag+'.jsonl'),previous:join(ledgerDir,tag+'.jsonl.old')};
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
    #recordPersist(tag,outcome,reason=null) {
        const stats=this.#statFor(tag);
        if(outcome==='attempted'){stats.attempted++;return;}
        if(outcome==='persisted'){stats.persisted++;return;}
        stats.skipped++;
        if(reason) stats.reasons[reason]=(stats.reasons[reason]||0)+1;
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
            const ledgerDir=join(dataDir,LEDGER_DIR),lockDir=join(dataDir,LEDGER_LOCK_DIR);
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
            return {dataDir,ledgerDir,lockDir};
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
            addExisting(paths.lockDir,name=>name===tag+LEDGER_LOCK_SUFFIX||name===tag+LEDGER_LOCK_SUFFIX+LEDGER_RECLAIM_SUFFIX);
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
    #quarantine(file,tag) {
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
        const dir=join(file,'..');
        if(!this.#pruneQuarantine(dir,tag,1,entryBytes)) return false;
        const target=file+'.quarantine-'+this.#writer+'-'+randomBytes(2).toString('hex');
        try{renameSync(file,target);}
        catch{
            let st=null;
            try{st=lstatSync(file,{throwIfNoEntry:false});}catch{}
            if(!st) return true;
            if(st.isSymbolicLink()||st.isFile()||Number(st.nlink)>1){
                if(!safeUnlink(file)) return false;
            }else return false; // real directory that could not be renamed
        }
        return true;
    }
    #pruneQuarantine(dir,tag,extraFiles=0,extraBytes=0) {
        const entries=[];
        let names=[];
        try{names=readdirSync(dir);}catch{return extraFiles<=LEDGER_QUARANTINE_MAX_FILES&&extraBytes<=LEDGER_QUARANTINE_MAX_BYTES;}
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
        for(const entry of entries){
            if(totalFiles<=LEDGER_QUARANTINE_MAX_FILES&&totalBytes<=LEDGER_QUARANTINE_MAX_BYTES) break;
            if(removeEntryNoFollow(entry.full)){
                totalFiles--;totalBytes-=entry.bytes;
            }
        }
        return totalFiles<=LEDGER_QUARANTINE_MAX_FILES&&totalBytes<=LEDGER_QUARANTINE_MAX_BYTES;
    }
    #readLockOwner(file) {
        try{
            const st=lstatSync(file,{throwIfNoEntry:false});
            if(!st||st.isSymbolicLink()||!st.isFile()||Number(st.nlink)!==1||Number(st.size)>512) return null;
            const raw=readFileSync(file,'utf8').trim();
            if(!raw) return null;
            if(raw.startsWith('{')){
                const parsed=JSON.parse(raw);
                if(!isRecord(parsed)||typeof parsed.token!=='string'||!/^[a-f0-9]{32}$/.test(parsed.token)||
                    !Number.isSafeInteger(parsed.pid)||parsed.pid<=0) return null;
                return {kind:'json',pid:parsed.pid,token:parsed.token};
            }
            if(/^\d+$/.test(raw)){
                const pid=Number(raw);
                if(!Number.isSafeInteger(pid)||pid<=0) return null;
                return {kind:'legacy',pid,raw};
            }
            return null;
        }catch{return null;}
    }
    #sameOwner(a,b) {
        if(!a||!b||a.kind!==b.kind||a.pid!==b.pid) return false;
        return a.kind==='json'?a.token===b.token:a.raw===b.raw;
    }
    #reclaimStaleLock(lockFile,owner) {
        const guard=lockFile+LEDGER_RECLAIM_SUFFIX;
        const token=randomBytes(16).toString('hex');
        let fd=-1;
        try{
            fd=openSync(guard,fsConstants.O_WRONLY|fsConstants.O_CREAT|fsConstants.O_EXCL|(fsConstants.O_NOFOLLOW||0),0o600);
            try{writeSync(fd,JSON.stringify({pid:process.pid,token}));}catch{}
        }catch{
            if(fd>=0) try{closeSync(fd);}catch{}
            return false;
        }
        try{
            const current=this.#readLockOwner(lockFile);
            if(!current||!this.#sameOwner(current,owner)||pidAlive(current.pid)) return false;
            if(!safeUnlink(lockFile)) return false;
            return true;
        }finally{
            try{closeSync(fd);}catch{}
            const guardOwner=this.#readLockOwner(guard);
            if(guardOwner?.kind==='json'&&guardOwner.token===token) safeUnlink(guard);
        }
    }
    #acquireLock(lockFile) {
        const token=randomBytes(16).toString('hex');
        const deadline=Date.now()+LEDGER_LOCK_TIMEOUT_MS;
        for(;;){
            let st=null;
            try{st=lstatSync(lockFile,{throwIfNoEntry:false});}catch{st=null;}
            if(st&&(st.isSymbolicLink()||!st.isFile()||Number(st.nlink)!==1||Number(st.size)>512)) return {ok:false,reason:'lock-path-unsafe'};
            try{
                const fd=openSync(lockFile,
                    fsConstants.O_WRONLY|fsConstants.O_CREAT|fsConstants.O_EXCL|(fsConstants.O_NOFOLLOW||0),0o600);
                try{
                    const payload=Buffer.from(JSON.stringify({pid:process.pid,token,at:Date.now()}));
                    let written=0;
                    while(written<payload.length){
                        const n=writeSync(fd,payload,written,payload.length-written);
                        if(!n) throw Error('short lock write');
                        written+=n;
                    }
                }catch(error){
                    try{closeSync(fd);}catch{}
                    safeUnlink(lockFile);
                    throw error;
                }
                closeSync(fd);
                return {ok:true,lockFile,token};
            }catch(error){
                if(error?.code==='EEXIST'){
                    const owner=this.#readLockOwner(lockFile);
                    if(owner&&!pidAlive(owner.pid)) this.#reclaimStaleLock(lockFile,owner);
                }
            }
            const remaining=deadline-Date.now();
            if(remaining<=0) return {ok:false,reason:'lock-busy'};
            // Jittered sub-millisecond retry so contenders do not wake in
            // lockstep and the previous owner cannot monopolize the lock.
            sleepSync(Math.min(remaining,LEDGER_LOCK_RETRY_MS*(0.5+Math.random())));
        }
    }
    #releaseLock(lockFile,token) {
        try{
            const owner=this.#readLockOwner(lockFile);
            if(owner?.kind==='json'&&owner.token===token&&safeUnlink(lockFile)){
                // Yield after releasing so a waiting peer can acquire before
                // this process starts its next write (bounded handoff).
                sleepSync(LEDGER_RELEASE_YIELD_MS*(0.5+Math.random()));
            }
        }catch{}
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
    #rotate(dir,current,previous,tag) {
        const prev=lstatSync(previous,{throwIfNoEntry:false});
        if(prev){
            if(isUnsafeFileStat(prev)||Number(prev.size)>LEDGER_MAX_READ){
                if(!this.#quarantine(previous,tag)) return false;
            }
        }
        try{renameSync(current,previous);}
        catch{
            // Replace an existing safe regular target explicitly under the lock.
            const now=lstatSync(previous,{throwIfNoEntry:false});
            if(now){
                if(isUnsafeFileStat(now)||Number(now.size)>LEDGER_MAX_READ){
                    if(!this.#quarantine(previous,tag)) return false;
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
            if (!at) { this.#recordPersist(tag,'skipped','invalid-clock'); return; }
            const paths=this.#ensurePaths();
            if(!paths){ this.#recordPersist(tag,'skipped','ledger-path-unsafe'); return; }
            if(!this.#ensureAcl(paths,tag)){ this.#recordPersist(tag,'skipped','acl-unverified'); return; }
            const current=join(paths.ledgerDir,tag+'.jsonl'),previous=current+'.old';
            const lockFile=join(paths.lockDir,tag+LEDGER_LOCK_SUFFIX);
            const lock=this.#acquireLock(lockFile);
            if(!lock.ok){ this.#recordPersist(tag,'skipped',lock.reason); return; }
            try {
                // Revalidate directories after ACL/lock so a symlink swap cannot redirect writes.
                let dst=lstatSync(paths.ledgerDir,{throwIfNoEntry:false});
                let lst=lstatSync(paths.lockDir,{throwIfNoEntry:false});
                if(!dst||dst.isSymbolicLink()||!dst.isDirectory()||!lst||lst.isSymbolicLink()||!lst.isDirectory()){
                    this.#recordPersist(tag,'skipped','ledger-path-unsafe'); return;
                }
                const entry={at,accountTag:tag,generation:record.scope.generation,writer:this.#writer,...row};
                const line=Buffer.from(JSON.stringify(entry)+'\n');
                let cur=lstatSync(current,{throwIfNoEntry:false});
                if(cur&&(isUnsafeFileStat(cur)||Number(cur.size)>LEDGER_MAX_READ)){
                    if(!this.#quarantine(current,tag)){ this.#recordPersist(tag,'skipped','quarantine-limit'); return; }
                    cur=null;
                }
                let fd;
                try{fd=this.#openCurrent(current);}
                catch{ this.#recordPersist(tag,'skipped','ledger-file-unsafe'); return; }
                try{
                    let size=this.#repairTail(fd,tag);
                    if(size>0&&size+line.length>this.#maxFileBytes){
                        closeSync(fd);
                        fd=-1;
                        if(!this.#rotate(paths.ledgerDir,current,previous,tag)){
                            this.#recordPersist(tag,'skipped','quarantine-limit'); return;
                        }
                        try{fd=this.#openCurrent(current);}
                        catch{ this.#recordPersist(tag,'skipped','ledger-file-unsafe'); return; }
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
                this.#recordPersist(tag,'persisted');
            } catch {
                this.#recordPersist(tag,'skipped','persist-error');
            } finally {
                this.#releaseLock(lockFile,lock.token);
            }
        } catch {
            if(tag&&LEDGER_TAG.test(tag)) this.#recordPersist(tag,'skipped','persist-error');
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
            quarantineLimitBytes:LEDGER_QUARANTINE_MAX_BYTES,pathState:'missing',lockState:'ok'});
        const fail=(state,reason,extra={})=>({state,reason,rows:[],integrity:{...baseIntegrity(),...extra}});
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
                return {state:'unsafe',reason:layout.reason,rows:[],integrity};
            }
            const integrity={...baseIntegrity(),pathState:'ok'};
            const quarantines=collectQuarantine(layout.ledgerDir,tag);
            integrity.quarantinedFiles=quarantines.files;
            integrity.quarantinedBytes=quarantines.bytes;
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
            let state='ok';
            if(integrity.unsafeFiles>0) state='unsafe';
            else if(integrity.damagedFiles>0||integrity.damagedLines>0||integrity.invalidRows>0||integrity.tornTail) state='damaged';
            else if(integrity.quarantinedFiles>0) state='quarantined';
            else if(integrity.readableFiles===0) state='missing';
            return {state,reason:null,rows,integrity};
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
        const {rows, integrity, state, reason} = this.#scanRetained(scope);
        const summary = summarize(rows);
        const damagedCount=integrity.damagedFiles+integrity.damagedLines+integrity.invalidRows;
        const incomplete=state==='unsafe'||state==='damaged';
        // An inconsistent/unsafe/damaged ledger cannot yield a trustworthy sum;
        // keep component totals unknown rather than silently reporting a partial sum.
        const totals = incomplete ? Object.fromEntries(keepKeys.map(k => [k, null])) : summary.totals;
        return {
            ...summary,
            totals,
            damaged: damagedCount,
            integrity,
            state,
            reason: reason||null,
            gaps: scanGaps(rows),
            cost: null,
            coverage: 'retained-bounded-jsonl',
            coverageBoundary: LEDGER_BOUNDARY,
            retention: {filesAtMostPerAccount: 2, maxFileBytes: this.#maxFileBytes},
        };
    }
}
