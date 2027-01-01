// Independent probe: Windows ACL verification reliability under fresh-dir startup
// and multi-process contention. Uses synthetic account/turns only.
import { spawn } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync, readFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const treeArg = process.argv[2] || '../trees/pr78'
const tree = resolve(treeArg)
const meterUrl = pathToFileURL(join(tree, 'overlay', 'dsh-onebot-qq', 'lib', 'foreground-usage.js')).href
const ACCOUNT = 'SIM_ACL_ACCOUNT_SECRET'
const workerFile = join(tmpdir(), `r3-acl-worker-${process.pid}.mjs`)
writeFileSync(workerFile, `
import { ForegroundUsageMeter } from ${JSON.stringify(meterUrl)};
const [dataDir, account, writer, nStr, maxStr, startAtStr] = process.argv.slice(2);
const N=Number(nStr), maxFileBytes=Number(maxStr), startAt=Number(startAtStr);
while(Date.now()<startAt){}
const scope={account,generation:1,connected:true,session:{id:'S-'+writer},agent:{id:'A-'+writer}};
let v={uncachedInputTokens:0,outputTokens:0,cacheReadTokens:0,cacheWriteTokens:0}, clock=1000, seq=0, turn=0;
const m=new ForegroundUsageMeter({read:()=>v,now:()=>clock++,dataDir,writer,maxFileBytes});
for(let i=0;i<N;i++){
  turn++;
  m.observe('private:'+writer,scope,{seq:++seq,type:'turn/start',data:{turn}});
  m.observe('private:'+writer,scope,{seq:++seq,type:'assistant/message',data:{turn,usage:{inputTokens:1}}});
  v={uncachedInputTokens:v.uncachedInputTokens+1,outputTokens:v.outputTokens+2,cacheReadTokens:0,cacheWriteTokens:0};
  m.observe('private:'+writer,scope,{seq:++seq,type:'turn/end',data:{turn,reason:{kind:'completed'}}});
}
m.dispose();
console.log(JSON.stringify({writer,gaps:m.persistenceGaps({account})}));
`)

function runWorker(dir, writer, n, maxBytes, startAt) {
  return new Promise((resolveP, rejectP) => {
    const child = spawn(process.execPath, [workerFile, dir, ACCOUNT, writer, String(n), String(maxBytes), String(startAt)], { stdio: ['ignore', 'pipe', 'pipe'] })
    let out = '', err = ''
    child.stdout.on('data', d => { out += d })
    child.stderr.on('data', d => { err += d })
    child.on('exit', code => code === 0 ? resolveP(JSON.parse(out.trim().split('\n').pop())) : rejectP(new Error(`worker exit ${code} ${err.slice(0, 200)}`)))
  })
}

async function contention(rounds, procs, turns, maxBytes) {
  const roundsOut = []
  for (let r = 0; r < rounds; r++) {
    const dir = mkdtempSync(join(tmpdir(), 'r3-acl-contend-'))
    try {
      const startAt = Date.now() + 600
      const writers = Array.from({ length: procs }, (_, i) => String(0x11111111 + i).slice(0, 8))
      const results = await Promise.all(writers.map(w => runWorker(dir, w, turns, maxBytes, startAt)))
      const expected = procs * turns
      const attempted = results.reduce((s, x) => s + x.gaps.attempted, 0)
      const persisted = results.reduce((s, x) => s + x.gaps.persisted, 0)
      const reasons = {}
      for (const x of results) for (const [k, v] of Object.entries(x.gaps.reasons || {})) reasons[k] = (reasons[k] || 0) + v
      const { ForegroundUsageMeter } = await import(meterUrl)
      const inspector = new ForegroundUsageMeter({ read: () => null, dataDir: dir })
      const summary = inspector.retainedSummary({ account: ACCOUNT })
      roundsOut.push({ attempted, persisted, expected, reasons, summarySamples: summary.samples, damaged: summary.integrity.damagedLines,
        state: summary.state, skippedMeta: summary.gaps.skippedSamples, metadataComplete: summary.gaps.metadataComplete })
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  }
  return roundsOut
}

async function freshCold(turns) {
  const { ForegroundUsageMeter } = await import(meterUrl)
  const times = []
  const gaps = []
  for (let i = 0; i < turns; i++) {
    const dir = mkdtempSync(join(tmpdir(), 'r3-acl-cold-'))
    try {
      const m = new ForegroundUsageMeter({ read: () => ({ uncachedInputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 }), now: () => 1000 + i, dataDir: dir, writer: 'abcdef01' })
      const scope = { account: ACCOUNT, generation: 1, connected: true, session: { id: 'S' }, agent: { id: 'A' } }
      const t0 = Date.now()
      m.observe('private:c', scope, { seq: 1, type: 'turn/start', data: { turn: 1 } })
      m.observe('private:c', scope, { seq: 2, type: 'assistant/message', data: { turn: 1, usage: { inputTokens: 1 } } })
      m.observe('private:c', scope, { seq: 3, type: 'turn/end', data: { turn: 1, reason: { kind: 'completed' } } })
      times.push(Date.now() - t0)
      gaps.push(m.persistenceGaps({ account: ACCOUNT }).reasons)
    } finally { rmSync(dir, { recursive: true, force: true }) }
  }
  return { times, gaps }
}

const cold = await freshCold(12)
console.log(JSON.stringify({ probe: 'cold', ...cold, max: Math.max(...cold.times), min: Math.min(...cold.times), avg: Math.round(cold.times.reduce((a, b) => a + b, 0) / cold.times.length) }))
for (const spec of [
  { rounds: 8, procs: 2, turns: 20, maxBytes: 800 },
  { rounds: 8, procs: 4, turns: 40, maxBytes: 512 * 1024 },
  { rounds: 4, procs: 4, turns: 160, maxBytes: 512 * 1024 },
]) {
  const res = await contention(spec.rounds, spec.procs, spec.turns, spec.maxBytes)
  const bad = res.filter(x => x.persisted !== x.expected || x.summarySamples !== x.persisted || x.damaged !== 0)
  console.log(JSON.stringify({ probe: 'contention', spec, rounds: res.length, badRounds: bad.length,
    sample: res.slice(0, 2), bad: bad.slice(0, 3) }))
}
rmSync(workerFile, { force: true })
