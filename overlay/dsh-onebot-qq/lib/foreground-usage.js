// T02: local, session-generation scoped observation of cumulative Host projections.
// This is observed usage coverage, not an attempt ledger or a billing estimate.
const keys = ['uncachedInputTokens','outputTokens','cacheReadTokens','cacheWriteTokens'];
const count = n => Number.isSafeInteger(n) && n >= 0;
const counters = value => value && keys.every(k => count(value[k]))
    ? Object.fromEntries(keys.map(k => [k, value[k]])) : null;
const usageKeys = ['inputTokens','outputTokens','cacheReadTokens','cacheWriteTokens','totalTokens'];
const knownUsage = value => value && usageKeys.some(k => count(value[k]));
const positiveUsage = value => value && usageKeys.some(k => count(value[k]) && value[k] > 0);
const turnNumber = event => count(event?.data?.turn) && event.data.turn > 0 ? event.data.turn : null;
const seqNumber = event => count(event?.seq) ? event.seq : null;
const scopeValid = scope => typeof scope?.account === 'string' && scope.account.length > 0 &&
    scope.connected === true && count(scope.generation) && scope.session && scope.agent;
const sameScope = (a,b) => scopeValid(b) && a.account === b.account && a.generation === b.generation &&
    a.session === b.session && a.agent === b.agent;

// Only the active binding is retained. Snapshots contain no chat, session,
// account, agent, model text, error text, or raw provider data.
export class ForegroundUsageMeter {
    #active = new Map();
    #latest = new Map();
    #rows = [];
    #next = 0;
    #read;
    #clock;
    constructor({read, now = Date.now} = {}) {
        this.#read = read;
        this.#clock = now;
    }
    #projection(scope) {
        try { return counters(this.#read(scope)); } catch { return null; }
    }
    #finish(chat, record, status, usage = null, outcome = 'unknown') {
        this.#active.delete(chat);
        const elapsed = this.#clock() - record.start;
        this.#rows.push({chat,account:record.scope.account,generation:record.scope.generation,row:Object.freeze({sample: ++this.#next, coverage:'qq-foreground-projection-delta',
            status, outcome, durationMs:count(elapsed) ? elapsed : null, usage:usage ? Object.freeze(usage) : null,
            cost:null, costStatus:'price-and-route-unverified'})});
        if (this.#rows.length > 512) this.#rows.shift();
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
                const receipts = [data?.usage, ...(Array.isArray(data?.stream) ?
                    data.stream.filter(c => c?.type === 'usage').map(c => c.usage) : [])];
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
}
