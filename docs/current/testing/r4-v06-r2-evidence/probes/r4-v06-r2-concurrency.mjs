// R4-V06-R2 independent controlled multi-process lock mutual-exclusion probe.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import crypto from 'node:crypto'
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const stage = process.argv[2]
if (!stage) throw new Error('usage: node r4-v06-r2-concurrency.mjs <stage-root> [label]')
const label = process.argv[3] || path.basename(stage)
const here = path.dirname(fileURLToPath(import.meta.url))
const childScript = path.join(here, 'child-backup.mjs')
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'r4v06r2-concurrency-'))
const src = path.join(root, 'src')
fs.mkdirSync(src, { recursive: true })
fs.writeFileSync(path.join(src, 'large.bin'), crypto.randomBytes(16 * 1024 * 1024))
const dest = path.join(root, 'dest')
const barrier = path.join(root, 'go')
const ready = id => path.join(root, `ready-${id}`)
const spawnOne = id => new Promise(resolve => {
  const p = spawn(process.execPath, [childScript, stage, dest, src, ready(id), barrier, id], { stdio: ['ignore', 'pipe', 'pipe'] })
  let out = '', err = ''
  p.stdout.on('data', d => { out += d })
  p.stderr.on('data', d => { err += d })
  p.on('close', status => {
    let parsed = null
    try { parsed = JSON.parse(out.trim().split('\n').at(-1)) } catch {}
    resolve({ id, status, parsed, out, err })
  })
})
const procsPromise = Promise.all([spawnOne('a'), spawnOne('b'), spawnOne('c')])
const waitDeadline = Date.now() + 15000
while (!['a', 'b', 'c'].every(id => fs.existsSync(ready(id)))) {
  if (Date.now() > waitDeadline) throw new Error('children did not become ready')
  await new Promise(r => setTimeout(r, 2))
}
fs.writeFileSync(barrier, 'go')
const procs = await procsPromise
const okCount = procs.filter(p => p.status === 0 && p.parsed?.ok === true).length
const busyCount = procs.filter(p => p.status === 3 && p.parsed?.busy === true).length
const entries = fs.readdirSync(dest, { withFileTypes: true })
const dirs = entries.filter(e => e.isDirectory() && /^\d{4}-\d{2}-\d{2}_\d{6}(?:-\d+)?$/.test(e.name))
const leftovers = entries.filter(e => e.name === '.memory-backup.lock' || e.name.startsWith('.staging-')).map(e => e.name)
let manifestOk = false
if (dirs.length === 1) {
  try {
    const m = JSON.parse(fs.readFileSync(path.join(dest, dirs[0].name, 'manifest.json'), 'utf8'))
    manifestOk = m.status === 'ok' && m.totals.errors === 0 && m.totals.files === 1
  } catch {}
}
const ok = okCount === 1 && busyCount === 2 && dirs.length === 1 && leftovers.length === 0 && manifestOk
console.log(JSON.stringify({
  label, id: 'C-R2-01 controlled 3-process lock contention yields exactly one success',
  ok, detail: { statuses: procs.map(p => ({ id: p.id, status: p.status, parsed: p.parsed, err: p.err.slice(0, 200) })), okCount, busyCount, dirs: dirs.map(d => d.name), leftovers, manifestOk },
}))
fs.rmSync(root, { recursive: true, force: true })
process.exitCode = ok ? 0 : 1
