// Full-distribution (topK=527) rescoring of the generated dataset, independent of the harness scorer.
import { createRequire } from 'node:module'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
const WORK = process.argv[2], OUT = process.argv[3]
const require = createRequire(join(WORK, 'runtime', 'package.json'))
const sherpa = require('sherpa-onnx-node')
const tagger = new sherpa.AudioTagging({ model: { zipformer: { model: join(WORK, 'model', 'model.int8.onnx') }, numThreads: 1, debug: false }, labels: join(WORK, 'model', 'class_labels_indices.csv') })
function readWave(f) {
  const b = readFileSync(f); let o = 12, data = -1, fmt = null
  while (o + 8 <= b.length) { const id = b.toString('ascii', o, o + 4), sz = b.readUInt32LE(o + 4); if (id === 'fmt ') fmt = { ch: b.readUInt16LE(o + 10), sr: b.readUInt32LE(o + 12), bits: b.readUInt16LE(o + 22) }; if (id === 'data') { data = o + 8; break } o += 8 + sz + (sz & 1) }
  const n = (b.length - data) / 2, s = new Float32Array(n)
  for (let i = 0; i < n; i++) s[i] = b.readInt16LE(data + i * 2) / 32768
  return { s, sr: fmt.sr }
}
const dataset = JSON.parse(readFileSync(join(WORK, 'audio', 'dataset.json'), 'utf8').replace(/^\uFEFF/, ''))
const rows = dataset.rows || dataset
const out = []
for (const r of rows) {
  const file = r.file || r.wavPath || r.path || r.absolutePath
  const abs = /^[A-Za-z]:/.test(file) ? file : join(WORK, 'audio', file)
  const { s, sr } = readWave(abs)
  const st = tagger.createStream(); st.acceptWaveform({ sampleRate: sr, samples: s })
  const t0 = process.hrtime.bigint()
  const ev = tagger.compute(st, 527)
  const ms = Number(process.hrtime.bigint() - t0) / 1e6
  out.push({ id: r.id, split: r.split, scenario: r.scenario, expectedLabels: r.expectedLabels, musicToBackgroundDb: r.musicToBackgroundDb ?? null, duration: s.length / sr, topK527: ev.length, computeMs: Number(ms.toFixed(3)), scores: Object.fromEntries(ev.map(e => [e.name, e.prob])) })
}
writeFileSync(OUT, JSON.stringify(out))
console.log('rows', out.length, 'mean compute ms', (out.reduce((a, b) => a + b.computeMs, 0) / out.length).toFixed(1))
