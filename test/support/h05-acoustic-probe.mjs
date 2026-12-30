/**
 * R4-H05 research-only acoustic probe.
 *
 * This module is intentionally outside overlay/ and is never loaded by the
 * Life runtime. It can inspect a caller-supplied WAV buffer and preserve a
 * read-start identity/revision receipt, but it has NO acoustic event model.
 * It therefore always returns classification=unknown and can never emit
 * verified-acoustic evidence or call the production retention path.
 */
import { createHash } from 'node:crypto'

const deny = reason => ({ ok: false, reason })
const hex16 = /^[a-f0-9]{16}$/
const hex64 = /^[a-f0-9]{64}$/
const bvPattern = /^BV[0-9A-Za-z]{10}$/
const refPattern = /^[A-Za-z0-9:_-]{1,120}$/
const integer = value => Number.isSafeInteger(value) && value >= 0
const proofKey = proof => JSON.stringify([
  proof?.bvid, String(proof?.cid ?? ''), proof?.depth, proof?.source,
  proof?.frameCount, proof?.firstAtMs, proof?.lastAtMs,
])

function digest(bytes) {
  return createHash('sha256').update(bytes).digest('hex')
}

/**
 * Decode only uncompressed PCM16 WAV metadata and signal-level statistics.
 * This is not music detection, sound-event classification, or human listening.
 */
export function inspectPcmWav(input) {
  if (!(Buffer.isBuffer(input) || input instanceof Uint8Array)) return deny('audio-bytes-unavailable')
  const bytes = Buffer.from(input)
  if (bytes.length < 44 || bytes.toString('ascii', 0, 4) !== 'RIFF' ||
      bytes.toString('ascii', 8, 12) !== 'WAVE') return deny('wav-container-invalid')
  if (bytes.readUInt32LE(4) + 8 !== bytes.length) return deny('wav-container-length-invalid')

  let fmt = null
  let data = null
  for (let offset = 12; offset + 8 <= bytes.length;) {
    const id = bytes.toString('ascii', offset, offset + 4)
    const size = bytes.readUInt32LE(offset + 4)
    const start = offset + 8
    const end = start + size
    if (end > bytes.length) return deny('wav-chunk-truncated')
    if (id === 'fmt ') {
      if (size < 16) return deny('wav-format-chunk-invalid')
      fmt = {
        format: bytes.readUInt16LE(start),
        channels: bytes.readUInt16LE(start + 2),
        sampleRateHz: bytes.readUInt32LE(start + 4),
        byteRate: bytes.readUInt32LE(start + 8),
        blockAlign: bytes.readUInt16LE(start + 12),
        bitsPerSample: bytes.readUInt16LE(start + 14),
      }
    } else if (id === 'data') {
      data = { offset: start, byteLength: size }
    }
    offset = end + (size & 1)
  }

  if (!fmt || !data || fmt.format !== 1 || fmt.bitsPerSample !== 16 ||
      ![1, 2].includes(fmt.channels) || fmt.sampleRateHz < 8000 ||
      fmt.sampleRateHz > 192000 || fmt.blockAlign !== fmt.channels * 2 ||
      fmt.byteRate !== fmt.sampleRateHz * fmt.blockAlign ||
      data.byteLength < fmt.blockAlign || data.byteLength % fmt.blockAlign !== 0) {
    return deny('wav-pcm16-format-unsupported')
  }

  const frameCount = data.byteLength / fmt.blockAlign
  const sampleCount = frameCount * fmt.channels
  let sumSquares = 0
  let peak = 0
  let nearZero = 0
  for (let offset = data.offset; offset < data.offset + data.byteLength; offset += 2) {
    const sample = bytes.readInt16LE(offset)
    const magnitude = Math.abs(sample)
    if (magnitude > peak) peak = magnitude
    if (magnitude <= 128) nearZero += 1
    sumSquares += sample * sample
  }
  const rms = Math.sqrt(sumSquares / sampleCount)
  const dbfs = value => value > 0 ? Number((20 * Math.log10(value / 32768)).toFixed(2)) : null

  return {
    ok: true,
    source: {
      format: 'wav-pcm16',
      sha256: digest(bytes),
      byteLength: bytes.length,
      sampleRateHz: fmt.sampleRateHz,
      channels: fmt.channels,
      frameCount,
      durationMs: Number((frameCount * 1000 / fmt.sampleRateHz).toFixed(3)),
      rmsDbfs: dbfs(rms),
      peakDbfs: dbfs(peak),
      nearZeroSampleRatio: Number((nearZero / sampleCount).toFixed(6)),
    },
  }
}

function validRead(read) {
  return Boolean(read && typeof read === 'object' &&
    refPattern.test(String(read.readId || '')) &&
    bvPattern.test(String(read.bvid || '')) &&
    /^\d{1,20}$/.test(String(read.cid || '')) &&
    Number.isSafeInteger(read.startedAtMs) && read.startedAtMs > 0)
}

function validBinding(binding, scope) {
  return Boolean(binding && typeof binding === 'object' &&
    hex16.test(String(binding.accountTag || '')) &&
    typeof binding.characterId === 'string' && binding.characterId.length > 0 &&
    typeof binding.ownerUid === 'string' && binding.ownerUid.length > 0 &&
    typeof binding.ownerQQ === 'string' && binding.ownerQQ.length > 0 &&
    Number.isSafeInteger(binding.generation) && binding.generation >= 0 &&
    Number.isSafeInteger(binding.policyRevision) && binding.policyRevision >= 0 &&
    binding.channel && typeof binding.channel === 'object' &&
    hex64.test(String(scope || '')))
}

function validAgreement(agreement) {
  return Boolean(agreement && agreement.status === 'active' &&
    refPattern.test(String(agreement.id || '')) &&
    Number.isSafeInteger(agreement.revision) && agreement.revision > 0)
}

function validReaderResult(result, start) {
  const receipt = result?.observationReceipt
  return Boolean(result && result.ok === true && result.bvid === start.bvid &&
    receipt && receipt.kind === 'fresh' && receipt.phase === 'global' &&
    receipt.accountTag === start.accountTag && receipt.bvid === start.bvid &&
    String(receipt.cid ?? '') === start.cid && receipt.readId === start.readId)
}

function validVisualProof(proof, start) {
  return Boolean(proof && proof.ok === true && proof.bvid === start.bvid &&
    String(proof.cid ?? '') === start.cid && ['standard', 'deep'].includes(proof.depth) &&
    ['decoded-public-video', 'low-resolution-preview'].includes(proof.source) &&
    Number.isSafeInteger(proof.frameCount) && proof.frameCount >= 1 && proof.frameCount <= 48 &&
    Number.isSafeInteger(proof.firstAtMs) && Number.isSafeInteger(proof.lastAtMs) &&
    proof.firstAtMs >= 0 && proof.lastAtMs >= proof.firstAtMs)
}

function inspectFreshAudio({ audioBytes, audioReceipt, start, now }) {
  if (audioBytes === undefined || audioBytes === null) {
    if (audioReceipt && !['cached-asr'].includes(audioReceipt.kind)) return deny('audio-source-receipt-invalid')
    return {
      ok: true,
      source: {
        kind: audioReceipt?.kind === 'cached-asr' ? 'cached-asr-transcript-only' : 'unavailable',
        reason: audioReceipt?.kind === 'cached-asr'
          ? 'cached-transcript-is-not-current-audio'
          : 'reader-does-not-expose-current-audio-bytes',
        sha256: null,
        byteLength: 0,
        observedAtMs: null,
      },
      waveform: null,
    }
  }

  const media = inspectPcmWav(audioBytes)
  if (!media.ok) return media
  const receipt = audioReceipt
  if (!receipt || typeof receipt !== 'object' || Array.isArray(receipt) ||
      Object.keys(receipt).some(key => ![
        'kind', 'sourceKind', 'readId', 'accountTag', 'bvid', 'cid',
        'sha256', 'byteLength', 'observedAtMs',
      ].includes(key)) ||
      receipt.kind !== 'fresh-audio' ||
      receipt.sourceKind !== 'synthetic-test' ||
      receipt.readId !== start.readId || receipt.accountTag !== start.accountTag ||
      receipt.bvid !== start.bvid || String(receipt.cid ?? '') !== start.cid ||
      receipt.sha256 !== media.source.sha256 || receipt.byteLength !== media.source.byteLength ||
      !Number.isSafeInteger(receipt.observedAtMs) ||
      receipt.observedAtMs < start.startedAtMs || receipt.observedAtMs > now()) {
    return deny('audio-source-receipt-invalid')
  }
  return {
    ok: true,
    source: {
      kind: receipt.sourceKind,
      reason: '',
      sha256: media.source.sha256,
      byteLength: media.source.byteLength,
      observedAtMs: receipt.observedAtMs,
    },
    waveform: media.source,
  }
}

/**
 * Test-only read lease. It captures the current agreement ID/revision at read
 * start, then checks the same account, object, channel, generation, policy,
 * and agreement revision at both read completion and settlement.
 *
 * The returned attempt is deliberately non-admissible: it records waveform
 * facts only and keeps all semantic acoustic judgments unknown.
 */
export function createH05ReadProbe({ getBinding, getAgreement, scopeOf, now = Date.now } = {}) {
  if (typeof getBinding !== 'function' || typeof getAgreement !== 'function' ||
      typeof scopeOf !== 'function' || typeof now !== 'function') {
    throw TypeError('H05 probe dependencies missing')
  }
  const receipts = new WeakMap()

  function capture(read) {
    try {
      if (!validRead(read)) return null
      const binding = getBinding()
      const agreement = getAgreement()
      const scope = scopeOf(binding)
      if (!validBinding(binding, scope) || !validAgreement(agreement)) return null
      return Object.freeze({
        scope,
        accountTag: binding.accountTag,
        characterId: binding.characterId,
        ownerUid: binding.ownerUid,
        ownerQQ: binding.ownerQQ,
        generation: binding.generation,
        policyRevision: binding.policyRevision,
        channel: binding.channel,
        bvid: read.bvid,
        cid: String(read.cid),
        readId: read.readId,
        startedAtMs: read.startedAtMs,
        agreementRef: Object.freeze({ agreementId: agreement.id, revision: agreement.revision }),
      })
    } catch {
      return null
    }
  }

  function matches(start, read) {
    try {
      const binding = getBinding()
      const agreement = getAgreement()
      return Boolean(start && validRead(read) &&
        binding?.accountTag === start.accountTag &&
        binding?.characterId === start.characterId &&
        binding?.ownerUid === start.ownerUid &&
        binding?.ownerQQ === start.ownerQQ &&
        binding?.generation === start.generation &&
        binding?.policyRevision === start.policyRevision &&
        binding?.channel === start.channel &&
        scopeOf(binding) === start.scope &&
        agreement?.status === 'active' &&
        agreement.id === start.agreementRef.agreementId &&
        agreement.revision === start.agreementRef.revision &&
        read.readId === start.readId && read.bvid === start.bvid &&
        String(read.cid) === start.cid && read.startedAtMs === start.startedAtMs)
    } catch {
      return false
    }
  }

  function begin(read, { isReadCurrent = () => true, isOwnerCurrent = () => true } = {}) {
    const start = capture(read)
    if (!start || typeof isReadCurrent !== 'function' || typeof isOwnerCurrent !== 'function') return null
    try {
      if (isReadCurrent() !== true || isOwnerCurrent() !== true) return null
    } catch {
      return null
    }
    let finished = false

    function finish({ result, proof, audioBytes = null, audioReceipt = null, indirect = {} } = {}) {
      if (finished) return deny('read-already-finished')
      finished = true
      try {
        if (isReadCurrent() !== true || isOwnerCurrent() !== true || !matches(start, read)) {
          return deny('read-context-changed-before-finish')
        }
        if (!validReaderResult(result, start) || !validVisualProof(proof, start)) {
          return deny('reader-proof-mismatch')
        }
        const media = inspectFreshAudio({ audioBytes, audioReceipt, start, now })
        if (!media.ok) return media

        const hasAudio = media.waveform !== null
      const attemptId = 'h05-attempt-' + createHash('sha256')
        .update(JSON.stringify([start.readId, start.bvid, start.cid, media.source.sha256, media.source.observedAtMs]))
        .digest('hex').slice(0, 32)
      const attempt = {
        schema: 'h05.acoustic-attempt.v1',
        evidenceLevel: 'prototype-only',
        status: 'unknown',
        attemptId,
        binding: {
          scope: start.scope,
          accountTag: start.accountTag,
          characterId: start.characterId,
          ownerUid: start.ownerUid,
          ownerQQ: start.ownerQQ,
          generation: start.generation,
          policyRevision: start.policyRevision,
          readId: start.readId,
          bvid: start.bvid,
          cid: start.cid,
          startedAtMs: start.startedAtMs,
          agreementRef: { ...start.agreementRef },
          channelBound: true,
        },
        observed: {
          freshVisualReceipt: true,
          visual: {
            source: proof.source,
            frameCount: proof.frameCount,
            firstAtMs: proof.firstAtMs,
            lastAtMs: proof.lastAtMs,
          },
          audioBytesReceived: hasAudio,
          waveformDecoded: hasAudio,
          waveform: media.waveform,
        },
        source: media.source,
        indirect: {
          titlePresent: indirect.titlePresent === true,
          subtitlePresent: indirect.subtitlePresent === true,
          asrPresent: indirect.asrPresent === true,
          usedForAcousticInference: false,
        },
        acoustic: {
          basis: 'unknown',
          sounds: [],
          musicPresent: null,
          reason: hasAudio
            ? 'no-approved-acoustic-event-classifier'
            : media.source.reason,
        },
        notObserved: [
          'music-presence',
          'environmental-sound-labels',
          'human-confirmed-audio-listening',
          'continuous-video-playback',
        ],
        uncertain: ['musicPresent', 'sounds'],
        admission: { ok: false, reason: 'trusted-acoustic-classifier-unavailable' },
      }
        receipts.set(result, { start, proofKey: proofKey(proof), attempt })
        return { ok: true, attempt }
      } catch {
        return deny('read-probe-unavailable')
      }
    }

    function settle(result, proof) {
      try {
        const receipt = result && typeof result === 'object' ? receipts.get(result) : null
        if (!receipt) return deny('read-receipt-unavailable')
        receipts.delete(result)
        if (receipt.proofKey !== proofKey(proof)) return deny('read-proof-mismatch')
        if (isOwnerCurrent() !== true || !matches(receipt.start, read)) {
          return deny('read-binding-or-agreement-changed')
        }
        return {
          ok: true,
          attempt: receipt.attempt,
          agreementRef: { ...receipt.start.agreementRef },
        }
      } catch {
        return deny('read-binding-or-agreement-changed')
      }
    }

    return Object.freeze({ start, finish, settle })
  }

  return Object.freeze({ begin })
}
