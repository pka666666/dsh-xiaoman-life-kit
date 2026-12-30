// T07 增量联合验证（A02 / T05 观察证据版本围栏整合回归）。
// 证据等级：L0/L1 离线隔离测试（临时目录、合成身份、模拟时钟/观察），不代表真实 Host/QQ/B站/模型验收或 T07 放行。
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { agreementScope, createLifeAgreementKernel } from '../overlay/dsh-dafeiyu-life/lib/life-agreement-kernel.mjs'
import { createPassiveAgreementRuntime, bindPassiveObservationContext } from '../overlay/dsh-dafeiyu-life/lib/life-passive-agreement-runtime.mjs'
import { PASSIVE_OBSERVATION_FILE, PASSIVE_OBSERVATION_SIMULATION_FILE, createPassiveObservationLedger } from '../overlay/dsh-dafeiyu-life/lib/life-passive-observation-ledger.mjs'
import { buildLivePassiveObservation } from '../overlay/dsh-dafeiyu-life/lib/life-passive-observation-source.mjs'
import { runReplay } from '../scripts/t07-joint-replay.mjs'

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const fixturesRoot = path.join(repoRoot, 'docs', 'fixtures', 't07')
const T0 = new Date(2026, 11, 30, 1, 0, 0).getTime()
const DAY_MS = 24 * 3600 * 1000
const REQUEST_TEXT = '以后碰到空站台只有风声无配乐的素材帮我留一个'
const BV = 'BV1xx411c7mD'
const proof = { ok: true, bvid: BV, depth: 'standard', frameCount: 3, source: 'decoded-public-video', firstAtMs: 0, lastAtMs: 2000, cid: 'd'.repeat(64) }
const result = { ok: true, bvid: BV, title: '空站台 风声 无配乐', subtitle: '风声', asr_transcript: '风声' }

function identityA() {
  return { accountTag: 'a'.repeat(16), characterId: 't07-a02-char', ownerUid: '100001', ownerQQ: '100001', generation: 1, policyRevision: 1 }
}
function identityB() {
  return { accountTag: 'b'.repeat(16), characterId: 't07-a02-char', ownerUid: '100002', ownerQQ: '100002', generation: 1, policyRevision: 1 }
}
const reqText = REQUEST_TEXT

function makeEnv(t, { mode = 'live', identity = identityA() } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'xiaoman-t07-a02-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  let now = T0
  let current = true
  let binding = { ...identity }
  const scope = agreementScope(binding)
  const opts = { dataDir: dir, withLock: fn => fn(), validateDataPath: () => dir, now: () => now, mode }
  const kernel = createLifeAgreementKernel(opts)
  const ledger = createPassiveObservationLedger(opts)
  const runtime = createPassiveAgreementRuntime({ kernel, ledger, mode })
  const context = { scope, isCurrent: () => current }
  const reopen = () => {
    const k2 = createLifeAgreementKernel(opts)
    const l2 = createPassiveObservationLedger(opts)
    return { kernel: k2, ledger: l2, runtime: createPassiveAgreementRuntime({ kernel: k2, ledger: l2, mode }), opts }
  }
  const change = (k, action, expectedRevision, extra = {}, eventId = `${action}-${expectedRevision}-${now}`, requestText = reqText) =>
    k.change({ ...context, eventId, request: requestText }, { action, expectedRevision, evidence: requestText, ...extra })
  const acceptArgs = { subject: '空站台', sound: '风声', excludeMusic: true }
  const liveObs = (kOpts, evidenceId = 'acoustic-receipt-1', observedAt = now) => {
    const built = buildLivePassiveObservation({
      scope, result, proof,
      evidence: { visual: { subjects: ['空站台'] }, acoustic: { basis: 'verified-acoustic', evidenceId, bvid: BV, analyzer: 'local-acoustic-v1', sounds: ['风声'], musicPresent: false, observedAt } },
      now: kOpts?.now ?? (() => now),
    })
    assert.equal(built.ok, true, JSON.stringify(built))
    return built.observation
  }
  return {
    dir, mode, scope, opts, kernel, ledger, runtime, context, acceptArgs, reopen, change, liveObs,
    now: () => now, setNow: v => { now = v }, advance: ms => { now += ms },
    setCurrent: v => { current = v }, setBinding: b => { binding = { ...b } }, getBinding: () => binding,
  }
}

function expectNoSendOrForbiddenCandidate(result, label) {
  assert.equal('maySend' in result, false, `${label}: must not grant maySend`)
  assert.equal('send' in result, false, `${label}: must not grant send`)
  if (result.ok !== true) assert.equal('candidate' in result, false, `${label}: rejected result must not carry candidate`)
}

test('T07/A02 joint: revoke -> same-condition rebuild rejects persisted old observation across restart; fresh receipt accepted', t => {
  const e = makeEnv(t)
  const a1 = e.change(e.kernel, 'accept', 0, e.acceptArgs)
  assert.equal(a1.ok, true)
  assert.equal(a1.revision, 1)
  const obs = e.liveObs()
  const first = e.runtime.observe(e.context, obs)
  assert.equal(first.retained, true)
  assert.equal(e.ledger.record(obs, { agreementRef: { agreementId: a1.id, revision: 1 } }).duplicate, true)
  const storedFile = JSON.parse(fs.readFileSync(path.join(e.dir, PASSIVE_OBSERVATION_FILE), 'utf8'))
  assert.equal(storedFile.observations.length, 1)
  assert.deepEqual(storedFile.observations[0].agreementRef, { agreementId: a1.id, revision: 1 })
  // Read port returns the observation shape without internal receipt metadata.
  const readBack = e.ledger.read(obs.id, { scope: e.scope, isCurrent: () => true })
  assert.equal('agreementRef' in readBack, false)
  assert.deepEqual(readBack, obs)

  e.advance(60_000)
  assert.equal(e.change(e.kernel, 'revoke', 1).revision, 2)
  e.advance(60_000)
  // Cross-restart #1 while revoked, then re-accept identical condition.
  const r1 = e.reopen()
  const a2 = e.change(r1.kernel, 'accept', 2, e.acceptArgs)
  assert.equal(a2.ok, true)
  assert.equal(a2.revision, 3)
  assert.equal(a2.id, a1.id)

  // Cross-restart #2 after rebuild; replay old receipt-bearing observation.
  const r2 = e.reopen()
  const replay = r2.runtime.observe(e.context, obs)
  assert.deepEqual(replay, { ok: false, reason: 'observation-agreement-stale' })
  expectNoSendOrForbiddenCandidate(replay, 'replay')
  assert.deepEqual(r2.kernel.currentCandidates(e.context, { agreementId: a1.id, revision: 3 }).candidates, [])
  assert.equal(r2.ledger.read(obs.id, { scope: e.scope, isCurrent: () => true })?.id, obs.id)

  // Tampering observedAt to now on the same evidence IDs must conflict by ID, never revive.
  const tamperedTime = r2.runtime.observe(e.context, { ...obs, observedAt: e.now() })
  assert.equal(tamperedTime.reason, 'observation-id-conflict')
  // Only a genuinely new trusted receipt ID can be retained under the new revision.
  const fresh = e.liveObs(e.opts, 'acoustic-receipt-2', e.now())
  const freshRes = r2.runtime.observe(e.context, fresh)
  assert.equal(freshRes.retained, true)
  const cands = r2.kernel.currentCandidates(e.context, { agreementId: a1.id, revision: 3 }).candidates
  assert.deepEqual(cands.map(c => c.audioEvidenceId), ['acoustic-receipt-2'])
  assert.equal(fs.existsSync(path.join(e.dir, PASSIVE_OBSERVATION_FILE)), true)
})

test('T07/A02 joint: revise away and revise back to identical text still changes revision and fences old receipt', t => {
  const e = makeEnv(t)
  e.change(e.kernel, 'accept', 0, e.acceptArgs)
  const obs = e.liveObs()
  assert.equal(e.runtime.observe(e.context, obs).retained, true)
  e.advance(1000)
  assert.equal(e.change(e.kernel, 'revise', 1, { sound: '雨声' }, 'rev-rain', '改成雨声').revision, 2)
  e.advance(1000)
  const back = e.change(e.kernel, 'revise', 2, { sound: '风声' }, 'rev-wind-back', '还是改回风声吧')
  assert.equal(back.revision, 3)
  assert.equal(e.kernel.current(e.context).agreement.sound, '风声')
  // Same text condition, but revision is now 3: old rev-1 receipt cannot be claimed.
  const replay = e.runtime.observe(e.context, obs)
  assert.equal(replay.reason, 'observation-agreement-stale')
  assert.equal(e.kernel.currentCandidates(e.context, { agreementId: back.id, revision: 3 }).candidates.length, 0)
})

test('T07/A02 joint: interrupted retain after ledger commit recovers same revision, rejects after revision change', t => {
  const e = makeEnv(t)
  const a1 = e.change(e.kernel, 'accept', 0, e.acceptArgs)
  const obs = e.liveObs()
  // Simulate crash between ledger commit and kernel candidate persistence.
  const crashingKernel = { ...e.kernel, retainOpportunity: () => { throw new Error('simulated-crash-before-retain') } }
  const crashingRuntime = createPassiveAgreementRuntime({ kernel: crashingKernel, ledger: e.ledger, mode: 'live' })
  const crashed = crashingRuntime.observe(e.context, obs)
  assert.deepEqual(crashed, { ok: false, reason: 'passive-observation-unavailable' })
  assert.equal(e.kernel.currentCandidates(e.context, { agreementId: a1.id, revision: 1 }).candidates.length, 0)
  assert.equal(fs.existsSync(path.join(e.dir, PASSIVE_OBSERVATION_FILE)), true)
  const rawRow = JSON.parse(fs.readFileSync(path.join(e.dir, PASSIVE_OBSERVATION_FILE), 'utf8')).observations[0]
  assert.deepEqual(rawRow.agreementRef, { agreementId: a1.id, revision: 1 })

  // Recovery after restart at the SAME revision succeeds.
  const rSame = e.reopen()
  const recovered = rSame.runtime.observe(e.context, obs)
  assert.equal(recovered.ok, true, JSON.stringify(recovered))
  assert.equal(rSame.kernel.currentCandidates(e.context, { agreementId: a1.id, revision: 1 }).candidates.length, 1)
  assert.equal(rSame.ledger.record(obs, { agreementRef: { agreementId: a1.id, revision: 1 } }).duplicate, true)

  // Second environment: commit ledger, then agreement changes before recovery -> must not recover under new revision.
  const e2 = makeEnv(t)
  const b1 = e2.change(e2.kernel, 'accept', 0, e2.acceptArgs)
  const obs2 = e2.liveObs()
  const crash2 = createPassiveAgreementRuntime({ kernel: { ...e2.kernel, retainOpportunity: () => { throw new Error('crash') } }, ledger: e2.ledger })
  assert.equal(crash2.observe(e2.context, obs2).ok, false)
  assert.equal(e2.change(e2.kernel, 'revoke', 1).revision, 2)
  const b2 = e2.change(e2.kernel, 'accept', 2, e2.acceptArgs)
  assert.equal(b2.revision, 3)
  const afterRestart = e2.reopen()
  const staleRecover = afterRestart.runtime.observe(e2.context, obs2)
  assert.equal(staleRecover.reason, 'observation-agreement-stale')
  assert.deepEqual(afterRestart.kernel.currentCandidates(e2.context, { agreementId: b1.id, revision: 3 }).candidates, [])
})

test('T07/A02 joint: ledger pre-rename identity fence preserves prior file bytes and leaves no temp files', t => {
  const e = makeEnv(t)
  e.change(e.kernel, 'accept', 0, e.acceptArgs)
  const obs1 = e.liveObs(e.opts, 'acoustic-atomic-1')
  assert.equal(e.ledger.record(obs1, { agreementRef: { agreementId: e.kernel.current(e.context).agreement.id, revision: 1 } }).ok, true)
  const file = path.join(e.dir, PASSIVE_OBSERVATION_FILE)
  const before = fs.readFileSync(file, 'utf8')

  // Revoke context just before rename (third isCurrent() call inside record+save).
  let checks = 0
  const obs2 = e.liveObs(e.opts, 'acoustic-atomic-2')
  const blocked = e.ledger.record(obs2, {
    agreementRef: { agreementId: e.kernel.current(e.context).agreement.id, revision: 1 },
    isCurrent: () => ++checks < 3,
  })
  assert.deepEqual(blocked, { ok: false, reason: 'owner-context-changed' })
  assert.equal(fs.readFileSync(file, 'utf8'), before)
  assert.deepEqual(fs.readdirSync(e.dir).filter(f => f.startsWith('passive-observations')), [PASSIVE_OBSERVATION_FILE])
  assert.equal(fs.readdirSync(e.dir).some(f => f.endsWith('.tmp')), false)
  // Fence at the in-lock currentness check also refuses to commit.
  let checks2 = 0
  const blockedInLock = e.ledger.record(obs2, {
    agreementRef: { agreementId: e.kernel.current(e.context).agreement.id, revision: 1 },
    isCurrent: () => ++checks2 < 2,
  })
  assert.deepEqual(blockedInLock, { ok: false, reason: 'owner-context-changed' })
  assert.equal(fs.readFileSync(file, 'utf8'), before)
})

test('T07/A02 joint: legacy unbound v1 rows stay readable but cannot be claimed by a revision; forged agreementRef rejected', t => {
  const e = makeEnv(t)
  e.change(e.kernel, 'accept', 0, e.acceptArgs)
  const obs = e.liveObs()
  // Unbound legacy write through internal ledger API without agreementRef.
  assert.equal(e.ledger.record(obs).ok, true)
  assert.deepEqual(e.ledger.read(obs.id, { scope: e.scope, isCurrent: () => true }), obs)
  assert.equal(e.runtime.observe(e.context, obs).reason, 'observation-agreement-stale')
  // Malformed agreementRef is rejected before touching storage.
  assert.equal(e.ledger.record(obs, { agreementRef: { agreementId: 'x', revision: 0 } }).reason, 'observation-agreement-invalid')
  assert.equal(e.ledger.record(obs, { agreementRef: { agreementId: 'x', revision: 1, extra: true } }).reason, 'observation-agreement-invalid')
})

test('T07/A02 joint: account, owner, generation, policy and live/simulation isolation', t => {
  const e = makeEnv(t)
  e.change(e.kernel, 'accept', 0, e.acceptArgs)
  const obsA = e.liveObs()
  assert.equal(e.runtime.observe(e.context, obsA).retained, true)

  // Another account scope cannot read or observe account A's observation even in the same dataDir.
  const scopeB = agreementScope(identityB())
  assert.equal(e.ledger.read(obsA.id, { scope: scopeB, isCurrent: () => true }), null)
  const crossScope = e.runtime.observe({ scope: scopeB, isCurrent: () => true }, obsA)
  assert.equal(crossScope.reason, 'observation-scope-mismatch')

  // Planner accountTag (16 hex) binds to composite scope (64 hex) and freezes generation/policy/owner.
  let binding = e.getBinding()
  const bound = bindPassiveObservationContext({
    accountTag: binding.accountTag, isCurrent: () => true, getBinding: () => binding, scopeOf: agreementScope,
  })
  assert.ok(bound)
  assert.equal(bound.scope, e.scope)
  assert.equal(bound.scope.length, 64)
  for (const patch of [{ generation: 2 }, { policyRevision: 2 }, { ownerQQ: '100009' }, { characterId: 'other-char' }, { accountTag: 'c'.repeat(16) }]) {
    binding = { ...e.getBinding(), ...patch }
    assert.equal(bound.isCurrent(), false, JSON.stringify(patch))
    const res = e.runtime.observe(bound, e.liveObs(e.opts, 'acoustic-bind-check'))
    assert.equal(res.ok, false, JSON.stringify(patch))
  }
  // Live runtime cannot read isolated-simulation observations, and vice versa.
  const simLedger = createPassiveObservationLedger({ ...e.opts, mode: 'isolated-simulation' })
  const simRuntime = createPassiveAgreementRuntime({ kernel: e.kernel, ledger: simLedger, mode: 'isolated-simulation' })
  assert.equal(simRuntime.observe(e.context, obsA).reason, 'observation-scope-mismatch')
  assert.equal(fs.existsSync(path.join(e.dir, PASSIVE_OBSERVATION_SIMULATION_FILE)), false)
})

test('T07/A02 joint: live builder uses trusted acoustic observedAt and never refreshes stale artifacts', t => {
  const e = makeEnv(t)
  e.change(e.kernel, 'accept', 0, e.acceptArgs)
  // Omitted observedAt key -> acoustic shape rejected.
  const withoutKey = buildLivePassiveObservation({
    scope: e.scope, result, proof,
    evidence: { visual: { subjects: ['空站台'] }, acoustic: { basis: 'verified-acoustic', evidenceId: 'ac-t1', bvid: BV, analyzer: 'local-acoustic-v1', sounds: ['风声'], musicPresent: false } },
    now: () => e.now(),
  })
  assert.equal(withoutKey.reason, 'observation-time-invalid')
  // Explicit undefined or future timestamp -> observation-time-invalid.
  for (const ts of [undefined, e.now() + 1000, Number.NaN]) {
    const bad = buildLivePassiveObservation({
      scope: e.scope, result, proof,
      evidence: { visual: { subjects: ['空站台'] }, acoustic: { basis: 'verified-acoustic', evidenceId: 'ac-t2', bvid: BV, analyzer: 'local-acoustic-v1', sounds: ['风声'], musicPresent: false, observedAt: ts } },
      now: () => e.now(),
    })
    assert.equal(bad.reason, 'observation-time-invalid')
  }
  // Old receipt (>7 days) is not refreshed at build time and is rejected by ledger freshness on record.
  const oldTs = e.now() - 8 * DAY_MS
  const builtOld = buildLivePassiveObservation({
    scope: e.scope, result, proof,
    evidence: { visual: { subjects: ['空站台'] }, acoustic: { basis: 'verified-acoustic', evidenceId: 'ac-old', bvid: BV, analyzer: 'local-acoustic-v1', sounds: ['风声'], musicPresent: false, observedAt: oldTs } },
    now: () => e.now(),
  })
  assert.equal(builtOld.ok, true)
  assert.equal(builtOld.observation.observedAt, oldTs)
  const recorded = e.runtime.observe(e.context, builtOld.observation)
  assert.equal(recorded.reason, 'observation-time-invalid')
  assert.equal(fs.existsSync(path.join(e.dir, PASSIVE_OBSERVATION_FILE)), false)
})

test('T07/A02 joint negative control: tampering S04 A02 rebuild expectation fails the replay gate', async t => {
  const copy = fs.mkdtempSync(path.join(os.tmpdir(), 'xiaoman-t07-a02-neg-'))
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'xiaoman-t07-a02-neg-out-'))
  t.after(() => { fs.rmSync(copy, { recursive: true, force: true }); fs.rmSync(outDir, { recursive: true, force: true }) })
  fs.cpSync(fixturesRoot, copy, { recursive: true })
  const expPath = path.join(copy, 'expected', 's04-expected.json')
  const exp = JSON.parse(fs.readFileSync(expPath, 'utf8'))
  exp.trustedPortRebuild.finalCandidateCountRev3 = 3
  fs.writeFileSync(expPath, JSON.stringify(exp, null, 2))
  const scPath = path.join(copy, 'scenarios', 's04-next-day-change.json')
  const sc = JSON.parse(fs.readFileSync(scPath, 'utf8'))
  for (const step of sc.trustedPortRebuild.steps) {
    if (step.label === 'a02-replay-old-after-restart-and-rebuild') {
      step.expect.ok = true
      delete step.expect.reason
    }
  }
  fs.writeFileSync(scPath, JSON.stringify(sc, null, 2))

  const res = await runReplay({ outDir, fixturesDir: copy, scenarioIds: ['s04'], log: null })
  assert.equal(res.ok, false)
  const s04 = res.scenarios[0]
  assert.equal(s04.ok, false)
  const ids = s04.failures.map(f => f.id)
  assert.ok(ids.includes('s04.a02.a02-replay-old-after-restart-and-rebuild.ok'), JSON.stringify(ids))
  assert.ok(ids.includes('s04.a02.finalCandidateCountRev3'), JSON.stringify(ids))
})
