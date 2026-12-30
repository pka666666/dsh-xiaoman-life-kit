import { createHash } from 'node:crypto'
import { mkdirSync, writeFileSync, statSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'

const SAMPLE_RATE = 16000
const AUDIO_DIR = process.env.H05_R3_AUDIO_DIR || join(tmpdir(), 'xiaoman-h05-r3', 'audio')
mkdirSync(AUDIO_DIR, { recursive: true })

function randomFor(seed) {
  let state = seed >>> 0
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0
    return state / 4294967296
  }
}

function rms(samples) {
  let sum = 0
  for (const value of samples) sum += value * value
  return Math.sqrt(sum / Math.max(1, samples.length))
}

function normalize(samples, target = 0.075) {
  const value = rms(samples)
  const gain = value > 0 ? target / value : 0
  const out = new Float32Array(samples.length)
  for (let i = 0; i < samples.length; i += 1) out[i] = Math.max(-0.98, Math.min(0.98, samples[i] * gain))
  return out
}

function writeWav(file, samples, sampleRate = SAMPLE_RATE) {
  const bytes = Buffer.alloc(44 + samples.length * 2)
  bytes.write('RIFF', 0)
  bytes.writeUInt32LE(bytes.length - 8, 4)
  bytes.write('WAVE', 8)
  bytes.write('fmt ', 12)
  bytes.writeUInt32LE(16, 16)
  bytes.writeUInt16LE(1, 20)
  bytes.writeUInt16LE(1, 22)
  bytes.writeUInt32LE(sampleRate, 24)
  bytes.writeUInt32LE(sampleRate * 2, 28)
  bytes.writeUInt16LE(2, 32)
  bytes.writeUInt16LE(16, 34)
  bytes.write('data', 36)
  bytes.writeUInt32LE(samples.length * 2, 40)
  for (let i = 0; i < samples.length; i += 1) {
    const value = Math.round(Math.max(-1, Math.min(1, samples[i])) * 32767)
    bytes.writeInt16LE(value, 44 + i * 2)
  }
  writeFileSync(file, bytes)
}

function makeWind(seed, seconds) {
  const rand = randomFor(seed)
  const out = new Float32Array(Math.round(SAMPLE_RATE * seconds))
  let brown = 0
  const phase = rand() * Math.PI * 2
  const gustFrequency = 0.07 + 0.02 * rand()
  for (let i = 0; i < out.length; i += 1) {
    const t = i / SAMPLE_RATE
    brown = 0.996 * brown + 0.004 * (rand() * 2 - 1)
    const gust = 0.18 + 0.82 * (0.5 + 0.5 * Math.sin(2 * Math.PI * gustFrequency * t + phase))
    out[i] = brown * gust + (rand() * 2 - 1) * 0.025 * gust
  }
  return normalize(out)
}

function makeRain(seed, seconds) {
  const rand = randomFor(seed)
  const out = new Float32Array(Math.round(SAMPLE_RATE * seconds))
  let low = 0
  for (let i = 0; i < out.length; i += 1) {
    const white = rand() * 2 - 1
    low += 0.025 * (white - low)
    out[i] = (white - low) * 0.24 + low * 0.05
  }
  for (let i = 0; i < out.length; i += 1) {
    if (rand() < 0.00055) {
      const amp = 0.25 + rand() * 0.7
      const decay = 80 + Math.floor(rand() * 900)
      for (let j = 0; j < decay && i + j < out.length; j += 1) {
        out[i + j] += amp * Math.exp(-j / (decay * 0.18)) * (1 - j / decay)
      }
    }
  }
  return normalize(out)
}

function makeStream(seed, seconds) {
  const rand = randomFor(seed)
  const out = new Float32Array(Math.round(SAMPLE_RATE * seconds))
  let low = 0
  const bubbles = []
  for (let i = 0; i < out.length; i += 1) {
    const white = rand() * 2 - 1
    low += 0.075 * (white - low)
    const t = i / SAMPLE_RATE
    out[i] = low * (0.7 + 0.3 * Math.sin(2 * Math.PI * 0.8 * t)) + (white - low) * 0.12
    if (rand() < 0.00012) bubbles.push({ at: i, f: 180 + rand() * 700, amp: 0.2 + rand() * 0.35, length: 800 + Math.floor(rand() * 3500) })
  }
  for (const bubble of bubbles) {
    for (let j = 0; j < bubble.length && bubble.at + j < out.length; j += 1) {
      const env = Math.exp(-j / (bubble.length * 0.25))
      out[bubble.at + j] += Math.sin(2 * Math.PI * bubble.f * j / SAMPLE_RATE) * bubble.amp * env
    }
  }
  return normalize(out)
}

function makeMusic(seed, seconds) {
  const rand = randomFor(seed)
  const out = new Float32Array(Math.round(SAMPLE_RATE * seconds))
  const notes = [220, 261.63, 329.63, 293.66, 392, 329.63, 261.63, 196]
  const beat = 0.5
  for (let i = 0; i < out.length; i += 1) {
    const t = i / SAMPLE_RATE
    const noteIndex = Math.floor(t / beat) % notes.length
    const local = (t % beat) / beat
    const attack = Math.min(1, local * 12)
    const release = Math.min(1, (1 - local) * 8)
    const env = Math.max(0, Math.min(attack, release))
    const f = notes[noteIndex] * (1 + 0.0015 * Math.sin(2 * Math.PI * 5 * t))
    const tone = Math.sin(2 * Math.PI * f * t) +
      0.38 * Math.sin(2 * Math.PI * f * 2 * t) +
      0.18 * Math.sin(2 * Math.PI * f * 3 * t)
    const chord = 0.24 * Math.sin(2 * Math.PI * notes[(noteIndex + 2) % notes.length] * t)
    out[i] = (tone * 0.72 + chord) * env + (rand() - 0.5) * 0.004
  }
  return normalize(out, 0.09)
}

function makeOther(seed, seconds) {
  const rand = randomFor(seed)
  const out = new Float32Array(Math.round(SAMPLE_RATE * seconds))
  const events = Math.floor(seconds * 5)
  for (let n = 0; n < events; n += 1) {
    const at = Math.floor(rand() * Math.max(1, out.length - 1200))
    const length = 100 + Math.floor(rand() * 900)
    const amp = 0.15 + rand() * 0.7
    const f = 400 + rand() * 5000
    for (let j = 0; j < length && at + j < out.length; j += 1) {
      const env = Math.exp(-j / (length * 0.16))
      out[at + j] += amp * env * (0.55 * Math.sin(2 * Math.PI * f * j / SAMPLE_RATE) + 0.45 * (rand() * 2 - 1))
    }
  }
  return normalize(out, 0.055)
}

function makeNoise(seed, seconds) {
  const rand = randomFor(seed)
  const out = new Float32Array(Math.round(SAMPLE_RATE * seconds))
  for (let i = 0; i < out.length; i += 1) out[i] = (rand() * 2 - 1) * 0.07
  return out
}

function makeSilence(seconds) {
  return new Float32Array(Math.round(SAMPLE_RATE * seconds))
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

const rows = []
const generators = [
  ['wind', makeWind],
  ['rain', makeRain],
  ['stream', makeStream],
  ['music', makeMusic],
  ['other', makeOther],
  ['unknown_noise', makeNoise],
]
for (const [category, generator] of generators) {
  for (let i = 1; i <= 4; i += 1) {
    rows.push(save(category + '-cal-' + String(i).padStart(2, '0'), 'calibration',
      category === 'unknown_noise' ? [] : [category], generator(1000 + i * 17 + category.length, 10), category + '-synthetic'))
  }
  for (let i = 1; i <= 6; i += 1) {
    rows.push(save(category + '-test-' + String(i).padStart(2, '0'), 'test',
      category === 'unknown_noise' ? [] : [category], generator(9000 + i * 31 + category.length, 10), category + '-synthetic'))
  }
}
for (let i = 1; i <= 2; i += 1) {
  rows.push(save('silence-cal-' + i, 'calibration', [], makeSilence(7 + i * 2), 'digital-silence'))
}
for (let i = 1; i <= 3; i += 1) {
  rows.push(save('silence-test-' + i, 'test', [], makeSilence(6 + i * 2), 'digital-silence'))
}

for (const seconds of [0.5, 2, 5, 10, 20]) {
  rows.push(save('wind-duration-' + seconds + 's', 'test', ['wind'], makeWind(30000 + seconds * 13, seconds), 'duration-coverage', { durationTest: true }))
}
const windFirst = new Float32Array(SAMPLE_RATE * 20)
windFirst.set(makeWind(42001, 10), 0)
rows.push(save('coverage-wind-first-half', 'test', ['wind'], windFirst, 'localized-wind-first-half', { durationTest: true }))
const musicLast = new Float32Array(SAMPLE_RATE * 20)
musicLast.set(makeMusic(42002, 10), SAMPLE_RATE * 10)
rows.push(save('coverage-music-last-half', 'test', ['music'], musicLast, 'localized-music-last-half', { durationTest: true }))
const windThenMusic = new Float32Array(SAMPLE_RATE * 20)
windThenMusic.set(makeWind(42003, 10), 0)
windThenMusic.set(makeMusic(42004, 10), SAMPLE_RATE * 10)
rows.push(save('coverage-wind-then-music', 'test', ['wind', 'music'], windThenMusic, 'localized-wind-then-music', { durationTest: true }))
rows.push(save('wind-clipped', 'test', [], Float32Array.from(makeWind(41001, 10), value => Math.max(-0.99, Math.min(0.99, value * 18))), 'clipped-low-quality'))
rows.push(save('rain-very-quiet', 'test', [], Float32Array.from(makeRain(41002, 10), value => value * 0.00002), 'very-low-level-quality'))
rows.push(save('cancel-60s', 'support', [], makeWind(51001, 60), 'hard-cancel-support'))

const manifest = {
  schema: 'h05-r3.original-audio-dataset.v1',
  generator: 'scripts/h05-r3/generate-audio.mjs',
  sampleRate: SAMPLE_RATE,
  channels: 1,
  license: 'Original deterministic synthetic audio generated locally for this isolated test; no third-party audio samples.',
  rows,
}
writeFileSync(join(AUDIO_DIR, 'generated-manifest.json'), JSON.stringify(manifest, null, 2) + '\n')
console.log(JSON.stringify({
  event: 'h05-r3-original-audio-generated',
  rows: rows.length,
  calibration: rows.filter(x => x.split === 'calibration').length,
  test: rows.filter(x => x.split === 'test').length,
  support: rows.filter(x => x.split === 'support').length,
  audioDir: AUDIO_DIR,
}, null, 2))
