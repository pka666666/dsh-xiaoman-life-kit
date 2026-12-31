import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { pathToFileURL } from 'node:url'

const [root, outFile] = process.argv.slice(2)
const node = process.execPath
const here = path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'))
const worker = path.join(here, 'worker-concurrency.mjs')
const { ForegroundUsageMeter } = await import(pathToFileURL(path.join(root, 'overlay/dsh-onebot-qq/lib/foreground-usage.js')).href)
const { exportQqForegroundLedger } = await import(pathToFileURL(path.join(root, 'scripts/t02-qq-foreground-export.mjs')).href)
const ACCOUNT = 'synthetic-account'
const CHAT = 'private:10001'

function runScenario(name, writers, turns, maxBytes) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'r4-conc-'))
  const dataDir = path.join(tmp, 'data')
  const outDir = path.join(tmp, 'outs')
  fs.mkdirSync(outDir, { recursive: true })
  const t0 = Date.now()
  const jobs = writers.map((writer, idx) => new Promise(resolve => {
    const out = path.join(outDir, `w${idx}.json`)
    const child = spawn(node, [worker, root, dataDir, ACCOUNT, CHAT, writer, String(turns), String(maxBytes), out], { stdio: ['ignore', 'pipe', 'pipe'] })
    let stderr = ''
    child.stderr.on('data', d => { stderr += d })
    child.on('close', code => resolve({ writer, code, stderr: stderr.slice(0, 300), out }))
  }))
  return Promise.all(jobs).then(results => {
    const elapsedMs = Date.now() - t0
    const workerResults = results.map(r => ({ ...r, data: fs.existsSync(r.out) ? JSON.parse(fs.readFileSync(r.out, 'utf8')) : null }))
    const allDurations = workerResults.flatMap(r => r.data?.durations ?? [])
    const inspector = new ForegroundUsageMeter({ read: () => null, dataDir })
    const summary = inspector.retainedSummary({ account: ACCOUNT })
    let exportResult
    try { exportResult = { ok: true, rows: exportQqForegroundLedger({ dataDir, account: ACCOUNT }).rows.length } }
    catch (e) { exportResult = { ok: false, error: String(e?.message || e).slice(0, 200) } }
    const ledgerDir = path.join(dataDir, 'qq-foreground-usage')
    const lockDir = path.join(dataDir, 'qq-foreground-usage-locks')
    const files = fs.existsSync(ledgerDir) ? fs.readdirSync(ledgerDir) : []
    let invalidJsonLines = 0
    let totalLines = 0
    for (const f of files.filter(n => n.endsWith('.jsonl') || n.endsWith('.old'))) {
      for (const line of fs.readFileSync(path.join(ledgerDir, f), 'utf8').split('\n').filter(Boolean)) {
        totalLines++
        try { JSON.parse(line) } catch { invalidJsonLines++ }
      }
    }
    const res = {
      name, writers: writers.length, turnsPerWorker: turns, expectedSamples: writers.length * turns, maxFileBytes: maxBytes,
      elapsedMs,
      workerExitCodes: results.map(r => r.code),
      workerStderrCount: results.filter(r => r.stderr.length > 0).length,
      memoryRowsTotal: workerResults.reduce((n, r) => n + (r.data?.memoryRows ?? 0), 0),
      turnEndDurationsMs: {
        count: allDurations.length,
        min: Math.min(...allDurations), max: Math.max(...allDurations),
        ge200: allDurations.filter(d => d >= 200).length,
        ge240: allDurations.filter(d => d >= 240).length,
        ge250: allDurations.filter(d => d >= 250).length,
        median: [...allDurations].sort((a, b) => a - b)[Math.floor(allDurations.length / 2)],
      },
      retained: {
        samples: summary.samples, observed: summary.observed, unknown: summary.unknown,
        totals: summary.totals,
        integrity: summary.integrity,
        gaps: summary.gaps,
        windowComplete: summary.windowComplete,
      },
      missingSamples: writers.length * turns - summary.samples,
      files: files.map(f => ({ kind: f.endsWith('.old') ? 'old' : f.endsWith('.jsonl') ? 'current' : f.includes('.quarantine-') ? 'quarantine' : 'other', bytes: fs.statSync(path.join(ledgerDir, f)).size })),
      maxObservedFileBytes: files.length ? Math.max(...files.map(f => fs.statSync(path.join(ledgerDir, f)).size)) : 0,
      filesAllWithinBudget: files.every(f => fs.statSync(path.join(ledgerDir, f)).size <= maxBytes),
      quarantineCount: files.filter(f => f.includes('.quarantine-')).length,
      totalLines, invalidJsonLines,
      lockDirEntries: fs.existsSync(lockDir) ? fs.readdirSync(lockDir).length : 0,
      exportResult,
    }
    fs.rmSync(tmp, { recursive: true, force: true })
    return res
  })
}

const out = { meta: { node: process.version, platform: process.platform, osRelease: os.release() }, scenarios: [] }
for (const spec of [
  ['4x30_budget512K', ['11111111', '22222222', '33333333', '44444444'], 30, 512 * 1024],
  ['4x300_budget512K', ['11111111', '22222222', '33333333', '44444444'], 300, 512 * 1024],
  ['8x60_budget512K', ['11111111', '22222222', '33333333', '44444444', '55555555', '66666666', '77777777', '88888888'], 60, 512 * 1024],
  ['4x60_budget1600', ['11111111', '22222222', '33333333', '44444444'], 60, 1600],
]) {
  out.scenarios.push(await runScenario(...spec))
}
const text = JSON.stringify(out, null, 2) + '\n'
if (outFile) fs.writeFileSync(outFile, text)
console.log(text)
