// Child worker for controlled multi-process lock contention probe.
import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

const [stage, dest, source, ready, barrier, id] = process.argv.slice(2)
const pkg = path.join(stage, 'profiles', 'acceptance', 'node_modules', 'dsh-dafeiyu-life')
const backup = await import(pathToFileURL(path.join(pkg, 'lib', 'memory-files-backup.mjs')).href)
fs.writeFileSync(ready, String(process.pid))
const sleep = ms => new Promise(r => setTimeout(r, ms))
const deadline = Date.now() + 15000
while (!fs.existsSync(barrier)) {
  if (Date.now() > deadline) { console.log(JSON.stringify({ id, ok: false, reason: 'barrier-timeout' })); process.exit(2) }
  await sleep(2)
}
const r = await backup.runBackup({ config: { time: '04:00', destination: dest, sources: [{ path: source, as: 'src' }] } })
console.log(JSON.stringify({ id, ok: r.ok, busy: r.busy === true, reason: r.reason || null, backupDir: r.backupDir || null, phase: r.phase || null, errorCode: r.errorCode || null }))
process.exit(r.ok ? 0 : (r.busy ? 3 : 2))
