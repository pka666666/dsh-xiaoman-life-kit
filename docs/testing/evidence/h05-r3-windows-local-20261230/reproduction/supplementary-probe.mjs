// Supplementary adversarial-input and post-cancel release probe (isolated measurement only).
// Does not modify the candidate harness. Each adversarial case runs in its own child process
// because malformed native input can crash the process instead of throwing a JS error.
import { createRequire } from 'node:module'
import { spawn, spawnSync } from 'node:child_process'
import { writeFileSync, mkdirSync, rmSync, existsSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { tmpdir, freemem } from 'node:os'

const EV = process.env.H05_R3_EVIDENCE_DIR || dirname(fileURLToPath(import.meta.url))
const SELF = fileURLToPath(import.meta.url)
const REPO = process.env.H05_R3_REPO
const WORK = process.env.H05_R3_WORK_DIR
if (!REPO || !WORK) throw new Error('H05_R3_REPO and H05_R3_WORK_DIR are required')
const AUDIO = join(WORK, 'audio')
const MODEL = join(WORK, 'model')
const RUNTIME = join(WORK, 'runtime')
const RESULTS = join(EV, 'probe-cases')
const BENCH = join(REPO, 'scripts', 'h05-r3', 'run-benchmark.mjs')

const redact = value => String(value || '').split(WORK).join('<H05_R3_LOCAL_PATH>').split(WORK.replaceAll('/', '\\')).join('<H05_R3_LOCAL_PATH>').slice(0, 500)

function loadTagger(threads = 1) {
  const requireLocal = createRequire(join(RUNTIME, 'package.json'))
  const sherpa = requireLocal('sherpa-onnx-node')
  const tagger = new sherpa.AudioTagging({
    model: { zipformer: { model: join(MODEL, 'model.int8.onnx') }, numThreads: threads, debug: false },
    labels: join(MODEL, 'class_labels_indices.csv'),
  })
  return { sherpa, tagger }
}

function compute(tagger, sampler, samples, sampleRate) {
  const start = process.hrtime.bigint()
  const stream = tagger.createStream()
  stream.acceptWaveform({ sampleRate, samples })
  const events = tagger.compute(stream, -1)
  return { ms: Number(process.hrtime.bigint() - start) / 1e6, events }
}

async function runCase(name) {
  const { sherpa, tagger } = loadTagger(1)
  const outcome = { case: name, threw: false }
  const probe = {}
  try {
    if (name === 'missing-file') {
      sherpa.readWave(join(AUDIO, 'missing-intentionally-invalid.wav'))
    } else if (name === 'zero-byte-file') {
      sherpa.readWave(join(RESULTS, 'zero-byte.wav'))
    } else if (name === 'text-not-wav') {
      sherpa.readWave(join(RESULTS, 'text-not-wav.wav'))
    } else if (name === 'truncated-riff') {
      sherpa.readWave(join(RESULTS, 'truncated-riff.wav'))
    } else if (name === 'empty-samples') {
      probe.result = compute(tagger, sherpa, new Float32Array(0), 16000).events
    } else if (name === 'compute-empty-stream') {
      const stream = tagger.createStream()
      probe.result = tagger.compute(stream, -1)
    } else if (name === 'one-sample') {
      probe.result = compute(tagger, sherpa, new Float32Array([0.1]), 16000).events
    } else if (name === 'silence-10s') {
      const wave = sherpa.readWave(join(AUDIO, 'silence-test-1.wav'))
      const r = compute(tagger, sherpa, wave.samples, wave.sampleRate)
      probe.result = r.events
      probe.ms = r.ms
    } else if (name === 'wrong-rate-8000') {
      const wave = sherpa.readWave(join(AUDIO, 'wind-test-01.wav'))
      const r = compute(tagger, sherpa, wave.samples, 8000)
      probe.result = r.events
      probe.ms = r.ms
    } else if (name === 'nan-samples') {
      const samples = new Float32Array(16000); samples.fill(Number.NaN)
      const r = compute(tagger, sherpa, samples, 16000)
      probe.result = r.events
      probe.ms = r.ms
    } else if (name === 'all-fullscale') {
      const samples = new Float32Array(16000); samples.fill(1.0)
      const r = compute(tagger, sherpa, samples, 16000)
      probe.result = r.events
      probe.ms = r.ms
    } else if (name === 'valid-baseline' || name === 'recovery-after-cancel') {
      const wave = sherpa.readWave(join(AUDIO, 'wind-test-01.wav'))
      const r = compute(tagger, sherpa, wave.samples, wave.sampleRate)
      probe.result = r.events
      probe.ms = r.ms
    } else {
      throw new Error('unknown case ' + name)
    }
  } catch (error) {
    outcome.threw = true
    outcome.errorName = error?.name || 'Error'
    outcome.errorMessage = redact(error?.message || error)
  }
  if (Array.isArray(probe.result)) {
    outcome.eventsReturned = probe.result.length
    outcome.top = probe.result.slice(0, 5).map(e => ({ name: e.name, prob: Number(e.prob.toFixed(4)) }))
  }
  if (probe.ms !== undefined) outcome.computeMs = Number(probe.ms.toFixed(3))
  // After every case, a fresh valid inference must still work in the same process.
  try {
    const wave = sherpa.readWave(join(AUDIO, 'wind-test-01.wav'))
    const r = compute(tagger, sherpa, wave.samples, wave.sampleRate)
    outcome.subsequentValidInference = Array.isArray(r.events) && r.events.length > 0
    outcome.subsequentTop = r.events.slice(0, 4).map(e => ({ name: e.name, prob: Number(e.prob.toFixed(4)) }))
  } catch (error) {
    outcome.subsequentValidInference = false
    outcome.subsequentErrorName = error?.name || 'Error'
    outcome.subsequentErrorMessage = redact(error?.message || error)
  }
  process.stdout.write('PROBE_RESULT ' + JSON.stringify(outcome) + '\n')
}

async function parent() {
  mkdirSync(RESULTS, { recursive: true })
  writeFileSync(join(RESULTS, 'zero-byte.wav'), Buffer.alloc(0))
  writeFileSync(join(RESULTS, 'text-not-wav.wav'), 'this is not a wav file\n')
  writeFileSync(join(RESULTS, 'truncated-riff.wav'), Buffer.from('RIFF' + '\x24\x00\x00\x00' + 'WAVE', 'latin1'))

  const cases = ['valid-baseline', 'missing-file', 'zero-byte-file', 'text-not-wav', 'truncated-riff', 'empty-samples', 'compute-empty-stream', 'one-sample', 'silence-10s', 'wrong-rate-8000', 'nan-samples', 'all-fullscale']
  const caseResults = []
  const env = { ...process.env, H05_R3_WORK_DIR: WORK, H05_R3_AUDIO_DIR: AUDIO, H05_R3_RESULTS_DIR: join(WORK, 'results'), H05_R3_RUNTIME_DIR: RUNTIME }
  for (const name of cases) {
    const child = spawn(process.execPath, [SELF, '--case', name], { env, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true })
    let stdout = '', stderr = ''
    child.stdout.on('data', c => { stdout += c })
    child.stderr.on('data', c => { stderr += c })
    const started = Date.now()
    const result = await new Promise(resolve => {
      const timer = setTimeout(() => { child.kill(); }, 60000)
      child.once('exit', (code, signal) => { clearTimeout(timer); resolve({ code, signal }) })
      child.once('error', error => { clearTimeout(timer); resolve({ error: error.message }) })
    })
    const line = stdout.split(/\r?\n/).find(l => l.startsWith('PROBE_RESULT '))
    let parsed = null
    if (line) parsed = JSON.parse(line.slice('PROBE_RESULT '.length))
    caseResults.push({
      case: name,
      childExitCode: result.code ?? null,
      childSignal: result.signal ?? null,
      childError: result.error ? redact(result.error) : null,
      wallMs: Date.now() - started,
      stderrTail: redact(stderr).slice(-500),
      ...(parsed || {}),
    })
    console.log('case', name, 'exit', result.code, 'threw', parsed?.threw, 'subsequentOk', parsed?.subsequentValidInference)
  }

  // Process-lifecycle / cancellation release probe using the candidate harness's own cancel worker.
  const nodeCount = () => {
    try { const r = spawnSync('tasklist', ['/FI', 'IMAGENAME eq node.exe', '/FO', 'CSV', '/NH'], { encoding: 'utf8' }); return (r.stdout.match(/node\.exe/gi) || []).length } catch { return null }
  }
  const freeBefore = freemem()
  const nodeBefore = nodeCount()
  const child = spawn(process.execPath, [BENCH, '--cancel-worker'], { env, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true })
  let stdout = '', stderr = ''
  child.stdout.on('data', c => { stdout += c })
  child.stderr.on('data', c => { stderr += c })
  const ready = await new Promise(resolve => {
    const timer = setTimeout(() => resolve(false), 60000)
    const poll = setInterval(() => { if (stdout.includes('READY')) { clearTimeout(timer); clearInterval(poll); resolve(true) } }, 10)
    child.once('exit', () => { clearTimeout(timer); clearInterval(poll); resolve(false) })
  })
  const nodeWhileReady = nodeCount()
  let killRequested = false
  await new Promise(r => setTimeout(r, 40))
  if (ready && child.exitCode === null) killRequested = child.kill()
  const exitInfo = await new Promise(resolve => {
    if (child.exitCode !== null) return resolve({ code: child.exitCode, signal: child.signalCode })
    child.once('exit', (code, signal) => resolve({ code, signal }))
    setTimeout(() => resolve({ code: 'timeout-still-running', signal: null }), 15000)
  })
  let pidAliveAfterExit = null
  try { process.kill(child.pid, 0); pidAliveAfterExit = true } catch { pidAliveAfterExit = false }
  await new Promise(r => setTimeout(r, 1500))
  const freeAfter = freemem()
  const nodeAfter = nodeCount()
  const cancelRelease = {
    ready,
    doneBeforeReady: stdout.includes('DONE'),
    killRequested,
    exitCode: exitInfo.code ?? null,
    signal: exitInfo.signal ?? null,
    pidAliveAfterExit,
    nodeExeCountBefore: nodeBefore,
    nodeExeCountWhileReady: nodeWhileReady,
    nodeExeCountAfterExit: nodeAfter,
    freeMemoryBeforeBytes: freeBefore,
    freeMemoryAfterBytes: freeAfter,
    freeMemoryAfter1_5sBytes: freeAfter,
    stderrTail: redact(stderr).slice(-300),
    cancelSemantics: 'hard process termination of isolated worker (TerminateProcess through child.kill); not cooperative cancellation',
  }
  // Recovery after cancellation: fresh child process must load the model and infer normally.
  const rec = spawnSync(process.execPath, [SELF, '--case', 'recovery-after-cancel'], { env, encoding: 'utf8', timeout: 60000, windowsHide: true })
  const recLine = (rec.stdout || '').split(/\r?\n/).find(l => l.startsWith('PROBE_RESULT '))
  const recovery = { childExitCode: rec.status, parsed: recLine ? JSON.parse(recLine.slice('PROBE_RESULT '.length)) : null, stderrTail: redact(rec.stderr).slice(-300) }

  const report = { schema: 'h05-r3.supplementary-probe.v1', measuredAtLocal: new Date().toString(), platform: process.platform, arch: process.arch, node: process.version, note: 'Supplementary isolated probe; does not modify or replace the candidate harness raw results.', cases: caseResults, cancelRelease, recoveryAfterCancel: recovery }
  writeFileSync(join(EV, 'supplementary-probe.json'), JSON.stringify(report, null, 2) + '\n')
  console.log('--- cancel release ---')
  console.log(JSON.stringify(cancelRelease, null, 1))
  console.log('--- recovery ---', JSON.stringify(recovery.parsed))
}

if (process.argv[2] === '--case') await runCase(process.argv[3])
else await parent()
