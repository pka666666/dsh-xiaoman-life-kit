// T02: local, session-generation scoped observation of cumulative Host projections.
// This is observed usage coverage, not an attempt ledger or a billing estimate.
// Optional bounded per-account JSONL retention keeps sanitized samples across
// restarts; ledger failures are swallowed and never change session behavior.
import {existsSync,lstatSync,mkdirSync,openSync,closeSync,writeSync,readFileSync,renameSync,constants as fsConstants} from 'node:fs'
import {join} from 'node:path'
import {createHash,randomBytes} from 'node:crypto'

const keys = ['uncachedInputTokens','outputTokens','cacheReadTokens','cacheWriteTokens'];
const keepKeys = [...keys,'totalTokens'];
const count = n => Number.isSafeInteger(n) && n >= 0;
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
    scope.connected === true && count(scope.generation) && scope.session && scope.agent;
const sameScope = (a,b) => scopeValid(b) && a.account === b.account && a.generation === b.generation &&
    a.session === b.session && a.agent === b.agent;

const LEDGER_DIR='qq-foreground-usage';
const LEDGER_MAX_FILE=512*1024;
const LEDGER_MAX_READ=2*1024*1024;
const LEDGER_TAG=/^[a-f0-9]{16}$/;
const LEDGER_WRITER=/^[a-f0-9]{8}$/;
// Domain-separated hash: the retained ledger stores only a 16-hex opaque tag,
// never the platform account id or any chat/session/agent identifier.
const accountTagOf=account=>createHash('sha256').update('xiaoman-qq-foreground-v1\0'+String(account??'')).digest('hex').slice(0,16);
const safeLedgerFile=file=>{
    const stat=lstatSync(file,{throwIfNoEntry:false});
    if(!stat)return false;
    if(!stat.isFile()||stat.isSymbolicLink()||stat.size>LEDGER_MAX_READ)throw Error('unsafe foreground ledger file');
    return true;
};
const summarize=rows=>{
    const observed=rows.filter(row=>row.status==='observed-delta'&&row.usage&&keepKeys.every(k=>count(row.usage[k])));
    const totals=Object.fromEntries(keepKeys.map(k=>{
        const sum=observed.reduce((n,row)=>n+row.usage[k],0);
        return [k,observed.length&&count(sum)?sum:null];
    }));
    return {samples:rows.length,observed:observed.length,unknown:rows.length-observed.length,totals,cost:null};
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
    #ledgerPaths(tag) {
        const dir = join(this.#dataDir, LEDGER_DIR);
        if (existsSync(dir)) {
            const stat = lstatSync(dir);
            if (!stat.isDirectory() || stat.isSymbolicLink()) return null;
        } else mkdirSync(dir, {recursive: true, mode: 0o700});
        const current = join(dir, tag + '.jsonl'), previous = current + '.old';
        safeLedgerFile(current);
        safeLedgerFile(previous);
        return {current, previous};
    }
    #persist(record, row, at) {
        // Observation durability must never affect replies, permissions or turn outcomes.
        try {
            if (!this.#dataDir || !at) return;
            const tag = accountTagOf(record.scope.account);
            if (!LEDGER_TAG.test(tag)) return;
            const files = this.#ledgerPaths(tag);
            if (!files) return;
            const entry = {at, accountTag: tag, generation: record.scope.generation, writer: this.#writer, ...row};
            if (safeLedgerFile(files.current) && lstatSync(files.current).size >= this.#maxFileBytes) {
                safeLedgerFile(files.previous);
                renameSync(files.current, files.previous);
            }
            const flags = fsConstants.O_WRONLY | fsConstants.O_CREAT | fsConstants.O_APPEND | (fsConstants.O_NOFOLLOW || 0);
            const fd = openSync(files.current, flags, 0o600);
            try { writeSync(fd, JSON.stringify(entry) + '\n'); } finally { closeSync(fd); }
        } catch {}
    }
    #finish(chat, record, status, usage = null, outcome = 'unknown') {
        this.#active.delete(chat);
        const ended = this.#clock();
        const elapsed = ended - record.start;
        const at = Number.isFinite(ended) && ended >= 0 ? new Date(ended).toISOString() : null;
        const row = Object.freeze({sample: ++this.#next, coverage:'qq-foreground-projection-delta',
            status, outcome, durationMs:count(elapsed) ? elapsed : null, usage:usage ? Object.freeze(usage) : null,
            cost:null, costStatus:'price-and-route-unverified'});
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
    // Sanitized retained rows for the given account (optionally a generation).
    // Reads at most two bounded files per account tag; unknown/unsafe files are skipped.
    retainedRows(scope = {}) {
        try {
            if (!this.#dataDir || typeof scope.account !== 'string' || !scope.account) return [];
            const tag = accountTagOf(scope.account);
            if (!LEDGER_TAG.test(tag)) return [];
            const dir = join(this.#dataDir, LEDGER_DIR);
            if (!existsSync(dir)) return [];
            const stat = lstatSync(dir);
            if (!stat.isDirectory() || stat.isSymbolicLink()) return [];
            const current = join(dir, tag + '.jsonl'), previous = current + '.old';
            const rows = [];
            for (const filename of [previous, current]) {
                if (!safeLedgerFile(filename)) continue;
                for (const line of readFileSync(filename, 'utf8').split('\n')) {
                    if (!line) continue;
                    try {
                        const row = JSON.parse(line);
                        if (!row || row.coverage !== 'qq-foreground-projection-delta' || row.accountTag !== tag) continue;
                        if (scope.generation !== undefined && row.generation !== scope.generation) continue;
                        rows.push(row);
                    } catch {}
                }
            }
            return rows;
        } catch { return []; }
    }
    retainedSummary(scope = {}) {
        const rows = this.retainedRows(scope);
        return {...summarize(rows), coverage:'retained-bounded-jsonl', retention:{filesAtMostPerAccount:2,maxFileBytes:this.#maxFileBytes}};
    }
}
