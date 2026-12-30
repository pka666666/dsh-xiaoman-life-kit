import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync, statSync, existsSync, copyFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'

const AUDIO_DIR = process.env.H05_R3_AUDIO_DIR || join(tmpdir(), 'xiaoman-h05-r3', 'audio')
const SAMPLE_RATE = 16000
const TARGET_SECONDS = 10
const TARGET_SAMPLES = SAMPLE_RATE * TARGET_SECONDS

function readJson(file) {
  const text = readFileSync(file, 'utf8').replace(/^\uFEFF/, '')
  return JSON.parse(text)
}

function parseWav(file) {
  const bytes = readFileSync(file)
  if (bytes.toString('ascii', 0, 4) !== 'RIFF' || bytes.toString('ascii', 8, 12) !== 'WAVE') {
    throw new Error('invalid WAV: ' + file)
  }
  let fmt = null
  let data = null
  for (let offset = 12; offset + 8 <= bytes.length;) {
    const id = bytes.toString('ascii', offset, offset + 4)
    const size = bytes.readUInt32LE(offset + 4)
    const start = offset + 8
    if (start + size > bytes.length) throw new Error('truncated WAV chunk: ' + file)
    if (id === 'fmt ') {
      fmt = {
        format: bytes.readUInt16LE(start),
        channels: bytes.readUInt16LE(start + 2),
        sampleRate: bytes.readUInt32LE(start + 4),
        bits: bytes.readUInt16LE(start + 14),
      }
    }
    if (id === 'data') data = { start, size }
    offset = start + size + (size & 1)
  }
  if (!fmt || !data || fmt.format !== 1 || fmt.bits !== 16 || fmt.channels !== 1 || fmt.sampleRate !== SAMPLE_RATE) {
    throw new Error('expected mono PCM16 16k WAV: ' + file + ' ' + JSON.stringify(fmt))
  }
  const count = data.size / 2
  const samples = new Float32Array(count)
  for (let i = 0; i < count; i += 1) samples[i] = bytes.readInt16LE(data.start + i * 2) / 32768
  return samples
}

function writeWav(file, samples) {
  const bytes = Buffer.alloc(44 + samples.length * 2)
  bytes.write('RIFF', 0)
  bytes.writeUInt32LE(bytes.length - 8, 4)
  bytes.write('WAVE', 8)
  bytes.write('fmt ', 12)
  bytes.writeUInt32LE(16, 16)
  bytes.writeUInt16LE(1, 20)
  bytes.writeUInt16LE(1, 22)
  bytes.writeUInt32LE(SAMPLE_RATE, 24)
  bytes.writeUInt32LE(SAMPLE_RATE * 2, 28)
  bytes.writeUInt16LE(2, 32)
  bytes.writeUInt16LE(16, 34)
  bytes.write('data', 36)
  bytes.writeUInt32LE(samples.length * 2, 40)
  for (let i = 0; i < samples.length; i += 1) {
    bytes.writeInt16LE(Math.round(Math.max(-1, Math.min(1, samples[i])) * 32767), 44 + i * 2)
  }
  writeFileSync(file, bytes)
}

function rms(samples) {
  let sum = 0
  for (const x of samples) sum += x * x
  return Math.sqrt(sum / Math.max(1, samples.length))
}

function fit(samples) {
  const out = new Float32Array(TARGET_SAMPLES)
  out.set(samples.subarray(0, TARGET_SAMPLES))
  return out
}

function mixRelative(background, foreground, db) {
  const bg = fit(background)
  const fg = fit(foreground)
  const bgRms = rms(bg)
  const fgRms = rms(fg)
  const gain = fgRms > 0 ? bgRms * Math.pow(10, db / 20) / fgRms : 0
  const out = new Float32Array(TARGET_SAMPLES)
  for (let i = 0; i < out.length; i += 1) out[i] = Math.max(-0.98, Math.min(0.98, bg[i] * 0.65 + fg[i] * gain * 0.65))
  return out
}

function save(id, split, expectedLabels, samples, scenario, extra = {}) {
  const file = join(AUDIO_DIR, id + '.wav')
  writeWav(file, samples)
  const bytes = readFileSync(file)
  return {
    id,
    file,
    sha256: createHash('sha256').update(bytes).digest('hex'),
    bytes: statSync(file).size,
    split,
    expectedLabels,
    scenario,
    durationSeconds: samples.length / SAMPLE_RATE,
    sampleRate: SAMPLE_RATE,
    channels: 1,
    syntheticOriginal: true,
    ...extra,
  }
}

const generated = readJson(join(AUDIO_DIR, 'generated-manifest.json'))
const speech = readJson(join(AUDIO_DIR, 'speech-manifest.json'))
const rows = [...generated.rows, ...speech.rows]
const ownerManifestPath = process.env.H05_R3_OWNER_AUDIO_MANIFEST
if (ownerManifestPath) {
  if (!existsSync(ownerManifestPath)) throw new Error('owner audio manifest does not exist: ' + ownerManifestPath)
  const ownerManifest = readJson(ownerManifestPath)
  if (ownerManifest.schema !== 'h05-r3.owner-audio.v1' || !Array.isArray(ownerManifest.rows)) {
    throw new Error('invalid owner audio manifest schema')
  }
  const allowedLabels = new Set(['wind', 'rain', 'stream', 'water', 'speech', 'music', 'other'])
  for (const item of ownerManifest.rows) {
    if (!/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(item.id || '')) throw new Error('invalid owner audio id')
    if (!['calibration', 'test'].includes(item.split)) throw new Error('owner audio split must be calibration or test')
    if (!Array.isArray(item.expectedLabels) || item.expectedLabels.some(label => !allowedLabels.has(label)) ||
      new Set(item.expectedLabels).size !== item.expectedLabels.length) {
      throw new Error('invalid owner audio expectedLabels for ' + item.id)
    }
    if (item.humanReviewed !== true) throw new Error('humanReviewed: true attestation is required for ' + item.id)
    if (typeof item.license !== 'string' || !item.license.trim()) throw new Error('owner audio license attestation is required for ' + item.id)
    if (!/^[a-f0-9]{64}$/i.test(item.sha256 || '')) throw new Error('owner audio SHA-256 is required for ' + item.id)
    if (!existsSync(item.file)) throw new Error('owner audio file missing: ' + item.file)
    const actualSha = createHash('sha256').update(readFileSync(item.file)).digest('hex')
    if (actualSha.toLowerCase() !== item.sha256.toLowerCase()) throw new Error('owner audio SHA-256 mismatch: ' + item.id)
    const samples = parseWav(item.file)
    const target = join(AUDIO_DIR, 'owner-' + item.id + '.wav')
    copyFileSync(item.file, target)
    rows.push({
      id: 'owner-' + item.id,
      file: target,
      sha256: actualSha,
      bytes: statSync(target).size,
      split: item.split,
      expectedLabels: item.expectedLabels,
      scenario: item.scenario || 'owner-provided-licensed-audio',
      durationSeconds: samples.length / SAMPLE_RATE,
      sampleRate: SAMPLE_RATE,
      channels: 1,
      syntheticOriginal: false,
      ownerSupplied: true,
      isFieldRecording: item.isFieldRecording === true,
      license: item.license,
      humanReviewed: true,
      musicToBackgroundDb: Number.isFinite(item.musicToBackgroundDb) ? item.musicToBackgroundDb : null,
    })
  }
}
const seenIds = new Set()
const seenHashes = new Map()
for (const row of rows) {
  if (seenIds.has(row.id)) throw new Error('duplicate dataset id: ' + row.id)
  seenIds.add(row.id)
  const prior = seenHashes.get(row.sha256)
  if (prior) throw new Error('duplicate audio bytes across dataset rows: ' + prior + ' and ' + row.id)
  seenHashes.set(row.sha256, row.id)
}
const byId = new Map(rows.map(row => [row.id, row]))
const newRows = []

function get(id) {
  const row = byId.get(id)
  if (!row) throw new Error('missing generated source: ' + id)
  return parseWav(row.file)
}

for (const split of ['calibration', 'test']) {
  const count = split === 'calibration' ? 3 : 4
  for (let i = 1; i <= count; i += 1) {
    const n = String(i).padStart(2, '0')
    const wind = get('wind-' + (split === 'calibration' ? 'cal-' : 'test-') + n)
    const rain = get('rain-' + (split === 'calibration' ? 'cal-' : 'test-') + n)
    newRows.push(save(split + '-wind-rain-' + n, split, ['wind', 'rain'], mixRelative(wind, rain, 0), 'mixed-wind-rain'))
    const speechId = 'speech-' + (split === 'calibration' ? 'cal-' : 'test-') + n
    const voice = get(speechId)
    newRows.push(save(split + '-rain-speech-' + n, split, ['rain', 'speech'], mixRelative(rain, voice, -4), 'mixed-rain-speech'))
    const music = get('music-' + (split === 'calibration' ? 'cal-' : 'test-') + n)
    newRows.push(save(split + '-wind-music-' + n, split, ['wind', 'music'], mixRelative(wind, music, -3), 'mixed-wind-music'))
  }
}

for (const db of [-12, -18, -24, -30, -36]) {
  for (let i = 1; i <= 4; i += 1) {
    const n = String(i).padStart(2, '0')
    const rain = get('rain-test-' + n)
    const music = get('music-test-' + n)
    newRows.push(save('weak-music-rain-' + db + 'db-' + n, 'test', ['rain', 'music'],
      mixRelative(rain, music, db), 'weak-background-music', { musicToBackgroundDb: db }))
  }
}

for (const row of newRows) rows.push(row)
const finalIds = new Set()
const finalHashes = new Set()
for (const row of rows) {
  if (finalIds.has(row.id)) throw new Error('duplicate final dataset id: ' + row.id)
  if (finalHashes.has(row.sha256)) throw new Error('duplicate final dataset audio bytes: ' + row.id)
  if (!Number.isFinite(row.durationSeconds) || row.durationSeconds <= 0) {
    throw new Error('dataset row is missing a positive finite durationSeconds: ' + row.id)
  }
  finalIds.add(row.id)
  finalHashes.add(row.sha256)
}
const manifest = {
  schema: 'h05-r3.audio-dataset.v1',
  generator: 'scripts/h05-r3/generate-audio.mjs + generate-speech.ps1 + prepare-mixes.mjs',
  sampleRate: SAMPLE_RATE,
  channels: 1,
  splitPolicy: 'Calibration and test samples use disjoint deterministic seeds and separate IDs. Thresholds are selected only on calibration rows.',
  audioPolicy: 'All non-speech signals and music are locally synthesized originals; speech is generated locally by Windows SAPI. Optional owner-supplied local WAVs require a license attestation and SHA-256 in H05_R3_OWNER_AUDIO_MANIFEST; files are copied only into the local temp workspace and are not uploaded.',
  rows,
}
writeFileSync(join(AUDIO_DIR, 'dataset.json'), JSON.stringify(manifest, null, 2) + '\n')
console.log(JSON.stringify({
  event: 'h05-r3-dataset-ready',
  total: rows.length,
  calibration: rows.filter(x => x.split === 'calibration').length,
  test: rows.filter(x => x.split === 'test').length,
  support: rows.filter(x => x.split === 'support').length,
  weakMusicRows: rows.filter(x => x.scenario === 'weak-background-music').length,
  speechRows: rows.filter(x => x.expectedLabels.includes('speech')).length,
}, null, 2))
