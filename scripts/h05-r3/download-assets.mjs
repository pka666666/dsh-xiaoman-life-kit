import { createHash } from 'node:crypto'
import { createWriteStream, mkdirSync, readFileSync, statSync, writeFileSync, rmSync } from 'node:fs'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const MODEL_REPO = 'k2-fsa/sherpa-onnx-zipformer-small-audio-tagging-2024-04-15'
const REVISION = 'c24f9d0fdf7d0b8c0c4f9733aa0cac51fda10c95'
const MODEL_SHA256 = '69304b8a1b96bbe6b7d16c24079f0732c65faf3568a14cb82a8238c709afe76c'
const LABELS_SHA256 = 'cdd1049833c4b86127c2773ac0d14a2754b6a6d0d1798002ed5c66e699708429'
const WORK_DIR = process.env.H05_R3_WORK_DIR || join(tmpdir(), 'xiaoman-h05-r3')
const MODEL_DIR = join(WORK_DIR, 'model')
const RESULTS_DIR = process.env.H05_R3_RESULTS_DIR || join(WORK_DIR, 'results')

function sha256(file) {
  return createHash('sha256').update(readFileSync(file)).digest('hex')
}

async function fetchToFile(url, file) {
  let lastError = null
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    try {
      const response = await fetch(url, { redirect: 'follow' })
      if (!response.ok || !response.body) {
        throw new Error('download failed: ' + response.status + ' ' + url)
      }
      await pipeline(Readable.fromWeb(response.body), createWriteStream(file))
      return
    } catch (error) {
      lastError = error
      rmSync(file, { force: true })
      if (attempt < 3) await new Promise(resolve => setTimeout(resolve, attempt * 1500))
    }
  }
  throw lastError || new Error('download failed: ' + url)
}

async function ensureAsset(name, url, expectedSha256 = null) {
  const file = join(MODEL_DIR, name)
  await fetchToFile(url, file)
  const digest = sha256(file)
  if (expectedSha256 && digest !== expectedSha256) {
    throw new Error(name + ' SHA-256 mismatch: expected ' + expectedSha256 + ', got ' + digest)
  }
  return {
    name,
    path: file,
    sha256: digest,
    bytes: statSync(file).size,
    expectedSha256: expectedSha256 || null,
  }
}

mkdirSync(MODEL_DIR, { recursive: true })
mkdirSync(RESULTS_DIR, { recursive: true })

const base = 'https://huggingface.co/' + MODEL_REPO + '/resolve/' + REVISION + '/'
const model = await ensureAsset('model.int8.onnx', base + 'model.int8.onnx', MODEL_SHA256)
const labels = await ensureAsset('class_labels_indices.csv', base + 'class_labels_indices.csv', LABELS_SHA256)
const readme = await ensureAsset('README.md', base + 'README.md')
const license = await ensureAsset(
  'LICENSE-2.0.txt',
  'https://www.apache.org/licenses/LICENSE-2.0.txt',
)

const readmeText = readFileSync(readme.path, 'utf8')
if (!/license:\s*apache-2\.0/i.test(readmeText)) throw new Error('model card does not declare Apache-2.0')
const labelText = readFileSync(labels.path, 'utf8').replace(/^\uFEFF/, '')
const labelRows = labelText.trim().split(/\r?\n/).length - 1
if (labelRows < 500 || !labelText.startsWith('index,mid,display_name')) {
  throw new Error('unexpected AudioSet label file structure')
}

function publicAsset(asset) {
  return {
    name: asset.name,
    sha256: asset.sha256,
    bytes: asset.bytes,
    expectedSha256: asset.expectedSha256,
  }
}

const manifest = {
  schema: 'h05-r3.model-assets.v1',
  repository: MODEL_REPO,
  revision: REVISION,
  license: {
    declaredByModelCard: 'Apache-2.0',
    modelRepositoryHasStandaloneLicenseFile: false,
    bundledLicenseText: 'Apache License 2.0, fetched from apache.org',
    modelCardSha256: readme.sha256,
    licenseTextSha256: license.sha256,
  },
  runtime: {
    package: 'sherpa-onnx-node',
    version: '1.13.8',
    sourceLockfile: 'DSH Host 0.3.0-rc.5 pinned pnpm-lock.yaml',
    runtimeIntegrity: 'sha512-MsDMBdhLFTZ1GwvcGSSQhnS7g/EA8OMH6IYysCVUOM7j8Icty9KRc0E6YT1A5fWBsZwRfKOeh88QC95aRvS8ag==',
    windowsX64OptionalDependencyIntegrity: 'sha512-oZF1c9VPOKtMwn83Bboc5XSWL+76BRoyB3eUuVnCknBKxwSULZU2Foia9VHWzU+n4I12rPsP6z6H9Rp1hD9o8g==',
  },
  assets: {
    model: publicAsset(model),
    labels: publicAsset(labels),
    readme: publicAsset(readme),
    license: publicAsset(license),
  },
  labelCount: labelRows,
  downloadedModelExamples: false,
}
writeFileSync(join(RESULTS_DIR, 'assets-manifest.json'), JSON.stringify(manifest, null, 2) + '\n')
console.log(JSON.stringify({
  event: 'h05-r3-assets-ready',
  repository: MODEL_REPO,
  revision: REVISION,
  license: 'Apache-2.0',
  modelBytes: model.bytes,
  modelSha256: model.sha256,
  labelsBytes: labels.bytes,
  labelsSha256: labels.sha256,
  labelCount: labelRows,
  readmeSha256: readme.sha256,
  licenseTextSha256: license.sha256,
  examplesDownloaded: false,
}, null, 2))
