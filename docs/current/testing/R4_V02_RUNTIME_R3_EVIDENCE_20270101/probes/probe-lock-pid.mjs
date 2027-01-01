// Independent N1 probe: PID reuse / aged live PID / same-PID lock / fresh busy lock.
import { spawn } from 'node:child_process'
import { mkdtempSync, rmSync, mkdirSync, writeFileSync, readFileSync, existsSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const tree = resolve(process.argv[2] || 'trees/pr78')
const meterUrl = pathToFileURL(join(tree, 'overlay', 'dsh-onebot-qq', 'lib', 'foreground-usage.js')).href
const { ForegroundUsageMeter } = await import(meterUrl)
const ACCOUNT = 'SIM_LOCKPID_ACCOUNT_SECRET'
const tag = createHash('sha256').update('xiaoman-qq-foreground-v1\0' + ACCOUNT).digest('hex').slice(0, 16)
const mk = () => mkdtempSync(join(tmpdir(), 'r3-lockpid-'))
const dirs = []
const sleeper = spawn(process.execPath, ['-e', 'setInterval(()=>{},1000)'], { stdio: 'ignore' })
await new Promise(r => setTimeout(r, 300))
const otherPid = sleeper.pid
const sleeper2 = spawn(process.execPath, ['-e', 'setInterval(()=>{},1000)'], { stdio: 'ignore' })
await new Promise(r => setTimeout(r, 300))
const otherPid2 = sleeper2.pid
function setup(dir) {
  mkdirSync(join(dir, 'qq-foreground-usage'), { recursive: true })
  mkdirSync(join(dir, 'qq-foreground-usage-locks'), { recursive: true })
  return join(dir, 'qq-foreground-usage-locks', tag + '.lock')
}
function harness(dir, writer) {
  let v = { uncachedInputTokens: 100, outputTokens: 20, cacheReadTokens: 10, cacheWriteTokens: 5 }, clock = 1000
  const scope = { account: ACCOUNT, generation: 1, connected: true, session: { id: 'S' }, agent: { id: 'A' } }
  const m = new ForegroundUsageMeter({ read: () => v, now: () => clock++, dataDir: dir, writer })
  const turn = (base, no) => {
    m.observe('private:c', scope, { seq: base, type: 'turn/start', data: { turn: no } })
    m.observe('private:c', scope, { seq: base + 1, type: 'assistant/message', data: { turn: no, usage: { inputTokens: 1 } } })
    v = { ...v, uncachedInputTokens: v.uncachedInputTokens + 5, outputTokens: v.outputTokens + 8 }
    m.observe('private:c', scope, { seq: base + 2, type: 'turn/end', data: { turn: no, reason: { kind: 'completed' } } })
  }
  return { m, turn }
}
const lite = s => ({ state: s.state, reason: s.reason, samples: s.samples, lockState: s.integrity.lockState, lockReason: s.integrity.lockReason,
  maintenanceRequired: s.integrity.maintenanceRequired, metadataState: s.integrity.metadataState, eventsState: s.integrity.eventsState,
  gaps: { persistedSamples: s.gaps.persistedSamples, retainedSamples: s.gaps.retainedSamples, skippedSamples: s.gaps.skippedSamples,
    skippedByReason: s.gaps.skippedByReason, evictedOrMissingSamples: s.gaps.evictedOrMissingSamples, knownMissingSamples: s.gaps.knownMissingSamples,
    metadataComplete: s.gaps.metadataComplete, missingSamplesUnknown: s.gaps.missingSamplesUnknown, unknownMissingReason: s.gaps.unknownMissingReason,
    basis: s.gaps.basis } })
const out = {}

// aged live other PID (possible PID reuse): explicit maintenance, not stolen, durable gap survives owner death
{
  const d = mk(); dirs.push(d); const lock = setup(d)
  writeFileSync(lock, JSON.stringify({ v: 2, pid: otherPid, token: 'c'.repeat(32), at: Date.now() - 60000, startedAt: Date.now() - 120000 }))
  const h = harness(d, 'aaaa0001'); const t0 = Date.now(); h.turn(1, 1); const elapsed = Date.now() - t0
  const lockAfter = JSON.parse(readFileSync(lock, 'utf8'))
  const inspector = new ForegroundUsageMeter({ read: () => null, dataDir: d })
  const beforeKill = lite(inspector.retainedSummary({ account: ACCOUNT }))
  sleeper.kill('SIGKILL'); await new Promise(r => setTimeout(r, 400))
  const h2 = harness(d, 'bbbb0002'); h2.turn(1, 1)
  const after = lite(new ForegroundUsageMeter({ read: () => null, dataDir: d }).retainedSummary({ account: ACCOUNT }))
  out.agedLivePid = { elapsedMs: elapsed, lockStillOriginal: lockAfter.token === 'c'.repeat(32), gapsAfterSkip: h.m.persistenceGaps({ account: ACCOUNT }), beforeKill, afterKillNextWrite: after }
}

// same-PID payload with startedAt (reused PID from an earlier instance): auto reclaim
{
  const d = mk(); dirs.push(d); const lock = setup(d)
  writeFileSync(lock, JSON.stringify({ v: 2, pid: process.pid, token: 'd'.repeat(32), at: Date.now(), startedAt: Date.now() - 120000 }))
  const h = harness(d, 'aaaa0003'); const t0 = Date.now(); h.turn(1, 1); const elapsed = Date.now() - t0
  out.samePidWithStartedAt = { elapsedMs: elapsed, lockExistsAfter: existsSync(lock), gaps: h.m.persistenceGaps({ account: ACCOUNT }), summary: lite(new ForegroundUsageMeter({ read: () => null, dataDir: d }).retainedSummary({ account: ACCOUNT })) }
}

// same-PID payload without startedAt: unverified, never stolen
{
  const d = mk(); dirs.push(d); const lock = setup(d)
  writeFileSync(lock, JSON.stringify({ v: 2, pid: process.pid, token: 'e'.repeat(32), at: Date.now(), startedAt: null }))
  const h = harness(d, 'aaaa0004'); h.turn(1, 1)
  out.samePidNoStartedAt = { gaps: h.m.persistenceGaps({ account: ACCOUNT }), summary: lite(new ForegroundUsageMeter({ read: () => null, dataDir: d }).retainedSummary({ account: ACCOUNT })) }
}

// fresh live other PID: bounded wait then durable lock-busy skip, preserved after owner death
{
  const d = mk(); dirs.push(d); const lock = setup(d)
  const h = harness(d, 'aaaa0005'); h.turn(1, 1) // warm ACL once on this meter
  writeFileSync(lock, JSON.stringify({ v: 2, pid: otherPid2, token: 'f'.repeat(32), at: Date.now(), startedAt: Date.now() - 1000 }))
  const t0 = Date.now(); h.turn(4, 2); const elapsed = Date.now() - t0
  const s1 = lite(new ForegroundUsageMeter({ read: () => null, dataDir: d }).retainedSummary({ account: ACCOUNT }))
  const lockStill = existsSync(lock)
  rmSync(lock, { force: true })
  h.turn(7, 3)
  out.freshLivePid = { elapsedMs: elapsed, lockStill, afterBusy: s1, gapsAfterBusy: h.m.persistenceGaps({ account: ACCOUNT }),
    afterRelease: lite(new ForegroundUsageMeter({ read: () => null, dataDir: d }).retainedSummary({ account: ACCOUNT })) }
}
try { sleeper.kill('SIGKILL') } catch {}
try { sleeper2.kill('SIGKILL') } catch {}
for (const d of dirs) rmSync(d, { recursive: true, force: true })
console.log(JSON.stringify(out, null, 2))
