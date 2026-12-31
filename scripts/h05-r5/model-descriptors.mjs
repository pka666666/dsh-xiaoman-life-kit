// R4-H05-R5 isolated acoustic candidate descriptors.
// Research-only. Does not modify scripts/h05-r3 pins, production code or locked design.
//
// Every candidate runs on the EXISTING sherpa-onnx-node 1.13.8 runtime already pinned by
// PR #48. Only `model` config differs (`zipformer` object vs `ced` string path).
// Label CSV of all CED variants is byte-identical to the Zipformer pin, so the
// validated #48 label index and GROUP_LABELS mapping are reused unchanged.

import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

export const RUNTIME_VERSION = '1.13.8'
export const LABELS_SHA256 = 'cdd1049833c4b86127c2773ac0d14a2754b6a6d0d1798002ed5c66e699708429'
export const LABEL_COUNT = 527
export const SAMPLE_RATE = 16000

const RELEASE = 'https://github.com/k2-fsa/sherpa-onnx/releases/tag/audio-tagging-models'
const CED_ORIGIN = 'https://github.com/RicherMans/CED'

export const sha256File = (path) => createHash('sha256').update(readFileSync(path)).digest('hex')

// `kind` selects the AudioTagging model config shape. `license` records what is
// actually known at download time; `licenseOpen` lists items the owner may need to
// confirm before distribution. Nothing here is a legal conclusion.
export const CANDIDATES = Object.freeze({
  'zipformer-small-int8': Object.freeze({
    kind: 'zipformer',
    origin: 'k2-fsa/sherpa-onnx-zipformer-small-audio-tagging-2024-04-15',
    revision: 'c24f9d0fdf7d0b8c0c4f9733aa0cac51fda10c95',
    modelSha256: '69304b8a1b96bbe6b7d16c24079f0732c65faf3568a14cb82a8238c709afe76c',
    modelBytes: 27038066,
    license: 'Apache-2.0 (model card + LICENSE-2.0.txt shipped, verified by #48)',
    licenseOpen: [],
    role: 'control (A0, PR #48 pinned baseline)',
  }),
  'ced-tiny-int8': Object.freeze({
    kind: 'ced', origin: 'k2-fsa/sherpa-onnx-ced-tiny-audio-tagging-2024-04-19', releaseAsset: 'sherpa-onnx-ced-tiny-audio-tagging-2024-04-19.tar.bz2',
    tarSha256: '84baf315b57d61aa69480c4fee878dab54cbc7be3e877db334e65d8b087e23c3', upstream: CED_ORIGIN,
    modelSha256: '73aa22e783115f6a4ae169b36089907e07d0fd44795595eddea9c1bfc74cc945', modelBytes: 6133417,
    license: 'Upstream CED weights (mispeech) Apache-2.0; sherpa conversion card carries no license field',
    licenseOpen: ['confirm converted-weight license for redistribution'],
    role: 'candidate (cost floor)',
  }),
  'ced-mini-int8': Object.freeze({
    kind: 'ced', origin: 'k2-fsa/sherpa-onnx-ced-mini-audio-tagging-2024-04-19', releaseAsset: 'sherpa-onnx-ced-mini-audio-tagging-2024-04-19.tar.bz2',
    tarSha256: 'bec8bfa0af2c20ec3a9e7c6dd6c92d0fb6e96d6b25370ebe7a48e7283a60a02c', upstream: CED_ORIGIN,
    modelSha256: 'ff29f39f9fbe637f72535160e9d006d61d872fdab0fce838672265b9b38cf946', modelBytes: 10451715,
    license: 'Upstream CED weights (mispeech) Apache-2.0; sherpa conversion card carries no license field',
    licenseOpen: ['confirm converted-weight license for redistribution'],
    role: 'candidate',
  }),
  'ced-small-int8': Object.freeze({
    kind: 'ced', origin: 'k2-fsa/sherpa-onnx-ced-small-audio-tagging-2024-04-19', releaseAsset: 'sherpa-onnx-ced-small-audio-tagging-2024-04-19.tar.bz2',
    tarSha256: 'a3c9ef3e7f8dcf2720b148bb3c32a882a896a4abb00450a6c091772c54d11ef5', upstream: CED_ORIGIN,
    modelSha256: 'ccb9f661014c047e5878a140eda1d816b5579a9ac32a196f062240872e32f489', modelBytes: 22626947,
    license: 'Upstream CED weights (mispeech) Apache-2.0; sherpa conversion card carries no license field',
    licenseOpen: ['confirm converted-weight license for redistribution'],
    role: 'candidate',
  }),
  'ced-base-int8': Object.freeze({
    kind: 'ced', origin: 'k2-fsa/sherpa-onnx-ced-base-audio-tagging-2024-04-19', releaseAsset: 'sherpa-onnx-ced-base-audio-tagging-2024-04-19.tar.bz2',
    tarSha256: '8d961778eff7ac71bde8ef99a27c979ec86d16bc226b20c138f583a2b66735ff', upstream: CED_ORIGIN,
    // NOT MEASURED in R4-H05-R5: official archive (387 MB) download stalled at ~36 MB. No SHA pinned, so
    // resolveCandidate() refuses to load it. Re-run once the full archive passes the official checksum.
    modelSha256: null, modelBytes: null,
    license: 'Upstream CED weights (mispeech) Apache-2.0; sherpa conversion card carries no license field',
    licenseOpen: ['confirm converted-weight license for redistribution', 'PENDING-DOWNLOAD: archive incomplete, model SHA not pinned'],
    role: 'candidate (accuracy ceiling) - BLOCKED this round',
  }),
})

export const CANDIDATE_IDS = Object.freeze(Object.keys(CANDIDATES))

export class DescriptorError extends Error {}

export function resolveCandidate(id, modelDir) {
  const descriptor = CANDIDATES[id]
  if (!descriptor) throw new DescriptorError('unknown candidate: ' + id)
  const file = join(modelDir, id, 'model.int8.onnx')
  const actual = sha256File(file)
  if (actual !== descriptor.modelSha256) {
    // Measured SHA is pinned on first verified download (see verify-or-pin.json).
    throw new DescriptorError(`${id}: model SHA-256 ${actual} does not match pinned ${descriptor.modelSha256}`)
  }
  return { id, ...descriptor, file }
}

// Called once after the archive SHA has been matched against the official
// checksum.txt, so the per-file SHA can be recorded as the pinned value.
export function measureCandidate(id, modelDir) {
  const descriptor = CANDIDATES[id]
  if (!descriptor) throw new DescriptorError('unknown candidate: ' + id)
  const file = join(modelDir, id, 'model.int8.onnx')
  const actual = sha256File(file)
  const labelsFile = join(modelDir, id, 'class_labels_indices.csv')
  const labelsSha = sha256File(labelsFile)
  return { id, modelSha256: actual, labelsSha256: labelsSha, labelsMatchPin: labelsSha === LABELS_SHA256 }
}

export function buildModelConfig(id, file, threads) {
  const descriptor = CANDIDATES[id]
  if (!descriptor) throw new DescriptorError('unknown candidate: ' + id)
  if (descriptor.kind === 'zipformer') {
    return { model: { zipformer: { model: file }, numThreads: threads, debug: false } }
  }
  if (descriptor.kind === 'ced') {
    return { model: { ced: file, numThreads: threads, debug: false } }
  }
  throw new DescriptorError('unsupported candidate kind: ' + descriptor.kind)
}

export const RELEASE_PAGE = RELEASE
