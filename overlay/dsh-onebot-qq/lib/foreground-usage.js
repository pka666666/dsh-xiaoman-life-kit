// T02: local, session-generation scoped observation of cumulative Host projections.
// This is observed usage coverage, not an attempt ledger or a billing estimate.
// Optional bounded per-account JSONL retention keeps sanitized samples across
// restarts; ledger failures are swallowed and never change session behavior.
//
// Durability model (minimal adaptation of the existing append-only JSONL files):
// - one best-effort per-account lock serializes rotate/repair/append across
//   processes of this user; lock loss or timeout degrades to skipping the write;
// - a torn tail left by a crash is repaired before the next append (a complete
//   row without its newline is terminated, anything else is truncated back to
//   the last complete line) so later records stay readable;
// - rotation is strict at the configured byte budget when a single line fits;
//   abnormal rotation targets (directory/symlink/oversized file) are isolated
//   as quarantined names instead of stalling persistence or hiding valid files;
// - readers treat the two files independently, validate rows with the same
//   component-total rules as the offline export, and report damaged/gap
//   integrity instead of silently returning empty or mismatched totals;
// - Node mode bits are POSIX-only metadata. On Windows a best-effort owner-only
//   directory ACL is applied; this is not asserted as an OS security boundary.
import {lstatSync,mkdirSync,openSync,closeSync,writeSync,readSync,fsyncSync,fstatSync,ftruncateSync,readFileSync,readdirSync,renameSync,unlinkSync,rmdirSync,constants as fsConstants} from 'node:fs'
import {join} from 'node:path'
import {spawnSync} from 'node:child_process'
import {createHash,randomBytes} from 'node:crypto'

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

const LEDGER_DIR='qq-foreground-usage';
const LEDGER_MAX_FILE=512*1024;
const LEDGER_MAX_READ=2*1024*1024;
const LEDGER_TAG=/^[a-f0-9]{16}$/;
const LEDGER_WRITER=/^[a-f0-9]{8}$/;
const LEDGER_LOCK_DIR='qq-foreground-usage-locks';
const LEDGER_LOCK_SUFFIX='.lock';
const LEDGER_LOCK_TIMEOUT_MS=250;
const LEDGER_LOCK_STALE_MS=30_000;
const LEDGER_AT=/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
const LEDGER_COVERAGE='qq-foreground-projection-delta';
const LEDGER_COST_STATUS='price-and-route-unverified';
const LEDGER_BOUNDARY='retained-window-not-complete-target';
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
const lockIsStale=file=>{
    try{
        const stat=lstatSync(file,{throwIfNoEntry:false});
        if(!stat) return true;
        if(!stat.isFile()||stat.isSymbolicLink()) return true;
        const age=Date.now()-stat.mtimeMs;
        if(age>LEDGER_LOCK_STALE_MS) return true;
        const raw=readFileSync(file,'utf8').slice(0,32).trim();
        const pid=Number(raw);
        if(Number.isSafeInteger(pid)&&pid>0) return !pidAlive(pid);
        // A just-created lock may not have its owner PID written yet; do not
        // steal it while fresh, otherwise two writers could enter together.
        return age>1000;
    }catch{return false;}
};
// Row validation mirrors the offline export/compare contract: inconsistent
// component totals, non-null cost or malformed scope fields are not counted.
const validStoredRow=(row,tag)=>{
    if(!isRecord(row)) return false;
    if(row.accountTag!==tag||row.coverage!==LEDGER_COVERAGE) return false;
    if(!QQ_STATUSES.has(row.status)||!OUTCOMES.has(row.outcome)) return false;
    if(Object.prototype.hasOwnProperty.call(row,'cost')&&row.cost!==null) return false;
    if(Object.prototype.hasOwnProperty.call(row,'costStatus')&&row.costStatus!==LEDGER_COST_STATUS) return false;
    if(!Number.isSafeInteger(row.generation)||row.generation<=0) return false;
    if(typeof row.writer!=='string'||!LEDGER_WRITER.test(row.writer)) return false;
    if(!Number.isSafeInteger(row.sample)||row.sample<=0) return false;
    if(Object.prototype.hasOwnProperty.call(row,'at')&&
        (typeof row.at!=='string'||!LEDGER_AT.test(row.at)||!Number.isFinite(Date.parse(row.at)))) return false;
    if(Object.prototype.hasOwnProperty.call(row,'durationMs')&&row.durationMs!==null&&!count(row.durationMs)) return false;
    const usage=row.usage;
    if(row.status==='observed-delta'){
        if(!isRecord(usage)||!keepKeys.every(k=>count(usage[k]))) return false;
        const sum=keys.reduce((n,k)=>n+usage[k],0);
        if(!count(sum)||usage.totalTokens!==sum) return false;
    }else if(usage!==null&&usage!==undefined) return false;
    return true;
};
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
const scanGaps=rows=>{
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
};
let cachedSid=null;
let sidResolved=false;
const system32=join(process.env.SystemRoot||'C:\\Windows','System32');
const currentUserSid=()=>{
    if(sidResolved) return cachedSid;
    sidResolved=true;
    try{
        const who=spawnSync(join(system32,'whoami.exe'),['/user','/fo','csv','/nh'],{encoding:'utf8',timeout:2000,windowsHide:true});
        cachedSid=String(who?.stdout||'').match(/S-1-[0-9-]+/)?.[0]||null;
    }catch{cachedSid=null;}
    return cachedSid;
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
    #aclAttempted = false;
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
    #tightenAcl(dir) {
        // Best-effort owner-only ACL on Windows. Never treated as a guaranteed
        // security boundary and never allowed to affect observation behavior.
        if(process.platform!=='win32'||this.#aclAttempted) return;
        this.#aclAttempted=true;
        try{
            const sid=currentUserSid();
            if(!sid) return;
            spawnSync(join(system32,'icacls.exe'),[dir,'/inheritance:r','/grant:r',`*${sid}:(OI)(CI)F`],{encoding:'utf8',timeout:3000,windowsHide:true});
        }catch{}
    }
    #ensureDir() {
        const dir=join(this.#dataDir,LEDGER_DIR);
        try{
            let stat=lstatSync(dir,{throwIfNoEntry:false});
            if(!stat){
                mkdirSync(dir,{recursive:true,mode:0o700});
                stat=lstatSync(dir,{throwIfNoEntry:false});
            }
            if(!stat||!stat.isDirectory()||stat.isSymbolicLink()) return null;
            this.#tightenAcl(dir);
            return dir;
        }catch{return null;}
    }
    #quarantine(file) {
        // Move an abnormal rotation/current target aside without following links
        // or deleting user data. Returns true when the name is free again.
        const target=file+'.quarantine-'+this.#writer+'-'+randomBytes(2).toString('hex');
        try{renameSync(file,target);return true;}catch{}
        try{
            const stat=lstatSync(file,{throwIfNoEntry:false});
            if(!stat) return true;
            if(stat.isSymbolicLink()){
                try{unlinkSync(file);}catch{rmdirSync(file);}
                return true;
            }
            if(!stat.isFile()) return false; // real directory that could not be renamed
            unlinkSync(file);
            return true;
        }catch{return false;}
    }
    #acquireLock(lockFile) {
        const deadline=Date.now()+LEDGER_LOCK_TIMEOUT_MS;
        for(;;){
            try{
                const fd=openSync(lockFile,
                    fsConstants.O_WRONLY|fsConstants.O_CREAT|fsConstants.O_EXCL|(fsConstants.O_NOFOLLOW||0),0o600);
                try{writeSync(fd,String(process.pid));}finally{closeSync(fd);}
                return true;
            }catch(error){
                if(error?.code==='EEXIST'&&lockIsStale(lockFile)){try{unlinkSync(lockFile);}catch{} continue;}
                // Windows can report EPERM/EACCES/EBUSY/ENOENT while another
                // process is releasing or recreating the lock; retry until deadline.
                if(Date.now()>=deadline) return false;
            }
        }
    }
    #releaseLock(lockFile) {
        try{
            const owner=readFileSync(lockFile,'utf8').slice(0,32).trim();
            if(Number(owner)===process.pid) unlinkSync(lockFile);
        }catch{}
    }
    #repairTail(fd, tag) {
        // Returns the size after making the file end on a complete line.
        const size=fstatSync(fd).size;
        if(size<=0) return 0;
        const one=Buffer.alloc(1);
        readSync(fd,one,0,1,size-1);
        if(one[0]===0x0a) return size;
        const length=Math.min(size,LEDGER_MAX_READ);
        const buf=Buffer.alloc(length);
        readSync(fd,buf,0,length,size-length);
        const index=buf.lastIndexOf(0x0a);
        const tail=buf.subarray(index+1);
        try{
            const parsed=JSON.parse(tail.toString('utf8'));
            if(validStoredRow(parsed,tag)){
                if(writeSync(fd,Buffer.from('\n'),0,1,size)!==1) return size;
                return size+1;
            }
        }catch{}
        const cut=size-length+index+1;
        ftruncateSync(fd,cut);
        return cut;
    }
    #rotate(dir, current, previous) {
        const prev=lstatSync(previous,{throwIfNoEntry:false});
        if(prev&&(prev.isSymbolicLink()||!prev.isFile()||prev.size>LEDGER_MAX_READ)){
            this.#quarantine(previous);
        }
        try{renameSync(current,previous);}
        catch{
            // Replace an existing regular target explicitly under the lock.
            try{unlinkSync(previous);}catch{}
            renameSync(current,previous);
        }
    }
    #lockFileFor(tag) {
        // Locks live beside the ledger directory, not inside it, so transient
        // or crash-left lock files never masquerade as ledger rotation files.
        const lockDir=join(this.#dataDir,LEDGER_LOCK_DIR);
        try{
            let stat=lstatSync(lockDir,{throwIfNoEntry:false});
            if(!stat){
                mkdirSync(lockDir,{recursive:true,mode:0o700});
                stat=lstatSync(lockDir,{throwIfNoEntry:false});
            }
            if(!stat||!stat.isDirectory()||stat.isSymbolicLink()) return null;
            return join(lockDir,tag+LEDGER_LOCK_SUFFIX);
        }catch{return null;}
    }
    #persist(record, row, at) {
        // Observation durability must never affect replies, permissions or turn outcomes.
        try {
            if (!this.#dataDir || !at) return;
            const tag = accountTagOf(record.scope.account);
            if (!LEDGER_TAG.test(tag)) return;
            const dir = this.#ensureDir();
            if (!dir) return;
            const current = join(dir, tag + '.jsonl'), previous = current + '.old';
            const lockFile = this.#lockFileFor(tag);
            if (!lockFile || !this.#acquireLock(lockFile)) return;
            try {
                const entry = {at, accountTag: tag, generation: record.scope.generation, writer: this.#writer, ...row};
                const line = Buffer.from(JSON.stringify(entry) + '\n');
                const cur = lstatSync(current, {throwIfNoEntry:false});
                if (cur && (cur.isSymbolicLink() || !cur.isFile() || cur.size > LEDGER_MAX_READ)) this.#quarantine(current);
                const flags = fsConstants.O_RDWR | fsConstants.O_CREAT | (fsConstants.O_NOFOLLOW || 0);
                let fd = openSync(current, flags, 0o600);
                try {
                    if (!fstatSync(fd).isFile()) return;
                    let size = this.#repairTail(fd, tag);
                    if (size > 0 && size + line.length > this.#maxFileBytes) {
                        closeSync(fd);
                        fd = -1;
                        this.#rotate(dir, current, previous);
                        fd = openSync(current, flags, 0o600);
                        size = 0;
                    }
                    let written = 0;
                    while (written < line.length) {
                        const n = writeSync(fd, line, written, line.length - written, size + written);
                        if (!n) throw Error('short ledger write');
                        written += n;
                    }
                    try { fsyncSync(fd); } catch {}
                } finally {
                    if (fd >= 0) closeSync(fd);
                }
            } finally {
                this.#releaseLock(lockFile);
            }
        } catch {}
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
        return {samples:rows.length, observed:observed.length, unknown:rows.length-observed.length, totals, cost:null};
    }
    #scanRetained(scope = {}) {
        const empty = {rows: [], integrity: {readableFiles: 0, damagedFiles: 0, damagedLines: 0, invalidRows: 0, tornTail: false, quarantinedFiles: 0}};
        try {
            if (!this.#dataDir || typeof scope.account !== 'string' || !scope.account) return empty;
            const tag = accountTagOf(scope.account);
            if (!LEDGER_TAG.test(tag)) return empty;
            const dir = join(this.#dataDir, LEDGER_DIR);
            const dstat = lstatSync(dir, {throwIfNoEntry: false});
            if (!dstat || !dstat.isDirectory() || dstat.isSymbolicLink()) return empty;
            const integrity = {...empty.integrity};
            try {
                for (const name of readdirSync(dir)) {
                    if (name.startsWith(tag + '.jsonl') && name.includes('.quarantine-')) integrity.quarantinedFiles++;
                }
            } catch {}
            const current = join(dir, tag + '.jsonl'), previous = current + '.old';
            const rows = [];
            for (const filename of [previous, current]) {
                let stat = null;
                try { stat = lstatSync(filename, {throwIfNoEntry: false}); } catch {}
                if (!stat) continue;
                if (stat.isSymbolicLink() || !stat.isFile() || stat.size > LEDGER_MAX_READ) {
                    integrity.damagedFiles++;
                    continue;
                }
                let text;
                try { text = readFileSync(filename, 'utf8'); } catch { integrity.damagedFiles++; continue; }
                integrity.readableFiles++;
                const endedWithNewline = text.endsWith('\n');
                const lines = text.split('\n');
                if (endedWithNewline) lines.pop();
                for (let i = 0; i < lines.length; i++) {
                    const line = lines[i];
                    if (!line) continue;
                    let row;
                    try { row = JSON.parse(line); } catch {
                        integrity.damagedLines++;
                        if (i === lines.length - 1 && !endedWithNewline) integrity.tornTail = true;
                        continue;
                    }
                    if (!validStoredRow(row, tag)) { integrity.invalidRows++; continue; }
                    if (scope.generation !== undefined && row.generation !== scope.generation) continue;
                    rows.push(row);
                }
            }
            return {rows, integrity};
        } catch { return empty; }
    }
    // Sanitized retained rows for the given account (optionally a generation).
    // Reads at most two bounded files per account tag; damaged/unsafe files are
    // reported in integrity instead of hiding valid data from the other file.
    retainedRows(scope = {}) {
        return this.#scanRetained(scope).rows;
    }
    retainedSummary(scope = {}) {
        const {rows, integrity} = this.#scanRetained(scope);
        const summary = summarize(rows);
        const damaged = integrity.damagedFiles > 0 || integrity.damagedLines > 0 || integrity.invalidRows > 0;
        // An inconsistent/damaged ledger cannot yield a trustworthy sum; keep
        // component totals unknown rather than silently reporting a partial sum.
        const totals = damaged ? Object.fromEntries(keepKeys.map(k => [k, null])) : summary.totals;
        return {
            ...summary,
            totals,
            damaged: integrity.damagedFiles + integrity.damagedLines + integrity.invalidRows,
            integrity,
            gaps: scanGaps(rows),
            cost: null,
            coverage: 'retained-bounded-jsonl',
            coverageBoundary: LEDGER_BOUNDARY,
            retention: {filesAtMostPerAccount: 2, maxFileBytes: this.#maxFileBytes},
        };
    }
}
