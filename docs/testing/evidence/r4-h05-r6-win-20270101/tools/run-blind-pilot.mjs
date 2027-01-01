// R4-H05-R6-WIN bounded Windows blind scoring orchestrator (research-only).
// Runs the FIXED candidate runner (a8f86219) unchanged, one worker per chunk,
// <=32 native calls per worker, 1 thread, TTL 60s, free-memory gate >=2GiB.
// No truth file is read by this script. Paths come from env, no private paths embedded.
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync, appendFileSync, readdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import os from 'node:os'

const CAND = resolve(process.env.H05_CAND || 'candidate')
const RUNTIME = resolve(process.env.H05_RUNTIME || 'runtime')
const DATA = resolve(process.env.H05_DATA || 'data')
const OUT = resolve(process.env.H05_OUT || 'run-output')
const PHASE = process.argv[2]
const WINDOWS = (process.env.H05_WINDOWS || '10,5,2').split(',').map(Number)
const CANDS = (process.env.H05_CANDIDATES || 'zipformer-small-int8,ced-tiny-int8,ced-mini-int8,ced-small-int8').split(',')
const MAX_CALLS = Number(process.env.H05_MAX_CALLS || 32)
const TTL = Number(process.env.H05_TTL || 60)
const FREE_MIN = Number(process.env.H05_FREE_MIN_BYTES || (2 * 1024 ** 3))
const SR = 16000
const SCRIPT = join(CAND, 'scripts', 'h05-r5', 'run-compare.mjs')
const MANIFEST = join(DATA, 'manifests', 'blind-inputs.json')

if (!['calibration', 'test'].includes(PHASE)) throw new Error('phase must be calibration or test')

const sha256 = (buf) => createHash('sha256').update(buf).digest('hex')
const mib = (b) => Number((b / (1024 * 1024)).toFixed(2))
const pct = (arr, p) => {
  if (!arr.length) return null
  const s = [...arr].sort((a, b) => a - b)
  const idx = Math.min(s.length - 1, Math.max(0, Math.ceil(p * s.length) - 1))
  return s[idx]
}

function wavInfo(path) {
  const buf = readFileSync(path)
  if (buf.toString('ascii', 0, 4) !== 'RIFF' || buf.toString('ascii', 8, 12) !== 'WAVE') throw new Error('not RIFF/WAVE')
  let off = 12
  let fmt = null
  let dataSize = null
  while (off + 8 <= buf.length) {
    const id = buf.toString('ascii', off, off + 4)
    const size = buf.readUInt32LE(off + 4)
    if (id === 'fmt ') {
      fmt = { format: buf.readUInt16LE(off + 8), channels: buf.readUInt16LE(off + 10), rate: buf.readUInt32LE(off + 12), byteRate: buf.readUInt32LE(off + 16), bits: buf.readUInt16LE(off + 22) }
    } else if (id === 'data') {
      dataSize = size
      break
    }
    off += 8 + size + (size % 2)
  }
  if (!fmt || dataSize === null) throw new Error('missing fmt/data')
  if (fmt.format !== 1 || fmt.channels !== 1 || fmt.rate !== SR || fmt.bits !== 16) throw new Error('unexpected wav format')
  const samples = dataSize / 2
  return { samples, durationMs: samples / SR * 1000, dataSize }
}

function planWindows(totalSamples, windowSeconds) {
  const size = Math.round(windowSeconds * SR)
  const hop = Math.floor(size / 2)
  const windows = []
  if (totalSamples <= size) return [{ start: 0, end: totalSamples, partial: totalSamples < size }]
  for (let start = 0; start + size <= totalSamples; start += hop) windows.push({ start, end: start + size, partial: false })
  const last = windows[windows.length - 1]
  if (last.end < totalSamples) windows.push({ start: totalSamples - size, end: totalSamples, partial: false, tailOverlap: true })
  return windows
}

function buildChunks(rows, windowSeconds) {
  const chunks = []
  let cur = []
  let curCalls = 0
  for (const row of rows) {
    const calls = planWindows(row.samples, windowSeconds).length
    if (calls > MAX_CALLS) throw new Error(`single row exceeds budget: ${row.blindId} calls=${calls}`)
    if (cur.length && curCalls + calls > MAX_CALLS) {
      chunks.push({ rows: cur, plannedCalls: curCalls })
      cur = []
      curCalls = 0
    }
    cur.push(row)
    curCalls += calls
  }
  if (cur.length) chunks.push({ rows: cur, plannedCalls: curCalls })
  return chunks
}

const inputs = JSON.parse(readFileSync(MANIFEST, 'utf8')).inputs
if (!Array.isArray(inputs) || inputs.length !== 101) throw new Error('unexpected blind-inputs')
const rows = inputs.filter(r => r.split === PHASE).map(r => {
  if (Object.keys(r).sort().join(',') !== 'blindId,file,peakDbfs,rmsDbfs,sha256,split') throw new Error('unexpected blind input fields')
  const p = join(DATA, 'derived', r.file)
  const info = wavInfo(p)
  return { blindId: r.blindId, file: p, sha256: r.sha256, durationMs: Number(info.durationMs.toFixed(3)), samples: info.samples, size: info.dataSize }
}).sort((a, b) => a.blindId.localeCompare(b.blindId))
if (!rows.length) throw new Error('no rows for phase')

const phaseDir = join(OUT, PHASE)
mkdirSync(join(phaseDir, 'chunks'), { recursive: true })
mkdirSync(join(phaseDir, 'scores'), { recursive: true })
mkdirSync(join(OUT, 'records'), { recursive: true })
const recordPath = join(OUT, 'records', `workers-${PHASE}.jsonl`)
const plan = { phase: PHASE, generatedAt: new Date().toISOString(), rows: rows.length, maxCallsPerWorker: MAX_CALLS, ttlSeconds: TTL, windows: {}, chunks: [] }

for (const W of WINDOWS) {
  const chunks = buildChunks(rows, W)
  plan.windows[W] = { chunks: chunks.length, plannedCalls: chunks.reduce((s, c) => s + c.plannedCalls, 0) }
  for (let ci = 0; ci < chunks.length; ci += 1) {
    const c = chunks[ci]
    const localManifest = join(phaseDir, 'chunks', `manifest-w${W}-chunk${String(ci).padStart(2, '0')}.json`)
    writeFileSync(localManifest, JSON.stringify({
      schema: 'h05-r5.blind-input.v1',
      note: `R6-WIN local chunk ${PHASE} w${W} chunk${ci}`,
      rows: c.rows.map(r => ({ blindId: r.blindId, file: r.file, sha256: r.sha256, durationMs: r.durationMs })),
    }, null, 2))
    plan.chunks.push({ windowSeconds: W, chunkIndex: ci, rows: c.rows.length, plannedCalls: c.plannedCalls, order: 'sorted-blindId' })
  }
}
writeFileSync(join(phaseDir, 'plan-public.json'), JSON.stringify(plan, null, 2))

const phaseStart = Date.now()
const workerRecords = []
const freeSamples = []
const scoreMeta = []
let workerSeq = 0

for (const W of WINDOWS) {
  const chunks = buildChunks(rows, W)
  for (const cand of CANDS) {
    const candDir = join(phaseDir, 'chunks', `${cand}-w${W}`)
    mkdirSync(candDir, { recursive: true })
    const chunkScores = []
    for (let ci = 0; ci < chunks.length; ci += 1) {
      const c = chunks[ci]
      const chunkIn = join(phaseDir, 'chunks', `manifest-w${W}-chunk${String(ci).padStart(2, '0')}.json`)
      const chunkOut = join(candDir, `chunk${String(ci).padStart(2, '0')}`)
      rmSync(chunkOut, { recursive: true, force: true })
      mkdirSync(chunkOut, { recursive: true })
      const freeBefore = os.freemem()
      if (freeBefore < FREE_MIN) {
        writeFileSync(join(OUT, 'records', `STOP-${PHASE}.json`), JSON.stringify({ stoppedAt: new Date().toISOString(), reason: 'free-memory-below-2GiB', freeBefore, freeMin: FREE_MIN, candidate: cand, windowSeconds: W, chunkIndex: ci }, null, 2))
        throw new Error(`free memory below gate: ${freeBefore}`)
      }
      const args = [SCRIPT, '--manifest', chunkIn, '--model-dir', resolve(process.env.H05_MODELS || 'models'), '--runtime-dir', RUNTIME, '--out', chunkOut, '--candidates', cand, '--threads', '1', '--window-seconds', String(W), '--max-calls-per-worker', String(MAX_CALLS), '--worker-ttl-seconds', String(TTL)]
      const t0 = Date.now()
      const child = spawnSync(process.execPath, args, {
        cwd: CAND,
        env: { ...process.env, H05_R3_RUNTIME_DIR: RUNTIME },
        encoding: 'utf8',
        timeout: 120000,
        maxBuffer: 16 * 1024 * 1024,
        windowsHide: true,
      })
      const wallMs = Date.now() - t0
      const freeAfter = os.freemem()
      freeSamples.push(freeBefore)
      let summary = null
      const sumPath = join(chunkOut, 'compare-summary.json')
      if (existsSync(sumPath)) summary = JSON.parse(readFileSync(sumPath, 'utf8'))
      const run = summary?.runs?.[0] || null
      const w = run?.worker || null
      const rec = {
        seq: workerSeq++, phase: PHASE, candidate: cand, windowSeconds: W, chunkIndex: ci, chunkRows: c.rows.length, plannedCalls: c.plannedCalls,
        nodeExit: child.status, outerTimedOut: Boolean(child.error && String(child.error.code || '').includes('ETIMEDOUT')), wallMs,
        freeMemBeforeMiB: mib(freeBefore), freeMemAfterMiB: mib(freeAfter),
        exitCode: run?.exitCode ?? null, signal: run?.signal ?? null, killedByTimeout: run?.killedByTimeout ?? null, pidGone: run?.pidGone ?? null, workerPid: run?.workerPid ?? null,
        rowsScored: run?.rowsScored ?? 0, rowsRequested: run?.rowsRequested ?? c.rows.length, coverageComplete: run?.coverageComplete ?? false,
        complete: run?.complete ?? false, partialOutputDiscarded: run?.partialOutputDiscarded ?? false, outputErrors: run?.outputErrors || [],
        elapsedMs: run?.elapsedMs ?? wallMs, parentRssGrowthMiB: run?.parentRssGrowthMiB ?? null,
        coldMs: w?.coldMs ?? null, calls: w?.calls ?? null, rssAfterLoadMiB: w ? mib(w.rssAfterLoad) : null, rssEndMiB: w ? mib(w.rssEnd) : null, maxRssMiB: w ? mib(w.maxRssBytes) : null,
        stderrTail: run?.stderrTail || (child.stderr ? String(child.stderr).slice(-300) : ''),
      }
      appendFileSync(recordPath, JSON.stringify(rec) + '\n')
      workerRecords.push(rec)
      if (!rec.complete) {
        console.error('INCOMPLETE', JSON.stringify(rec))
        writeFileSync(join(OUT, 'records', `STOP-${PHASE}.json`), JSON.stringify({ stoppedAt: new Date().toISOString(), reason: 'worker-incomplete', record: rec }, null, 2))
        // preserve partial chunks; fail closed, do not merge
        throw new Error(`worker incomplete ${cand} w${W} chunk${ci}`)
      }
      const scorePath = join(chunkOut, `scores-${cand}-t1-w${W}.jsonl`)
      if (!existsSync(scorePath)) throw new Error('missing chunk score file ' + scorePath)
      chunkScores.push(scorePath)
    }
    // merge in fixed input order
    const byId = new Map()
    for (const sp of chunkScores) {
      for (const line of readFileSync(sp, 'utf8').split(/\r?\n/).filter(Boolean)) {
        const obj = JSON.parse(line)
        if (byId.has(obj.blindId)) throw new Error('duplicate blindId across chunks: ' + obj.blindId)
        byId.set(obj.blindId, line)
      }
    }
    if (byId.size !== rows.length) throw new Error(`merged row count ${byId.size} != ${rows.length}`)
    const outLines = rows.map(r => {
      const line = byId.get(r.blindId)
      if (!line) throw new Error('missing scored row: ' + r.blindId)
      const obj = JSON.parse(line)
      if (obj.candidate !== cand || obj.threads !== 1 || obj.windowSeconds !== W) throw new Error('metadata mismatch in merged scores')
      return line
    })
    const mergedPath = join(phaseDir, 'scores', `scores-${cand}-t1-w${W}.jsonl`)
    writeFileSync(mergedPath, outLines.join('\n') + '\n')
    const hash = sha256(readFileSync(mergedPath))
    const bytes = readMetaSize(mergedPath)
    scoreMeta.push({ candidate: cand, windowSeconds: W, file: `scores-${cand}-t1-w${W}.jsonl`, bytes, sha256: hash, rows: outLines.length })
    // remove chunk dir after successful merge (records persist in jsonl)
    for (let ci = 0; ci < chunks.length; ci += 1) {
      rmSync(join(candDir, `chunk${String(ci).padStart(2, '0')}`), { recursive: true, force: true })
    }
    // cleanup chunk manifests for this window after all candidates? keep local only
    console.log(`MERGED ${PHASE} ${cand} w${W}: rows=${outLines.length} bytes=${bytes} sha256=${hash.slice(0, 16)}`)
  }
  // remove window chunk manifests (local only, contain absolute paths)
  for (let ci = 0; ci < chunks.length; ci += 1) {
    rmSync(join(phaseDir, 'chunks', `manifest-w${W}-chunk${String(ci).padStart(2, '0')}.json`), { force: true })
  }
}

function readMetaSize(p) { return readFileSync(p).length }

const phaseSummary = {
  schema: 'h05-r6-win.phase-summary.v1', phase: PHASE, startedAt: new Date(phaseStart).toISOString(), finishedAt: new Date().toISOString(), wallMs: Date.now() - phaseStart,
  host: { platform: os.platform(), arch: os.arch(), release: os.release(), node: process.version, cpuModel: os.cpus()[0]?.model, logicalCpus: os.cpus().length, totalMemGiB: Number((os.totalmem() / 2 ** 30).toFixed(2)) },
  budget: { threads: 1, maxCallsPerWorker: MAX_CALLS, workerTtlSeconds: TTL, freeMemGateGiB: Number((FREE_MIN / 2 ** 30).toFixed(2)), perWindowHardTimeoutSeconds: 5 },
  workers: workerRecords.length, workerPidsUnique: new Set(workerRecords.map(r => r.workerPid)).size,
  allComplete: workerRecords.every(r => r.complete), allPidGone: workerRecords.every(r => r.pidGone === true), anyTimeout: workerRecords.some(r => r.killedByTimeout), anyNonZeroExit: workerRecords.some(r => r.exitCode !== 0),
  freeMemMinMiB: freeSamples.length ? mib(Math.min(...freeSamples)) : null,
  coldMs: { p50: pct(workerRecords.map(r => r.coldMs), 0.5), p95: pct(workerRecords.map(r => r.coldMs), 0.95), max: Math.max(...workerRecords.map(r => r.coldMs)) },
  maxRssMiB: { max: Math.max(...workerRecords.map(r => r.maxRssMiB)), p95: pct(workerRecords.map(r => r.maxRssMiB), 0.95) },
  workerElapsedMs: { p50: pct(workerRecords.map(r => r.elapsedMs), 0.5), p95: pct(workerRecords.map(r => r.elapsedMs), 0.95), max: Math.max(...workerRecords.map(r => r.elapsedMs)) },
  parentRssGrowthMiB: { max: Math.max(...workerRecords.map(r => r.parentRssGrowthMiB)) },
  scores: scoreMeta,
}
writeFileSync(join(OUT, 'records', `phase-${PHASE}.json`), JSON.stringify(phaseSummary, null, 2))
console.log(JSON.stringify(phaseSummary, null, 2))
