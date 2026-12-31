// R4-V06-R2 independent same-second pressure probe (1000 backups, manifest/hash verification).
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import crypto from 'node:crypto'
import { pathToFileURL } from 'node:url'

const stage = process.argv[2]
if (!stage) throw new Error('usage: node r4-v06-r2-stress.mjs <stage-root> [label]')
const label = process.argv[3] || path.basename(stage)
const pkg = path.join(stage, 'profiles', 'acceptance', 'node_modules', 'dsh-dafeiyu-life')
const backup = await import(pathToFileURL(path.join(pkg, 'lib', 'memory-files-backup.mjs')).href)

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'r4v06r2-stress-'))
const src = path.join(root, 'src')
fs.mkdirSync(src, { recursive: true })
const payload = 'R4V06R2 same-second pressure payload 同秒压力\n'
fs.writeFileSync(path.join(src, 'memory.json'), payload)
const expectedSha = crypto.createHash('sha256').update(fs.readFileSync(path.join(src, 'memory.json'))).digest('hex')
const dest = path.join(root, 'dest')
const fixedNow = new Date(2026, 11, 30, 11, 22, 33)
const stamp = '2026-12-30_112233'
const config = { time: '04:00', destination: dest, sources: [{ path: src, as: '.dsh/life/life-memory' }] }
const started = Date.now()
let failedRuns = 0
let firstError = null
for (let i = 0; i < 1000; i++) {
  const r = await backup.runBackup({ config, now: fixedNow })
  if (!r.ok) { failedRuns++; if (!firstError) firstError = { i, r }; }
}
const elapsedMs = Date.now() - started
const entries = fs.existsSync(dest) ? fs.readdirSync(dest, { withFileTypes: true }) : []
const dirNames = entries.filter(e => e.isDirectory()).map(e => e.name).sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))
const expectedNames = [stamp, ...Array.from({ length: 999 }, (_, i) => `${stamp}-${i + 2}`)].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))
let manifestBad = 0
let hashBad = 0
let copyBad = 0
for (const name of dirNames) {
  const dir = path.join(dest, name)
  let m
  try { m = JSON.parse(fs.readFileSync(path.join(dir, 'manifest.json'), 'utf8')) } catch { manifestBad++; continue }
  if (m.status !== 'ok' || m.totals.errors !== 0 || m.totals.files !== 1 || m.name !== name) manifestBad++
  const f = m.files?.[0]
  if (!f) { manifestBad++; continue }
  const copyPath = path.join(dir, f.path)
  if (!fs.existsSync(copyPath)) { copyBad++; continue }
  const data = fs.readFileSync(copyPath)
  const sha = crypto.createHash('sha256').update(data).digest('hex')
  if (sha !== f.sha256 || sha !== expectedSha || data.toString('utf8') !== payload) hashBad++
}
const leftovers = entries.filter(e => e.name === '.memory-backup.lock' || e.name.startsWith('.staging-')).map(e => e.name)
const namesMatch = dirNames.length === expectedNames.length && dirNames.every((n, i) => n === expectedNames[i])
const latest = backup.latestBackupSummary({ destination: dest })
const ok = failedRuns === 0 && dirNames.length === 1000 && namesMatch && manifestBad === 0 && hashBad === 0 && copyBad === 0 &&
  leftovers.length === 0 && latest?.name === `${stamp}-1000`
const result = {
  label, id: 'S-R2-01 1000 same-second backups unique/complete/clean',
  ok, detail: {
    okRuns: 1000 - failedRuns, failedRuns, firstError, dirCount: dirNames.length, namesMatch,
    first: dirNames[0], last: dirNames.at(-1), manifestBad, hashBad, copyBad, leftovers,
    latest: latest?.name, elapsedMs,
  },
}
console.log(JSON.stringify(result))
fs.rmSync(root, { recursive: true, force: true })
process.exitCode = ok ? 0 : 1
