import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync, readdirSync, rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'

import {agreementScope, createLifeAgreementKernel} from '../overlay/dsh-dafeiyu-life/lib/life-agreement-kernel.mjs'
import {
  PASSIVE_OBSERVATION_FILE,
  PASSIVE_OBSERVATION_SIMULATION_FILE,
  passiveObservationId,
  createPassiveObservationLedger,
} from '../overlay/dsh-dafeiyu-life/lib/life-passive-observation-ledger.mjs'
import {createPassiveAgreementRuntime} from '../overlay/dsh-dafeiyu-life/lib/life-passive-agreement-runtime.mjs'
import {buildLivePassiveObservation} from '../overlay/dsh-dafeiyu-life/lib/life-passive-observation-source.mjs'
import {createH05ReadProbe, inspectPcmWav} from './support/h05-acoustic-probe.mjs'

const BV = 'BV1xx411c7mD'
const CID = '123456'
const ownerBinding = () => ({
  accountTag: 'a'.repeat(16),
  characterId: 'h05-prototype',
  ownerUid: '100001',
  ownerQQ: '100001',
  generation: 1,
  policyRevision: 1,
  channel: {},
})

function makeWav({durationMs = 250, sampleRateHz = 8000, frequencyHz = 440, amplitude = 0.2, channels = 1} = {}) {
  const frames = Math.round(durationMs * sampleRateHz / 1000)
  const dataBytes = frames * channels * 2
  const bytes = Buffer.alloc(44 + dataBytes)
  bytes.write('RIFF', 0)
  bytes.writeUInt32LE(bytes.length - 8, 4)
  bytes.write('WAVE', 8)
  bytes.write('fmt ', 12)
  bytes.writeUInt32LE(16, 16)
  bytes.writeUInt16LE(1, 20)
  bytes.writeUInt16LE(channels, 22)
  bytes.writeUInt32LE(sampleRateHz, 24)
  bytes.writeUInt32LE(sampleRateHz * channels * 2, 28)
  bytes.writeUInt16LE(channels * 2, 32)
  bytes.writeUInt16LE(16, 34)
  bytes.write('data', 36)
  bytes.writeUInt32LE(dataBytes, 40)
  for (let frame = 0; frame < frames; frame += 1) {
    const sample = Math.round(Math.sin(2 * Math.PI * frequencyHz * frame / sampleRateHz) * 32767 * amplitude)
    for (let channel = 0; channel < channels; channel += 1) {
      bytes.writeInt16LE(sample, 44 + (frame * channels + channel) * 2)
    }
  }
  return bytes
}

function setup(t) {
  let clock = Date.UTC(2026, 11, 30, 12, 0, 0)
  let binding = ownerBinding()
  const dir = mkdtempSync(join(tmpdir(), 'xiaoman-h05-probe-'))
  t.after(() => rmSync(dir, {recursive: true, force: true}))
  const scope = agreementScope(binding)
  const context = {scope, isCurrent: () => true}
  const kernel = createLifeAgreementKernel({
    dataDir: dir,
    withLock: fn => fn(),
    validateDataPath: () => dir,
    now: () => clock,
    mode: 'isolated-simulation',
  })
  const change = (eventId, request, proposal) => kernel.change({...context, eventId, request}, proposal)
  const accept = () => {
    const request = '本轮合成测试约定：空站台、风声、排除音乐'
    return change('accept-1', request, {
      action: 'accept',
      expectedRevision: 0,
      subject: '空站台',
      sound: '风声',
      excludeMusic: true,
      quietUntil: clock + 60 * 60_000,
      evidence: request,
    })
  }
  const ledger = createPassiveObservationLedger({
    dataDir: dir,
    withLock: fn => fn(),
    validateDataPath: () => dir,
    now: () => clock,
    mode: 'isolated-simulation',
  })
  const runtime = createPassiveAgreementRuntime({kernel, ledger, mode: 'isolated-simulation'})
  const getAgreement = () => kernel.current(context)?.agreement ?? null
  const probe = createH05ReadProbe({
    getBinding: () => binding,
    getAgreement,
    scopeOf: agreementScope,
    now: () => clock,
  })
  const read = (readId = 'read-1') => ({readId, bvid: BV, cid: CID, startedAtMs: clock})
  const result = row => ({
    ok: true,
    bvid: row.bvid,
    observationReceipt: {
      kind: 'fresh',
      phase: 'global',
      accountTag: binding.accountTag,
      bvid: row.bvid,
      cid: row.cid,
      readId: row.readId,
    },
  })
  const proof = row => ({
    ok: true,
    bvid: row.bvid,
    cid: row.cid,
    depth: 'standard',
    source: 'decoded-public-video',
    frameCount: 2,
    firstAtMs: 1000,
    lastAtMs: 2000,
  })
  const audioReceipt = (row, bytes, sourceKind = 'synthetic-test') => {
    const inspected = inspectPcmWav(bytes)
    assert.equal(inspected.ok, true)
    return {
      kind: 'fresh-audio',
      sourceKind,
      readId: row.readId,
      accountTag: binding.accountTag,
      bvid: row.bvid,
      cid: row.cid,
      sha256: inspected.source.sha256,
      byteLength: inspected.source.byteLength,
      observedAtMs: clock,
    }
  }
  const simulationObservation = (readId = 'sim-read-1', {sound = '风声', musicPresent = false, basis = 'simulated-acoustic'} = {}) => {
    const visualEvidenceId = 'frame-' + readId
    const audioEvidenceId = 'audio-' + readId
    return {
      id: passiveObservationId({scope, bvid: BV, visualEvidenceId, audioEvidenceId}),
      scope,
      origin: 'isolated-simulation',
      simulationOnly: true,
      source: 'passive-encounter',
      observedAt: clock,
      visual: {basis: 'simulated-frame', evidenceId: visualEvidenceId, subjects: ['空站台']},
      audio: {basis, evidenceId: audioEvidenceId, sounds: sound ? [sound] : [], musicPresent},
    }
  }
  return {
    get now() { return clock },
    setNow(value) { clock = value },
    dir,
    scope,
    context,
    kernel,
    ledger,
    runtime,
    probe,
    read,
    result,
    proof,
    audioReceipt,
    simulationObservation,
    accept,
    change,
    getBinding: () => binding,
    setBinding: next => { binding = next },
  }
}

test('H05 PCM probe records waveform facts only; it never classifies sound or music', () => {
  const bytes = makeWav()
  const inspected = inspectPcmWav(bytes)
  assert.equal(inspected.ok, true)
  assert.equal(inspected.source.format, 'wav-pcm16')
  assert.equal(inspected.source.sampleRateHz, 8000)
  assert.equal(inspected.source.channels, 1)
  assert.equal(inspected.source.frameCount, 2000)
  assert.equal(inspected.source.durationMs, 250)
  assert.match(inspected.source.sha256, /^[a-f0-9]{64}$/)
  assert.equal('sounds' in inspected, false)
  assert.equal('musicPresent' in inspected, false)
  assert.equal(inspectPcmWav(Buffer.from('not a wave')).ok, false)
})

test('title, subtitle and ASR-only reads remain unknown and cannot enter the live evidence builder', t => {
  const f = setup(t)
  assert.equal(f.accept().ok, true)
  const read = f.read()
  const result = f.result(read)
  const proof = f.proof(read)
  const lease = f.probe.begin(read)
  assert.ok(lease)
  const finished = lease.finish({
    result,
    proof,
    indirect: {titlePresent: true, subtitlePresent: true, asrPresent: true},
  })
  assert.equal(finished.ok, true)
  assert.equal(finished.attempt.status, 'unknown')
  assert.equal(finished.attempt.source.kind, 'unavailable')
  assert.equal(finished.attempt.observed.audioBytesReceived, false)
  assert.equal(finished.attempt.observed.waveformDecoded, false)
  assert.equal(finished.attempt.indirect.usedForAcousticInference, false)
  assert.equal(finished.attempt.indirect.asrPresent, true)
  assert.equal(finished.attempt.acoustic.basis, 'unknown')
  assert.equal(finished.attempt.acoustic.musicPresent, null)
  assert.deepEqual(finished.attempt.acoustic.sounds, [])
  assert.equal(finished.attempt.admission.ok, false)
  assert.equal(lease.settle(result, proof).agreementRef.revision, 1)

  const rejected = buildLivePassiveObservation({
    scope: f.scope,
    result,
    proof,
    evidence: {
      visual: {subjects: ['空站台']},
      acoustic: {
        basis: 'unknown',
        evidenceId: 'h05-attempt-1',
        bvid: BV,
        analyzer: 'h05-probe',
        sounds: [],
        musicPresent: null,
      },
    },
    now: () => f.now,
  })
  assert.equal(rejected.ok, false)
  assert.equal(rejected.reason, 'acoustic-evidence-invalid')
})

test('fresh synthetic WAV is bound to one read but semantic acoustic judgments remain unknown', t => {
  const f = setup(t)
  assert.equal(f.accept().ok, true)
  const bytes = makeWav({durationMs: 500, channels: 2})
  const read = f.read()
  const result = f.result(read)
  const proof = f.proof(read)
  const lease = f.probe.begin(read)
  const finished = lease.finish({
    result,
    proof,
    audioBytes: bytes,
    audioReceipt: f.audioReceipt(read, bytes),
    indirect: {titlePresent: true, subtitlePresent: false, asrPresent: true},
  })
  assert.equal(finished.ok, true)
  const attempt = finished.attempt
  assert.equal(attempt.evidenceLevel, 'prototype-only')
  assert.equal(attempt.status, 'unknown')
  assert.equal(attempt.binding.accountTag, f.getBinding().accountTag)
  assert.equal(attempt.binding.bvid, BV)
  assert.equal(attempt.binding.cid, CID)
  assert.equal(attempt.binding.readId, read.readId)
  assert.deepEqual(attempt.binding.agreementRef, {agreementId: f.kernel.current(f.context).agreement.id, revision: 1})
  assert.equal(attempt.observed.audioBytesReceived, true)
  assert.equal(attempt.observed.waveformDecoded, true)
  assert.equal(attempt.observed.waveform.durationMs, 500)
  assert.equal(attempt.observed.waveform.channels, 2)
  assert.equal(attempt.source.kind, 'synthetic-test')
  assert.match(attempt.source.sha256, /^[a-f0-9]{64}$/)
  assert.equal(attempt.acoustic.basis, 'unknown')
  assert.equal(attempt.acoustic.musicPresent, null)
  assert.deepEqual(attempt.acoustic.sounds, [])
  assert.deepEqual(attempt.notObserved, [
    'music-presence',
    'environmental-sound-labels',
    'human-confirmed-audio-listening',
    'continuous-video-playback',
  ])
  assert.equal(attempt.admission.reason, 'trusted-acoustic-classifier-unavailable')
  const settled = lease.settle(result, proof)
  assert.equal(settled.ok, true)
  assert.deepEqual(settled.agreementRef, {agreementId: attempt.binding.agreementRef.agreementId, revision: 1})
})

test('positive matched simulation is retained quietly in isolated storage; duplicate retention is idempotent', t => {
  const f = setup(t)
  const accepted = f.accept()
  assert.equal(accepted.ok, true)
  const first = f.simulationObservation('sim-read-1')
  const retained = f.runtime.observe(f.context, first)
  assert.equal(retained.ok, true)
  assert.equal(retained.retained, true)
  assert.equal(retained.quiet, true)
  assert.equal('maySend' in retained, false)
  assert.equal('send' in retained, false)
  assert.equal(f.runtime.observe(f.context, first).duplicate, true)
  assert.equal(f.kernel.currentCandidates(f.context, {agreementId: accepted.id, revision: 1}).candidates.length, 1)

  const secondRead = f.simulationObservation('sim-read-2')
  assert.notEqual(secondRead.id, first.id)
  assert.equal(f.runtime.observe(f.context, secondRead).retained, true)
  assert.equal(f.kernel.currentCandidates(f.context, {agreementId: accepted.id, revision: 1}).candidates.length, 2)
  const files = readdirSync(f.dir).sort()
  assert.deepEqual(files, ['owner-agreements.simulation.json', PASSIVE_OBSERVATION_SIMULATION_FILE].sort())
  assert.equal(files.includes('owner-agreements.json'), false)
  assert.equal(files.includes(PASSIVE_OBSERVATION_FILE), false)
})

test('unmatched or unknown simulated evidence does not create a candidate', t => {
  const f = setup(t)
  const accepted = f.accept()
  assert.equal(accepted.ok, true)
  const rain = f.runtime.observe(f.context, f.simulationObservation('sim-rain', {sound: '雨声'}))
  assert.equal(rain.ok, false)
  assert.equal(rain.reason, 'observation-no-match')
  const unknown = f.runtime.observe(f.context, f.simulationObservation('sim-unknown', {sound: '', musicPresent: null}))
  assert.equal(unknown.ok, false)
  assert.equal(unknown.reason, 'observation-no-match')
  assert.equal(f.kernel.currentCandidates(f.context, {agreementId: accepted.id, revision: 1}).candidates.length, 0)
  assert.equal(readdirSync(f.dir).includes(PASSIVE_OBSERVATION_SIMULATION_FILE), false)
})

test('read-start agreement revision is preserved; revoke and same-condition rebuild before settlement rejects the old read', t => {
  const f = setup(t)
  const accepted = f.accept()
  assert.equal(accepted.ok, true)
  const bytes = makeWav()
  const read = f.read('read-before-rebuild')
  const result = f.result(read)
  const proof = f.proof(read)
  const lease = f.probe.begin(read)
  const finished = lease.finish({result, proof, audioBytes: bytes, audioReceipt: f.audioReceipt(read, bytes)})
  assert.equal(finished.ok, true)
  assert.equal(finished.attempt.binding.agreementRef.revision, 1)

  const revokeRequest = '撤回本轮空站台风声约定'
  const revoked = f.change('revoke-1', revokeRequest, {
    action: 'revoke',
    expectedRevision: 1,
    evidence: revokeRequest,
  })
  assert.equal(revoked.ok, true)
  assert.equal(revoked.revision, 2)
  const rebuildRequest = '重新建立空站台风声约定'
  const rebuilt = f.change('accept-2', rebuildRequest, {
    action: 'accept',
    expectedRevision: 2,
    subject: '空站台',
    sound: '风声',
    excludeMusic: true,
    quietUntil: f.now + 60 * 60_000,
    evidence: rebuildRequest,
  })
  assert.equal(rebuilt.ok, true)
  assert.equal(rebuilt.revision, 3)

  const late = lease.settle(result, proof)
  assert.equal(late.ok, false)
  assert.equal(late.reason, 'read-binding-or-agreement-changed')
  assert.equal(f.kernel.currentCandidates(f.context, {agreementId: rebuilt.id, revision: 3}).candidates.length, 0)
  assert.equal(readdirSync(f.dir).includes(PASSIVE_OBSERVATION_SIMULATION_FILE), false)

  const newRead = f.read('read-after-rebuild')
  const newResult = f.result(newRead)
  const newProof = f.proof(newRead)
  const newLease = f.probe.begin(newRead)
  const newFinish = newLease.finish({
    result: newResult,
    proof: newProof,
    audioBytes: bytes,
    audioReceipt: f.audioReceipt(newRead, bytes),
  })
  assert.equal(newFinish.ok, true)
  assert.equal(newFinish.attempt.binding.agreementRef.revision, 3)
  assert.equal(newLease.settle(newResult, newProof).agreementRef.revision, 3)
  assert.equal(newFinish.attempt.acoustic.basis, 'unknown')
})

test('agreement correction during reading and revocation after read completion both invalidate the old result', t => {
  const f = setup(t)
  assert.equal(f.accept().ok, true)
  const bytes = makeWav()

  const duringRead = f.read('read-during-correction')
  const duringResult = f.result(duringRead)
  const duringProof = f.proof(duringRead)
  const duringLease = f.probe.begin(duringRead)
  const correctionRequest = '主人改口为雨声'
  const corrected = f.change('revise-1', correctionRequest, {
    action: 'revise',
    expectedRevision: 1,
    sound: '雨声',
    evidence: correctionRequest,
  })
  assert.equal(corrected.ok, true)
  assert.equal(corrected.revision, 2)
  assert.equal(duringLease.finish({
    result: duringResult,
    proof: duringProof,
    audioBytes: bytes,
    audioReceipt: f.audioReceipt(duringRead, bytes),
  }).reason, 'read-context-changed-before-finish')

  const afterRead = f.read('read-before-revocation')
  const afterResult = f.result(afterRead)
  const afterProof = f.proof(afterRead)
  const afterLease = f.probe.begin(afterRead)
  assert.equal(afterLease.finish({
    result: afterResult,
    proof: afterProof,
    audioBytes: bytes,
    audioReceipt: f.audioReceipt(afterRead, bytes),
  }).ok, true)
  const revokeRequest = '主人撤销改口后的约定'
  const revoked = f.change('revoke-after-read', revokeRequest, {
    action: 'revoke',
    expectedRevision: 2,
    evidence: revokeRequest,
  })
  assert.equal(revoked.ok, true)
  assert.equal(revoked.revision, 3)
  assert.equal(afterLease.settle(afterResult, afterProof).reason, 'read-binding-or-agreement-changed')
  assert.equal(readdirSync(f.dir).includes(PASSIVE_OBSERVATION_SIMULATION_FILE), false)
})

test('account, owner, generation, policy, channel and read identity changes invalidate settlement', t => {
  const mutations = [
    ['account', b => { b.accountTag = 'b'.repeat(16) }],
    ['character', b => { b.characterId = 'other-character' }],
    ['owner UID', b => { b.ownerUid = '100002' }],
    ['owner QQ', b => { b.ownerQQ = '100002' }],
    ['generation', b => { b.generation += 1 }],
    ['policy revision', b => { b.policyRevision += 1 }],
    ['channel identity', b => { b.channel = {} }],
  ]
  for (const [name, mutate] of mutations) {
    const f = setup(t)
    assert.equal(f.accept().ok, true)
    const read = f.read('read-' + name.replaceAll(' ', '-'))
    const result = f.result(read)
    const proof = f.proof(read)
    const lease = f.probe.begin(read)
    assert.equal(lease.finish({result, proof}).ok, true)
    const changed = {...f.getBinding()}
    mutate(changed)
    f.setBinding(changed)
    assert.equal(lease.settle(result, proof).reason, 'read-binding-or-agreement-changed', name)
  }

  const f = setup(t)
  assert.equal(f.accept().ok, true)
  const read = f.read('read-object-change')
  const result = f.result(read)
  const proof = f.proof(read)
  const lease = f.probe.begin(read)
  assert.equal(lease.finish({result, proof}).ok, true)
  read.cid = '654321'
  assert.equal(lease.settle(result, proof).reason, 'read-binding-or-agreement-changed')
})

test('cached ASR, forged audio receipts, copied results, altered proofs and late settlement fail closed', t => {
  const f = setup(t)
  assert.equal(f.accept().ok, true)

  const cachedRead = f.read('read-cached-asr')
  const cachedResult = f.result(cachedRead)
  const cachedProof = f.proof(cachedRead)
  const cachedLease = f.probe.begin(cachedRead)
  const cached = cachedLease.finish({
    result: cachedResult,
    proof: cachedProof,
    audioReceipt: {kind: 'cached-asr'},
    indirect: {asrPresent: true},
  })
  assert.equal(cached.ok, true)
  assert.equal(cached.attempt.source.kind, 'cached-asr-transcript-only')
  assert.equal(cached.attempt.observed.audioBytesReceived, false)
  assert.equal(cached.attempt.acoustic.basis, 'unknown')
  assert.equal(cachedLease.settle(cachedResult, cachedProof).ok, true)

  const bytes = makeWav()
  const forgedRead = f.read('read-forged')
  const forgedResult = f.result(forgedRead)
  const forgedProof = f.proof(forgedRead)
  const forgedReceipt = f.audioReceipt(forgedRead, bytes)
  forgedReceipt.sha256 = '0'.repeat(64)
  const forgedLease = f.probe.begin(forgedRead)
  assert.equal(forgedLease.finish({
    result: forgedResult,
    proof: forgedProof,
    audioBytes: bytes,
    audioReceipt: forgedReceipt,
  }).reason, 'audio-source-receipt-invalid')
  assert.equal(forgedLease.settle(forgedResult, forgedProof).reason, 'read-receipt-unavailable')

  const copiedRead = f.read('read-copy')
  const copiedResult = f.result(copiedRead)
  const copiedProof = f.proof(copiedRead)
  const copiedLease = f.probe.begin(copiedRead)
  assert.equal(copiedLease.finish({result: copiedResult, proof: copiedProof}).ok, true)
  assert.equal(copiedLease.settle({...copiedResult}, copiedProof).reason, 'read-receipt-unavailable')
  assert.equal(copiedLease.settle(copiedResult, copiedProof).ok, true)

  const alteredRead = f.read('read-proof-copy')
  const alteredResult = f.result(alteredRead)
  const alteredProof = f.proof(alteredRead)
  const alteredLease = f.probe.begin(alteredRead)
  assert.equal(alteredLease.finish({result: alteredResult, proof: alteredProof}).ok, true)
  assert.equal(alteredLease.settle(alteredResult, {...alteredProof, cid: '999999'}).reason, 'read-proof-mismatch')
  assert.equal(alteredLease.settle(alteredResult, alteredProof).reason, 'read-receipt-unavailable')
})

test('a completed read can settle after its read lease closes, but a cancelled read cannot finish', t => {
  const f = setup(t)
  assert.equal(f.accept().ok, true)
  let readCurrent = true
  const read = f.read('read-completed')
  const result = f.result(read)
  const proof = f.proof(read)
  const lease = f.probe.begin(read, {isReadCurrent: () => readCurrent})
  assert.equal(lease.finish({result, proof}).ok, true)
  readCurrent = false
  assert.equal(lease.settle(result, proof).ok, true)

  let cancelledCurrent = true
  const cancelledRead = f.read('read-cancelled')
  const cancelledResult = f.result(cancelledRead)
  const cancelledProof = f.proof(cancelledRead)
  const cancelledLease = f.probe.begin(cancelledRead, {isReadCurrent: () => cancelledCurrent})
  cancelledCurrent = false
  assert.equal(cancelledLease.finish({result: cancelledResult, proof: cancelledProof}).reason, 'read-context-changed-before-finish')
  assert.equal(cancelledLease.settle(cancelledResult, cancelledProof).reason, 'read-receipt-unavailable')
})
