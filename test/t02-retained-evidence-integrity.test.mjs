import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,mkdirSync,writeFileSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import fs from 'node:fs'
import {exportQqForegroundLedger} from '../scripts/t02-qq-foreground-export.mjs'
import {exportLifeJournal} from '../scripts/t02-life-journal-export.mjs'
import {aggregateRows,parseDocument,compareMeasurements} from '../scripts/t02-metering-compare.mjs'
import {readRetainedSnapshot} from '../scripts/t02-retained-snapshot.mjs'

const tag='aaaaaaaaaaaaaaaa', other='bbbbbbbbbbbbbbbb'
const qq={accountTag:tag,at:'2026-12-30T01:00:00.000Z',generation:1,writer:'aaaa1111',sample:1,coverage:'qq-foreground-projection-delta',status:'observed-delta',outcome:'completed',durationMs:2,usage:{uncachedInputTokens:5,outputTokens:2,cacheReadTokens:0,cacheWriteTokens:0,totalTokens:7},cost:null,costStatus:'price-and-route-unverified'}
const life={accountTag:tag,at:qq.at,invocationId:'00000000-0000-4000-8000-000000000001',coverage:'host-model-call',result:'completed',schemaVersion:3,usageStatus:'reported',tokenUsage:{inputTokens:5,outputTokens:2,cacheReadTokens:0,cacheWriteTokens:0,totalTokens:7}}
const lines=(...rows)=>rows.map(x=>JSON.stringify(x)).join('\n')+'\n'
function setup(t){const dir=mkdtempSync(join(tmpdir(),'t02-evidence-'));t.after(()=>rmSync(dir,{recursive:true,force:true}));const qdir=join(dir,'qq-foreground-usage');mkdirSync(qdir);return {dir,qfile:join(qdir,tag+'.jsonl'),lfile:join(dir,tag+'.jsonl')}}

test('QQ malformed or wrong-account rows cannot be silently discarded',t=>{const {dir,qfile}=setup(t); for(const raw of [lines(qq)+'broken\n',lines(qq,{...qq,accountTag:other}),lines(qq,{...qq,usage:{...qq.usage,totalTokens:5}})]){writeFileSync(qfile,raw);assert.throws(()=>exportQqForegroundLedger({dataDir:dir,tag}))}})

test('QQ and Life nested raw content cannot pass through token counters',t=>{const {dir,qfile,lfile}=setup(t);writeFileSync(qfile,lines({...qq,usage:{...qq.usage,raw:'PRIVATE_CANARY'}}));writeFileSync(lfile,lines({...life,tokenUsage:{...life.tokenUsage,raw:'PRIVATE_CANARY'}}));for(const doc of [exportQqForegroundLedger({dataDir:dir,tag}),exportLifeJournal({journalDir:dir,tag})])assert.doesNotMatch(JSON.stringify(doc),/PRIVATE_CANARY/)})

test('bounded exports, even fully reported, do not establish complete target consumption',t=>{const {dir,qfile,lfile}=setup(t);writeFileSync(qfile,lines(qq));writeFileSync(lfile,lines(life));for(const [source,doc] of [['qq-foreground',exportQqForegroundLedger({dataDir:dir,tag})],['life-journal',exportLifeJournal({journalDir:dir,tag})]]){const parsed=parseDocument(JSON.stringify(doc));const g=compareMeasurements(parsed,parsed).left.groups[source];assert.equal(g.observedUsage.totals.totalTokens,7);assert.equal(g.targetTotal.value.totalTokens,null);assert.ok(g.targetTotal.reasons.includes('retained-window-not-complete-target'))}})

test('legacy retained export metadata remains incomplete; account scope separates identical QQ writer and sample',()=>{const doc={kind:'qq-foreground-usage',schema:1,evidence:'local-retained-ledger',rows:[qq]};const p=parseDocument(JSON.stringify(doc));assert.equal(compareMeasurements(p,p).left.groups['qq-foreground'].targetTotal.completeCoverage,false);const g=aggregateRows([qq,{...qq,accountTag:other}]).groups['qq-foreground'];assert.equal(g.uniqueSamples,2);assert.equal(g.observedUsage.totals.totalTokens,14)})

test('mixed tagged and old untagged QQ rows do not make a deterministic aggregate',()=>{const legacy={...qq};delete legacy.accountTag;const g=aggregateRows([qq,legacy]).groups['qq-foreground'];assert.equal(g.deterministic,false);assert.equal(g.observedUsage.totals.totalTokens,null);assert.ok(g.inconclusiveReasons.includes('mixed-tagged-and-legacy-qq-scope'))})

test('legacy document row extraction preserves retained boundary; missing record identity is incomplete',()=>{const doc={kind:'life-invocation-journal',schema:1,evidence:'local-journal-export',rows:[life]};const p=parseDocument(JSON.stringify(doc));assert.equal(aggregateRows(p.rows).groups['life-journal'].targetTotal.completeCoverage,false);const noId={...life};delete noId.invocationId;const g=aggregateRows([noId]).groups['life-journal'];assert.equal(g.observedUsage.totals.totalTokens,null);assert.equal(g.deterministic,false);assert.ok(g.inconclusiveReasons.includes('record-identity-missing'));assert.equal(g.targetTotal.completeCoverage,false);assert.ok(g.targetTotal.reasons.includes('record-identity-missing'))})

test('rotation during a two-file read is rejected rather than combined',t=>{const {qfile}=setup(t);const old=qfile+'.old';writeFileSync(old,lines(qq));writeFileSync(qfile,lines({...qq,sample:2}));const read=fs.readSync;let changed=false;try{fs.readSync=(...args)=>{const n=read(...args);if(!changed){changed=true;writeFileSync(qfile,lines({...qq,sample:3},{...qq,sample:4}))}return n};assert.throws(()=>readRetainedSnapshot([old,qfile],2*1024*1024),/期间变化|轮转/);assert.equal(changed,true)}finally{fs.readSync=read}})

test('invalid UTF-8 or oversized file fails closed, scalar metadata must not carry objects',t=>{const {dir,qfile,lfile}=setup(t);writeFileSync(qfile,Buffer.from([0xff,0xfe]));assert.throws(()=>exportQqForegroundLedger({dataDir:dir,tag}),/UTF-8/);writeFileSync(qfile,Buffer.alloc(2*1024*1024+1));assert.throws(()=>exportQqForegroundLedger({dataDir:dir,tag}),/上限/);writeFileSync(qfile,lines({...qq,at:{raw:'PRIVATE_CANARY'}}));assert.throws(()=>exportQqForegroundLedger({dataDir:dir,tag}),/时间字段非法/);writeFileSync(lfile,lines({...life,provider:{raw:'PRIVATE_CANARY'}}));assert.throws(()=>exportLifeJournal({journalDir:dir,tag}),/标签字段非法/)})
