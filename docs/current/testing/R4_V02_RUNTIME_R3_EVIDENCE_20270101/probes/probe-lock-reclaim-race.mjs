// Deterministic interleaving probe for two concurrent stale-lock reclaimers.
// Fault injection only widens scheduling windows via fs preload (no candidate edits).
import { spawn } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync, existsSync, readFileSync, utimesSync, mkdirSync, readdirSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { tmpdir } from 'node:os'
import { join, resolve, dirname } from 'node:path'
import { pathToFileURL, fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const tree = resolve(process.argv[2] || 'trees/pr78')
const meterUrl = pathToFileURL(join(tree, 'overlay', 'dsh-onebot-qq', 'lib', 'foreground-usage.js')).href
const worker = join(here, 'worker-turn.mjs')
const preload = join(here, 'fs-fault.cjs')
const ACCOUNT = 'SIM_LOCK_RACE_ACCOUNT_SECRET'
const tag = createHash('sha256').update('xiaoman-qq-foreground-v1\0' + ACCOUNT).digest('hex').slice(0, 16)
const dir = mkdtempSync(join(tmpdir(), 'r3-lock-race-'))
const lockDir = join(dir, 'qq-foreground-usage-locks')
const lockFile = join(lockDir, tag + '.lock')
mkdirSync(lockDir, { recursive: true })
const stale = { v: 2, pid: 999999, token: 'a'.repeat(32), at: Date.now() - 60000, startedAt: Date.now() - 120000 }
writeFileSync(lockFile, JSON.stringify(stale))
const old = new Date(Date.now() - 5000)
utimesSync(lockFile, old, old)

function run(writer, envExtra) {
  return new Promise(resolveP => {
    const child = spawn(process.execPath, ['--require', preload, worker, meterUrl, dir, ACCOUNT, writer, '1', '524288'], { stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, ...envExtra } })
    let out = '', err = ''
    child.stdout.on('data', d => { out += d })
    child.stderr.on('data', d => { err += d })
    child.on('exit', code => resolveP({ code, out: out.trim().slice(0, 400), err: err.trim().slice(0, 200) }))
  })
}
const sleep = ms => new Promise(r => setTimeout(r, ms))
const marker = join(dir, 'marker-A.flag')
const aPromise = run('aaaa1111', { R3_UNLINK_LOCK_DELAY_MS: '1500', R3_MARKER: marker })
const t0 = Date.now()
while (!existsSync(marker) && Date.now() - t0 < 15000) await sleep(20)
const markerSeen = existsSync(marker)
const bPromise = run('bbbb2222', { R3_FSTAT_DELAY_MS: '3000' })
const [a, b] = await Promise.all([aPromise, bPromise])

let ledgerRows = 0, ledgerDamaged = 0, rawLedger = ''
try {
  rawLedger = readFileSync(join(dir, 'qq-foreground-usage', tag + '.jsonl'), 'utf8')
  for (const line of rawLedger.split('\n')) { if (!line) continue; try { JSON.parse(line); ledgerRows++ } catch { ledgerDamaged++ } }
} catch {}
let meta = null
try { meta = JSON.parse(readFileSync(join(dir, 'qq-foreground-usage-state', tag + '.json'), 'utf8')) } catch {}
const { ForegroundUsageMeter } = await import(meterUrl)
const s = new ForegroundUsageMeter({ read: () => null, dataDir: dir }).retainedSummary({ account: ACCOUNT })
const result = {
  markerSeen,
  workerA: { code: a.code, out: a.out },
  workerB: { code: b.code, out: b.out },
  ledger: { validLines: ledgerRows, damagedLines: ledgerDamaged, bytes: rawLedger.length },
  meta: meta ? { persistedSamples: meta.persistedSamples, writers: meta.writers } : null,
  summary: { state: s.state, samples: s.samples, damaged: s.damaged, integrity: { damagedLines: s.integrity.damagedLines, invalidRows: s.integrity.invalidRows },
    gaps: { persistedSamples: s.gaps.persistedSamples, retainedSamples: s.gaps.retainedSamples, evictedOrMissingSamples: s.gaps.evictedOrMissingSamples,
      metadataComplete: s.gaps.metadataComplete, basis: s.gaps.basis } },
  lockDirEntries: readdirSync(lockDir).map(n => n.startsWith(tag) ? 'tag' + n.slice(tag.length) : 'other'),
}
rmSync(dir, { recursive: true, force: true })
console.log(JSON.stringify(result, null, 2))
