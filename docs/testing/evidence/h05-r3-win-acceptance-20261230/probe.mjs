// R4-VH05-R3 acceptance probe (independent of the candidate harness).
// Answers: (1) can the existing model/API return the full class distribution?
//          (2) do empty / one-sample / NaN inputs really crash or misbehave?
// Every case runs in its own child process; the parent only collects results.
import { createRequire } from 'node:module'
import { spawnSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const WORK = process.argv[2]
const OUT = process.argv[3]
const RUNTIME = join(WORK, 'runtime')
const MODEL_DIR = join(WORK, 'model')

if (process.argv[2] === '--child') {
  const runtime = process.argv[3]
  const modelDir = process.argv[4]
  const spec = JSON.parse(process.argv[5])
  const require = createRequire(join(runtime, 'package.json'))
  const sherpa = require('sherpa-onnx-node')
  const tagger = new sherpa.AudioTagging({ model: { zipformer: { model: join(modelDir, 'model.int8.onnx') }, numThreads: 1, debug: false }, labels: join(modelDir, 'class_labels_indices.csv') })
  const labels = readFileSync(join(modelDir, 'class_labels_indices.csv'), 'utf8').replace(/^\uFEFF/, '').trim().split(/\r?\n/).slice(1).map(l => l.split(',')[2])
  function run(name, fn) {
    try {
      const events = fn()
      const out = { case: name, ok: true, count: events.length, events: events.map(e => ({ idx: e.index, name: e.name, prob: Number.isFinite(e.prob) ? e.prob : String(e.prob) })) }
      process.stdout.write(JSON.stringify(out) + '\n')
    } catch (e) { process.stdout.write(JSON.stringify({ case: name, ok: false, error: String(e && e.message || e) }) + '\n') }
  }
  function samplesOfFile(f) {
    // minimal PCM16 mono 16k reader
    const b = readFileSync(f)
    let o = 12, data = -1, fmt = null
    while (o + 8 <= b.length) { const id = b.toString('ascii', o, o + 4), sz = b.readUInt32LE(o + 4); if (id === 'fmt ') fmt = { ch: b.readUInt16LE(o + 10), sr: b.readUInt32LE(o + 12), bits: b.readUInt16LE(o + 22) }; if (id === 'data') { data = o + 8; break } o += 8 + sz + (sz & 1) }
    const n = (b.length - data) / 2, s = new Float32Array(n)
    for (let i = 0; i < n; i++) s[i] = b.readInt16LE(data + i * 2) / 32768
    return { s, sr: fmt.sr }
  }
  function compute(samples, sr, topK) { const st = tagger.createStream(); st.acceptWaveform({ sampleRate: sr, samples }); return tagger.compute(st, topK) }
  for (const c of spec) {
    if (c.kind === 'file') { const { s, sr } = samplesOfFile(c.file); run(c.name, () => compute(s, sr, c.topK)) }
    else if (c.kind === 'empty-stream') run(c.name, () => tagger.compute(tagger.createStream(), -1))
    else if (c.kind === 'samples') run(c.name, () => compute(c.make === 'nan' ? new Float32Array(c.n).fill(NaN) : c.make === 'one' ? new Float32Array([0.1]) : new Float32Array(c.n), 16000, c.topK ?? -1))
  }
  process.exit(0)
}

const audio = f => join(WORK, 'audio', f)
const spec = [
  { kind: 'file', name: 'wind-test-01 topK=-1', file: audio('wind-test-01.wav'), topK: -1 },
  { kind: 'file', name: 'wind-test-01 topK=5', file: audio('wind-test-01.wav'), topK: 5 },
  { kind: 'file', name: 'wind-test-01 topK=527', file: audio('wind-test-01.wav'), topK: 527 },
  { kind: 'file', name: 'wind-test-01 topK=600', file: audio('wind-test-01.wav'), topK: 600 },
  { kind: 'file', name: 'wind-test-01 topK=0', file: audio('wind-test-01.wav'), topK: 0 },
  { kind: 'file', name: 'wind-test-01 topK=50', file: audio('wind-test-01.wav'), topK: 50 },
  { kind: 'file', name: 'rain-test-01 topK=527', file: audio('rain-test-01.wav'), topK: 527 },
  { kind: 'file', name: 'weak-12db-01 topK=527', file: audio('weak-music-rain--12db-01.wav'), topK: 527 },
  { kind: 'file', name: 'weak-12db-04 topK=527', file: audio('weak-music-rain--12db-04.wav'), topK: 527 },
  { kind: 'file', name: 'weak-24db-02 topK=527', file: audio('weak-music-rain--24db-02.wav'), topK: 527 },
  { kind: 'file', name: 'weak-36db-01 topK=527', file: audio('weak-music-rain--36db-01.wav'), topK: 527 },
  { kind: 'file', name: 'music-test-01 topK=527', file: audio('music-test-01.wav'), topK: 527 },
  { kind: 'file', name: 'speech-test-01 topK=527', file: audio('speech-test-01.wav'), topK: 527 },
  { kind: 'file', name: 'silence-test-2 topK=527', file: audio('silence-test-2.wav'), topK: 527 },
  { kind: 'samples', name: 'empty-samples', n: 0 },
  { kind: 'empty-stream', name: 'compute-empty-stream' },
  { kind: 'samples', name: 'one-sample', make: 'one' },
  { kind: 'samples', name: 'two-samples', n: 2 },
  { kind: 'samples', name: 'nan-16000', make: 'nan', n: 16000 },
  { kind: 'samples', name: 'nan-160000', make: 'nan', n: 160000 },
  { kind: 'samples', name: 'inf-160000', make: 'one', n: 160000 },
]
const results = []
for (const c of spec) {
  const r = spawnSync(process.execPath, [currentFile(), '--child', RUNTIME, MODEL_DIR, JSON.stringify([c])], { encoding: 'utf8', timeout: 60000 })
  let parsed = null
  try { parsed = JSON.parse(r.stdout.trim().split('\n').pop()) } catch {}
  results.push({ case: c.name, exitCode: r.status, signal: r.signal, stderrTail: (r.stderr || '').replace(/\x1b\[[0-9;]*m/g, '').trim().slice(-400), result: parsed })
}
writeFileSync(OUT, JSON.stringify({ node: process.version, results }, null, 1))
function currentFile() { return new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1') }
